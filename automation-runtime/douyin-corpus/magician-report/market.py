"""Named board returns, with verified session cutoffs and reusable quote snapshots."""
import concurrent.futures
import datetime as dt
import json
import math
from pathlib import Path
import re
from urllib.parse import urlencode
from urllib.request import Request, urlopen


TZ = dt.timezone(dt.timedelta(hours=8))
QUOTES = 'https://push2.eastmoney.com/api/qt/ulist.np/get'
HISTORY = 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
SESSION = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=sh000001&scale=5&ma=no&datalen=12'
BOARDS = {
    'robotics': ('90.BK1090', '机器人概念', '机器人'),
    'humanoid': ('90.BK1184', '人形机器人', '人形机器人'),
    'optical': ('90.BK1136', '光通信模块', '光模块'),
    'cpo': ('90.BK1128', 'CPO概念', 'CPO'),
    'pcb': ('90.BK0877', 'PCB', 'PCB'),
    'semiconductor': ('90.BK1036', '半导体', '半导体'),
    'semi-equipment': ('90.BK1326', '半导体设备', '半导体设备'),
    'semi-materials-equipment': ('2.931743', '半导体材料设备', '半导体设备和材料'),
    'ascend': ('90.BK0995', '华为昇腾', '华为昇腾'),
    'chemicals': ('1.000813', '细分化工', '化工'),
    'quantum': ('90.BK0710', '量子科技', '量子科技'),
    'cybersecurity': ('90.BK0655', '网络安全', '网络安全'),
}


def stamp(value):
    time = dt.datetime.fromisoformat(re.sub(r'\s+([+-]\d{2}:\d{2})$', r'\1', value.strip()))
    return time.replace(tzinfo=TZ) if time.utcoffset() is None else time.astimezone(TZ)


def get_json(url):
    headers = {'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0',
               'Referer': 'https://quote.eastmoney.com/'}
    with urlopen(Request(url, headers=headers), timeout=8) as response:
        return json.load(response)


def benchmark(board):
    code, name, label = BOARDS[board]
    kind = 'bk' if code.startswith('90.') else 'zz'
    return {'code': code, 'name': name, 'label': label, 'provider': '东方财富',
            'url': f'https://quote.eastmoney.com/{kind}/{code}.html'}


def phase(now):
    if dt.time(11, 30) <= now.time() < dt.time(13):
        return 'midday', '11:30'
    if now.time() >= dt.time(15):
        return 'close', '15:00'
    return None, None


def return_pct(price, reference):
    price, reference = float(price), float(reference)
    if not all(math.isfinite(x) and x > 0 for x in (price, reference)):
        raise ValueError('板块行情缺少有效价格')
    return round((price/reference - 1) * 100, 8)


def match_quote(row, spec, today, final_bar):
    if f'{row["f13"]}.{row["f12"]}' != spec['code'] or row['f14'] != spec['name']:
        raise ValueError('板块名称与代码不一致')
    observed = dt.datetime.fromtimestamp(float(row['f124']), TZ)
    if observed.date().isoformat() != today or observed.strftime('%H:%M') < final_bar:
        raise ValueError('板块行情与所需日期或时段不一致')
    move = return_pct(row['f2'], row['f18'])
    if not math.isfinite(float(row['f3'])) or abs(float(row['f3']) - move) > 0.03:
        raise ValueError('板块涨跌幅与昨收不一致')
    return {'price': float(row['f2']), 'pct': float(row['f3']), 'observed_at': observed.isoformat()}


def capture(book, now):
    stage, final_bar = phase(now)
    if not stage or now.weekday() >= 5:
        return {}
    today = now.date().isoformat()
    args = {'secids': ','.join(v[0] for v in BOARDS.values()), 'fltt': 2, 'invt': 2,
            'fields': 'f2,f3,f12,f13,f14,f18,f124'}
    try:
        sessions = get_json(SESSION)
        if not any(r['day'].startswith(today+' '+final_bar) for r in sessions or []):
            return {}
        response = get_json(QUOTES+'?'+urlencode(args))
        raw = (response.get('data') or {}).get('diff') or []
    except (OSError, ValueError):
        return {}
    observed = {f'{r["f13"]}.{r["f12"]}': r for r in raw}
    slot = book.setdefault(today, {}).setdefault(stage, {})
    for board in BOARDS:
        spec = benchmark(board)
        try:
            slot[board] = match_quote(observed[spec['code']], spec, today, final_bar)
        except (KeyError, ValueError, TypeError):
            continue
    return {'date': today, 'phase': stage, 'boards': len(slot)}


def history(board, dates, now):
    spec = benchmark(board)
    if not dates:
        return {}
    params = {'secid': spec['code'], 'klt': 101, 'fqt': 0, 'lmt': 120, 'beg': 0, 'end': '20500101',
              'fields1': 'f1,f2,f3,f4,f5,f6', 'fields2': 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'}
    try:
        payload = (get_json(HISTORY+'?'+urlencode(params)).get('data') or {})
        if payload.get('name') != spec['name'] or payload.get('code') != spec['code'].split('.')[-1]:
            return {}
        rows = (line.split(',') for line in payload.get('klines', []))
        target = {}
        for row in rows:
            day = row[0]
            if day not in dates or stamp(day+' 15:00') > now:
                continue
            price, move = float(row[2]), float(row[8])
            if math.isfinite(move) and math.isfinite(price) and price > 0:
                target[day] = {'pct': move, 'price': price, 'observed_at': day+'T15:00:00+08:00'}
        return target
    except (OSError, ValueError, TypeError, IndexError):
        return {}


def update_quotes(book, cases, now):
    updated = capture(book, now)
    requests = {}
    for case, _, _ in cases:
        if case['kind'] != 'direction' or case['window'] != 'daily':
            continue
        day, key = case['date'], case['board']
        if day < now.date().isoformat() and key not in book.get(day, {}).get('close', {}):
            requests.setdefault(key, set()).add(day)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        tasks = {key: pool.submit(history, key, days, now) for key, days in requests.items()}
        for key, task in tasks.items():
            for day, row in task.result().items():
                book.setdefault(day, {}).setdefault('close', {})[key] = row
    return updated


def move_for(book, board, date, window):
    quotes = book.get(date, {})
    end = quotes.get('close', {}).get(board)
    if not end:
        raise ValueError('该板块的收盘行情待核验。')
    if window == 'daily':
        return end['pct']
    start = quotes.get('midday', {}).get(board)
    if not start:
        raise ValueError('该板块的午盘基准待核验。')
    return return_pct(end['price'], start['price'])
