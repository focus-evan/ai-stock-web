"""Read-only T-desk snapshot. Use python -B -X utf8 read_daily.py [--summary | --brief]."""
import argparse
import inspect
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
COMMAND = "docker exec -i app_api_main python -B -"


def collect(owner, floor):
    import ast
    import datetime as dt
    import os
    from collections import Counter
    from decimal import Decimal
    from pathlib import Path
    import pymysql

    zone = dt.timezone(dt.timedelta(hours=8))

    def stamp(v):
        if not v:
            return None
        s = str(v).strip().replace("/", "-").replace("Z", "+00:00")
        try:
            t = (dt.datetime.strptime(s, "%Y%m%d%H%M%S") if s.isdigit() and len(s) == 14
                 else dt.datetime.fromisoformat(s))
            return t.astimezone(zone) if t.tzinfo else t.replace(tzinfo=zone)
        except (ValueError, TypeError):
            return None

    def iso(v):
        t = stamp(v)
        return t.isoformat(timespec="seconds") if t else None

    def obj(value):
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except ValueError:
                return {}
        return value if isinstance(value, dict) else {}

    def pick(o, *fields):
        return {k: o.get(k) for k in fields if isinstance(o.get(k), (bool, str, int, float, Decimal))}

    # Read only declared exchange calendar constants. Never import server application modules.
    def calendar_constants(name, keys):
        path = Path("/srv/app/api") / (name + ".py")
        result = {}
        try:
            for n in ast.parse(path.read_text("utf-8")).body:
                if isinstance(n, ast.Assign) and len(n.targets) == 1:
                    key = getattr(n.targets[0], "id", None)
                    if key in keys:
                        result[key] = ast.literal_eval(n.value)
        except (OSError, ValueError, SyntaxError):
            return {}
        return result

    cn = calendar_constants("trading_calendar", ("HOLIDAY_RANGES",)).get("HOLIDAY_RANGES", {})
    hk = calendar_constants("stock_unwind_execution", ("HK_HOLIDAYS", "HK_HALF_DAYS"))

    def trading_day(day, market):
        if market == "HKD":
            if day.year != 2026 or not all(k in hk for k in ("HK_HOLIDAYS", "HK_HALF_DAYS")):
                return None
            return day.weekday() < 5 and day.isoformat() not in hk["HK_HOLIDAYS"]
        if market != "CNY" or day.year not in cn:
            return None
        return day.weekday() < 5 and not any(a <= day.isoformat()[5:] <= b for a, b in cn[day.year])

    def previous(day, market):
        for delta in range(1, 25):
            prior = day - dt.timedelta(days=delta)
            opened = trading_day(prior, market)
            if opened is None:
                return None
            if opened:
                return prior.isoformat()
        return None

    def phase(t, market):
        yes = trading_day(t.date(), market)
        if yes is None:
            return "日历未覆盖"
        if not yes:
            return "休市"
        clock = t.strftime("%H:%M")
        if clock < "09:30":
            return "盘前"
        if clock < ("12:00" if market == "HKD" else "11:30"):
            return "上午连续交易"
        if market == "HKD" and t.date().isoformat() in hk["HK_HALF_DAYS"]:
            return "半日市已结束"
        if clock < "13:00":
            return "午间休市"
        if clock < ("16:00" if market == "HKD" else "14:57"):
            return "下午连续交易"
        return "连续交易结束"

    def ccy(code):
        return {5: "HKD", 6: "CNY"}.get(len(code), "待核") if code.isdigit() else "待核"

    conn = pymysql.connect(
        host=os.environ["MYSQL_HOST"], port=int(os.getenv("MYSQL_PORT", "3306")),
        user=os.environ["MYSQL_USER"], password=os.environ["MYSQL_PASSWORD"],
        database=os.environ.get("MYSQL_DATABASE") or os.environ["MYSQL_DB"],
        charset="utf8mb4", cursorclass=pymysql.cursors.DictCursor,
        autocommit=False, connect_timeout=6, read_timeout=10, write_timeout=6)
    try:
        c = conn.cursor()
        c.execute("START TRANSACTION READ ONLY")
        def query(sql, args):
            if not sql.lstrip().upper().startswith("SELECT "):
                raise ValueError("only SELECT")
            c.execute(sql, args)
            return list(c.fetchall())
        def first(sql, args):
            return next(iter(query(sql, args)), {})

        start = dt.datetime.now(zone)
        day = start.date().isoformat()
        positions = query("""
            SELECT w.stock_code,w.stock_name,w.buy_shares,w.buy_price,w.updated_at watch_updated,
                a.id aid,a.status,a.baseline_shares,a.baseline_cost_price,a.current_shares,
                a.effective_cost,a.cash_pool,a.open_sold_shares,a.open_sell_amount,
                a.cumulative_cost_reduction,a.last_trade_at,
                s.logic_broken,s.review_line_pct,s.max_wait_days,s.wait_start_date,
                s.add_budget,s.updated_at settings_updated
            FROM combined_watchlist w LEFT JOIN stock_unwind_account a
                ON a.watchlist_id=w.id AND a.user_id=w.user_id
            LEFT JOIN stock_unwind_settings s ON s.account_id=a.id
            WHERE w.user_id=%s AND w.status=1 ORDER BY w.stock_code,w.id""", (owner,))
        risk = first("""SELECT JSON_UNQUOTE(JSON_EXTRACT(config_json,'$.confirmed_at')) confirmed_at,
            JSON_LENGTH(config_json) fields FROM stock_unwind_portfolio_risk WHERE user_id=%s""",(owner,))
        archives = first("""SELECT SUM(a.status='closed') closed, SUM(a.status='inactive') inactive,
            SUM(a.status='active' AND (w.id IS NULL OR w.status<>1)) unmatched
            FROM stock_unwind_account a LEFT JOIN combined_watchlist w
            ON w.id=a.watchlist_id AND w.user_id=a.user_id WHERE a.user_id=%s""",(owner,))
        trades = query("""
            SELECT t.account_id aid,a.status,a.stock_code,t.trade_date,t.side,t.shares,t.fees,
                t.cost_reduction,t.cash_change,t.gross_amount
            FROM stock_unwind_trade t JOIN stock_unwind_account a ON a.id=t.account_id
            WHERE a.user_id=%s AND a.status IN ('active','closed') AND t.trade_date<=%s
            ORDER BY t.trade_date,t.id""",(owner,day))

        # a.id is obtained only from this owner's active registration. All child reads stay in that scope.
        def load_one(a):
            arg = (a["aid"],day)
            a["daily"] = first("""SELECT trading_date,generated_at,current_price,analysis_data
                FROM stock_unwind_daily_analysis WHERE account_id=%s AND trading_date<=%s
                ORDER BY trading_date DESC LIMIT 1""",arg)
            a["execution"] = first("""SELECT trading_date,updated_at,plan_data,signal_data,review_data
                FROM stock_unwind_execution_day WHERE account_id=%s AND trading_date<=%s
                ORDER BY trading_date DESC LIMIT 1""",arg)
            a["manual"] = first("""SELECT trading_date,JSON_EXTRACT(review_data,'$.announcement') ann,
                JSON_EXTRACT(review_data,'$.fundamental') fund,JSON_EXTRACT(review_data,'$.sector') sector,
                JSON_UNQUOTE(JSON_EXTRACT(review_data,'$.reviewed_at')) checked,
                CHAR_LENGTH(TRIM(JSON_UNQUOTE(JSON_EXTRACT(review_data,'$.evidence')))) evidence_len
                FROM stock_unwind_risk_review WHERE account_id=%s AND trading_date<=%s
                ORDER BY trading_date DESC LIMIT 1""",arg)
            obs = first("""SELECT trading_date,observed_at,signal_data FROM stock_unwind_observation
                WHERE account_id=%s AND trading_date<=%s AND observed_at<=%s
                ORDER BY trading_date DESC,observed_at DESC,id DESC LIMIT 1""",(*arg,start.replace(tzinfo=None)))
            a["obs"] = obs
            if obs and str(obs["trading_date"]) >= floor:
                a["obs_stats"] = first("""SELECT COUNT(*) n, MIN(observed_at) first_seen,
                    SUM(JSON_UNQUOTE(JSON_EXTRACT(signal_data,'$.action'))='WAIT') waiting,
                    SUM(JSON_UNQUOTE(JSON_EXTRACT(signal_data,'$.validation_status'))='shadow') shadow
                    FROM stock_unwind_observation WHERE account_id=%s AND trading_date=%s AND observed_at<=%s""",
                    (a["aid"],obs["trading_date"],start.replace(tzinfo=None)))
        for a in positions:
            if a["status"] == "active":
                load_one(a)
    finally:
        conn.rollback()
        conn.close()

    now = dt.datetime.now(zone)
    if now.date() != start.date():
        raise RuntimeError("snapshot day changed")
    def ledger(rows):
        def total(field, sides):
            return sum((r[field] or Decimal(0)) for r in rows if r["side"] in sides)
        sides = ("sell","buy")
        counts = Counter(r["side"] for r in rows)
        return {
            "登记笔数":len(rows),"最近登记交易日":max((str(r["trade_date"]) for r in rows),default=None),
            "反T卖出笔数":counts["sell"],"已回补笔数":counts["buy"],
            "已结算T净收益":total("cost_reduction",("buy",)),
            "反T登记费用":total("fees",sides),"全部登记费用":total("fees",("sell","buy","add","reduce")),
            "费用为零或缺失笔数":sum(not r["fees"] for r in rows),
            "补仓笔数":counts["add"],"普通减仓笔数":counts["reduce"],
        }
    def f(v):
        return float(v or 0)
    def version(a):
        vals=[]
        for k in ("baseline_shares","baseline_cost_price","current_shares","open_sold_shares",
                  "open_sell_amount","cash_pool","last_trade_at"):
            x=a[k]
            vals.append(str(float(x) if isinstance(x,Decimal) else x))
        return "|".join(vals)
    def same_day(v):
        return bool(stamp(v) and stamp(v).date()==now.date())
    def fresh(v):
        t = stamp(v)
        return bool(t and same_day(v) and 0 <= (now-t).total_seconds() <= 120)

    def describe(a):
        market=ccy(a["stock_code"])
        period=phase(now,market)
        prior=previous(now.date(),market)
        active=a.get("status")=="active"
        qty=a["current_shares"] if active else a["buy_shares"]
        cost=a["effective_cost"] if active else a["buy_price"]
        tr=[r for r in trades if r["aid"]==a["aid"]]
        daily=a.get("daily",{})
        data=obj(daily.get("analysis_data"))
        tech=obj(data.get("technical"))
        analysis_day=str(daily.get("trading_date") or "")
        asof=str(tech.get("as_of") or "")[:10]
        is_close=bool(analysis_day and analysis_day==asof and tech.get("is_intraday") is False
                      and not tech.get("data_stale") and f(daily.get("current_price"))>0)
        closed_today=trading_day(now.date(),market) and now.strftime("%H:%M")>=(
            "12:10" if market=="HKD" and day in hk.get("HK_HALF_DAYS",()) else
            "16:10" if market=="HKD" else "15:10")
        expected=day if closed_today else prior
        daily_ok=bool(is_close and expected and asof==expected)
        execution=a.get("execution",{})
        plan=obj(execution.get("plan_data"))
        running=obj(execution.get("signal_data"))
        limits=obj(running.get("rotation_limits"))
        # Only project verified account limits onto the reader's local copy.
        # After close the classifier uses the last analysis, never a live price.
        same_policy = (limits.get("allow_full_rotation") is True
                       and limits.get("baseline_shares")==plan.get("baseline_shares")==a["baseline_shares"]
                       and limits.get("lot_size")==plan.get("lot_size") and f(limits.get("lot_size"))>0
                       and limits.get("max_open_shares")==a["baseline_shares"]
                       and limits.get("core_floor_shares")==0
                       and 0<=f(limits.get("round_trip_max"))<=f(a["baseline_shares"])
                       and str(execution.get("trading_date"))==day)
        if same_policy:
            policy=pick(limits,"allow_full_rotation","round_trip_max","max_open_shares","core_floor_shares")
            if limits.get("spread_rotation") is True:
                policy["spread_rotation"]=True
                if obj(limits.get("rotation_gate")).get("advisory") is True:
                    policy["rotation_gate"]=limits["rotation_gate"]
            plan={**plan,**policy}
            next_zone=obj(plan.get("next_rotation"))
            if next_zone and policy.get("spread_rotation") and not a["open_sold_shares"] and qty==a["baseline_shares"]:
                plan.update(pick(next_zone,"sell_zone_low","sell_zone_high","buyback_price"),sell_shares=0)
            if data and data.get("lot_size")==limits["lot_size"]:
                data={**data,**policy}
        closing=obj(execution.get("review_data"))
        plan_at=stamp(plan.get("generated_at"))
        plan_end=stamp(plan.get("valid_until"))
        interval=bool(prior and str(execution.get("trading_date"))==day and
                      plan.get("trading_date")==day and plan.get("basis_date")==prior and
                      plan_at and plan_at.date()==now.date() and plan_at<=now and plan_end and
                      plan_end.date()==now.date() and plan_end>now and
                      plan.get("baseline_shares")==a["baseline_shares"] and
                      abs(f(plan.get("baseline_cost_price"))-f(a["baseline_cost_price"]))<.0001)
        obs=a.get("obs",{})
        osig=obj(obs.get("signal_data"))
        od=str(obs.get("trading_date") or "")
        in_range=bool(od and floor<=od<=day)
        current=period in ("上午连续交易","下午连续交易")
        onday=in_range and od==day
        quote=obj(osig.get("quote"))
        bid,ask,price=[f(quote.get(k)) for k in ("bid","ask","price")]
        age_ok=bool(onday and fresh(quote.get("as_of")) and fresh(osig.get("checked_at")))
        good_book=bool(0<bid<=ask and price>0 and max(abs(bid/price-1),abs(ask/price-1))<=.03)
        same_signal=bool(onday and osig.get("phase")=="intraday" and running.get("phase")=="intraday"
            and osig.get("checked_at")==running.get("checked_at")
            and osig.get("account_version")==running.get("account_version")==version(a)
            and osig.get("action")==running.get("action")
            and stamp(osig.get("valid_until")) and now<stamp(osig["valid_until"])
            and not osig.get("invalidated") and not osig.get("risk_event"))
        ref=f(obj(plan.get("technical")).get("current_price"))
        quote_consistent=bool(ref>0 and abs(f(quote.get("prev_close"))/ref-1)<=.02 and
                              str(obj(plan.get("technical")).get("as_of") or "")[:10]==prior)
        fresh_observation=bool(current and interval and same_signal and age_ok and good_book and quote_consistent)
        manual=a.get("manual",{})
        manually_checked=stamp(manual.get("checked"))
        manual_verdicts=[str(manual.get(k) or "").strip('"') for k in ("ann","fund","sector")]
        manual_today=bool(str(manual.get("trading_date") or "")==day and manually_checked and
                          0<=(now-manually_checked).total_seconds()<=86400)
        manual_state=("blocked" if manual_today and "blocked" in manual_verdicts else
                      "clear" if manual_today and all(x=="clear" for x in manual_verdicts)
                      and (manual.get("evidence_len") or 0)>=10 else "unknown")
        review=obj(data.get("review"))
        fund=obj(data.get("fundamentals"))
        gate=obj(data.get("rotation_gate"))
        emotion=obj(data.get("market_emotion"))
        risk_obs=osig.get("risk_status") if fresh_observation else None
        observed_label=None
        if fresh_observation:
            if osig.get("validation_status")=="shadow" or osig.get("suggested_action"):
                observed_label="模拟观察"
            elif osig.get("action")=="WAIT":
                observed_label="系统等待"
            else:
                observed_label="仅供人工复核，未核券商"
        hard, missing = [], []
        if not active or qty is None or cost is None or a["buy_shares"]!=qty or abs(f(cost)-f(a["buy_price"]))>.001:
            hard.append("登记股数或成本与解套账本不一致。")
        if active and ((qty or 0)+(a["open_sold_shares"] or 0)!=a["baseline_shares"] or
            sum((1 if r["side"]=="sell" else -1)*r["shares"] for r in tr
                if r["side"] in ("sell","buy")) != (a["open_sold_shares"] or 0)):
            hard.append("已卖、已回补和待接股数不一致。")
        if manual_state=="blocked":
            hard.append("当日人工风险审查已拦截。")
        if not daily_ok or data.get("strategy_version")!="unwind-v2":
            missing.append("完整日线缺失、过期或版本待核。")
        if not interval:
            missing.append("没有与前一交易日及持仓基准匹配的有效预案。")
        if not current and period!="盘前":
            missing.append(period)
        # Compare the actual persisted decision and book as well as its timestamp.
        matched=fresh_observation and all(
            running.get(k)==osig.get(k) for k in ("quote","limit_price","shares","validation_status",
                                                   "risk_status","suggested_action","rotation"))
        if matched and (risk_obs!="clear" or osig.get("suggested_action") or
                        osig.get("validation_status")=="shadow"):
            matched=False
        # The opening plan can contain a newer decision than yesterday's
        # close. Only a completed, dated review can supersede a prior research hold.
        today_fund=obj(plan.get("fundamentals"))
        today_review=obj(plan.get("review"))
        prior_trigger=stamp(review.get("triggered_at"))
        current_trigger=stamp(today_review.get("triggered_at"))
        previous_report=stamp(fund.get("analyzed_at"))
        same_or_newer=bool(stamp(today_fund.get("analyzed_at")) and
                           (not previous_report or stamp(today_fund.get("analyzed_at"))>=previous_report))
        advisory=bool(interval and today_fund.get("rotation_advisory") is True
                      and obj(plan.get("automatic_fundamental_review")).get("status")=="ADVISORY"
                      and same_or_newer and not today_fund.get("stale") and not today_review.get("pending")
                      and (not review.get("pending") or (today_review.get("completed") and prior_trigger
                           and current_trigger and current_trigger>=prior_trigger)))
        previous_ok=(not review.get("pending") and fund.get("verdict")=="HEALTHY"
                     and not fund.get("stale") and data.get("decision")!="REVIEW_DUE")
        spread=bool(same_policy and limits.get("spread_rotation") is True)
        history_ok=gate.get("allowed") is True or (spread and obj(plan.get("rotation_gate")).get("advisory") is True)
        preopen_ok=(period=="盘前" and interval and daily_ok and not hard and not missing
                    and (previous_ok or advisory) and history_ok
                    and (spread or data.get("decision")!="STOP_REVIEW")
                    and data.get("decision") not in ("EXIT_ADVISED","LEDGER_CHECK","BUYBACK_SUSPENDED"))
        def analysis_view(v):
            # Only pass the fields used by the UI's classifier, never copy research documents.
            fields=("version","basis_date","trading_date","generated_at","valid_until","baseline_shares",
                    "baseline_cost_price","lot_size","core_floor_shares","max_open_shares","sell_shares",
                    "sell_zone_low","sell_zone_high","buyback_price","pause_buy_below","cancel_sell_above",
                    "estimated_round_trip_cost_pct","estimated_fees","expected_net_reduction","decision",
                    "reason","is_special_treatment","validation_status","min_spread_pct","allow_full_rotation","round_trip_max",
                    "spread_rotation","trailing_protection")
            return {**pick(v,*fields), "review":obj(v.get("review")),
                    "automatic_fundamental_review":obj(v.get("automatic_fundamental_review")) or None,
                    "fundamentals":pick(obj(v.get("fundamentals")),"verdict","stale","rotation_advisory"),
                    "rotation_gate":obj(v.get("rotation_gate")) or None,
                    "rotation":{"blocks":obj(v.get("rotation")).get("blocks") or [],
                                "notices":obj(v.get("rotation")).get("notices") or []},
                    "technical":pick(obj(v.get("technical")),"as_of","current_price","trend","data_stale")}
        observed_review = obj(running.get("automatic_fundamental_review"))
        review_only = None
        if same_day(running.get("checked_at")) and observed_review.get("status") in ("ADVISORY","BLOCKED","INCOMPLETE","PASSED","FAILED"):
            review_only = {"checked_at":running.get("checked_at"),"automatic_fundamental_review":observed_review}
        record={**pick(a,"stock_name","stock_code","current_shares","baseline_shares","baseline_cost_price",
                         "open_sold_shares","open_sell_amount","cash_pool","effective_cost"),
                "settings":{"logic_broken":bool(a["logic_broken"])},
                "latest_analysis":analysis_view(data) if data else None,
                "execution":{"plan":analysis_view(plan) if interval else None,
                             "signal":running if interval else review_only}}
        outcome={
            "代码":a["stock_code"],"名称":a["stock_name"],"币种":market,
            "登记股数":qty,"有效每股成本":cost,"基准股数":a["baseline_shares"],
            "基准每股成本":a["baseline_cost_price"],"最近持仓登记":iso(a["watch_updated"]),
            "最近账本时间":iso(a["last_trade_at"]),"反T待回补股数":a["open_sold_shares"],
            "未回补净卖出额":a["open_sell_amount"],"滚动资金池":a["cash_pool"],
            "反T待回补均价":round(a["open_sell_amount"]/a["open_sold_shares"],4)
                    if a["open_sold_shares"] and a["open_sell_amount"] is not None else None,
            "在持累计降本":a["cumulative_cost_reduction"],"已登记流水":ledger(tr),
            "日线":{"日期":asof or None,"完整收盘价":daily.get("current_price") if is_close else None,
                   "分析生成":iso(daily.get("generated_at")),"预期已收盘日":expected,
                   "时点匹配":daily_ok,"状态":data.get("decision"),"风险级别":data.get("risk_level")},
            "风控":{"自动复核":pick(observed_review if interval or review_only else obj(data.get("automatic_fundamental_review")), "status","analyzed_at","message","checked_at","failure","retry_after"),
                   "基本面":pick(fund,"verdict","stale","analyzed_at"),"复核":pick(review,"pending","completed","triggered_at","wait_days"),
                   "人工风控最近日":manual.get("trading_date"),"当日人工风控":manual_state,
                   "日线资金情绪":pick(emotion,"trading_date","allowed","status"),
                   "日线轮动条件":pick(gate,"allowed","status","advisory"),"当日观察风控":risk_obs,
                   "个股配置":{"单独配置":bool(a["settings_updated"]),"逻辑失效":bool(a["logic_broken"]),
                   "复核线%":a["review_line_pct"] if a["review_line_pct"] is not None else -25,
                   "最长等待天数":a["max_wait_days"] if a["max_wait_days"] is not None else 90,
                   "有历史补仓预算":f(a["add_budget"])>0,"本次新增预算":0}},
            "预案参考":{"日期":plan.get("trading_date"),"基准日":plan.get("basis_date"),
                      "生成时间":iso(plan.get("generated_at")),"有效至":iso(plan.get("valid_until")),
                      "当日时段匹配":bool(interval and current),"留档类型":plan.get("origin"),
                      "当日预案基准匹配":bool(interval and daily_ok),
                      "历史规则":plan.get("decision"),"验证阶段":plan.get("validation_status"),
                      "每手股数":plan.get("lot_size"),"底仓保护股数":plan.get("core_floor_shares"),
                      "做T股数上限":plan.get("round_trip_max",plan.get("max_open_shares")) if interval or same_policy else None,
                      "失效边界参考":pick(plan,"pause_buy_below","cancel_sell_above") if interval else None,
                      "最小价差%":plan.get("min_spread_pct"),"预估费用":plan.get("estimated_fees"),
                      "最近复盘":iso(closing.get("reviewed_at")),"后台最近核验":iso(running.get("checked_at"))},
            "观察":{"起算日":floor,"最新可用日":od if in_range else None,
                    "最近留档":iso(obs.get("observed_at")),"最近报价时间":iso(quote.get("as_of")),
                    "最近留档价":quote.get("price") if f(quote.get("price"))>0 else None,
                    "盘中报价时效符合":bool(current and age_ok and good_book),
                    "状态":("仅有效观察" if fresh_observation else "非当前有效信号"),
                    "当日验证阶段":osig.get("validation_status") if fresh_observation else None,
                    "当日观察结果":observed_label,
                    "最近可用日统计":a.get("obs_stats") if in_range else None},
            "_row":record,
            "_checks":{"hard":hard,"missing":missing,"observed":matched,"preview":preopen_ok}
        }
        return outcome

    portfolio_confirmed=same_day(risk.get("confirmed_at"))
    items=[describe(a) for a in positions]
    groups=sorted(set(ccy(a["stock_code"]) for a in positions+trades))
    def latest(xs):
        return max((str(x) for x in xs if x),default=None)
    totals={}
    for cur in groups:
        regs=[i for i in items if i["币种"]==cur]
        account_trades=[r for r in trades if ccy(r["stock_code"])==cur]
        totals[cur]={"登记只数":len(regs),"交易状态":phase(now,cur),
                     "登记待回补股数":sum(i["反T待回补股数"] or 0 for i in regs),
                     "在持及归档":ledger(account_trades),
                     "当日":ledger([r for r in account_trades if str(r["trade_date"])==day]),
                     "自起算日起":ledger([r for r in account_trades if str(r["trade_date"])>=floor])}
    report={
        "状态":"只读快照","读取时间":iso(now),"时区":"Asia/Shanghai",
        "前提":["按用户确认的持仓基准和后续登记读取，实际持仓及可卖数量需要另行核实。",
              "可用资金以券商实时余额为准。沿用不追加外部资金的约束，不以截图余额自动增加做 T 预算。",
              "成交汇总只含当前及已清仓账本，已停用的旧基准流水单独保留，不重复计入。",
              "预案及历史观察不等于成交。过期、休市、缺失均不推定触发。",
              "费用仅按已登记流水汇总，零值不代表实际免收。"],
        "登记只数":len(items),"登记最近更新":latest(i["最近持仓登记"] for i in items),
        "归档及异常统计":{k:int(v or 0) for k,v in archives.items()},"组合资金已当日确认":portfolio_confirmed,
        "组合资金确认时点":iso(risk.get("confirmed_at")),"分币种汇总":totals,
        "日线日期分布":dict(Counter(i["日线"]["日期"] or "无" for i in items)),
        "日线审查分布":dict(Counter(i["日线"]["状态"] or "无" for i in items)),
        "预案日期分布":dict(Counter(i["预案参考"]["日期"] or "无" for i in items)),
        "观察起算日":floor,"最近可用观察日":latest(i["观察"]["最新可用日"] for i in items),
        "最近留档时间":latest(i["观察"]["最近留档"] for i in items),
        "有效观察只数":sum(i["观察"]["状态"]=="仅有效观察" for i in items),
        "日线匹配只数":sum(i["日线"]["时点匹配"] for i in items),
        "观察解读":"仅按最新记录核查。无起算日后记录时仅保留历史时间和价格，不复用历史信号。"
    }
    report["逐只"]=items
    return report


def main():
    parser = argparse.ArgumentParser(description="只读核验个人做T账本，不产生实盘交易指令")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--summary", action="store_true", help="仅汇总，隐藏个股资料")
    group.add_argument("--brief", action="store_true", help="优先两只及受限原因，不含账户金额")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    try:
        config = json.loads((HERE / "reader-config.json").read_text(encoding="utf-8-sig"))
        host, owner, floor = (config.get(k, "") for k in ("host", "owner", "floor"))
        if not (re.fullmatch(r"[a-zA-Z0-9_][\w.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*",host)
                and re.fullmatch(r"[\w.-]{1,64}",owner) and re.fullmatch(r"\d{4}-\d{2}-\d{2}",floor)):
            raise ValueError("Invalid local scope")
        source = "import json\nfrom decimal import Decimal\n" + inspect.getsource(collect)
        source += (
            "\ntry:\n    data=collect(" + repr(owner) + "," + repr(floor) + ")\n"
            "    print(json.dumps(data,ensure_ascii=True,allow_nan=False,"
            "default=lambda x:float(x) if isinstance(x,Decimal) else str(x)))\n"
            "except Exception as err:\n    print(json.dumps({'error':type(err).__name__}))\n"
        )
        proc = subprocess.run(
            ["ssh","-T","-o","BatchMode=yes","-o","StrictHostKeyChecking=yes",
             "-o","ConnectTimeout=10","-o","ClearAllForwardings=yes",host,COMMAND],
            input=source.encode("utf-8"),capture_output=True,timeout=75,check=False)
        if proc.returncode:
            raise ConnectionError
        item = json.loads(proc.stdout.decode("utf-8"))
        if item.get("状态")!="只读快照":
            raise ValueError("Snapshot unavailable")
        mode = "summary" if args.summary else "brief" if args.brief else "full"
        # The same compiled classifier as the page. No private snapshots are written to disk.
        result = subprocess.run(["node",str(HERE/"brief.cjs"),mode],input=proc.stdout,
                                capture_output=True,timeout=12,check=True)
        report = json.loads(result.stdout.decode("utf-8"))
        if report.get("状态")!="只读快照" or sum(report["三层统计"].values())!=item["登记只数"]:
            raise ValueError("Incomplete result")
        print(json.dumps(report,ensure_ascii=False,indent=2 if mode!="full" else None))
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(json.dumps({"状态":"读取失败","结论":"暂停建议","异常类型":type(exc).__name__,
                          "原因":"无法确认只读连接、快照时效或三层判断结果。请勿沿用之前的结果。"},ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
