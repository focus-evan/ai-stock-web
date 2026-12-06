from __future__ import annotations

import argparse
import html
import json
import os
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(r"D:\Evan\html\automation-2-holdings")
MEMORY = r"C:\Users\Evan\.codex\automations\automation-6\memory.md"
TRADE_DATE = "2026-12-03"
REPORT_DATE = "2026-12-04"
TZ = timezone(timedelta(hours=8))
BAD = ("???", "�", "Ã", "Â", "鐐", "鍥")
SYMBOLS = {
    "300502": "sz300502", "688008": "sh688008", "688017": "sh688017",
    "688012": "sh688012", "002837": "sz002837", "002409": "sz002409",
    "688300": "sh688300", "001270": "sz001270", "03750.HK": "hk03750",
    "09988.HK": "hk09988",
}

# Earnings figures are in RMB yuan, converted to 亿 or 万 for display.
EARNINGS = {
    "300502": ("08-25", "209.10亿元（+100.34%）、75.29亿元（+90.98%）、75.11亿元（+90.92%）",
               "AI算力推动高速光模块销售。非经常性损益约0.18亿元，主要有政府补助。", "AN202608240006746577"),
    "688008": ("08-29", "33.35亿元（+26.66%）、19.97亿元（+72.33%）、13.22亿元（+21.17%）",
               "互连芯片销售和产品结构支撑经营，投资相关收益扩大归母与扣非差距。", "AN202608281828638663"),
    "688017": ("08-27", "3.49亿元（+38.64%）、7010.92万元（+31.25%）、5816.63万元（+36.92%）",
               "工业机器人份额、具身智能业务和扩产驱动，归母与扣非相差约1194万元。", "AN202608261828493091"),
    "688012": ("08-20", "66.91亿元（+34.89%）、28.25亿元（+300.22%）、11.23亿元（+108.36%）",
               "设备销售增长推升毛利，归母含较大投资及公允价值收益。", "AN202608191828159239"),
    "002837": ("08-25", "30.17亿元（+17.24%）、1.85亿元（-14.32%）、1.75亿元（-13.22%）",
               "温控业务带动收入，区域和产品组合压制利润，非经常项目含政府补助。", "AN202608240006746364"),
    "002409": ("08-26", "45.13亿元（+5.12%）、5.61亿元（+7.29%）、5.30亿元（+0.68%）",
               "半导体材料与LNG板材等贡献收入，约0.31亿元归母与扣非差额需区分。", "AN202608251828419956"),
    "688300": ("08-15", "6.29亿元（+21.21%）、1.49亿元（+7.48%）、1.33亿元（+4.42%）",
               "高性能功能粉体需求支持收入，毛利率回落与费用拖累利润，归母与扣非相差约0.16亿元。", "AN202608141827991787"),
    "001270": ("08-11", "2.16亿元（+7.33%）、7629.53万元（+34.72%）、7437.99万元（+35.76%）",
               "规模效应改善盈利，归母与扣非相差约192万元。", "AN202608101827815274"),
    "03750.HK": ("07-25", "2769.17亿元（+54.80%）、432.84亿元（+41.98%）、390.13亿元（+43.44%）",
                 "动力电池和储能出货扩大，归母与扣非相差约42.71亿元。", "AN202607241827324638"),
}
ALI_IR = "https://www.alibabagroup.com/en-US/ir-filings-hkex"
ALI_LSEG = "https://sa.marketscreener.com/news/china-s-alibaba-beats-quarterly-revenue-estimates-ce785ed2d98af226"
ALI_DBS = "https://www.dbs.com/insightsdirect/api/s3/dbs-buffer/article_attachment/20261120/15-46-08_Alibaba_20-Nov-2026_HK_CU.pdf"
LINK_BROKER = "https://stock.finance.sina.com.cn/stock/go.php/vReport_Show/kind/search/rptid/840810660328/index.phtml"

# Prior positions are read from the last completed report, after the memory check.
UPDATES = {
    "300502": ("累计8.0986亿元回购进展延续至上期公告，股权激励或员工持股用途。", "跌破220，盘中低211.82，CPO同类高位分化及英伟达监管不确定性拖累交易情绪。", "交易风控｜高", "利空", "看211.82和210。收盘收回220才进入修复观察，随后核验下一交易日。", ["光模块同类高位炸板，光迅科技冲板回落"], [], ["接近210支撑"], "完全有效", "原220风控线触发", "升级至破位防守，220由支撑转为修复门槛"),
    "688008": ("收盘守150。既有回购和互连芯片订单仍是基本面观察项。", "WLT减持窗口持续至2027-02-01，计划上限233万股。反弹量能连续走低。", "筹码／交易｜中", "中性", "看150至152支撑与156至158压力，缩量冲高时维持原仓位约束。", ["WLT减持窗口有效", "前期半导体上涨后的高位分化，设备及算力方向承接转弱"], [], ["接近156至158压力"], "完全有效", "收153.80，150未触发", "保留150风控线，确认158前维持观察"),
    "688017": ("正式中报仍显示机器人业务规模增长。", "收287.90跌破290，机器人高位股炸板，前三季度经营现金流同比走弱。", "行业／交易｜高", "利空", "看285和275。收回290进入修复观察，下一完整交易日再验守位。", ["经营现金流同比走弱", "人形机器人高位股天创股份炸板"], [], ["接近285支撑"], "低估风险需上调", "昨日观察线290失守，回撤2.64%", "修复失败，回到防守"),
    "688012": ("累计3.0934亿元A股回购进展延续，收盘仍在275上。", "盘中低272.30，收276.01。回购用于激励及员工持股，公司报告期非经常项目较大。", "公司／交易｜中", "中性", "盘中275失守已发生。继续看272.30与260，在收盘跌破275时提高防守等级。", ["前三季度经营现金流为负", "设备及算力方向高位股承接分化"], [], ["接近275支撑"], "低估风险需上调", "原提示失275转红，盘中踩线后收回", "今后明确区分盘中触线与收盘确认"),
    "002837": ("收39.39并守37。公司既有调研称海外毛利率较高。", "盘中冲40.66回落，五日涨幅逾20%，前三季度增收未增利。", "业绩／交易｜中", "中性", "看38.77和37，40.66为压力。继续核验盈利与存货周转。", ["前三季度收入增长而归母下滑"], [], ["接近40.66压力"], "完全有效", "收39.39，守住此前37和35", "提高日内观察位，保留35为破位线"),
    "002409": ("收94.03，近期继续走强，守住88。", "冲97.22回落，成交较上日约增39%，五日涨逾20%，三季报覆盖研报曾下调盈利预测。", "交易／预期｜中", "中性", "看91.20和88。97.22附近观察量价，冲高走弱时按组合纪律处理。", [], ["盘中高97.22为近七日新高，成交量较前日增加约39%"], ["接近97.22压力"], "完全有效", "收94.03，88风控线未触发", "增加91.20短线观察"),
    "688300": ("收92.30，连续两日收在88上。既有散热粉体募投仍待表决。", "募投和转债风险延续，转债异常提示针对债券。关联销售65.45%是披露估算比例，仍需核验实际成交及转股。", "筹码／交易｜高", "中性", "看89.98与88，观察94.67。满足次日守88条件，仍受组合红色约束。", ["转债转股供给及历史转债交易带来潜在筹码压力"], ["已有转债交易风险公告"], ["接近94.67压力"], "完全有效", "次日全日守88并收92.30", "88修复确认，保留转债与审批约束"),
    "001270": ("收79.30，盘中低78.48，仍高于此前76防守位。", "缩量回落，三季度利润下滑及减值压力延续。", "业绩／交易｜中", "中性", "看78和76，若收盘失76提高防守等级。", ["三季度归母和扣非下降"], [], ["接近82.89压力"], "完全有效", "收79.30，76风控线未触发", "保留76防守线"),
    "03750.HK": ("A股拟注销回购累计68.1049亿元，H股全日守320。", "收323.20持平，330.60以上有待确认，回购成交发生于A股。", "公司／交易｜中", "中性", "看320与305.2，331为压力，观察H股量价承接。", [], [], ["接近331压力"], "完全有效", "全日守320，收盘持平", "延续修复确认观察"),
    "09988.HK": ("H股收于86.20，9月季度AI云与计算服务收入同比增长53%。", "盘中低85.25，隔夜ADR低于前收，非GAAP盈利低于一致预期。", "业绩／外围｜中", "利空", "看86与85.25，次看82。收盘失86提高防守等级。", [], [], ["接近86支撑"], "完全有效", "盘中失86，收盘守86.20", "同时记录盘中触线和收盘确认"),
}

SOURCES = [
    ("A股两市成交16283亿元，沪深京约1.65万亿元，沪深京3534涨、1866跌、16跌停。短线池封板88只、封板率71.5%、晋级率16.5%。", "https://www.dabanke.com/index-20261203.html"),
    ("沪深股指及科创50收盘交叉核对，科创50跌1.04%。", "https://news.10jqka.com.cn/20261203/c682500984.shtml"),
    ("腾讯日K复盘十只持仓，澜起采用不复权口径。腾讯港股指数，恒指-0.56%、恒生科技-0.64%。", "https://qt.gtimg.cn/q=r_hkHSI,r_hkHSTECH"),
    ("12月3日美股纳指综合+0.34%、标普500+0.06%、道指-0.20%，美债10年约5.08%。", "https://apnews.com/article/0db2db40f8cd6c091c4a099bd5dea407"),
    ("12月3日Yahoo日线核对，QQQ约+0.89%、SOXX+4.35%、NVDA-0.76%、BABA -1.11%，美元指数约105.05。", "https://finance.yahoo.com/quote/SOXX/history/"),
    ("同期近月WTI约84.36、COMEX黄金约3757.30美元。股指期货北京时间06:00的独立点位缺少可核对时间戳。", "https://finance.yahoo.com/quote/CL=F/history/"),
    ("12月3日人民币中间价6.7052，较前一交易日调升27个基点。", "https://www.chinamoney.com.cn/chinese/bkccpr/index.html"),
    ("美国参议院银行委员会12月3日举行AI出口管制监督听证。作为监管不确定性跟踪，尚无同日新规则供本轮确认。", "https://www.banking.senate.gov/hearings/protecting-americas-ai-advantage-oversight-of-us-export-controls"),
    ("澜起WLT减持计划原公告。", "https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0924/2026092401471_c.pdf"),
    ("新易盛12月2日披露回购进展。", "https://pdf.dfcfw.com/pdf/H2_AN202612021832301473_1.pdf"),
    ("中微12月1日披露回购进展。", "https://pdf.dfcfw.com/pdf/H2_AN202611301832220664_1.pdf"),
    ("宁德12月2日披露A股回购进展，所购股份拟用于注销。", "https://pdf.dfcfw.com/pdf/H2_AN202612021832308730_1.pdf"),
    ("联瑞12月3日股东会材料承接前期募投事项，联瑞转债的异常提示适用于债券。", "https://data.eastmoney.com/notices/detail/688300/AN202612021832309874.html"),
    ("阿里IR列11月19日季度业绩及12月1日中报，后者覆盖同一财季。", ALI_IR),
    ("阿里营收一致预期来源为LSEG，经路透转述。", ALI_LSEG),
    ("星展覆盖报告记录阿里调整后净利润低于其所引一致预期约23%。", ALI_DBS),
    ("联瑞中报预期参考申万宏源8月23日覆盖报告，对单季评价为基本符合预期。", LINK_BROKER),
]

def pct(old, new):
    return round((new / old - 1) * 100, 2)


def quote(code):
    mode = "none" if code == "688008" else "qfq"
    symbol = SYMBOLS[code]
    url = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?" + urlencode(
        {"param": f"{symbol},day,,{TRADE_DATE},18,{mode}"}
    )
    with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=15) as response:
        values = json.load(response)["data"][symbol]
    fields = ("open", "close", "high", "low", "volume")
    rows = [
        {"date": row[0], **dict(zip(fields, map(float, row[1:6])))}
        for row in (values.get("qfqday") or values["day"]) if row[0] <= TRADE_DATE
    ]
    if len(rows) < 16 or rows[-1]["date"] != TRADE_DATE:
        raise RuntimeError(f"{code}: incomplete {TRADE_DATE} close")
    return rows


def earning(code):
    if code == "09988.HK":
        return ("正式季度业绩已披露", "不及预期",
                "11月19日发布9月季度业绩，12月1日发布同一报告期中报。收入2715.19亿元（+10%），归属普通股股东净利645.35亿元（约+207%），投资收益拉动GAAP利润。非GAAP净利199.09亿元（+92%）。AI云与计算服务收入609.73亿元（+53%）。收入较LSEG高约0.63%，调整后每ADS收益8.10元低于路透所引11.16元预期，星展引用的调整后净利一致预期亦落空约23%。按调整后盈利分类，交易继续观察86。")
    date, metrics, driver, _ = EARNINGS[code]
    result = "符合预期" if code == "688300" else "无可靠预期"
    comparison = ("申万宏源覆盖报告评价二季度基本符合预期。"
                  if code == "688300" else "未取得同口径可核验预期，预期差无法可靠判断。")
    return ("正式半年报已披露", result,
            f"2026-{date}正式半年报，营收、归母、扣非依次为{metrics}。{driver}{comparison}今日仓位按总阀门和个股关键位执行。")


def build(prior, quotes, now):
    holdings, items = [], []
    for old in prior["holdings"]:
        code = old["code"]
        bull, bear, level, judgement, action, red, orange, yellow, verdict, check, adjust = UPDATES[code]
        rows = quotes[code]
        row, closes = rows[-1], [x["close"] for x in rows]
        d1, d3, d5 = (pct(closes[-1 - n], closes[-1]) for n in (1, 3, 5))
        red_hits = red + (["3日涨幅超过25%或5日涨幅超过35%"] if d3 > 25 or d5 > 35 else [])
        orange_hits = orange + (["5日涨幅超过20%"] if d5 > 20 else [])
        risk = "红色" if len(red_hits) >= 2 else "橙色" if len(orange_hits) >= 2 else "黄色" if yellow else "无"
        risk_note = "。".join(red_hits + orange_hits + yellow)
        if len(red_hits) >= 3:
            risk_note = "高位踩踏风险。"+risk_note
        status, result, note = earning(code)
        holdings.append({
            **old, "last_trade_date": TRADE_DATE, "last_close": row["close"],
            "one_day_pct": d1, "three_day_pct": d3, "five_day_pct": d5,
            "day_high": row["high"], "day_low": row["low"], "turnover_volume": int(row["volume"]),
            "bull": bull, "bear": bear, "message_level": level, "judgement": judgement,
            "action": action, "risk_level": risk, "risk_note": risk_note,
            "high_position_screen": {"red": red_hits, "orange": orange_hits, "yellow": yellow},
            "earnings_status": status, "earnings_expectation_result": result, "earnings_note": note,
        })
        prior_direction = old["judgement"]
        actual_direction = "上涨" if d1 > 0 else "下跌" if d1 < 0 else "持平"
        direction_match = (
            "方向一致" if ("利空" in prior_direction and d1 < 0) or ("利多" in prior_direction and d1 > 0)
            else "方向相反" if "利空" in prior_direction or "利多" in prior_direction
            else "中性判断"
        )
        items.append({
            "name": old["name"], "code": code, "morning_risk": old["risk_level"],
            "morning_judgement": prior_direction, "morning_close": old["last_close"],
            "prior_action": old["action"], "review_price_date": TRADE_DATE,
            "review_close": row["close"], "review_move_pct": d1, "direction_check": f"{actual_direction}，{direction_match}",
            "verification": verdict, "trigger_check": check, "logic_adjustment": adjust,
        })
    counts = Counter(item["verification"] for item in items)
    up = sum(item["review_move_pct"] > 0 for item in items)
    down = sum(item["review_move_pct"] < 0 for item in items)
    review = {
        "generated_at": now, "prior_generated_at": prior["generated_at"],
        "review_window": "以12月3日A/H完整收盘复盘12月3日06:00版",
        "summary": {
            "reviewed_count": len(items), "exact_effective": counts["完全有效"],
            "useful_but_conservative": counts["方向偏保守但操作有效"],
            "repair_upgrade": counts["修复有效需上调观察"], "underestimated_risk": counts["低估风险需上调"],
            "main_read": f"组合涨{up}只、跌{down}只、平{len(items)-up-down}只。红色总阀门约束新仓。新易盛220触发，绿的谐波290失守，中微盘中触发275后收回。联瑞已确认守88。",
        },
        "items": items,
        "logic_corrections": ["防守线分盘中与收盘两种记录。市场成交进一步下降，跌停回升，延长组合买入约束。重回关键位后等下一完整交易日确认。"],
    }
    sources = SOURCES + [
        (f"{next(h['name'] for h in holdings if h['code'] == code)} 2026年正式半年报", f"https://pdf.dfcfw.com/pdf/H2_{article}_1.pdf")
        for code, (_, _, _, article) in EARNINGS.items()
    ]
    sources.append(("公告检索覆盖沪深持仓及宁德A股同步披露，另查阿里IR。联瑞会议材料上一版已纳入。截至06:00，持仓未见重大新增利多/利空。北向净流和两融、龙虎榜承接缺少完整可比口径，相关触发项暂未计分。", "https://www.cninfo.com.cn/new/index"))
    return {
        "generated_at": now, "window": "截至北京时间2026-12-04 06:00，使用12月3日A/H收盘及该夜美股常规时段",
        "risk_level": "红色", "gate": "红色防守。两市成交缩量，跌停家数增加，核心持仓失守。组合风险预算0%至5%，新增仓位、题材交易和摊低均为0。",
        "top_attention": [
            {"name": "新易盛", "reason": "跌3.53%并失220，盘中低211.82。下一观察点是210及220能否收复。"},
            {"name": "绿的谐波", "reason": "跌2.64%并失290。机器人高位股分化，先看285和275的承接。"},
            {"name": "联瑞新材", "reason": "连续两日守88，收92.30。五日涨逾30%，仍需观察转债筹码及项目表决。"},
        ],
        "holdings": holdings, "accuracy_review": review, "memory_path": MEMORY,
        "sources_or_notes": [f"{label} {url}" for label, url in sources],
        "macro_radar": {
            "date": REPORT_DATE, "window": "06:00盘前", "warning": "橙色",
            "state": "S3 震荡精选（修复受阻）", "radar_score": 46.9,
            "MSS": 32, "MBS": 57, "FRS": 50, "TES": 52, "ET": 45,
            "note": "分数和ET为基于可得指标的估计。红盘家数仍多，成交较前日减10.4%，跌停增至16家，连板晋级率16.5%。海外半导体ETF反弹，英伟达和阿里ADR仍弱。",
        },
    }


def render(report):
    e = html.escape
    close_label = report.get("close_label", "12月3日收盘")
    alert = report.get("alert", "新易盛和绿的谐波分别失守220和290。六板股证通电子断板，高速光模块及部分机器人高位股炸板。十只均未触发3日涨幅超25%或5日超35%的硬阈值。各股预警按表内独立触发项判断。")
    disclosure = report.get("disclosure", "截至06:00，例行持仓公告复查未见重大新增利多/利空。以下列示仍影响判断的已知事项和最新量价。")
    plan = report.get("risk_plan", "09:45看市场宽度及新易盛210、绿的285、联瑞88。若跌停继续扩张或核心持仓再破位，优先降低风险。仅在关键位和市场承接经下一完整交易日确认后复评总阀门，题材交易暂停。")
    cells = lambda values: "<tr>" + "".join(f"<td>{e(str(value))}</td>" for value in values) + "</tr>"
    table = lambda headers, rows: '<div class="scroll"><table><thead><tr>' + "".join(
        f"<th scope='col'>{e(title)}</th>" for title in headers
    ) + "</tr></thead><tbody>" + "".join(cells(row) for row in rows) + "</tbody></table></div>"
    holdings = table(
        ("股票 / 持仓", close_label, "3日 / 5日", "利多", "利空", "二季度/半年报预期差", "消息级别 / 判断 / 筛查", "今日关注位"),
        ((f"{h['name']} {h['code']} · {h['position']}", f"{h['last_close']:.2f} / {h['one_day_pct']:+.2f}%",
          f"{h['three_day_pct']:+.2f}% / {h['five_day_pct']:+.2f}%", h["bull"], h["bear"],
          f"{h['earnings_status']} · {h['earnings_expectation_result']}。{h['earnings_note']}",
          f"{h['message_level']} · {h['judgement']} · {h['risk_level']}。{h['risk_note']}", h["action"])
         for h in report["holdings"]),
    )
    review = report["accuracy_review"]
    review_table = table(
        ("股票", "前收 → 实际收盘", "前版判断 / 实际方向", "交易约束验证", "校准"),
        ((i["name"], f"{i['morning_close']:.2f} → {i['review_close']:.2f} ({i['review_move_pct']:+.2f}%)",
          f"{i['morning_judgement']} / {i['direction_check']}", f"{i['verification']}。{i['trigger_check']}", i["logic_adjustment"])
         for i in review["items"]),
    )
    cards = "".join(f"<article><h3>{e(x['name'])}</h3><p>{e(x['reason'])}</p></article>" for x in report["top_attention"])
    source_items = []
    for source in report["sources_or_notes"]:
        label, sep, url = source.rpartition(" https://")
        source_items.append(f'<li><a href="{e("https://" + url)}">{e(label)}</a></li>' if sep else f"<li>{e(source)}</li>")
    radar = report["macro_radar"]
    embedded_review = json.dumps(review, ensure_ascii=False).replace("<", "\\u003c")
    return f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>持仓利多利空监控 · {REPORT_DATE}</title>
<style>
body{{margin:0;background:#101826;color:#e9eef7;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}}main{{max-width:1500px;margin:auto;padding:24px}}
section,article{{padding:16px 20px;background:#172337;border:1px solid #344766;border-radius:12px;margin:14px 0}}
header{{padding:18px 20px;border-left:5px solid #ff696e;background:#1c273b}}h1,h2,h3,p{{margin:0 0 10px}}p:last-child{{margin:0}}
.alert{{border-left:5px solid #ff696e}}.orange{{color:#ffbf77}}.red{{color:#ffa0a3}}.grid{{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}}.grid article{{margin:0}}
.scroll{{overflow:auto}}table{{width:100%;min-width:900px;border-collapse:collapse}}th,td{{padding:10px;vertical-align:top;text-align:left;border-bottom:1px solid #344766}}th{{background:#253953}}a{{color:#b0daff}}small{{color:#becde2}}
@media(max-width:700px){{main{{padding:12px}}.grid{{grid-template-columns:1fr}}}}
</style></head><body><main>
<header><small>{e(report['window'])} · 生成于 {e(report['generated_at'])}</small><h1>持仓利多利空监控</h1>
<p class="red"><strong>总阀门</strong>　{e(report['gate'])}</p></header>
<section class="alert"><h2>今日高危预警</h2><p>{e(alert)}</p></section>
<h2>需要重点注意的3只股票</h2><div class="grid">{cards}</div>
<section><h2>持仓明细</h2><p>{e(disclosure)}</p>{holdings}</section>
<section><h2>风险预案</h2><p><strong>宏观环境与A股情绪雷达</strong>　<span class="{('red' if radar['warning'] == '红色' else 'orange')}">{e(radar['warning'])} · {e(radar['state'])}</span></p>
<p>RadarScore {radar['radar_score']} · MSS {radar['MSS']} / MBS {radar['MBS']} / FRS {radar['FRS']} / TES {radar['TES']} / ET {radar['ET']}</p>
<p>{e(radar['note'])}</p><p>{e(plan)}</p></section>
<section id="accuracy-review"><h2>判断正确性验证 / 逻辑校准</h2><p>{e(review['review_window'])} · 基准报告 {e(review['prior_generated_at'])}</p>
<p>{e(review['summary']['main_read'])}</p>{review_table}
<p>{e(review['logic_corrections'][0])}</p></section>
<section><h2>来源 / 数据缺口说明</h2><ul>{''.join(source_items)}</ul></section>
<script type="application/json" id="accuracy-review-data">{embedded_review}</script></main></body></html>
'''


def validate(report, review, page, market):
    assert len(report["holdings"]) == 10
    assert {h["code"] for h in report["holdings"]} == set(SYMBOLS)
    assert len(report["top_attention"]) == 3 and len(review["items"]) == 10
    assert report["accuracy_review"] == review
    assert all(rows[-1]["date"] == TRADE_DATE for rows in market["quotes"].values())
    assert all(h["earnings_note"] for h in report["holdings"])
    assert '<meta charset="utf-8">' in page and page.rstrip().endswith("</html>")
    assert json.loads(page.split('id="accuracy-review-data">', 1)[1].split("</script>", 1)[0]) == review
    assert not any(x in page or x in json.dumps(report, ensure_ascii=False) for x in BAD)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--prior", type=Path, default=ROOT / "latest.json")
    parser.add_argument("--output", type=Path, default=ROOT)
    args = parser.parse_args()
    prior = json.loads(args.prior.read_text(encoding="utf-8-sig"))
    if not prior["generated_at"].startswith(TRADE_DATE):
        raise ValueError("12月4日复盘需要12月3日盘前报告")
    with ThreadPoolExecutor(max_workers=5) as pool:
        quotes = dict(zip(SYMBOLS, pool.map(quote, SYMBOLS)))
    now = datetime.now(TZ).replace(microsecond=0)
    stamp = now.strftime("%Y%m%d_%H%M%S")
    market = {"generated_at": now.isoformat(), "quotes": quotes}
    report = build(prior, quotes, now.isoformat())
    review = report["accuracy_review"]
    page = render(report)
    validate(report, review, page, market)
    out = args.output
    archive = out / "archive"
    archive.mkdir(parents=True, exist_ok=True)
    dump = lambda value: json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    files = {
        archive / f"automation_2_holdings_{stamp}.html": page,
        archive / f"automation_2_holdings_review_{stamp}.json": dump(review),
        out / "market_tencent_20261204.json": dump(market),
        out / "review_latest.json": dump(review), out / "latest.json": dump(report), out / "latest.html": page,
    }
    for dest, content in files.items():
        if any(marker in content for marker in BAD):
            raise ValueError(f"Invalid encoding markers: {dest}")
        temp = dest.with_name(f".{dest.name}.{os.getpid()}.tmp")
        temp.write_bytes(content.encode("utf-8"))
        os.replace(temp, dest)
    for dest, content in files.items():
        assert dest.read_bytes().decode("utf-8") == content
    print(stamp)


if __name__ == "__main__":
    main()
