import argparse
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "20261204"))
import generate_holdings_20261204 as base

TRADE_DATE = "2026-12-04"
REPORT_DATE = "2026-12-07"
EXTERNAL_CHIP = "12月4日费城半导体指数跌6.40%，海外同类半导体承压"
EXTERNAL_AI = "12月4日英伟达跌7.81%，海外高估值AI硬件承压"
OPTICS = "周五算力硬件及光模块前期强势标的出现放量回落"
PLAN = (
    "个股标红时在开盘前复核减仓或止盈计划、可承受回撤和触发价。"
    "观察前一交易日低点附近的承接、跌停家数及科技板块成交。如果新易盛、宁德时代H股或联瑞继续放量破位，"
    "按既有纪律复核减仓或止盈。个股收回关键位后进入修复观察，至少等下一完整交易日守住关键位，"
    "并核对市场广度改善，再复评总风险。"
)

# News, warnings and the outcome of the previous report's published conditions.
UPDATES = {
    "300502": (
        "12月2日披露累计回购8.0986亿元。周末豪威拟收购镭芯属于上游光源产业催化，交易已收到监管问询，持仓订单仍待公司披露。",
        "周五低收196.50，失守210和211.82，量较前一日增37%。海外AI硬件走弱。", "行业／外围／交易｜高", "利空",
        "看196.50及200承接。回到210至211.82后进入修复观察，220为后续压力。",
        [OPTICS, EXTERNAL_AI], [], [], "低估风险需上调",
        "收跌8.24%且放量跌穿两道观察位。前版利空方向一致，组合防守有效，破位幅度要求提高个股风险权重。",
        "把196.50纳入首道观察，并保留210至211.82作修复门槛。",
    ),
    "688008": (
        "既有互连芯片订单与回购继续观察。", "WLT减持窗口持续至2027年2月1日，计划上限233万股。周五成交量逾前一日两倍，收盘失150。",
        "筹码／外围／交易｜高", "利空", "看146.60及150至152。收回150至152后观察下一交易日的量价承接。",
        ["WLT披露的减持计划仍在实施窗口", EXTERNAL_CHIP], [], [], "低估风险需上调",
        "原前收153.80，收147.33，150至152支撑失守，成交量约增107%。原中性方向低估抛压，组合禁加有效。",
        "把146.60纳入观察，以收盘收回150至152衡量修复。",
    ),
    "688017": (
        "中报披露机器人业务规模同比增长。", "周五收278.08且失285。机器人题材捷昌驱动在异动公告后跌停，绿的谐波前三季度经营现金流同比走弱。",
        "基本面／题材／交易｜高", "利空", "先看277.70和275承接。收回285进入修复观察，再看290。",
        ["经营现金流同比走弱", "机器人题材前排捷昌驱动异动后跌停"], [], [], "完全有效",
        "收跌3.41%，失285但守275。前版利空方向和防守条件均覆盖当日走势。",
        "提高对275附近承接的关注，要求285收盘确认。",
    ),
    "688012": (
        "周五全日守275，收281逆势上涨。12月1日披露累计回购3.0934亿元，拟用于激励或员工持股。",
        "经营现金流仍需跟踪，前三季度为负。海外半导体风险溢价抬升。",
        "基本面／外围／交易｜中", "中性", "先看275与272.30，关注288.58压力。反弹回落时按收盘是否守275复评，260为下一级防守位。",
        ["前三季度经营现金流为负", EXTERNAL_CHIP], [], [], "方向偏保守但操作有效",
        "收涨1.81%，日低275.12高于275，保留仓位观察的条件有效。前版中性较当日表现保守。",
        "维持275收盘条件，增加288.58压力观察。",
    ),
    "002837": (
        "既有调研称海外业务毛利率较高，等待液冷交付传导至利润。", "失守38.77及37，前三季度增收未增利。海外AI硬件下跌带来估值压力。",
        "基本面／外围／交易｜高", "利空", "关注36.43及37，盘中反抽后再失37时保持防守。收回38.77再观察次日。",
        ["前三季度收入增加而归母净利润下降", EXTERNAL_AI], [], [], "低估风险需上调",
        "收36.65跌6.96%，原38.77与37双双失守，组合禁加覆盖下跌，个股中性低估风险。",
        "把36.43纳入破位观察，37和38.77改为修复关口。",
    ),
    "002409": (
        "半年度上游半导体材料收入继续增长，利润兑现以财报核对。", "收87.97，恰低于88，近五日仍涨9.77%。海外半导体大跌，三季报后既有覆盖研报曾下调盈利预测。",
        "外围／交易｜高", "利空", "看87.90和88，收盘收回88进入修复观察，91.20为后续压力。",
        [EXTERNAL_CHIP], [], ["五日仍上涨约9.77%，并已出现单日回吐"], "低估风险需上调",
        "收跌6.44%，跌穿91.20与88，收盘仅略低于第二观察位。原组合纪律有效，个股中性未覆盖当日幅度。",
        "把88作为收盘复核位，增加87.90盘中观察。",
    ),
    "688300": (
        "正式中报较上年增长，覆盖研报评价二季度基本符合预期。既有散热粉体募投等待表决。",
        "周五放量跌破89.98及88。转债可转股供给仍需跟踪，现有转债异常公告涉及债券。",
        "筹码／交易｜高", "利空", "看84.68承接。收回88后进入修复观察。股东会材料和转股数据分别跟踪。",
        [EXTERNAL_AI], [], [], "低估风险需上调",
        "收跌8.26%且放量，前两日信号在周五失效。组合禁加有效，个股风险权重需提高。",
        "撤销此前守88的修复确认，按新一轮回踩和次日确认执行。",
    ),
    "001270": (
        "保留半年报披露的业务增长观察。", "失守78与76且收盘在日内低点。既有三季报的单季归母和扣非下滑，关注应收、减值和订单。",
        "基本面／交易｜高", "利空", "关注75.40和76，观察后续收盘是否回到78。航展进展以可核验订单披露衡量。",
        [], [], [], "低估风险需上调",
        "收跌4.92%且低于原76防守位，原中性低估回撤，组合约束有效。",
        "增加75.40观察线，76及78按收盘分级核验。",
    ),
    "03750.HK": (
        "宁德时代A股累计回购约68.10亿元，拟注销。", "H股收302.80为日内低点，成交约为前一日3.22倍并跌穿320与305.20，恒生科技指数下跌。",
        "港股／交易｜高", "利空", "看302.80和300承接。收回305.20进入修复观察，320为次级压力。",
        [], [], ["收盘接近已失守的305.20，反弹时该位为压力"], "低估风险需上调",
        "收跌6.31%并破两道观察线。原中性低估港股抛压，组合限制加仓有效。",
        "先核验302.80及300附近承接，H股独立评估放量破位。",
    ),
    "09988.HK": (
        "9月季度AI云与计算服务收入同比增53%，12月4日公司以6-K提交11月股本月报。",
        "周五收83.75，失86及85.25。调整后盈利逊于可核对的预期，ADR同期跌2.15%。",
        "业绩／港股／外围｜高", "利空", "跟踪83.25及82，收回85.25至86进入修复观察。继续对照同期间调整后盈利与AI云收入。",
        ["周五纳指综合跌2.37%，同类成长股与阿里ADR同步走弱"], [], [],
        "完全有效", "收跌2.84%，86和85.25失守，仍守82。前版利空方向与破位防守条件均覆盖实际走势。",
        "保留82，增加83.25盘中观察线。",
    ),
}

SOURCES = [
    ("周五A股成交约2.04万亿元，460家上涨、5096家下跌、67家跌停。短线池37只封板，封板率57.8%，晋级率11.2%，最高3板。", "https://www.dabanke.com/index-20261204.html"),
    ("周五上证-1.24%、深证-3.03%、创业板-4.48%、科创50 -1.60%、北证50 -5.73%。", "https://news.10jqka.com.cn/20261204/c682549022.shtml"),
    ("周五港股恒指22272.52（-1.17%），恒生科技3469.14（-1.38%）。", "https://qt.gtimg.cn/q=r_hkHSI,r_hkHSTECH"),
    ("周五美股纳指综合-2.37%、标普500 -1.47%、道指约-0.8%。", "https://apnews.com/article/3bc4ddd96bd53fd0f3b81dafae86ad06"),
    ("周五费城半导体-6.40%，SOXX -6.59%、NVDA -7.81%、QQQ -2.64%、BABA ADR -2.15%。", "https://finance.yahoo.com/quote/%5ESOX/history/"),
    ("周五美债10年收益率约5.02%，前值约5.08%。", "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve&field_tdr_date_value=2026"),
    ("周五美元指数104.90，约跌0.13%。截至周一06:00未取得带时间戳的离岸人民币报价。", "https://finance.yahoo.com/quote/DX-Y.NYB/history/"),
    ("周五在岸人民币16:30收盘6.6710，较前一日贬117基点。", "https://www.cnfin.com/kx/detail/20261204/4504691_1.html"),
    ("周五美元兑人民币中间价6.7050，前值6.7052。", "https://www.chinamoney.com.cn/chinese/bkccpr/index.html?tab=2"),
    ("周五ES收盘参考7305，约跌1.49%。", "https://finance.yahoo.com/quote/ES=F/history/"),
    ("周五NQ收盘参考26937.75，约跌2.60%。", "https://finance.yahoo.com/quote/NQ=F/history/"),
    ("周五近月WTI约83.15美元，约跌1.43%。", "https://finance.yahoo.com/quote/CL=F/history/"),
    ("周五COMEX黄金期货日线参考价3783.30美元，约涨0.33%。", "https://finance.yahoo.com/quote/GC=F/history/"),
    ("CME电子盘例行周开盘北京时间07:00，周一06:00采用周五行情。", "https://www.cmegroup.com/education/lessons/product-e-mini-s-and-p"),
    ("美国交易所新增的股票隔夜时段在北京时间周一10:00启动，晚于本次截点。", "https://apnews.com/article/e14dabab1d0cca96a6e87156ead44110"),
    ("美国11月非农减少6000，失业率4.0%。", "https://www.bls.gov/news.release/archives/empsit_12042026.htm"),
    ("美联储议息会议日期为12月8日至9日（美国时间）。", "https://www.federalreserve.gov/newsevents/2026-December.htm"),
    ("证监会12月4日发布内幕交易行政处罚实施规则征求意见稿。", "https://www.csrc.gov.cn/csrc/c101981/c7675133/content.shtml"),
    ("港交所12月3日发布延长交易时段咨询。", "https://www.hkex.com.hk/News/Market-Communications/2026/261203news?sc_lang=en"),
    ("豪威拟以84.29亿元购买镭芯光电约99.17%股权，已收到上交所问询。", "https://static.cninfo.com.cn/finalpage/2026-12-05/1225710264.PDF"),
    ("算力硬件周五放量下跌。", "https://www.laohuinvest.com/"),
    ("捷昌驱动12月4日交易异动公告。", "https://static.cninfo.com.cn/finalpage/2026-12-04/1225705749.PDF"),
    ("周五题材同类量价，捷昌驱动收盘跌停。", "https://xiaoma-feng.github.io/fenggu-top/limit-up/2026-12-04/"),
    ("阿里12月4日6-K说明所附文件为11月股本月报。", "https://www.sec.gov/Archives/edgar/data/1577552/000110465926134524/tm2631280d1_6k.htm"),
    ("宁德时代H股港交所披露列表，按12月7日06:00截点取用。", "https://www1.hkexnews.hk/search/titlesearch.xhtml?category=0&lang=EN&market=SEHK&stockId=1000259940"),
    ("沪深公告及宁德A股同步披露通过巨潮和东财复查。北向净流、两融增量、龙虎榜承接、转债实际转股及六类预警中证据不足的项目暂未计入。", "https://www.cninfo.com.cn/new/index"),
    ("雅克科技2026年半年度报告，半导体材料细分业务见经营分析。", "https://static.cninfo.com.cn/finalpage/2026-08-26/1225503911.PDF"),
]


def build(prior, quotes, now):
    base.TRADE_DATE = TRADE_DATE
    base.REPORT_DATE = REPORT_DATE
    base.UPDATES = UPDATES
    base.SOURCES = SOURCES + base.SOURCES[8:]
    report = base.build(prior, quotes, now)
    report.update(
        window="截至北京时间2026-12-07 06:00。行情采用12月4日A/H及美股最后完整收盘，消息含周末。",
        gate="红色防守。组合风险预算0%至5%，暂停新增仓位、题材交易和摊低。优先复核已破位持仓的仓位风险。",
        close_label="12月4日收盘",
        disclosure="截至06:00，持仓未见重大新增利多/利空。阿里6-K为例行股本月报。行业、外盘及已披露报表见下表。",
        risk_plan=PLAN,
        top_attention=[
            {"name": "新易盛", "reason": "周五放量跌8.24%并失守210。海外AI硬件同向走弱，先核验196.50及200的承接。"},
            {"name": "宁德时代-H", "reason": "12月4日放量跌6.31%，失守320与305.20，收盘在日内低点。看302.80与300。"},
            {"name": "联瑞新材", "reason": "周五放量跌8.26%至84.68，前两日守88的信号失效。后续观察收盘收复88及转债供给。"},
        ],
        macro_radar={
            "date": REPORT_DATE, "window": "06:00盘前", "warning": "红色",
            "state": "S0 绝对防守", "radar_score": 19.3,
            "MSS": 30, "MBS": 10, "FRS": 20, "TES": 15, "ET": 12,
            "note": "分数与ET按可得指标估算。周五成交放大约24%，下跌5096家、跌停67家，创业板跌4.48%，科技板块普遍承压。"
                    "外部风险主要来自半导体及AI硬件大幅回落，10年期美债收益率与美元指数当日回落。",
        },
    )
    reds = [h["name"] for h in report["holdings"] if h["risk_level"] == "红色"]
    report["alert"] = (
        f"高位回撤红色预警涉及{'、'.join(reds)}，按两项独立证据触发。"
        "十只持仓均未触发3日涨逾25%或5日涨逾35%的涨幅阈值。"
        "宁德时代H股和联瑞新材因放量跌破两道观察位进入组合重点监控。"
    )
    # Replace the old run's catch-all announcement note and update affected trading references.
    report["sources_or_notes"].pop()
    for holding in report["holdings"]:
        if holding["code"] == "09988.HK":
            holding["earnings_note"] = holding["earnings_note"].replace(
                "按调整后盈利分类，交易继续观察86。", "预期差按调整后盈利判断。交易观察83.25与82。"
            )
        if holding["code"] == "688300":
            holding["position"] = "260股（10转3后参考成本约190元）"
        if not holding["risk_note"]:
            holding["risk_note"] = "已核实项目未达到预警触发条件，证据缺项见文末。"
    review = report["accuracy_review"]
    review["review_window"] = "以12月4日A股和港股完整收盘复盘12月4日06:00版"
    review["summary"]["main_read"] = (
        "持仓1涨9跌。前版3只利空方向与收盘一致，余7只为中性判断。"
        "方向与防守约束单独复核。中微守住275，新易盛、宁德时代H股及联瑞放量跌穿原观察位。"
    )
    review["logic_corrections"] = [
        "加入单日放量与双线破位的联合校准，提升对应个股的防守权重。"
        "成交放大与下跌家数同步扩大时继续维持红色总阀门。关键位收回后先观察，次日守位后再复评。"
    ]
    return report


def main(trade_date=TRADE_DATE, report_date=REPORT_DATE, report_builder=build):
    parser = argparse.ArgumentParser()
    parser.add_argument("--prior", type=Path, default=base.ROOT / "latest.json")
    parser.add_argument("--output", type=Path, default=base.ROOT)
    parser.add_argument("--generated-at", type=datetime.fromisoformat)
    args = parser.parse_args()
    prior = json.loads(args.prior.read_text(encoding="utf-8-sig"))
    if not prior["generated_at"].startswith(trade_date):
        raise ValueError(f"本次复盘需要{trade_date} 06:00版报告")
    base.TRADE_DATE = trade_date
    with ThreadPoolExecutor(max_workers=5) as pool:
        quotes = dict(zip(base.SYMBOLS, pool.map(base.quote, base.SYMBOLS)))
    for holding in prior["holdings"]:
        if quotes[holding["code"]][-2]["close"] != holding["last_close"]:
            raise ValueError(f"前收口径不一致 {holding['code']}")
    now = (args.generated_at or datetime.now(base.TZ)).astimezone(base.TZ).replace(microsecond=0)
    stamp = now.strftime("%Y%m%d_%H%M%S")
    market = {"generated_at": now.isoformat(), "as_of_trade_date": trade_date, "quotes": quotes}
    report = report_builder(prior, quotes, now.isoformat())
    review = report["accuracy_review"]
    page = base.render(report)
    base.validate(report, review, page, market)
    out = args.output
    archive = out / "archive"
    archive.mkdir(parents=True, exist_ok=True)
    def dump(value):
        return json.dumps(value, ensure_ascii=False, indent=2) + "\n"

    files = {
        archive / f"automation_2_holdings_{stamp}.html": page,
        archive / f"automation_2_holdings_review_{stamp}.json": dump(review),
        out / f"market_tencent_{report_date.replace('-', '')}.json": dump(market),
        out / "review_latest.json": dump(review),
        out / "latest.json": dump(report),
        out / "latest.html": page,
    }
    for dest, content in files.items():
        if any(marker in content for marker in base.BAD):
            raise ValueError(f"Invalid encoding markers: {dest}")
    for dest, content in files.items():
        payload = content.encode("utf-8")
        temp = dest.with_name(f".{dest.name}.{os.getpid()}.tmp")
        temp.write_bytes(payload)
        os.replace(temp, dest)
        if dest.read_bytes() != payload:
            raise OSError(f"Written bytes mismatch: {dest}")
    print(stamp)


if __name__ == "__main__":
    main()
