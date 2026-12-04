"""Aligned A-share index bars used by the report."""
import concurrent.futures
import datetime as dt
import json
import math
import re
from urllib.request import Request, urlopen


TZ = dt.timezone(dt.timedelta(hours=8))
NAMES = {'sh000001': '上证综指', 'sz399001': '深证成指', 'sz399006': '创业板指', 'sh000688': '科创50'}
FIELDS = ('open', 'high', 'low', 'close')
SINA = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData'
TENCENT = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get'


def get_json(url):
    with urlopen(Request(url, headers={'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0'}), timeout=10) as response:
        return json.load(response)


def stamp(value):
    time = dt.datetime.fromisoformat(re.sub(r'\s+([+-]\d{2}:\d{2})$', r'\1', value.strip()))
    return time.replace(tzinfo=TZ) if time.utcoffset() is None else time.astimezone(TZ)


def bar(values):
    row = {k: float(values[k]) for k in FIELDS}
    if (not all(math.isfinite(x) and x > 0 for x in row.values())
            or not row['low'] <= min(row['open'], row['close']) <= max(row['open'], row['close']) <= row['high']):
        raise ValueError('行情 OHLC 不完整')
    return row


def download(symbol):
    if symbol not in NAMES:
        raise ValueError('缺少明确的市场标的')
    sina_day = f'{SINA}?symbol={symbol}&scale=240&ma=no&datalen=110'
    tencent_day = f'{TENCENT}?param={symbol},day,,,110,qfq'
    sina_five = f'{SINA}?symbol={symbol}&scale=5&ma=no&datalen=1000'
    urls = {'sina': sina_day, 'tencent': tencent_day, 'intraday': sina_five}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        tasks = {name: pool.submit(get_json, url) for name, url in urls.items()}
        data, errors = {}, {}
        for name, task in tasks.items():
            try:
                data[name] = task.result()
            except (OSError, ValueError) as exc:
                errors[name] = type(exc).__name__
    tencent = data.get('tencent', {}).get('data', {}).get(symbol, {})
    first = {r[0]: bar(dict(zip(('open', 'close', 'high', 'low'), r[1:5]))) for r in tencent.get('day', [])}
    second = {r['day'][:10]: bar(r) for r in data.get('sina', []) or []}
    by_day = {}
    for row in data.get('intraday', []) or []:
        time = stamp(row['day'])
        by_day.setdefault(time.date().isoformat(), {})[time.strftime('%H:%M')] = bar(row)
    return {'daily': first, 'confirm': second, 'intraday': by_day, 'sources': urls, 'errors': errors}


def daily(data, date):
    a, b = (data[k].get(date) for k in ('daily', 'confirm'))
    if not a or not b or any(abs(a[k] - b[k]) > 0.05 for k in FIELDS):
        raise ValueError('两路日线尚未核对一致')
    return b


def previous(data, date):
    earlier = [k for k in data['daily'].keys() & data['confirm'].keys() if k < date]
    if not earlier:
        raise ValueError('缺少上一交易日行情')
    return daily(data, max(earlier))


def opening(data, date):
    a = data['daily'].get(date)
    b = data['intraday'].get(date, {}).get('09:35')
    if b is None:
        return daily(data, date)['open']
    if not a or not b or abs(a['open'] - b['open']) > 0.05:
        raise ValueError('两路开盘价尚未核对一致')
    return b['open']


def afternoon(data, date):
    bars = data['intraday'].get(date, {})
    start, end = (stamp(date+' '+time) for time in ('13:00', '15:00'))
    marks = [(start + dt.timedelta(minutes=5 * n)).strftime('%H:%M') for n in range(1, 25)]
    closing = daily(data, date)['close']
    if not {'11:30', *marks} <= bars.keys() or abs(bars[end.strftime('%H:%M')]['close'] - closing) > 0.05:
        raise ValueError('午盘基准或下午分时尚未核验')
    rows = [bars[key] for key in marks]
    return {'open': rows[0]['open'], 'high': max(x['high'] for x in rows),
            'low': min(x['low'] for x in rows), 'close': closing, 'reference': bars['11:30']['close']}
