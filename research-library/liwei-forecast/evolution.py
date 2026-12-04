"""Prospective rule revisions using the live Liwei forecast as a frozen control."""
import argparse
from contextlib import contextmanager
import datetime as dt
import hashlib
import json
import math
import os
from pathlib import Path

from evolution_rules import apply_rules, corpus_records, prepare_revision
from ledger import Calendar, direction, immutable, read, receipt_eligible, sha, timestamp, write
from market import TZ, checked_quote, download, features, fetch_bundle


HERE = Path(__file__).resolve().parent
LIBRARY = 'http://121.196.147.222:3667/research-library/content/'
FORECAST = LIBRARY + 'skill-list/liwei-personal-model/'
CORPUS = LIBRARY + 'douyin/accounts/liwei/account_data.json'
V1 = 'liwei-next-session-v1'


@contextmanager
def state_lock(state):
    """Serialize writers while permitting retries after a process exits."""
    state.mkdir(parents=True, exist_ok=True)
    with (state/'evolution.lock').open('a+b') as lock:
        lock.seek(0)
        if os.name == 'nt':
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def deadline(target, contract):
    return dt.datetime.combine(dt.date.fromisoformat(target), dt.time.fromisoformat(contract['publication_deadline']), TZ)


def upcoming(calendar, contract, now):
    target = calendar.next(calendar.last_completed(now))
    return target if now < deadline(target, contract) else calendar.next(target)


def engine_hash():
    names = ('evolution.py', 'evolution_rules.py', 'ledger.py', 'market.py')
    return sha({name: hashlib.sha256((HERE/name).read_text(encoding='utf-8').encode()).hexdigest() for name in names})


def case_for(predicted, actual):
    if predicted == actual:
        return 'correct'
    if predicted == 'abstain':
        return 'missed_flat' if actual == 'flat' else 'missed_direction'
    if actual == 'flat':
        return 'overstated_move'
    if predicted == 'flat':
        return 'understated_move'
    return 'wrong_direction'


def diagnose(predictions, actuals):
    cases = {}
    for symbol, pick in predictions.items():
        actual = actuals[symbol]
        low, high = [(actual['ohlc'][key] / actual['base_close'] - 1) * 100 for key in ('low', 'high')]
        cases[symbol] = {
            'kind': case_for(pick['direction'], actual['actual']),
            'predicted': pick['direction'], 'actual': actual['actual'],
            'change_pct': actual['change_pct'], 'intraday_change_pct': [low, high],
            'rules': pick.get('rule_ids', []), 'changes': pick.get('changes', []),
            'reason': pick['reason'], 'invalidation': pick.get('invalidation', ''),
        }
    return cases


def production_reviews(live, now, calendar):
    completed = calendar.last_completed(now)
    reports = {}
    for row in live['history']:
        forecast, outcome = row['forecast'], row.get('evaluation')
        day = forecast['target_date']
        if day > completed:
            continue
        if not outcome or outcome['forecast_sha256'] != sha(forecast):
            reports[day] = {'status': 'awaiting_verified_market'}
            continue
        if not receipt_eligible(forecast, row.get('publication')):
            reports[day] = {'status': 'late_or_unverified_publication'}
            continue
        reports[day] = {'status': 'reviewed', 'indices': diagnose(forecast['predictions'], outcome['indices'])}
    for day in calendar.sessions(live['contract']['first_target_date'], completed):
        reports.setdefault(day, {'status': 'missing_forecast'})
    return reports


def load_active(state, policy):
    path = state/'active.json'
    return read(path) if path.exists() else {'id': V1, 'rules': [], 'source_cutoff': policy['transcript_cutoff']}


def open_trial(state):
    trials = [
        read(path) for path in (state/'trials').glob('*.json')
        if not (state/'closed'/path.name).exists()
    ]
    if len(trials) > 1:
        raise ValueError('发现多个正在验证的候选')
    return trials[0] if trials else None


def register(state, draft, policy, contract, rubric, calendar, now):
    if open_trial(state):
        raise ValueError('当前候选仍在固定验证窗口')
    evidence = read(state/'research.json')
    previous = load_active(state, policy)
    old_trials = [read(path) for path in (state/'trials').glob('*.json')]
    cutoff = max(timestamp(r['source_cutoff']) for r in [previous, *old_trials])
    if timestamp(evidence['observed_at']) > now:
        raise ValueError('复盘资料的采集时间晚于候选登记时间')
    revision = prepare_revision(draft, evidence['sources'], evidence['days'], previous['rules'], cutoff)
    trial = {
        **revision, 'registered_at': now.isoformat(),
        'source_cutoff': max(x['published_at'] for x in revision['evidence']),
        'first_target': upcoming(calendar, contract, now), 'baseline_id': previous['id'],
        'baseline_contract_sha256': sha(contract), 'baseline_rubric_sha256': sha(rubric),
        'engine_sha256': engine_hash(), 'policy': policy,
    }
    trial['id'] = 'liwei-v2-' + sha(trial)[:12]
    immutable(state/'trials'/f'{trial["id"]}.json', trial)
    return trial


def verify_inputs(forecast, context, contract, rubric, calendar, now):
    target, base = forecast['target_date'], forecast['base_date']
    created_at = timestamp(forecast['created_at'])
    if not created_at <= now < deadline(target, contract) or calendar.next(base) != target:
        raise ValueError('未在预测截止前取得下一交易日的真实对照')
    if created_at.date().isoformat() != base or created_at.time() < dt.time.fromisoformat(contract['freeze_after']):
        raise ValueError('对照未使用规定时点的完整收盘数据')
    if forecast['contract_sha256'] != sha(contract) or forecast['rubric_sha256'] != sha(rubric):
        raise ValueError('对照的评分口径或规则已变化')
    market = context['market']
    if (sha(context) != forecast['context_sha256'] or context['target_date'] != target
            or context['completed_date'] != base or market['completed_date'] != base
            or context.get('errors') or market.get('errors')
            or timestamp(context['prepared_at']) > created_at or timestamp(market['retrieved_at']) > created_at):
        raise ValueError('对照的冻结数据不完整或哈希不符')
    for symbol in contract['symbols']:
        bars = market['indices'][symbol]
        if any(b['date'] > base for src in ('primary', 'secondary') for b in bars[src]['rows']):
            raise ValueError('对照输入混入目标日行情')
        if context['features'][symbol] != features(market, symbol):
            raise ValueError('对照特征和冻结行情不一致')


def capture(state, live, active, trial, contract, rubric, calendar):
    now = dt.datetime.now(TZ)
    target = upcoming(calendar, contract, now)
    path = state/'pairs'/f'{target}.json'
    if path.exists():
        return {'status': 'already_frozen', 'target': target}
    if not trial and active['id'] == V1:
        return {'status': 'no_candidate', 'target': target}
    row = next((r for r in live['history'] if r['forecast']['target_date'] == target), None)
    if row is None:
        return {'status': 'awaiting_v1_forecast', 'target': target}
    forecast = row['forecast']
    public, public_file_sha = download(FORECAST+f'daily/{target}/forecast.json')
    context, _ = download(FORECAST+f'daily/{target}/inputs.json')
    now = dt.datetime.now(TZ)
    if sha(public) != sha(forecast):
        raise ValueError('线上逐日记录与预判总账不一致')
    verify_inputs(forecast, context, contract, rubric, calendar, now)
    if active['id'] != V1 and active['engine_sha256'] != engine_hash():
        raise ValueError('当前模型的规则执行程序发生变化')
    variants = {active['id']: apply_rules(forecast['predictions'], context['features'], active['rules'])}
    if trial and trial['first_target'] <= target:
        if (trial['baseline_id'] != active['id'] or trial['engine_sha256'] != engine_hash()
                or trial['baseline_contract_sha256'] != forecast['contract_sha256']
                or trial['baseline_rubric_sha256'] != forecast['rubric_sha256']):
            raise ValueError('候选冻结后规则执行程序或对照版本发生变化')
        variants[trial['id']] = apply_rules(forecast['predictions'], context['features'], trial['rules'])
    pair = {
        'target_date': target, 'base_date': forecast['base_date'], 'frozen_at': now.isoformat(),
        'baseline_id': active['id'], 'variants': variants, 'context_sha256': sha(context),
        'public_v1': {'forecast_sha256': sha(forecast), 'file_sha256': public_file_sha, 'observed_at': now.isoformat()},
        'base_closes': {s: context['features'][s]['close'] for s in contract['symbols']},
        'contract_sha256': forecast['contract_sha256'],
    }
    immutable(state/'pair-inputs'/f'{target}.json', context)
    if dt.datetime.now(TZ) >= deadline(target, contract):
        raise ValueError('冻结完成时已超过次日评分截止时间')
    immutable(path, pair)
    return {'status': 'frozen', 'target': target, 'versions': list(variants)}


def actuals_for(pair, bundle, contract):
    target, base = pair['target_date'], pair['base_date']
    actuals = {}
    for symbol in contract['symbols']:
        before = checked_quote(bundle, symbol, base)['close']
        if abs(before - pair['base_closes'][symbol]) > 0.05:
            raise ValueError(f'{symbol} 事前记录与复盘的基准收盘冲突')
        ohlc = checked_quote(bundle, symbol, target)
        close = ohlc['close']
        change = (close / before - 1) * 100
        actuals[symbol] = {
            'actual': direction(change, contract['flat_threshold_pct']),
            'change_pct': change, 'base_close': before, 'close': close, 'ohlc': ohlc,
        }
    return actuals


def settle(state, pairs, contract, calendar, now):
    completed = calendar.last_completed(now)
    due = [pair for day, pair in pairs.items() if day <= completed and not (state/'outcomes'/f'{day}.json').exists()]
    if not due:
        return {}
    bundle = fetch_bundle(completed, now)
    if bundle['errors']:
        return {'market': bundle['errors']}
    errors = {}
    for pair in due:
        day = pair['target_date']
        try:
            actuals = actuals_for(pair, bundle, contract)
            immutable(state/'market'/f'{sha(bundle)}.json', bundle)
            immutable(state/'outcomes'/f'{day}.json', {
                'target_date': day, 'evaluated_at': now.isoformat(),
                'pair_sha256': sha(pair), 'market_sha256': sha(bundle), 'actuals': actuals,
                'reviews': {version: diagnose(predictions, actuals) for version, predictions in pair['variants'].items()},
            })
        except ValueError as exc:
            errors[day] = str(exc)
    return errors


def score(predictions, actuals):
    called = all(p['direction'] != 'abstain' for p in predictions.values())
    correct = called and all(p['direction'] == actuals[s]['actual'] for s, p in predictions.items())
    return called, correct


def assess(trial, pairs, outcomes, calendar, now):
    policy, candidate, baseline = trial['policy'], trial['id'], trial['baseline_id']
    sessions = calendar.sessions(trial['first_target'], calendar.last_completed(now))[:policy['window_sessions']]
    scored, pending, missed = [], [], []
    for day in sessions:
        pair, result = pairs.get(day), outcomes.get(day)
        if not pair or not {candidate, baseline} <= pair['variants'].keys():
            missed.append(day)
        elif not result or result['pair_sha256'] != sha(pair):
            pending.append(day)
        else:
            control, challenger = [score(pair['variants'][name], result['actuals']) for name in (baseline, candidate)]
            scored.append({'date': day, 'baseline_called': control[0], 'candidate_called': challenger[0],
                           'baseline_correct': control[1], 'candidate_correct': challenger[1]})
    total = len(scored)
    old_calls, new_calls, old_correct, new_correct = [
        sum(r[key] for r in scored)
        for key in ('baseline_called', 'candidate_called', 'baseline_correct', 'candidate_correct')
    ]
    wins = sum(r['candidate_correct'] and not r['baseline_correct'] for r in scored)
    losses = sum(r['baseline_correct'] and not r['candidate_correct'] for r in scored)
    p_value = sum(math.comb(wins + losses, k) for k in range(wins, wins + losses + 1)) / 2**(wins + losses)
    gain = (new_correct - old_correct) / total if total else 0
    checks = {
        'complete_window': len(sessions) == policy['window_sessions'] and not pending,
        'minimum_pairs': total >= policy['min_pairs'],
        'more_hits': gain >= policy['min_hit_gain'],
        'keeps_coverage': new_calls >= old_calls,
        'keeps_called_accuracy': new_correct * old_calls >= old_correct * new_calls,
        'paired_p_value': p_value <= policy['max_p_value'],
    }
    if len(sessions) < policy['window_sessions']:
        status = 'collecting'
    elif pending:
        status = 'awaiting_market'
    elif not checks['minimum_pairs']:
        status = 'insufficient_pairs'
    else:
        status = 'qualified' if all(checks.values()) else 'not_qualified'
    return {
        'id': candidate, 'baseline_id': baseline, 'status': status, 'policy': policy,
        'first_target': trial['first_target'], 'window': sessions, 'rows': scored, 'paired_sessions': total,
        'missing': missed, 'awaiting_market': pending, 'baseline_called': old_calls, 'candidate_called': new_calls,
        'baseline_correct': old_correct, 'candidate_correct': new_correct, 'gain': gain,
        'candidate_wins': wins, 'baseline_wins': losses, 'p_value': p_value, 'checks': checks,
    }


def day_records(state, folder):
    return {p.stem: read(p) for p in sorted((state/folder).glob('*.json'))}


def refresh_research(state, live, active, outcomes, calendar, now):
    path = state/'research.json'
    payload, payload_sha = download(CORPUS)
    sources = corpus_records(payload, now)
    previous = read(path) if path.exists() else {}
    days = production_reviews(live, now, calendar)
    for date, result in outcomes.items():
        if active['id'] in result['reviews']:
            days[date] = {'status': 'reviewed', 'indices': result['reviews'][active['id']]}
    newer = [i for i, s in sources.items() if s['text_sha256'] != previous.get('sources', {}).get(i, {}).get('text_sha256')]
    write(path, {'observed_at': now.isoformat(), 'source_sha256': payload_sha, 'sources': sources, 'days': days})
    return {'files_changed': len(newer), 'usable_transcripts': len(sources), 'review_days': len(days),
            'newer_than_active': sum(timestamp(r['published_at']) > timestamp(active['source_cutoff']) for r in sources.values())}


def assess_state(state, trial, calendar, now):
    if trial is None:
        return None
    return assess(trial, day_records(state, 'pairs'), day_records(state, 'outcomes'), calendar, now)


def run_day(state, policy, contract, rubric, calendar):
    now = dt.datetime.now(TZ)
    live, _ = download(FORECAST+'forecast-latest.json')
    champion, trial = load_active(state, policy), open_trial(state)
    try:
        capture_result = capture(state, live, champion, trial, contract, rubric, calendar)
    except (OSError, ValueError) as exc:
        capture_result = {'status': 'not_frozen', 'reason': str(exc)}
    now = dt.datetime.now(TZ)
    errors = settle(state, day_records(state, 'pairs'), contract, calendar, now)
    try:
        review = refresh_research(state, live, champion, day_records(state, 'outcomes'), calendar, now)
    except (OSError, ValueError) as exc:
        review = {'status': 'unavailable', 'reason': str(exc)}
    result = assess_state(state, trial, calendar, now)
    if result and result['status'] in ('not_qualified', 'insufficient_pairs'):
        immutable(state/'closed'/f'{trial["id"]}.json', result)
    status = {'observed_at': now.isoformat(), 'active': champion['id'], 'review': review,
              'capture': capture_result, 'market_errors': errors, 'comparison': result}
    write(state/'evolution-status.json', status)
    return status


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('run', 'register', 'status', 'export-config', 'publish'))
    parser.add_argument('--state', type=Path, required=True)
    parser.add_argument('--draft', type=Path)
    parser.add_argument('--branch', default='codex/liwei-evolution-20261204')
    args = parser.parse_args()
    state = args.state.resolve()
    now = dt.datetime.now(TZ)
    policy = read(HERE/'evolution-policy.json')
    contract, rubric = read(HERE/'contract.json'), read(HERE/'rubric.json')
    calendar = Calendar(read(HERE/'calendar.json'))
    with state_lock(state):
        if args.command == 'run':
            result = run_day(state, policy, contract, rubric, calendar)
        elif args.command == 'register':
            if args.draft is None:
                parser.error('register 需要 --draft')
            result = register(state, read(args.draft), policy, contract, rubric, calendar, now)
        elif args.command in ('export-config', 'publish'):
            from evolution_release import export_configuration, promote_or_refresh
            result = (export_configuration(state, calendar, now) if args.command == 'export-config'
                      else promote_or_refresh(state, policy, calendar, now, args.branch))
        else:
            trial = open_trial(state)
            result = {'active': load_active(state, policy)['id'],
                      'trial': trial and {k: trial[k] for k in ('id', 'title', 'first_target', 'registered_at')},
                      'comparison': assess_state(state, trial, calendar, now),
                      'last_run': read(state/'evolution-status.json') if (state/'evolution-status.json').exists() else None}
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
