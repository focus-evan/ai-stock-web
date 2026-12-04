"""Score only timestamped judgments with a clear target and a verifiable horizon."""
import datetime as dt
import hashlib
import json
import math
from pathlib import Path
import re

from market import NAMES, TZ, afternoon, daily, opening, previous, stamp


PROFILE = 'https://www.douyin.com/user/MS4wLjABAAAAnB-ki-s2qMUvIDbEQ9FqCn5_81kZL43qWKvUTVkQ9CQ'
SCHEDULE = [
    ('08:55', '盘前'), ('09:05', '盘前补扫'), ('12:05', '午间'), ('12:55', '午间补扫'),
    ('15:35', '收盘'), ('23:05', '夜间'), ('23:40', '夜间补扫'),
]
WINDOWS = {'daily': ('09:30', '15:00'), 'afternoon': ('13:00', '15:00'), 'open': ('09:30', '09:35')}
METRICS = {'direction', 'touch_above', 'touch_below', 'hold_floor', 'hold_ceiling',
           'in_band', 'support', 'resistance', 'path_recovery', 'watch'}
STATUS = {
    'hit': '兑现', 'miss': '偏离', 'pending': '待验证', 'unverified': '行情待核',
    'inactive': '条件未触发', 'context': '观察线索', 'conditional': '待核条件', 'late': '事后观点',
}
FLAT_PCT = .05


def compact(text):
    return ' '.join(text.split())


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf-8', newline='\n')
    temp.replace(path)


def slot(item):
    title = item.get('title', '') + ' ' + item.get('display_title', '')
    time = stamp(item['published_at']).strftime('%H:%M')
    if re.search('午评|午盘|午间', title):
        return '午间'
    if re.search('收评|收盘总结|收盘复盘|复盘总结', title):
        return '收盘'
    if re.search('盘前|早评', title):
        return '夜间' if time >= '18:00' else '盘前'
    return '盘中'


def normalize_work(row):
    title = row.get('title') or row.get('description') or ''
    identifier = str(row['aweme_id'])
    kind = 'note' if '/note/' in (row.get('share_url') or row.get('source_url') or '') else 'video'
    if not re.fullmatch(r'\d{16,22}', identifier):
        raise ValueError('作品 ID 无效')
    return {
        'id': identifier, 'title': title.split('#')[0].strip(),
        'published_at': stamp(row['published_at']).isoformat(),
        'slot': slot({**row, 'title': title}), 'url': f'https://www.douyin.com/{kind}/{identifier}',
        'points': [compact(x) for x in row.get('points', [])[:3] if isinstance(x, str)],
        'transcript': compact(row.get('transcript') or ''),
        'transcript_source': row.get('transcript_source'),
        'reviewed_at': row.get('reviewed_at'), 'observed_at': row.get('observed_at'),
    }


def collect(account, intake):
    if account['account']['slug'] != 'ma-zong' or account['account']['name'] != '交易魔法师（马总）':
        raise ValueError('发布资料不属于交易魔法师账号')
    works = {}
    for incoming in intake.get('items', []):
        if incoming.get('slug') == 'ma-zong':
            work = normalize_work(incoming)
            works[work['id']] = work
    for item in account['items']:
        work = normalize_work(item)
        work['observed_at'] = (works.get(work['id']) or {}).get('observed_at')
        works[work['id']] = work
    return works


def validate_record(record, work):
    if record['kind'] not in METRICS or not record['statement'].strip():
        raise ValueError('判断类型或正文无效')
    if record['kind'] != 'watch':
        if record['symbol'] not in NAMES or record['window'] not in WINDOWS:
            raise ValueError('可核验判断需要明确指数和时间段')
        dt.date.fromisoformat(record['date'])
        if record['window'] == 'open' and (record['kind'] not in {'direction', 'touch_above', 'touch_below', 'in_band'}
                                             or 'opening' in record.get('condition', {})):
            raise ValueError('开盘核验需要明确的方向或点位')
        if record['kind'] == 'path_recovery' and record['window'] != 'daily':
            raise ValueError('低开高走用同一完整交易日的开盘和收盘核验')
    anchor = compact(record['anchor'])
    if not 5 <= len(anchor) <= 42 or anchor not in work['transcript']:
        raise ValueError(f'{record["id"]} 无法在转录中定位证据')
    if record['kind'] == 'direction' and record['expected'] not in {'up', 'down', 'flat'}:
        raise ValueError('方向标签无效')
    if record['kind'] in {'touch_above', 'touch_below', 'hold_floor', 'hold_ceiling', 'support', 'resistance'}:
        if not math.isfinite(record['level']) or record['level'] <= 0:
            raise ValueError('点位无效')
    if record['kind'] == 'in_band' and not 0 < record['band'][0] <= record['band'][1]:
        raise ValueError('区间边界无效')
    return {**record, 'anchor': anchor}


def load_records(folder, works):
    rows = []
    for path in sorted(Path(folder).glob('*.json')):
        group = read_json(path)
        work = works[group['work_id']]
        source_sha = hashlib.sha256(work['transcript'].encode()).hexdigest()
        if group.get('transcript_sha256') != source_sha:
            raise ValueError(f'{work["id"]} 的转录与冻结判断的校验值不一致')
        rows.extend((validate_record(case, work), work, group['recorded_at']) for case in group['judgments'])
    if len({c['id'] for c, _, _ in rows}) != len(rows):
        raise ValueError('判断编号重复')
    return rows


def sign(change):
    return 'up' if change > FLAT_PCT else 'down' if change < -FLAT_PCT else 'flat'


def describe_change(change, phase):
    labels = {
        'open': {'up': '高开', 'down': '低开', 'flat': '平开'},
        'afternoon': {'up': '午后走高', 'down': '午后走低', 'flat': '午后近乎持平'},
        'daily': {'up': '收涨', 'down': '收跌', 'flat': '收平'},
    }
    return f'{labels[phase][sign(change)]} {change:+.2f}%'


def evaluate(case, work, recorded_at, bundle, now):
    result = {
        **case, 'source': {k: work[k] for k in ('id', 'title', 'published_at', 'slot', 'url')},
        'recorded_at': recorded_at, 'status': 'context', 'actual': '', 'reason': case.get('reason', ''),
    }
    if case['kind'] == 'watch':
        return result
    window, date = case['window'], case['date']
    start, end = [stamp(date+' '+t) for t in WINDOWS[window]]
    result['scope'] = 'live' if stamp(recorded_at) < start else 'replay'
    if stamp(work['published_at']) >= start:
        return {**result, 'status': 'late', 'reason': '原话发布时间已进入所指时段。'}
    condition = case.get('condition')
    if condition and 'opening' not in condition and not case.get('scenario'):
        return {**result, 'status': 'conditional', 'reason': condition['text']}
    if now < end:
        return {**result, 'status': 'pending'}
    try:
        source = bundle[case['symbol']]
        prior = previous(source, date)
        if condition and 'opening' in condition:
            gap = (opening(source, date)/prior['close'] - 1) * 100
            if sign(gap) != condition['opening']:
                return {**result, 'status': 'inactive', 'actual': describe_change(gap, 'open'), 'reason': condition['text']}
        if window == 'open':
            prices = dict.fromkeys(('open', 'high', 'low', 'close'), opening(source, date))
        else:
            prices = afternoon(source, date) if window == 'afternoon' else daily(source, date)
    except (KeyError, ValueError) as exc:
        return {**result, 'status': 'unverified',
                'reason': str(exc) if isinstance(exc, ValueError) else '行情标的待核对。'}
    kind = case['kind']
    if kind in ('support', 'resistance'):
        value = prices['low' if kind == 'support' else 'high']
        label = '最低' if kind == 'support' else '最高'
        crossed = value < case['level'] if kind == 'support' else value > case['level']
        action = '跌破' if kind == 'support' else '越过'
        return {**result, 'actual': f'{label} {value:.2f}，{"曾" if crossed else "未"}{action} {case["level"]}',
                'reason': '作者列出的是观察点位。'}
    if kind == 'path_recovery':
        gap = (prices['open']/prior['close'] - 1) * 100
        recovery = (prices['close']/prices['open'] - 1) * 100
        hit = sign(gap) == 'down' and sign(recovery) == 'up'
        actual = f'{describe_change(gap, "open")}，收盘较开盘 {recovery:+.2f}%'
        value = prices['close']
    elif kind == 'direction':
        closing = prices['open'] if window == 'open' else prices['close']
        reference = prices['reference'] if window == 'afternoon' else prior['close']
        change = (closing/reference - 1) * 100
        hit = sign(change) == case['expected']
        actual = describe_change(change, window)
        value = closing
    else:
        if kind in {'touch_above', 'hold_ceiling'}:
            value, label = prices['high'], '最高'
            hit = value >= case['level'] if kind == 'touch_above' else value <= case['level']
        elif kind in {'touch_below', 'hold_floor'}:
            value, label = prices['low'], '最低'
            hit = value <= case['level'] if kind == 'touch_below' else value >= case['level']
        else:
            value, label = prices['close'], '收在'
            hit = case['band'][0] <= value <= case['band'][1]
        actual = f'{"开盘" if window == "open" else label} {value:.2f} 点'
    scenario = case.get('scenario')
    return {**result, 'status': 'context' if scenario else 'hit' if hit else 'miss',
            'actual': actual, 'value': value,
            'reason': condition['text'] if scenario and condition else result['reason'],
            'sources': [source['sources']['sina'], source['sources']['tencent']] +
            ([source['sources']['intraday']] if window in ('open', 'afternoon') else [])}
