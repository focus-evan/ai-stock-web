import datetime as dt
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from freeze import freeze
from judgments import evaluate, validate_record
from market import TZ, benchmark, match_quote
from report import board_highlights, link_portal, save_report, summarize


DATE = '2026-12-04'
BASE = '2026-12-03'
RECORDED = BASE+'T23:09:00+08:00'
AFTER = dt.datetime(2026, 12, 4, 16, tzinfo=TZ)
WORK = {'id': '7715092601372440165', 'title': '盘前原文', 'published_at': BASE+'T22:59:00+08:00',
        'slot': '夜间', 'url': 'https://www.douyin.com/video/7715092601372440165',
        'points': ['看法'], 'transcript': '原话明确说明光模块明天反弹。'}
CASE = {'id': WORK['id']+':board', 'kind': 'direction', 'board': 'optical',
        'statement': '明天光模块看反弹', 'anchor': '光模块明天反弹', 'window': 'daily', 'date': DATE, 'expected': 'up'}
QUOTES = {DATE: {'close': {'optical': {'pct': -2.3, 'price': 97.7}}, 'midday': {'optical': {'price': 94.2}}}}


class ReportTests(unittest.TestCase):
    def test_no_new_scan_or_result_keeps_report_bytes(self):
        with TemporaryDirectory() as folder:
            file = Path(folder)/'report.json'
            old = {'generated_at': RECORDED, 'scanned_at': RECORDED, 'judgments': ['pending']}
            save_report(file, old)
            before = file.read_bytes()
            retry = {**old, 'generated_at': AFTER.isoformat()}
            self.assertEqual(save_report(file, retry), old)
            self.assertEqual(file.read_bytes(), before)
            settled = {**retry, 'judgments': ['hit']}
            self.assertEqual(save_report(file, settled), settled)
            self.assertNotEqual(file.read_bytes(), before)
            scanned = {**settled, 'scanned_at': AFTER.isoformat()}
            self.assertEqual(save_report(file, scanned), scanned)

    def test_sector_return_controls_hit_or_miss(self):
        result = evaluate(CASE, WORK, RECORDED, QUOTES, AFTER)
        self.assertEqual(result['status'], 'miss')
        self.assertEqual(result['benchmark']['name'], '光通信模块')
        self.assertEqual(result['change_pct'], -2.3)
        self.assertIn('下跌', result['actual'])
        a_fall = evaluate({**CASE, 'expected': 'down'}, WORK, RECORDED, QUOTES, AFTER)
        self.assertEqual(a_fall['status'], 'hit')

    def test_afternoon_compares_noon_and_close_without_using_daily_direction(self):
        case = {**CASE, 'window': 'afternoon'}
        review = evaluate(case, WORK, RECORDED, QUOTES, AFTER)
        self.assertEqual(review['status'], 'hit')
        self.assertGreater(review['change_pct'], 0)
        no_noon = evaluate(case, WORK, RECORDED, {DATE: {'close': QUOTES[DATE]['close']}}, AFTER)
        self.assertEqual(no_noon['status'], 'unverified')

    def test_index_and_price_threshold_cannot_be_recorded(self):
        for case in ({**CASE, 'board': 'sh000001'}, {**CASE, 'kind': 'hold_floor'}):
            with self.assertRaises(ValueError):
                validate_record(case, WORK)

    def test_late_source_is_distinct_from_replay(self):
        replay = evaluate(CASE, WORK, DATE+'T09:45:00+08:00', QUOTES, AFTER)
        self.assertEqual((replay['status'], replay['scope']), ('miss', 'replay'))
        late = evaluate(CASE, {**WORK, 'published_at': DATE+'T09:31:00+08:00'}, DATE+'T09:45:00+08:00', QUOTES, AFTER)
        self.assertEqual(late['status'], 'late')

    def test_condition_watch_and_pending_do_not_enter_accuracy(self):
        conditional = evaluate({**CASE, 'condition': '外围走强才看修复'}, WORK, RECORDED, QUOTES, AFTER)
        watch = evaluate({**CASE, 'kind': 'watch'}, WORK, RECORDED, QUOTES, AFTER)
        before = AFTER.replace(hour=14)
        pending = evaluate(CASE, WORK, RECORDED, QUOTES, before)
        self.assertEqual((conditional['status'], watch['status'], pending['status']), ('conditional', 'context', 'pending'))
        self.assertEqual(summarize([conditional, watch, pending])['live'], {'hit': 0, 'miss': 0})

    def test_same_board_day_and_window_uses_first_direction(self):
        first = evaluate(CASE, WORK, RECORDED, QUOTES, AFTER)
        repeated = evaluate({**CASE, 'id': 'other', 'expected': 'down'},
                            {**WORK, 'published_at': BASE+'T23:03:00+08:00'}, RECORDED, QUOTES, AFTER)
        self.assertEqual(summarize([repeated, first])['live'], {'hit': 0, 'miss': 1})
        cards = board_highlights([repeated, first])
        self.assertIn('看涨 → 当日下跌', cards)

    def test_quote_must_match_the_board_and_completed_window(self):
        row = {'f13': 90, 'f12': 'BK1136', 'f14': '光通信模块', 'f124': AFTER.timestamp(),
               'f2': 97.7, 'f18': 100, 'f3': -2.3}
        self.assertEqual(match_quote(row, benchmark('optical'), DATE, '15:00')['pct'], -2.3)
        with self.assertRaises(ValueError):
            match_quote(row, benchmark('robotics'), DATE, '15:00')
        with self.assertRaises(ValueError):
            match_quote(row, benchmark('optical'), '2026-12-03', '15:00')

    def test_freezing_cannot_overwrite_a_previously_logged_judgment(self):
        with TemporaryDirectory() as path:
            book, when = Path(path), dt.datetime(2026, 12, 3, 23, 15, tzinfo=TZ)
            work = {WORK['id']: WORK}
            draft = {'work_id': WORK['id'], 'judgments': [CASE]}
            self.assertEqual(freeze(work, draft, book, when)['status'], 'recorded')
            self.assertEqual(freeze(work, draft, book, when + dt.timedelta(minutes=1))['status'], 'exists')
            with self.assertRaisesRegex(ValueError, '冻结'):
                freeze(work, {**draft, 'judgments': [{**CASE, 'expected': 'down'}]}, book, when)

    def test_portal_label_updates_once(self):
        with TemporaryDirectory() as path:
            file = Path(path)/'index.html'
            file.write_text('<a href="accounts/ma-zong/index.html">概览</a>', encoding='utf-8')
            link_portal(file)
            link_portal(file)
            self.assertEqual(file.read_text(encoding='utf-8').count('板块判断复盘'), 1)
