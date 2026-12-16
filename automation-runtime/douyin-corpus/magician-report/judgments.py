"""Evaluate timestamped directional claims on the board and interval named in the source."""
import datetime as dt
import hashlib
import json
from pathlib import Path
import re

from market import BOARDS, benchmark, move_for, stamp


PROFILE = 'https://www.douyin.com/user/MS4wLjABAAAAnB-ki-s2qMUvIDbEQ9FqCn5_81kZL43qWKvUTVkQ9CQ'
SCHEDULE = [
    ('08:55', '盘前'), ('09:05', '盘前补扫'), ('10:05', '早盘补扫'),
    ('11:00', '账号同步'), ('12:05', '午间'), ('12:55', '午间补扫'),
    ('15:35', '收盘'), ('23:05', '夜间'), ('23:40', '夜间补扫'),
]
WINDOWS = {'daily': ('09:30', '15:00'), 'afternoon': ('13:00', '15:00')}
STATUS = {
    'hit': '兑现', 'miss': '偏离', 'pending': '待验证', 'unverified': '行情待核',
    'conditional': '条件观察', 'late': '时段已开始', 'context': '关注线索',
}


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
    if record['kind'] not in {'direction', 'watch'} or not record['statement'].strip():
        raise ValueError('只接收板块方向和板块关注')
    key = record.get('board')
    if key and key not in BOARDS:
        raise ValueError('需要与原话匹配的板块行情口径')
    normalized = dict(record)
    if record['kind'] == 'direction':
        if key not in BOARDS or record['window'] not in WINDOWS or record['expected'] not in {'up', 'down'}:
            raise ValueError('方向判断需要明确板块、时段及涨跌')
        dt.date.fromisoformat(record['date'])
        code = benchmark(key)['code']
        if record.get('benchmark_code', code) != code:
            raise ValueError('不可更换已冻结的板块行情口径')
        normalized['benchmark_code'] = code
    elif not key and not record.get('topic', '').strip():
        raise ValueError('关注线索缺少板块名称')
    anchor = compact(record['anchor'])
    if not 5 <= len(anchor) <= 42 or anchor not in work['transcript']:
        raise ValueError(f'{record["id"]} 无法在转录中定位证据')
    return {**normalized, 'anchor': anchor}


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


def evaluate(case, work, recorded_at, quotes, now):
    key = case.get('board')
    spec = benchmark(key) if key else None
    result = {
        **case, 'source': {k: work[k] for k in ('id', 'title', 'published_at', 'slot', 'url')},
        'benchmark': spec, 'board_label': spec['label'] if spec else case.get('topic', ''),
        'recorded_at': recorded_at, 'status': 'context', 'actual': '', 'reason': case.get('reason', ''),
    }
    if case['kind'] == 'watch':
        return result
    window, date = case['window'], case['date']
    start, end = [stamp(date+' '+t) for t in WINDOWS[window]]
    result['scope'] = 'live' if stamp(recorded_at) < start else 'replay'
    if stamp(work['published_at']) >= start:
        return {**result, 'status': 'late', 'reason': '原话发布时间已进入所指时段。'}
    if case.get('condition'):
        return {**result, 'status': 'conditional', 'reason': case['condition']}
    if now < end:
        return {**result, 'status': 'pending'}
    try:
        change = round(move_for(quotes, key, date, window), 2)
    except ValueError as exc:
        return {**result, 'status': 'unverified', 'reason': str(exc)}
    direction = 'up' if change > 0 else 'down' if change < 0 else 'flat'
    labels = {'up': '上涨', 'down': '下跌', 'flat': '持平'}
    label = ('午后' if window == 'afternoon' else '当日') + labels[direction]
    return {**result, 'status': 'hit' if direction == case['expected'] else 'miss',
            'actual': f'{label} {change:+.2f}%', 'change_pct': change, 'actual_direction': direction}
