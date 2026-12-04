import datetime as dt
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from freeze import freeze
from judgments import evaluate
from market import TZ
from report import link_portal, result_card, summarize


DATE = '2026-12-04'
BASE = '2026-12-03'
SYMBOL = 'sh000001'
WORK = {'id':'7715092601372440165', 'title':'盘前原文', 'published_at':BASE+'T22:59:00+08:00',
        'slot':'夜间', 'url':'https://www.douyin.com/video/7715092601372440165',
        'points':['看法'], 'transcript':'复核原文明确说明明天低开并记录了其他观点。'}
CASE = {'id':WORK['id']+':case', 'kind':'direction', 'symbol':SYMBOL,
        'statement':'明天低开', 'anchor':'说明明天低开', 'window':'open', 'date':DATE, 'expected':'down'}
BAR = dict(open=100., high=102., low=97., close=99.)
S = {'sina':'https://example.invalid/sina', 'tencent':'https://example.invalid/tencent', 'intraday':'https://example.invalid/intraday'}


def market():
    base = {**BAR, 'close': 101.}
    # The first five-minute bar is available even when the completed daily bar is absent.
    return {SYMBOL: {'daily':{BASE:base, DATE:BAR}, 'confirm':{BASE:base},
                    'intraday':{DATE:{'09:35':BAR}}, 'sources': S}}


class ReportTests(unittest.TestCase):
    def test_morning_forecast_can_settle_before_the_full_day(self):
        result = evaluate(CASE, WORK, BASE+'T23:09:00+08:00', market(), dt.datetime(2026, 12, 4, 9, 36, tzinfo=TZ))
        self.assertEqual(result['status'], 'hit')
        self.assertEqual(result['scope'], 'live')
        self.assertIn('低开', result['actual'])

    def test_late_source_is_distinct_from_replay(self):
        now = dt.datetime(2026, 12, 4, 10, tzinfo=TZ)
        replay = evaluate(CASE, WORK, DATE+'T09:45:00+08:00', market(), now)
        self.assertEqual((replay['status'], replay['scope']), ('hit', 'replay'))
        late = evaluate(CASE, {**WORK, 'published_at': DATE+'T09:31:00+08:00'}, DATE+'T09:45:00+08:00', market(), now)
        self.assertEqual(late['status'], 'late')

    def test_close_cannot_be_scored_at_lunch_or_on_an_unchecked_daily_bar(self):
        case = {**CASE, 'window':'daily'}
        pending = evaluate(case, WORK, BASE+'T23:10:00+08:00', market(), dt.datetime(2026, 12, 4, 12, tzinfo=TZ))
        self.assertEqual(pending['status'], 'pending')
        unverified = evaluate(case, WORK, BASE+'T23:10:00+08:00', market(), dt.datetime(2026, 12, 4, 16, tzinfo=TZ))
        self.assertEqual(unverified['status'], 'unverified')

    def test_watch_and_scenario_do_not_enter_the_accuracy(self):
        now = dt.datetime(2026, 12, 4, 16, tzinfo=TZ)
        quotes = market()
        quotes[SYMBOL]['confirm'][DATE] = BAR
        one = evaluate({**CASE, 'window':'daily', 'scenario':True}, WORK, BASE+'T23:09:00+08:00', quotes, now)
        two = evaluate({**CASE, 'window':'daily', 'kind':'support', 'level':98}, WORK, BASE+'T23:09:00+08:00', quotes, now)
        self.assertEqual((one['status'], two['status']), ('context','context'))
        self.assertIn('跌破 98', two['actual'])
        self.assertEqual(summarize([one,two])['live'], {'hit':0,'miss':0})

    def test_repeated_statement_is_only_counted_once(self):
        now = dt.datetime(2026, 12, 4, 10, tzinfo=TZ)
        a = evaluate(CASE, WORK, BASE+'T23:09:00+08:00', market(), now)
        b = evaluate({**CASE,'id':'other-case'}, WORK, BASE+'T23:11:00+08:00', market(), now)
        self.assertEqual(summarize([a,b])['live'], {'hit':1,'miss':0})

    def test_freezing_does_not_overwrite_a_previously_logged_judgment(self):
        with TemporaryDirectory() as path:
            book, when = Path(path), dt.datetime(2026, 12, 3, 23, 15, tzinfo=TZ)
            work = {WORK['id']:WORK}
            draft = {'work_id':WORK['id'],'judgments':[CASE]}
            self.assertEqual(freeze(work, draft, book, when)['status'], 'recorded')
            self.assertEqual(freeze(work, draft, book, when + dt.timedelta(minutes=1))['status'], 'exists')
            with self.assertRaisesRegex(ValueError, '冻结'):
                freeze(work, {**draft,'judgments':[{**CASE,'expected':'up'}]}, book, when)

    def test_reader_escapes_author_and_adds_one_portal_link(self):
        now = dt.datetime(2026, 12, 4, 10, tzinfo=TZ)
        result = evaluate({**CASE,'statement':'<script>作者判断</script>'}, WORK, BASE+'T23:09:00+08:00', market(), now)
        self.assertNotIn('<script>', result_card(result))
        with TemporaryDirectory() as path:
            file = Path(path)/'index.html'
            file.write_text('<a href="accounts/ma-zong/index.html">账号资料</a>', encoding='utf-8')
            link_portal(file)
            link_portal(file)
            self.assertEqual(file.read_text(encoding='utf-8').count('magician-review/index.html'), 1)
