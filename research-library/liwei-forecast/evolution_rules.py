"""Transcript evidence and a small, inspectable vocabulary for rule revisions."""
import datetime as dt
import math
import operator
import re

from ledger import sha, timestamp
from market import SYMBOLS, TZ


FEATURE_TYPES = {
    'close_inside_previous_range': bool,
    'close_between_ma10_ma20': bool,
    'change_pct': float,
    'absolute_change_pct': float,
    'five_session_change_pct': float,
    'range_pct': float,
    'relative_ma5_pct': float,
    'relative_ma20_pct': float,
}
OPERATORS = {'eq': operator.eq, 'gte': operator.ge, 'lte': operator.le}
DIRECTIONS = {'up', 'flat', 'down', 'abstain'}
CONFIDENCE = {'low', 'medium', 'high'}
SOURCE_TYPES = {'audio_asr', 'image_ocr', 'video_ocr', 'published_caption'}
MARKET_CASES = {'missed_direction', 'missed_flat', 'overstated_move', 'understated_move', 'wrong_direction'}


def normalize(text):
    return ' '.join(text.split())


def corpus_records(payload, observed_at):
    if payload['account']['slug'] != 'liwei' or payload['account']['name'] != '立伟':
        raise ValueError('语料账号不匹配')
    records = {}
    for item in payload['items']:
        identifier = str(item.get('aweme_id', ''))
        text = normalize(item.get('transcript') or '')
        quality = (item.get('quality') or {}).get('status', '')
        kind = item.get('transcript_source')
        if kind not in SOURCE_TYPES or not quality.startswith('通过') or len(text) < 100:
            continue
        published_at = dt.datetime.fromisoformat(item['published_at'])
        if published_at.utcoffset() is None:
            published_at = published_at.replace(tzinfo=TZ)
        if not identifier.isdigit() or published_at > observed_at:
            continue
        records[identifier] = {
            'id': identifier, 'published_at': published_at.astimezone(TZ).isoformat(),
            'title': item.get('display_title') or item.get('title') or '',
            'kind': kind, 'text': text, 'text_sha256': sha(text),
        }
    return records


def observables(bar):
    close = bar['close']
    ma10, ma20 = sorted((bar['ma']['10'], bar['ma']['20']))
    return {
        'close_inside_previous_range': bar['prior_low'] <= close <= bar['prior_high'],
        'close_between_ma10_ma20': ma10 <= close <= ma20,
        'change_pct': bar['change_pct'],
        'absolute_change_pct': abs(bar['change_pct']),
        'five_session_change_pct': bar['five_session_change_pct'],
        'range_pct': (bar['high'] - bar['low']) / bar['prior_close'] * 100,
        'relative_ma5_pct': (close / bar['ma']['5'] - 1) * 100,
        'relative_ma20_pct': (close / bar['ma']['20'] - 1) * 100,
    }


def validate_rule(rule):
    if not re.fullmatch(r'E[0-9]{2,5}', rule['id']):
        raise ValueError('新增规则编号须为 E 加数字')
    if not set(rule['from']) or not set(rule['from']) <= DIRECTIONS:
        raise ValueError('原判断标签无效')
    if not set(rule['confidence']) or not set(rule['confidence']) <= CONFIDENCE:
        raise ValueError('原判断置信度无效')
    if rule['direction'] not in DIRECTIONS or not normalize(rule['reason']) or not normalize(rule['invalidation']):
        raise ValueError('缺少合法的方向、理由或反证')
    if rule.get('symbol') and rule['symbol'] not in SYMBOLS:
        raise ValueError('规则指数不在既有双指数口径内')
    if not rule['when']:
        raise ValueError('规则缺少可复算的触发条件')
    for clause in rule['when']:
        kind = FEATURE_TYPES.get(clause['feature'])
        op, value = clause['op'], clause['value']
        if kind is bool and op == 'eq' and type(value) is bool:
            continue
        if kind is float and op in OPERATORS and type(value) in (int, float) and math.isfinite(value):
            continue
        raise ValueError('规则仅接受已有行情特征和可复算条件')


def prepare_revision(draft, sources, diagnostics, previous, cutoff):
    if not normalize(draft['title']) or not normalize(draft['hypothesis']):
        raise ValueError('规则修订缺少标题或可检验解释')
    evidence = []
    for reference in draft['source_refs']:
        source = sources.get(reference['id'])
        anchor = normalize(reference['anchor'])
        if not source or len(anchor) < 8 or len(anchor) > 80 or anchor not in source['text']:
            raise ValueError('新增语料原文证据无法定位')
        if timestamp(source['published_at']) <= cutoff:
            raise ValueError('语料早于已使用的证据截止时间')
        evidence.append({k: source[k] for k in ('id', 'published_at', 'text_sha256', 'title')})
    if not evidence:
        raise ValueError('修订需要新增转录证据')
    cases = []
    for reference in draft['error_refs']:
        day, symbol = reference['date'], reference['symbol']
        review = diagnostics.get(day)
        case = review and review.get('indices', {}).get(symbol)
        if not case or case['kind'] not in MARKET_CASES:
            raise ValueError('修订必须引用已按时发布、已核验的错误或观望案例')
        cases.append({'date': day, 'symbol': symbol, **case})
    if not cases:
        raise ValueError('修订需要已核验复盘案例')
    retired = set(draft.get('retire', []))
    if not retired <= {rule['id'] for rule in previous}:
        raise ValueError('要移除的规则不属于当前版本')
    rules = [rule for rule in previous if rule['id'] not in retired] + draft['rules']
    for rule in draft['rules']:
        validate_rule(rule)
    if len({rule['id'] for rule in rules}) != len(rules) or rules == previous:
        raise ValueError('修订未改变规则或存在重复编号')
    return {
        'title': normalize(draft['title']), 'hypothesis': normalize(draft['hypothesis']),
        'rules': rules, 'evidence': evidence, 'training_cases': cases,
    }


def apply_rules(predictions, features, rules):
    result = {}
    for symbol, prediction in predictions.items():
        facts = observables(features[symbol])
        changed = {**prediction, 'changes': []}
        for rule in rules:
            if (rule.get('symbol', symbol) == symbol and changed['direction'] in rule['from']
                    and changed['confidence'] in rule['confidence']
                    and all(OPERATORS[c['op']](facts[c['feature']], c['value']) for c in rule['when'])):
                old = changed['direction']
                if old == rule['direction']:
                    continue
                changed['direction'] = rule['direction']
                changed['changes'].append({
                    'rule': rule['id'], 'before': old, 'after': changed['direction'],
                    'facts': {c['feature']: facts[c['feature']] for c in rule['when']},
                    'reason': rule['reason'], 'invalidation': rule['invalidation'],
                })
        result[symbol] = changed
    return result
