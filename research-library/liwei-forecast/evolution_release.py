"""Publish a rule revision only after its frozen comparison qualifies."""
import html
import json
import re
import subprocess
from urllib.error import HTTPError

from evolution import V1, assess_state, day_records, load_active, open_trial
from ledger import immutable, read, sha, write
from market import SYMBOLS, download
from publish import EVOLUTION_PREFIX, HERE, PUBLIC, REPO, checked_revision, publish


STANDBY = 'http://114.55.219.63:8443/research-library/'
LABELS = {'up': '收涨', 'down': '收跌', 'flat': '平收', 'abstain': '观望'}
CONFIG_PREFIX = 'research-library/liwei-forecast/models/'


def configuration(champion):
    version = champion['id']
    if not re.fullmatch(r'liwei-v2-[0-9a-f]{12}', version):
        raise ValueError('模型版本号无效')
    config = {k: champion[k] for k in (
        'id', 'title', 'hypothesis', 'rules', 'baseline_id', 'baseline_contract_sha256',
        'baseline_rubric_sha256', 'engine_sha256', 'source_cutoff', 'evidence', 'policy',
        'registered_at', 'first_target',
    )}
    return CONFIG_PREFIX+version+'.json', config


def export_configuration(state, calendar, now):
    trial = open_trial(state)
    proof = assess_state(state, trial, calendar, now)
    if not proof or proof['status'] != 'qualified':
        return {'status': 'not_qualified'}
    relative, config = configuration(trial)
    path = REPO/relative
    if path.exists():
        if read(path) != config:
            raise ValueError('已导出的模型规则与验证通过的版本不一致')
    else:
        immutable(path, config)
    return {'status': 'configuration_ready', 'git_path': relative, 'model': trial['id']}


def verify_configuration(champion, revision):
    path, config = configuration(champion)
    result = subprocess.run(['git', '-C', str(REPO), 'show', revision+':'+path],
                            capture_output=True, check=False, timeout=20)
    if result.returncode or json.loads(result.stdout) != config:
        raise ValueError('发版必须使用已提交、推送且与通过验证的候选一致的模型规则')


def public_identity(origin):
    try:
        data, _ = download(origin+EVOLUTION_PREFIX+'forecast-latest.json')
    except HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    return data['content_sha256']


def build_data(state, champion, proof, revision, generated_at):
    version = champion['id']
    forecasts = []
    outcomes = day_records(state, 'outcomes')
    for day, pair in day_records(state, 'pairs').items():
        if version not in pair['variants']:
            continue
        result = outcomes.get(day)
        forecasts.append({
            'date': day, 'base_date': pair['base_date'], 'frozen_at': pair['frozen_at'],
            'predictions': pair['variants'][version],
            'actuals': result['actuals'] if result and result['pair_sha256'] == sha(pair) else None,
            'frozen_pair_sha256': sha(pair),
        })
    stable = {
        'version': version, 'revision': revision, 'title': champion['title'],
        'hypothesis': champion['hypothesis'], 'sources': champion['evidence'],
        'qualification': proof, 'rules': champion['rules'], 'forecasts': forecasts,
    }
    return {
        **stable, 'content_sha256': sha(stable),
        'generated_at': generated_at.isoformat(),
        'latest_input_date': forecasts[-1]['base_date'] if forecasts else None,
    }


def render(data):
    proof = data['qualification']
    rows = []
    for row in reversed(data['forecasts']):
        selections = ' / '.join(LABELS[row['predictions'][s]['direction']] for s in SYMBOLS)
        result = ' / '.join(LABELS[row['actuals'][s]['actual']] for s in SYMBOLS) if row['actuals'] else '待核验'
        rows.append(f'<tr><td>{row["date"]}</td><td>{selections}</td><td>{result}</td><td>{html.escape(row["frozen_at"])}</td></tr>')
    evidence = ''.join(
        f'<li><a href="https://www.douyin.com/video/{source["id"]}">{html.escape(source["title"])}</a></li>'
        for source in data['sources']
    )
    return f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>立伟模型新版｜沪深预判</title>
<style>main{{max-width:960px;margin:2rem auto;padding:1rem}} h1,h2{{line-height:1.35}} table{{width:100%;border-collapse:collapse}}th,td{{padding:.55rem;text-align:left;border-bottom:1px solid #b9c4d3}}caption{{text-align:left}}small{{overflow-wrap:anywhere}}</style>
</head><body><main>
<h1>立伟模型新版</h1>
<p>{html.escape(data["title"])}</p>
<p>验证期 {proof["window"][0]} 至 {proof["window"][-1]}，共 {proof["paired_sessions"]} 个可比较交易日。
旧版沪深方向同时判对 {proof["baseline_correct"]} 天，新版判对 {proof["candidate_correct"]} 天。
旧版及新版各自给出沪深双指数方向的天数分别为 {proof["baseline_called"]} 天和 {proof["candidate_called"]} 天。</p>
<p><a href="validation/{data["version"]}.json">查看逐日对照证据</a> ·
<a href="../liwei-personal-model/index.html">查看初版预判</a></p>
<h2>规则依据</h2><p>{html.escape(data["hypothesis"])}</p><ul>{evidence}</ul>
<h2>每日预判</h2>
<table><caption>沪深收盘方向</caption><thead><tr><th>交易日</th><th>预判（上证 / 深成指）</th><th>实际</th><th>冻结时间</th></tr></thead>
<tbody>{"".join(rows)}</tbody></table>
<p><small>模型 {html.escape(data["version"])} · 发布提交 {html.escape(data["revision"])}</small></p>
</main></body></html>'''


def promote_or_refresh(state, policy, calendar, now, branch):
    trial = open_trial(state)
    comparison = assess_state(state, trial, calendar, now)
    active = load_active(state, policy)
    promoted = bool(comparison and comparison['status'] == 'qualified')
    champion = trial if promoted else active
    if champion['id'] == V1:
        return {'status': 'kept_v1', 'comparison': comparison}
    proof_path = state/'qualified'/f'{champion["id"]}.json'
    if promoted:
        immutable(proof_path, comparison)
    else:
        comparison = read(proof_path)
    if comparison['status'] != 'qualified':
        raise ValueError('候选规则尚未通过固定交易日对照')

    revision = checked_revision(branch)
    verify_configuration(champion, revision)
    data = build_data(state, champion, comparison, revision, now)
    fingerprint = data['content_sha256']
    release = None
    if public_identity(PUBLIC) != fingerprint:
        output = state/'public'/'liwei-evolved-model'
        write(output/'forecast-latest.json', data)
        immutable(output/'validation'/f'{champion["id"]}.json', comparison)
        (output/'index.html').write_text(render(data), encoding='utf-8')
        release = publish(state, output, branch, evolution=True)
    if public_identity(PUBLIC) != fingerprint:
        raise ValueError('主站未返回已经发布的模型')
    if promoted:
        write(state/'active.json', champion)
        immutable(state/'closed'/f'{champion["id"]}.json', comparison)
    standby_verified = public_identity(STANDBY) == fingerprint
    result = {
        'status': 'published' if release else 'verified',
        'promoted': promoted, 'active': champion['id'], 'revision': revision,
        'public_url': PUBLIC+EVOLUTION_PREFIX+'index.html', 'standby_verified': standby_verified,
        'release': release,
    }
    write(state/'evolution-publication.json', result)
    return result
