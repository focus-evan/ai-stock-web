import datetime as dt
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from evolution import V1, actuals_for, assess, diagnose, upcoming, verify_inputs
from evolution_release import configuration, export_configuration, promote_or_refresh, verify_configuration
from evolution_rules import apply_rules, corpus_records, prepare_revision
from ledger import Calendar, freeze, read, sha, timestamp
from market import SYMBOLS, TZ
from publish import evolution_navigation
from test_workflow import NOW, fixture, outcome_market


HERE = Path(__file__).resolve().parent
POLICY = read(HERE/'evolution-policy.json')
CONTRACT = read(HERE/'contract.json')
CALENDAR = Calendar(read(HERE/'calendar.json'))
RUBRIC = read(HERE/'rubric.json')
CASE_A = '000001.SS'


def directions(label):
    return {symbol: {'direction': label, 'confidence': 'low', 'reason': '测试', 'rule_ids': ['R03']} for symbol in SYMBOLS}


def sample_window(before=('down',)*20, after=('down',)*20):
    trial = {'first_target': '2026-11-02', 'policy': POLICY, 'id': 'candidate', 'baseline_id': V1}
    days = CALENDAR.sessions(trial['first_target'], '2026-11-27')
    pairs = {d: {'variants': {V1: directions(old), 'candidate': directions(new)}} for d, old, new in zip(days, before, after)}
    outcomes = {d: {'pair_sha256': sha(pairs[d]), 'actuals': {s: {'actual': 'up'} for s in SYMBOLS}} for d in pairs}
    return trial, pairs, outcomes


class EvolutionChecks(unittest.TestCase):
    def test_candidate_waits_for_the_entire_fixed_window(self):
        trial, pairs, outcomes = sample_window(after=('up',)*20)
        before_close = dt.datetime(2026, 11, 27, 14, tzinfo=TZ)
        self.assertEqual(assess(trial, pairs, outcomes, CALENDAR, before_close)['status'], 'collecting')
        settled = dt.datetime(2026, 11, 27, 16, tzinfo=TZ)
        self.assertEqual(assess(trial, pairs, outcomes, CALENDAR, settled)['status'], 'qualified')

    def test_abstaining_more_cannot_qualify_even_with_improved_hits(self):
        trial, pairs, outcomes = sample_window(after=('up',)*10+('abstain',)*10)
        result = assess(trial, pairs, outcomes, CALENDAR, dt.datetime(2026, 11, 27, 16, tzinfo=TZ))
        self.assertEqual(result['paired_sessions'], 20)
        self.assertFalse(result['checks']['keeps_coverage'])
        self.assertEqual(result['status'], 'not_qualified')

    def test_missing_quotes_wait_and_missing_forecasts_remain_visible(self):
        trial, pairs, outcomes = sample_window(after=('up',)*20)
        now = dt.datetime(2026, 11, 27, 16, tzinfo=TZ)
        outcomes.pop('2026-11-27')
        self.assertEqual(assess(trial, pairs, outcomes, CALENDAR, now)['awaiting_market'], ['2026-11-27'])
        self.assertEqual(assess(trial, pairs, outcomes, CALENDAR, now)['status'], 'awaiting_market')
        for day in list(pairs)[-5:]:
            pairs.pop(day)
        result = assess(trial, pairs, outcomes, CALENDAR, now)
        self.assertEqual(result['status'], 'insufficient_pairs')
        self.assertEqual(len(result['missing']), 5)

    def test_equal_or_small_wins_do_not_qualify(self):
        trial, pairs, outcomes = sample_window(after=('up',)*3+('down',)*17)
        result = assess(trial, pairs, outcomes, CALENDAR, dt.datetime(2026, 11, 27, 16, tzinfo=TZ))
        self.assertEqual(result['candidate_wins'], 3)
        self.assertEqual(result['p_value'], .125)
        self.assertEqual(result['status'], 'not_qualified')

    def test_closed_and_late_dates_are_skipped(self):
        after_deadline = dt.datetime(2026, 12, 4, 9, 15, tzinfo=TZ)
        before_deadline = after_deadline - dt.timedelta(seconds=1)
        self.assertEqual(upcoming(CALENDAR, CONTRACT, before_deadline), '2026-12-04')
        self.assertEqual(upcoming(CALENDAR, CONTRACT, after_deadline), '2026-12-07')

    def test_same_frozen_context_is_required_and_market_cutoff_is_enforced(self):
        context, draft = fixture()
        context['target_date'] = draft['target_date']
        draft['context_sha256'] = sha(context)
        with TemporaryDirectory() as path:
            forecast = freeze(path, draft, context, CONTRACT, RUBRIC, CALENDAR, NOW)
        verify_inputs(forecast, context, CONTRACT, RUBRIC, CALENDAR, NOW + dt.timedelta(minutes=1))
        with self.assertRaisesRegex(ValueError, '截止'):
            verify_inputs(forecast, context, CONTRACT, RUBRIC, CALENDAR, timestamp('2026-10-28T09:15:00+08:00'))
        context['features'][CASE_A]['close'] += 1
        with self.assertRaisesRegex(ValueError, '哈希'):
            verify_inputs(forecast, context, CONTRACT, RUBRIC, CALENDAR, NOW + dt.timedelta(minutes=1))

    def test_settlement_uses_the_frozen_base_and_two_sources(self):
        context, _ = fixture()
        bundle = outcome_market(context)
        pair = {'target_date': '2026-10-28', 'base_date': '2026-10-27', 'base_closes': {s: 1000. for s in SYMBOLS}}
        self.assertEqual(actuals_for(pair, bundle, CONTRACT)[CASE_A]['actual'], 'up')
        pair['base_closes'][CASE_A] = 990.
        with self.assertRaisesRegex(ValueError, '基准收盘冲突'):
            actuals_for(pair, bundle, CONTRACT)

    def test_revision_is_derived_from_verified_new_text_and_real_review(self):
        seed = read(HERE/'evolution-seed.json')
        refs = seed['source_refs']
        sources = {
            r['id']: dict(id=r['id'], published_at='2026-11-19T19:00:00+08:00',
                          text=f'原文 {r["anchor"]} 原文', text_sha256=sha(r['anchor']), title='测试证据')
            for r in refs
        }
        days = {r['date']: {'indices': {r['symbol']: {'kind': 'overstated_move'}}} for r in seed['error_refs']}
        cutoff = timestamp(POLICY['transcript_cutoff'])
        revision = prepare_revision(seed, sources, days, [], cutoff)
        self.assertEqual(revision['rules'][0]['direction'], 'flat')
        with self.assertRaisesRegex(ValueError, '早于'):
            prepare_revision(seed, sources, days, [], timestamp('2026-11-20T00:00:00+08:00'))
        with self.assertRaisesRegex(ValueError, '原文'):
            prepare_revision(seed, {}, days, [], cutoff)
        with self.assertRaisesRegex(ValueError, '按时发布'):
            prepare_revision(seed, sources, {}, [], cutoff)

    def test_title_or_future_content_is_not_a_rule_source(self):
        now = timestamp('2026-12-04T13:00:00+08:00')
        item = {'transcript': '正文内容。'*24, 'published_at': '2026-12-03 10:00', 'quality': {'status': '通过'}}
        data = {'account': {'slug': 'liwei', 'name': '立伟'}, 'items': [
            {**item, 'aweme_id': '1', 'transcript_source': 'audio_asr'},
            {**item, 'aweme_id': '2', 'transcript_source': 'title_metadata'},
            {**item, 'aweme_id': '3', 'transcript_source': 'image_ocr', 'published_at': '2026-12-07 10:00'},
        ]}
        self.assertEqual(list(corpus_records(data, now)), ['1'])

    def test_rule_only_changes_the_prediction_matching_the_frozen_features(self):
        raw = {'high': 105., 'low': 94., 'close': 100., 'prior_low': 98., 'prior_high': 101., 'prior_close': 99.9,
               'change_pct': 0.1, 'five_session_change_pct': -.5, 'ma': {'5': 101., '10': 102., '20': 103.}}
        data = {CASE_A: raw, '399001.SZ': {**raw, 'change_pct': 1.2}}
        baseline = directions('down')
        result = apply_rules(baseline, data, read(HERE/'evolution-seed.json')['rules'])
        self.assertEqual(result[CASE_A]['direction'], 'flat')
        self.assertEqual(result[CASE_A]['changes'][0]['rule'], 'E01')
        self.assertEqual(result['399001.SZ']['direction'], 'down')
        self.assertEqual(baseline[CASE_A]['direction'], 'down')

    def test_review_keeps_intraday_path_and_rule_reasons(self):
        picks = directions('down')
        quotes = {s: {'actual': 'flat', 'base_close': 100., 'change_pct': 0., 'ohlc': {'low': 98., 'high': 101.}}
                  for s in picks}
        review = diagnose(picks, quotes)[CASE_A]
        self.assertEqual(review['rules'], ['R03'])
        self.assertEqual(review['kind'], 'overstated_move')
        self.assertAlmostEqual(review['intraday_change_pct'][0], -2.)

    def test_candidate_pending_release_never_calls_the_publisher(self):
        with TemporaryDirectory() as path, patch('evolution_release.publish') as publisher:
            result = promote_or_refresh(Path(path), POLICY, CALENDAR, dt.datetime(2026, 12, 4, 16, tzinfo=TZ), 'test')
            self.assertEqual(result['status'], 'kept_v1')
            publisher.assert_not_called()
            self.assertEqual(export_configuration(Path(path), CALENDAR, NOW)['status'], 'not_qualified')

    def test_required_model_config_must_be_in_the_exact_commit(self):
        candidate = {field: None for field in (
            'title', 'hypothesis', 'rules', 'baseline_id', 'baseline_contract_sha256', 'baseline_rubric_sha256',
            'engine_sha256', 'source_cutoff', 'evidence', 'policy', 'registered_at', 'first_target',
        )}
        candidate['id'] = 'liwei-v2-112233445566'
        with patch('evolution_release.subprocess.run') as git:
            git.return_value.returncode = 0
            git.return_value.stdout = b'{"id":"other-model"}'
            with self.assertRaisesRegex(ValueError, '一致'):
                verify_configuration(candidate, 'fixed-commit')

    def test_config_export_is_idempotent_after_json_formatting(self):
        candidate = {field: None for field in (
            'title', 'hypothesis', 'rules', 'baseline_id', 'baseline_contract_sha256', 'baseline_rubric_sha256',
            'engine_sha256', 'source_cutoff', 'evidence', 'policy', 'registered_at', 'first_target',
        )}
        candidate['id'] = 'liwei-v2-112233445566'
        with TemporaryDirectory() as path, patch('evolution_release.REPO', Path(path)), \
                patch('evolution_release.open_trial', return_value=candidate), \
                patch('evolution_release.assess_state', return_value={'status': 'qualified'}):
            expected = export_configuration(Path(path), CALENDAR, NOW)
            relative, config = configuration(candidate)
            (Path(path)/relative).write_text(json.dumps(config, indent=2), encoding='utf-8')
            self.assertEqual(export_configuration(Path(path), CALENDAR, NOW), expected)

    def test_public_link_is_idempotent_and_keeps_v1(self):
        original = '<div><a class="card" href="liwei-personal-model/index.html">初版</a><a href="other/">其他</a></div>'
        featured = evolution_navigation(original)
        self.assertEqual(evolution_navigation(featured), featured)
        self.assertIn('<a class="card" href="liwei-personal-model/index.html">初版</a>', featured)
        self.assertIn('<a href="other/">其他</a>', featured)
