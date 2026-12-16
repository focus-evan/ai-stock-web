"""Build the Ma Zong forecast review from frozen statements and real quotations."""
import argparse
from collections import Counter
import datetime as dt
from html import escape
import json
from pathlib import Path
import re

from judgments import PROFILE, SCHEDULE, STATUS, collect, evaluate, load_records, read_json, stamp, atomic_json
from market import TZ, update_quotes


HERE = Path(__file__).resolve().parent
TITLE = '交易魔法师 · 板块判断复盘'


def esc(text):
    return escape(str(text), quote=True)


def day_label(value):
    return stamp(value).strftime('%m-%d %H:%M')


def distinct_scored(rows):
    seen = set()
    for row in sorted(rows, key=lambda x: x['source']['published_at']):
        if row['status'] not in {'hit', 'miss'}:
            continue
        key = (row['scope'], row['date'], row['board'], row['window'])
        if key in seen:
            continue
        seen.add(key)
        yield row


def summarize(rows):
    counts = Counter((row['scope'], row['status']) for row in distinct_scored(rows))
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
    spec = row.get('benchmark')
    if spec:
        details += f'<p class="sources"><a href="{esc(spec["url"])}">{esc(spec["provider"])} · {esc(spec["name"])}</a></p>'
    instrument = ' · '+esc(row['board_label'])
    classification = {'live':'同步验证', 'replay':'历史回放'}.get(row.get('scope'), '')
    horizon = {'daily': '全天', 'afternoon': '午后'}.get(row.get('window'), '')
    window_label = f'<span class="case-window">{esc(row["date"][5:])} · {horizon}</span>' if horizon else ''
    forecast_direction = {'up': '看涨', 'down': '看跌'}.get(row.get('expected'), '')
    visible_classification = f'<span>{classification}</span>' if row['status'] in ('hit', 'miss') else ''
    market_side = '' if row['kind'] == 'watch' else (
        f'<div class="arrow" aria-hidden="true">→</div><div><span>板块表现</span><p>{esc(actual)}</p></div>'
    )
    comparison_class = 'comparison' if market_side else 'comparison observation'
    return f'''<article id="{esc(row["id"])}" class="call {row["status"]}" data-result="{row["status"]}">
<div class="call-meta"><time datetime="{source["published_at"]}">{day_label(source["published_at"])}</time>
<span>{esc(source["slot"])}{instrument}</span>{visible_classification}<span class="tag {row["status"]}"><i></i>{label}</span></div>
<div class="{comparison_class}"><div><span>{esc("他的判断 · "+forecast_direction if forecast_direction else "他的关注")}</span><h3>{esc(row["statement"])}</h3></div>{market_side}</div>
<details><summary>依据与行情</summary>{details}<p>{esc(classification)} · 目标 {esc(row.get("date", "待定"))}</p>
<a href="{source["url"]}">抖音原作品 ↗</a></details>{window_label}</article>'''


def rail(mode, counts):
    total = counts['hit'] + counts['miss']
    label = '同步验证' if mode == 'live' else '历史回放'
    if not total:
        return f'<div class="rail"><span>{label}</span><b>待首批结算</b></div>'
    width = counts['hit']/total * 100
    return f'''<div class="rail"><span>{label}</span><b>{counts["hit"]} / {total} 兑现</b>
<div class="track" role="img" aria-label="兑现 {counts["hit"]} 条，偏离 {counts["miss"]} 条">
<span style="width:{width:.2f}%"></span></div></div>'''


def board_highlights(rows):
    cards = []
    settled = sorted(distinct_scored(rows), key=lambda r: (r['date'], r['source']['published_at']), reverse=True)
    latest = {}
    for row in settled:
        latest.setdefault(row['board'], row)
    for key, row in list(latest.items())[:8]:
        label = '看涨' if row['expected'] == 'up' else '看跌'
        status = row['status']
        count = Counter(r['status'] for r in settled if key == r['board'])
        cards.append(f'''<a class="spotlight {status}" href="#{esc(row["id"])}">
<span>{esc(row["board_label"])} · {row["date"][5:]}</span><strong>{label} → {esc(row["actual"])}</strong>
<b>{STATUS[status]} · 历次 {count["hit"]} 对 / {count["miss"]} 偏离</b></a>''')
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
    existing = 'href="magician-review/index.html">'
    if existing in html:
        updated = html.replace(existing+'判断复盘 ↗', existing+'板块判断复盘 ↗')
        if raw != updated:
            file.write_text(updated, encoding='utf-8', newline='\n')
        return
    link = '<a class="button" href="magician-review/index.html">板块判断复盘 ↗</a>'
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
<title>{TITLE}</title><meta name="description" content="逐条验证交易魔法师对行业和题材板块的涨跌判断。">
<style>{css}</style></head><body><main class="mag-report">
<header class="mag-hero"><div>
<a class="back" href="../index.html">抖音研究资料</a><h1>{TITLE}</h1>
<div class="hero-links"><a href="{PROFILE}">抖音账号 ↗</a><a href="../accounts/ma-zong/index.html">已同步文稿 ↗</a></div>
</div><div class="hero-card"><span>最新作品 · {source_time}</span>{first}<small>主页已扫至 {sync_time} · 北京时间</small></div></header>
<section class="mag-insights" aria-label="判断兑现情况">
<div class="panel accuracy"><h2>板块方向兑现</h2>{rail('live',data['totals']['live'])}{rail('replay',data['totals']['replay'])}{board_highlights(data['judgments'])}
<details><summary>核验口径</summary><p>全天比较板块昨收与当日收盘，午后比较板块午盘与当日收盘。以对应板块涨跌幅的正负核验涨跌，持平不算命中。只统计时段开始前公开、板块和方向明确的判断。同一板块同一时段只统计首次明确判断。关注项和前提待核的情景保留在记录中。</p></details></div>
<div class="panel schedule"><h2>计划同步</h2><div class="mag-clock">{schedule}</div>
<details><summary>实测发布时间</summary><div class="times">{evidence}</div></details></div></section>
<div class="mag-layout"><section class="mag-cases">
<div class="section-head"><h2>逐条板块判断</h2><div class="filters" role="group" aria-label="筛选判断">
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
    const filter = button.dataset.filter;
    for (const card of cards) card.hidden = filter !== "all" && card.dataset.result !== filter &&
      !(filter === "pending" && card.dataset.result === "unverified");
    document.querySelector("[data-empty]").hidden = cards.length === 0 || cards.some(card => !card.hidden);
  }});
}}
for (const link of document.querySelectorAll(".spotlight")) {{
  link.addEventListener("click", () => document.querySelector('[data-filter="all"]').click());
}}
</script></body></html>'''


def save_report(path, data):
    """Keep the last build time when neither a scan nor a result changed."""
    if path.exists():
        previous = read_json(path)
        if previous == {**data, 'generated_at': previous['generated_at']}:
            return previous
    atomic_json(path, data)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--account', type=Path, required=True)
    parser.add_argument('--intake', type=Path, required=True)
    parser.add_argument('--judgments', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--portal', type=Path)
    parser.add_argument('--market-cache', type=Path)
    args = parser.parse_args()
    now = dt.datetime.now(TZ)
    account, intake = read_json(args.account), read_json(args.intake)
    works = collect(account, intake)
    records = load_records(args.judgments, works)
    market_cache = args.market_cache or args.intake.with_name('sector-quotes.json')
    quotes = read_json(market_cache) if market_cache.exists() else {}
    update_quotes(quotes, records, now)
    atomic_json(market_cache, quotes)
    rows = [evaluate(case, work, time, quotes, now) for case, work, time in records]
    rows.sort(key=lambda row: (row['kind'] == 'direction', row['source']['published_at'], row['id']), reverse=True)
    latest = [dict((k, v) for k, v in work.items() if k != 'transcript') for work in
              sorted(works.values(), key=lambda w: stamp(w['published_at']), reverse=True)[:30]]
    data = {
        'method': 'board-direction-v1',
        'generated_at': now.isoformat(), 'scanned_at': intake.get('scanned_at') or account['sync'].get('scanned_at'),
        'totals': summarize(rows), 'judgments': rows, 'works': latest,
        'schedule_samples': [w for w in latest if w['slot'] in {'夜间', '盘前', '午间', '收盘'}][:9],
    }
    args.output.mkdir(parents=True, exist_ok=True)
    data = save_report(args.output/'report.json', data)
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
