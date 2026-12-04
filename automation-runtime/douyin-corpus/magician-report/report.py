"""Build the Ma Zong forecast review from frozen statements and real quotations."""
import argparse
from collections import Counter
import concurrent.futures
import datetime as dt
from html import escape
import json
from pathlib import Path
import re

from judgments import PROFILE, SCHEDULE, STATUS, collect, evaluate, load_records, read_json, stamp, atomic_json
from market import NAMES, TZ, download


HERE = Path(__file__).resolve().parent
TITLE = '交易魔法师 · 判断复盘'


def esc(text):
    return escape(str(text), quote=True)


def day_label(value):
    return stamp(value).strftime('%m-%d %H:%M')


def summarize(rows):
    counts = Counter()
    seen = set()
    for row in sorted(rows, key=lambda x: x['source']['published_at']):
        if row['status'] not in {'hit', 'miss'}:
            continue
        key = (row['date'], row['symbol'], row['window'], row['kind'], row.get('expected'),
               row.get('level'), tuple(row.get('band', ())))
        if key in seen:
            continue
        seen.add(key)
        counts[(row['scope'], row['status'])] += 1
    return {
        mode: {'hit': counts[mode, 'hit'], 'miss': counts[mode, 'miss']}
        for mode in ('live', 'replay')
    }


def result_card(row):
    source = row['source']
    label = STATUS[row['status']]
    actual = row['actual'] or {'pending':'等该时段结束', 'conditional':'查看触发条件',
              'unverified':'核验后更新', 'late':'发布后观点', 'context':'作者观察'}[row['status']]
    details = ('<p>'+esc(row['reason'])+'</p>') if row.get('reason') else ''
    if row.get('sources'):
        details += '<p class="sources">' + ' · '.join(
            f'<a href="{esc(url)}">{(("新浪行情","腾讯行情","新浪 5 分钟")[i])}</a>'
            for i, url in enumerate(row['sources'])
        ) + '</p>'
    instrument = ' · '+esc(NAMES[row['symbol']]) if row.get('symbol') else ''
    classification = {'live':'同步验证', 'replay':'历史回放'}.get(row.get('scope'), '')
    visible_classification = f'<span>{classification}</span>' if row['status'] in ('hit', 'miss') else ''
    market_side = '' if row['kind'] == 'watch' else (
        f'<div class="arrow" aria-hidden="true">→</div><div><span>市场结果</span><p>{esc(actual)}</p></div>'
    )
    comparison_class = 'comparison' if market_side else 'comparison observation'
    return f'''<article id="{esc(row["id"])}" class="call {row["status"]}" data-result="{row["status"]}">
<div class="call-meta"><time datetime="{source["published_at"]}">{day_label(source["published_at"])}</time>
<span>{esc(source["slot"])}{instrument}</span>{visible_classification}<span class="tag {row["status"]}"><i></i>{label}</span></div>
<div class="{comparison_class}"><div><span>他的判断</span><h3>{esc(row["statement"])}</h3></div>{market_side}</div>
<details><summary>依据与行情</summary>{details}<p>{esc(classification)} · 目标 {esc(row.get("date", "待定"))}</p>
<a href="{source["url"]}">抖音原作品 ↗</a></details></article>'''


def rail(mode, counts):
    total = counts['hit'] + counts['miss']
    label = '同步验证' if mode == 'live' else '历史回放'
    if not total:
        return f'<div class="rail"><span>{label}</span><b>待首批结算</b></div>'
    width = counts['hit']/total * 100
    return f'''<div class="rail"><span>{label}</span><b>{counts["hit"]} / {total} 兑现</b>
<div class="track" role="img" aria-label="兑现 {counts["hit"]} 条，偏离 {counts["miss"]} 条">
<span style="width:{width:.2f}%"></span></div></div>'''


def highlights(rows):
    cards = []
    for status, label in (('hit', '最近一次兑现'), ('miss', '最近一次偏离')):
        row = next((r for r in rows if r['status'] == status), None)
        if row:
            cards.append(f'''<a class="spotlight {status}" href="#{esc(row["id"])}">
<span>{label} · {row["date"][5:]}</span><strong>{esc(row["statement"])}</strong>
<b>{esc(row["actual"])}</b></a>''')
    return '<div class="spotlights">' + ''.join(cards) + '</div>' if cards else ''


def recent_work(work):
    status = '已转录' if work['points'] else '待转录'
    points = ''.join(f'<li>{esc(p)}</li>' for p in work['points'][:2])
    detail = f'<ul>{points}</ul>' if points else ''
    return f'''<article class="entry"><time datetime="{work["published_at"]}">{day_label(work["published_at"])}</time>
<div><a href="{work["url"]}">{esc(work["title"])} ↗</a>{detail}</div><span>{status}</span></article>'''


def link_portal(file):
    raw = file.read_bytes().decode('utf-8')
    html = raw.replace('\r\n', '\n')
    if 'href="magician-review/index.html"' in html:
        if raw != html:
            file.write_text(html, encoding='utf-8', newline='\n')
        return
    link = '<a class="button" href="magician-review/index.html">判断复盘 ↗</a>'
    pattern = r'<a\b[^>]*href="accounts/ma-zong/index[.]html"[^>]*>.*?</a>'
    updated, count = re.subn(pattern, lambda m: m.group(0) + ' ' + link, html, flags=re.S)
    if count != 1:
        raise ValueError('抖音研究入口中未唯一定位马总账号')
    file.write_text(updated, encoding='utf-8', newline='\n')


def render(data):
    current = data['works'][0] if data['works'] else None
    recent = data['schedule_samples']
    schedule = ''.join(f'<div><span>{esc(name)}</span><b>{esc(time)}</b></div>' for time, name in SCHEDULE)
    evidence = ''.join(f'<a href="{w["url"]}"><time>{day_label(w["published_at"])}</time> {esc(w["title"])} ↗</a>' for w in recent)
    features = ''.join(result_card(item) for item in data['judgments'])
    items = ''.join(recent_work(item) for item in data['works'][:12])
    first = f'<a href="{current["url"]}">{esc(current["title"])} ↗</a>' if current else '等待首次同步'
    source_time = day_label(current['published_at']) if current else '—'
    sync_time = day_label(data['scanned_at']) if data['scanned_at'] else '—'
    css = (HERE/'report.css').read_text(encoding='utf-8')
    return f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{TITLE}</title><meta name="description" content="交易魔法师发布的行情判断与真实市场的逐条核验。">
<style>{css}</style></head><body><main class="mag-report">
<header class="mag-hero"><div>
<a class="back" href="../index.html">抖音研究资料</a><h1>{TITLE}</h1>
<div class="hero-links"><a href="{PROFILE}">抖音账号 ↗</a><a href="../accounts/ma-zong/index.html">已同步文稿 ↗</a></div>
</div><div class="hero-card"><span>最新作品 · {source_time}</span>{first}<small>主页已扫至 {sync_time} · 北京时间</small></div></header>
<section class="mag-insights" aria-label="判断兑现情况">
<div class="panel accuracy"><h2>判断兑现情况</h2>{rail('live',data['totals']['live'])}{rail('replay',data['totals']['replay'])}{highlights(data['judgments'])}
<details><summary>计分口径</summary><p>只统计在目标时段前公开、能对应明确指数与时段的判断。观望、条件未触发、口径模糊以及正在等待行情的记录不计分。相同判断只计一次。涨跌方向以 ±0.05% 为平盘区间。同步验证以判断入库的时间为准，历史回放以抖音原文时间为准。</p></details></div>
<div class="panel schedule"><h2>每天更新</h2><div class="mag-clock">{schedule}</div>
<details><summary>实测发布时间</summary><div class="times">{evidence}</div></details></div></section>
<div class="mag-layout"><section class="mag-cases">
<div class="section-head"><h2>判断与行情</h2><div class="filters" role="group" aria-label="筛选判断">
<button type="button" data-filter="all" aria-pressed="true">全部</button><button type="button" data-filter="hit" aria-pressed="false">兑现</button>
<button type="button" data-filter="miss" aria-pressed="false">偏离</button><button type="button" data-filter="pending" aria-pressed="false">待验证</button></div></div>
<p class="empty" data-empty hidden>暂无符合条件的判断</p>{features or '<p class="empty">等待首条可核验判断</p>'}
</section><aside class="mag-updates"><h2>他的更新</h2><div class="panel">{items or '<p>暂无作品</p>'}</div></aside></div>
</main><script>
const buttons = [...document.querySelectorAll(".filters button")];
const cards = [...document.querySelectorAll(".call")];
for (const button of buttons) {{
  button.addEventListener("click", () => {{
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    for (const card of cards) card.hidden = button.dataset.filter !== "all" && card.dataset.result !== button.dataset.filter;
    document.querySelector("[data-empty]").hidden = cards.length === 0 || cards.some(card => !card.hidden);
  }});
}}
for (const link of document.querySelectorAll(".spotlight")) {{
  link.addEventListener("click", () => document.querySelector('[data-filter="all"]').click());
}}
</script></body></html>'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--account', type=Path, required=True)
    parser.add_argument('--intake', type=Path, required=True)
    parser.add_argument('--judgments', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--portal', type=Path)
    args = parser.parse_args()
    now = dt.datetime.now(TZ)
    account, intake = read_json(args.account), read_json(args.intake)
    works = collect(account, intake)
    records = load_records(args.judgments, works)
    symbols = {case['symbol'] for case, _, _ in records if case['kind'] != 'watch'}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        bundle = dict(zip(symbols, pool.map(download, symbols)))
    rows = [evaluate(case, work, time, bundle, now) for case, work, time in records]
    rows.sort(key=lambda row: (row['source']['published_at'], row['id']), reverse=True)
    latest = [dict((k, v) for k, v in work.items() if k != 'transcript') for work in
              sorted(works.values(), key=lambda w: stamp(w['published_at']), reverse=True)[:30]]
    data = {
        'generated_at': now.isoformat(), 'scanned_at': intake.get('scanned_at') or account['sync'].get('scanned_at'),
        'totals': summarize(rows), 'judgments': rows, 'works': latest,
        'schedule_samples': [w for w in latest if w['slot'] in {'夜间', '盘前', '午间', '收盘'}][:9],
    }
    args.output.mkdir(parents=True, exist_ok=True)
    atomic_json(args.output/'report.json', data)
    temporary = args.output/'index.tmp'
    temporary.write_text(render(data), encoding='utf-8', newline='\n')
    temporary.replace(args.output/'index.html')
    if args.portal:
        link_portal(args.portal)
    print(json.dumps({'status': 'built', 'source': latest[0]['published_at'] if latest else None,
                      'judgments': len(rows), 'counts': dict(Counter(row['status'] for row in rows)),
                      'totals': data['totals']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
