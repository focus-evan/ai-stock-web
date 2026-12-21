import type { UnwindSignal } from "#src/api/strategy";
import type { UnwindAnalysisExt, UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import { rotationClear } from "../UnwindTrackingPanel/execution-signal";
import { freshUnwindQuote } from "../UnwindTrackingPanel/price-alerts";
import { beijingTime, strategyTime, timestamp } from "../UnwindTrackingPanel/strategy-time";

export const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
export function cash(v: number | undefined | null, places = 2) {
	return typeof v === "number" && Number.isFinite(v)
		? v.toLocaleString("zh-CN", { minimumFractionDigits: places, maximumFractionDigits: places })
		: "—";
}
export const titles = {
	buy: "买回已确认",
	sell: "卖出已确认",
	pending: "暂不买回",
	risk: "暂停做T",
	wait: "暂不卖出",
	skip: "只观察",
	review: "只看复盘",
};
export type Stage = keyof typeof titles;
type Signal = Omit<UnwindSignal, "validation_status"> & {
	risk_status?: string
	risk_event?: boolean
	validation_status?: string
	automatic_assessment?: { allowed: boolean, trading_date: string, checked_at: string }
};
export interface Confirmed {
	price: number
	shares: number
	until: number
}
export function session(now: Date, hk: boolean) {
	const bj = beijingTime(now);
	const weekday = new Date(`${bj.slice(0, 10)}T00:00:00Z`).getUTCDay();
	const t = bj.slice(11, 16);
	if (weekday === 0 || weekday === 6)
		return "周末";
	if (t < "09:30")
		return "盘前";
	if (t < (hk ? "12:00" : "11:30"))
		return "盘中";
	if (t < "13:00")
		return "午休";
	return t < (hk ? "16:00" : "14:57") ? "盘中" : "盘后";
}

export const tierTitles = { ready: "建议做T", waiting: "等待做T", blocked: "禁止做T" } as const;
export type Tier = keyof typeof tierTitles;

export interface Terms {
	sell: string | null
	buy: string
	shares: number
	until: number
	invalidation: string
}

function terms(plan: UnwindAnalysisExt, hk: boolean, open: boolean, limit: number, shares: number, until: number, signal?: Signal): Terms | null {
	const watch = signal?.rotation?.watch;
	const pause = plan.pause_buy_below;
	const cancel = plan.cancel_sell_above;
	const buy = open ? limit : plan.buyback_price;
	if (!positive(pause) || !positive(cancel) || !positive(buy) || !positive(limit) || !positive(shares) || !positive(until))
		return null;
	const low = open ? Math.max(pause, watch?.low ?? pause) : pause;
	const high = Math.min(buy, cancel, open ? watch?.high ?? buy : buy);
	const sellHigh = Math.min(plan.sell_zone_high ?? 0, cancel, watch?.high ?? Infinity);
	if (low > high || (open ? limit !== high : limit > sellHigh || limit <= buy))
		return null;
	const money = (v: number) => (hk ? "HK$" : "¥") + cash(v, hk ? 3 : 2);
	const band = (l: number, h: number) => `${money(l)} – ${money(h)}`;
	const stop = `跌破 ${money(pause)} 暂停回补`;
	const cancelSale = open ? "已卖待接，禁止再卖" : `突破 ${money(cancel)} 取消卖出`;
	const invalidation = [cancelSale, stop, `价格或${open ? "卖一" : "买一"}离开本次区间、持仓或风控变化、报价超时即失效。`].join("，");
	return { sell: open ? null : band(limit, sellHigh), buy: band(low, high), shares, until, invalidation };
}

function sessionEnd(now: Date, hk: boolean) {
	const bj = beijingTime(now);
	const end = bj.slice(11, 16) < "13:00" ? (hk ? "12:00" : "11:30") : (hk ? "16:00" : "14:57");
	return Date.parse(`${bj.slice(0, 10)}T${end}:00+08:00`);
}

function reviewMessage(report: NonNullable<UnwindSignal["automatic_fundamental_review"]>) {
	const at = report.analyzed_at?.slice(0, 16).replace("T", " ");
	const retry = report.retry_after ? `${report.retry_after.slice(5, 16).replace("T", " ")} 后可重试。` : "稍后自动重试。";
	const labels: Record<string, string> = { industry: "行业", company: "公司经营", valuation: "估值" };
	const detail = Object.entries(labels).flatMap(([key, label]) => report.layers?.[key] ? [label + report.layers[key]] : []).join("、");
	const date = at ? `${at} 的` : "最新";
	switch (report.status) {
		case "ADVISORY": {
			const warnings = [report.layers?.industry === "承压" && "行业长期偏弱", report.layers?.valuation === "承压" && "估值偏高"].filter(Boolean);
			return warnings.length ? `${warnings.join("、")}，仅作提醒，不单独限制做 T。` : "长期风险仅作提醒，仍要核对盘中条件。";
		}
		case "QUEUED": return "还在排队，轮到这只股票后才开始计时。";
		case "PENDING": return "系统正在更新这只股票的报告。";
		case "FAILED": return (report.failure === "TIMEOUT" ? "这次分析超时了。" : report.failure === "SAVE" ? "新报告没能保存。" : "这次没有取得有效的新报告。") + retry;
		case "INCOMPLETE": return detail ? `${date}报告还缺资料。${detail}。` : report.message || "报告资料不足，不能判断风险是否解除。";
		case "BLOCKED": return detail ? `${date}报告仍提示风险。${detail}。` : `${date}报告仍提示风险。`;
		case "PASSED": return `${at ? `${at} 的` : "最新"}报告已通过检查。买卖还要看价格和市场情况。`;
		default: return "";
	}
}

export function classify(item: UnwindPlanExt, now: Date) {
	const day = beijingTime(now).slice(0, 10);
	const signal = item.execution?.signal as Signal | undefined;
	const plan = item.execution?.plan as UnwindAnalysisExt | undefined;
	const hk = /^\d{5}$/.test(item.stock_code);
	const hours = session(now, hk);
	const current = Boolean(plan?.trading_date === day && strategyTime(plan, now).current);
	const a = current ? plan : item.latest_analysis;
	const lot = hk ? (a?.lot_size || 0) : /^(?:688|689)/.test(item.stock_code) ? 200 : 100;
	const open = item.open_sold_shares > 0;
	const riskStock = /ST|退市/i.test(item.stock_name) || Boolean(a?.is_special_treatment);
	const quote = hours === "盘中" && current ? freshUnwindQuote(item, now) : null;
	// Keep today's finished research visible after the order window ends.
	// Neither old quotes nor old order confirmations are carried over.
	const update = signal?.automatic_fundamental_review;
	const checkedAt = timestamp(signal?.checked_at);
	const finished = update && ["ADVISORY", "PASSED", "BLOCKED", "INCOMPLETE", "FAILED"].includes(update.status);
	const sameDay = checkedAt && checkedAt <= now && beijingTime(checkedAt).slice(0, 10) === day;
	const report = (current || (finished && sameDay) ? update : undefined) || a?.automatic_fundamental_review;
	const research = report ? reviewMessage(report) : "";
	const star = /^(?:688|689)\d{3}$/.test(item.stock_code);
	const full = a?.allow_full_rotation === true && a.core_floor_shares === 0 && a.max_open_shares === item.baseline_shares;
	const spread = full && a?.spread_rotation === true;
	const stopReview = !spread && a?.decision === "STOP_REVIEW";
	const historyNote = spread && a?.rotation_gate?.advisory === true;
	const floor = full ? 0 : Math.max(lot, current ? a?.core_floor_shares ?? lot : lot);
	const capacity = Math.max(0, Math.min(item.current_shares - floor, full ? a?.round_trip_max ?? 0 : current ? a?.max_open_shares ?? Infinity : Infinity));
	const free = lot > 0 && capacity >= lot ? (star && full ? capacity : Math.floor(capacity / lot) * lot) : 0;
	const sizeNote = !full || open || !free
		? ""
		: free === item.current_shares
			? `按股数允许全部卖出后再买回（最多 ${free} 股）。这只是上限，实际可卖数量看券商。全卖后如果继续涨，可能买不回原来的股数。`
			: `你有 ${item.current_shares} 股。为保证能按相同股数买回，最多用 ${free} 股做 T，留下 ${item.current_shares - free} 股。`;
	const evidence = signal?.rotation;
	const evidenceAt = timestamp(evidence?.as_of)?.getTime() || 0;
	const evidenceEnd = timestamp(evidence?.valid_until || undefined)?.getTime() || 0;
	const evidenceAge = now.getTime() - evidenceAt;
	// A price-based veto remains meaningful when the independent flow feed is down.
	const priceEvidence = Boolean(quote && evidence && !evidence.archived && evidenceAge >= -5000 && evidenceAge < 120000);
	const observed = priceEvidence && evidenceEnd > now.getTime();
	const contextGap = Boolean(priceEvidence && evidence?.blocks?.some(b => b.reason?.includes("资金缺失")));
	const factors = priceEvidence ? evidence : current ? plan?.rotation : undefined;
	const trend = factors?.blocks?.find(b => b.reason?.includes("中长期均线下行"));
	const notices = spread ? [...(factors?.notices || [])] : [];
	// A prior plan can still record a holding stop. It must never replace a newer
	// reason for waiting, invalidate an otherwise good quote or authorize a trade.
	if (spread && !priceEvidence && a?.trailing_protection?.notice && !notices.includes(a.trailing_protection.notice))
		notices.push(a.trailing_protection.notice);
	if (spread && a?.decision === "STOP_REVIEW" && !notices.some(n => n.includes("暂停补仓")))
		notices.push("此前持仓触及保护线，仍会跟踪做 T 的机会。");
	const base = { item, a, hk, current, hours, lot, open, quote, riskStock, research, sizeNote, full, free, star, spread, notices, historyNote };
	const reviewInfo = current && signal?.review_v2?.pending ? signal.review_v2 : a?.review;
	const triggered = (reviewInfo as { triggered_at?: string } | undefined)?.triggered_at;
	const reviewText = reviewInfo?.reasons?.[0];
	const review = reviewText ? (triggered ? `${triggered.slice(0, 10)} 触发 · ` : "历史复核记录 · ") + reviewText : "";
	function state(stage: Stage, tier: Tier, reason: string, next: string, ticket?: Terms, confirmed?: Confirmed, preview?: Terms) {
		const notes = [...notices];
		if (historyNote && !open && a?.rotation_gate?.reason)
			notes.push(a.rotation_gate.reason);
		if (tier !== "ready") {
			if (current && hours === "盘中" && !quote && !reason.includes("报价"))
				notes.push("尚无 120 秒内的有效盘口，不能确认触发。");
			if (contextGap && !reason.includes("资金缺失"))
				notes.push("大盘、行业或个股资金数据不完整，等待新数据。");
			if (trend && !spread && !reason.includes(trend.reason))
				notes.push((priceEvidence ? "盘中趋势 · " : "预案基准日趋势 · ") + trend.reason);
			if (current && !historyNote && !open && plan?.rotation_gate?.allowed === false && plan.rotation_gate.reason && !reason.includes(plan.rotation_gate.reason))
				notes.push(`预案回放 · ${plan.rotation_gate.reason}`);
		}
		const waitingSignal = signal?.action === "WAIT" && !signal.suggested_action && signal.validation_status !== "shadow";
		const showObservation = observed && tier === "waiting" && stage !== "risk" && !a?.review?.pending && waitingSignal;
		return { ...base, stage, tier, reason, next, ticket, confirmed, preview, notes, showObservation, contextGap };
	}
	const wait = (reason: string, next: string, fallback: Stage = "skip", preview?: Terms) =>
		state(open ? "pending" : fallback, "waiting", reason, next, undefined, undefined, preview);
	const block = (reason: string, next: string, fallback: Stage = "risk") =>
		state(open ? "pending" : fallback, "blocked", reason, next);
	const reviewNext = "先复核公告、基本面和持有依据，复核通过后再看新信号。";
	const refresh = "等待当日有效数据重新核验，旧信号不沿用。";
	const hasShares = [item.current_shares, item.open_sold_shares, item.baseline_shares].every(v => Number.isSafeInteger(v) && v >= 0);
	if (!hasShares || item.current_shares + item.open_sold_shares !== item.baseline_shares) {
		return wait("登记持仓加待接股数与基准股数不符。", "核对实际成交和登记数量。", "skip");
	}
	if (riskStock || item.settings?.logic_broken || a?.decision === "EXIT_ADVISED")
		return block(riskStock ? "存在风险警示或退市标记。" : item.settings?.logic_broken ? "账本已标记持有逻辑失效。" : "当前策略已转入退出评估。", reviewNext);
	if (open && !(positive(item.cash_pool) && positive(item.open_sell_amount)))
		return block("已卖份额的净回款或资金池不足。", "先核对卖出成交和扣费后的回款，不追加资金。");
	if (!Number.isInteger(lot) || lot < 1)
		return wait("缺少有效交易单位。", "先核对每手股数，再计算可滚动数量。");
	if (open && item.open_sold_shares < lot)
		return block(`待接 ${item.open_sold_shares} 股，少于一个交易单位 ${lot} 股。`, "核对剩余数量及碎股处理，禁止再卖。");

	if (!open && free < lot)
		return block(`持有 ${item.current_shares} 股，保留 ${floor} 股，最多可动 ${capacity} 股，少于 ${lot} 股，差 ${lot - capacity} 股。`, "保留底仓，不为凑足交易单位追加资金。", "skip");
	const exp = timestamp(plan?.valid_until)?.getTime() || 0;
	const inspected = timestamp(signal?.checked_at)?.getTime() || 0;
	const fresh = (t: number) => t > 0 && t <= now.getTime() + 5000 && now.getTime() - t < 120000;
	const auto = signal?.validation_status === "auto_assessed";
	const autoTime = timestamp(signal?.automatic_assessment?.checked_at)?.getTime() || 0;
	const assessed = auto && signal?.automatic_assessment?.allowed && signal.automatic_assessment.trading_date === day;
	const autoOK = Boolean(assessed && autoTime <= now.getTime() && fresh(autoTime) && quote && fresh(inspected));
	const live = current && signal && fresh(inspected);
	const cleared = live && signal.review_v2?.completed && !signal.review_v2.pending && (report?.status === "PASSED" || report?.status === "ADVISORY");
	if (live && signal.automatic_fundamental_review && ["FAILED", "INCOMPLETE", "BLOCKED", "QUEUED", "PENDING"].includes(signal.automatic_fundamental_review.status)) {
		const next = "等新报告通过检查后，再看有没有合适的买卖价格。";
		if (signal.risk_status === "blocked" || signal.invalidated || stopReview || a?.decision === "BUYBACK_SUSPENDED")
			return block(signal.invalidated ? "本轮计划已失效。" : stopReview ? "触及保护线，暂停滚动。" : "本轮买卖受到风险限制。", reviewNext);
		if (report?.status === "BLOCKED")
			return block(research, "等公司、行业和股价风险改善后再评估。");
		if (priceEvidence && trend)
			return block(trend.reason, trend.next || reviewNext);
		if (signal.risk_event && !signal.review_v2?.pending)
			return block(signal.reason || "有新的风险提醒。", reviewNext);
		return wait(research, next, "risk");
	}
	if (live && (signal.invalidated || signal.risk_status === "blocked" || signal.risk_event)) {
		const detail = signal.action === "WAIT" ? signal.reason : "";
		if (signal.invalidated)
			return block(`本轮计划已失效。${detail || ""}`, refresh);
		if (signal.risk_status === "blocked")
			return block(detail || "当日风险核验已拦截本轮操作。", reviewNext);
		if (stopReview)
			return block(`触及保护线，暂停滚动。${review}`, reviewNext);
		if (reviewText && detail?.includes(reviewText))
			return block(`风险复核未通过 · ${review}`, reviewNext);
		return block(detail || "当日风险核验已拦截本轮操作。", signal.next_check || reviewNext);
	}
	if (priceEvidence && trend)
		return block(trend.reason, trend.next || reviewNext);
	if (current && a?.fundamentals?.verdict === "DETERIORATED" && !a.fundamentals.stale)
		return block("预案显示基本面恶化，暂停滚动。", reviewNext);
	if (!autoOK && (stopReview || a?.decision === "BUYBACK_SUSPENDED"))
		return block((stopReview ? "触及保护线，暂停滚动。" : "回补已暂停。") + (review || ""), reviewNext);
	if (live && signal.review_v2?.pending)
		return wait(review || "当日风险复核未完成。", reviewNext, "risk");
	if (!current && finished && sameDay && research) {
		if (report?.status === "ADVISORY")
			return wait(hours === "盘中" ? "未取得当日有效计划。" : "现在没有可用的盘中报价。", open ? "开盘后先看买回价和止跌确认，不重复卖出。" : "下次开盘后再看价格、成交量和资金变化。", "review");
		if (report?.status === "BLOCKED")
			return block(research, "新报告仍有风险，暂停做 T。");
		return wait(research, refresh, "review");
	}
	if (!autoOK && !cleared && (a?.review?.pending || a?.decision === "REVIEW_DUE"))
		return wait(`待复核 · ${review || "持仓风险尚需核验。"}`, reviewNext, "risk");
	if (!current || !plan || exp <= now.getTime())
		return wait(open ? "已卖待接，尚无当日有效回补计划。" : hours === "盘中" ? "未取得当日有效计划，可能休市或数据延迟。" : `${hours}，没有当前有效预案。`, refresh, hours === "盘中" ? "skip" : "review");
	if (plan.baseline_shares !== item.baseline_shares || !positive(plan.baseline_cost_price) || !positive(item.baseline_cost_price) || Math.abs(plan.baseline_cost_price - item.baseline_cost_price) > 0.0001)
		return wait("预案与实际登记的持仓基准不匹配。", "更新成交账本，等待重新计算。", "risk");
	if ((plan.technical as { data_stale?: boolean })?.data_stale || !plan.basis_date || plan.basis_date !== plan.technical?.as_of?.slice(0, 10) || plan.basis_date >= day)
		return wait("预案基准日与已完成的日线不匹配。", refresh);
	if (!spread && !open && plan.technical?.trend === "UP")
		return wait("短期趋势向上，冲高卖出可能无法低价接回。", "等趋势转为震荡并重新确认卖区。");
	if (!autoOK && !cleared && a?.decision === "FUNDAMENTALS_PENDING")
		return wait("个股基本面资料尚未通过核验。", "等待公司、行业和估值资料更新。");
	if (cleared && !autoOK && (!quote || signal?.action === "WAIT"))
		return wait(signal?.reason && quote ? signal.reason : "正在等待新的行情确认。", "重新检查价格和市场条件后再看。", "wait");
	if (hours !== "盘中") {
		if (open)
			return wait(`已卖待接，${hours}不重复卖出。`, "只用本轮净回款，盘中核对卖一和止跌确认。");
		if (!historyNote && plan.rotation_gate?.allowed === false)
			return wait(plan.rotation_gate.reason || "历史回放尚未通过。", "待回放通过后，再核对当日行情。", "review");
		// A morning preview can only describe a fully sized, dated plan. It never sets confirmed.
		const low = plan.sell_zone_low;
		const size = full && star ? Math.min(free, plan.sell_shares) : Math.floor(Math.min(free, plan.sell_shares) / lot) * lot;
		const rate = plan.estimated_round_trip_cost_pct;
		const fees = positive(low) && positive(rate) ? Math.max(hk ? 40 : 10, low * size * rate / 100, plan.estimated_fees || 0) : Infinity;
		const eligible = hours === "盘前" && plan.decision === "SELL_SLICE" && (plan.rotation_gate?.allowed || historyNote) && !plan.rotation?.blocks?.length;
		const healthy = plan.fundamentals && !plan.fundamentals.stale && (plan.fundamentals.verdict === "HEALTHY" || (plan.fundamentals.rotation_advisory === true && report?.status === "ADVISORY"));
		const sized = (full || positive(plan.core_floor_shares)) && size >= lot && positive(plan.max_open_shares) && positive(plan.expected_net_reduction);
		const preview = eligible && healthy && sized && positive(low) && positive(plan.buyback_price) && (low - plan.buyback_price) * size > fees
			? terms(plan, hk, false, low, size, exp)
			: null;
		return wait(`${hours}，尚无连续交易确认。`, "开盘后核对盘口与风险，进入区间后仍须两次有效报价确认。", "review", preview || undefined);
	}
	if (!signal || !quote || !fresh(inspected))
		return wait("报价或盘中检测缺失、过期或非连续交易时段。", "等待 120 秒内的盘口与当日有效检测结果。");
	const stop = plan.pause_buy_below;
	const cancel = plan.cancel_sell_above;
	if (!positive(stop) || !positive(cancel) || stop >= cancel)
		return wait("保护线或取消价缺失、顺序异常。", refresh);
	if (quote.price < stop || quote.price > cancel)
		return block(quote.price < stop ? "报价已跌破回补保护线。" : "报价已突破取消卖出上界。", "停止本轮操作，等待重新评估。");
	const emotion = signal.market_emotion as UnwindAnalysisExt["market_emotion"];
	if (emotion?.trading_date === day && emotion.status === "BLOCKED" && !emotion.allowed)
		return block(emotion.reason || "当日市场风险已触发限制。", "等市场风险解除后再复核。");
	if (signal.action === "WAIT" || signal.suggested_action || signal.validation_status === "shadow") {
		const shadow = signal.suggested_action || signal.validation_status === "shadow";
		const reason = shadow ? (spread ? "仅有模拟信号，盘中风险尚未核验。" : "仅有模拟信号，公告、板块或历史回放仍待核验。") : signal.reason || signal.rotation?.blocks?.[0]?.reason || "价格条件尚未确认。";
		const next = signal.next_check || signal.rotation?.blocks?.[0]?.next || (open ? "只用本轮净回款，等回落企稳再复核。" : "触价后还需两次有效行情确认，冲高不回落就放弃。");
		if (!shadow && /资金不足以覆盖|价差(?:未|无法)覆盖|中长期均线下行|今日已操作2只|已达\d+次卖出上限/.test(reason))
			return block(reason, signal.next_check || "本轮不再尝试，等条件重新满足。");
		return wait(reason, next, "wait");
	}
	if (!rotationClear(signal as UnwindSignal, now.getTime(), plan.version)) {
		const issue = signal.rotation?.blocks?.[0];
		return wait(issue?.reason || "多周期或资金证据缺失、超时或方向不符。", issue?.next || refresh, "risk");
	}
	if (auto ? !autoOK : (plan as { validation_status?: string }).validation_status !== "validated")
		return wait("实盘核验缺失或已超时。", refresh, "risk");
	if (signal.risk_status !== "clear")
		return wait("当日公告、基本面与板块风险未全部核准。", reviewNext);
	if (emotion?.allowed !== true || emotion.trading_date !== day)
		return wait(emotion?.reason || "缺少当日有效的市场风险判断。", refresh);
	const version = signal.account_version?.split("|") || [];
	const expected = [item.baseline_shares, item.baseline_cost_price, item.current_shares, item.open_sold_shares, item.open_sell_amount, item.cash_pool];
	if (version.length !== 7 || !expected.every((n, i) => version[i] !== "" && Number(version[i]) === n))
		return wait("持仓股数、基准成本或卖出回款已变化。", "先同步成交，等当前持仓的新确认。");
	const q = signal.quote;
	if (!positive(q?.prev_close) || !positive(plan.technical?.current_price) || Math.abs(q.prev_close / plan.technical.current_price - 1) > 0.02)
		return wait("盘口昨收与预案基准价不符。", refresh);
	const bid = q.bid;
	const ask = q.ask;
	if (!positive(bid) || !positive(ask) || bid > ask || Math.max(Math.abs(bid / quote.price - 1), Math.abs(ask / quote.price - 1)) > 0.03)
		return wait("买一或卖一缺失、倒挂或偏离最新价过大。", refresh);
	const limit = signal.limit_price;
	const size = signal.shares;
	if (signal.action !== (open ? "BUY_BACK" : "SELL") || !positive(limit))
		return wait(open ? "已有待接回份额，不能再次卖出。" : "当前方向或限价与登记仓位不符。", refresh);
	if (!Number.isInteger(size) || size < lot || (!(full && star) && size % lot !== 0))
		return block(`确认股数不符合 ${lot} 股的交易单位。`, "核对可用旧仓和最小交易单位。");
	const watch = signal.rotation?.watch;
	if (watch && (!positive(watch.net_after_fees) || !positive(watch.fees)))
		return block("缺少正的费后价差或有效费用估算。", "等费后仍有正价差时再核验。");
	const rate = plan.estimated_round_trip_cost_pct;
	if (!positive(rate))
		return wait("预估费用率缺失。", "核对佣金、税费后重新测算。");
	if (open) {
		if (positive(plan.min_spread_pct) && limit > item.open_sell_amount / item.open_sold_shares * (1 - plan.min_spread_pct / 100) + 1e-8)
			return block("回补上限未达到本轮要求的最小价差。", "核对实际卖出净额和回补上限。");
		const reserve = Math.max(hk ? 20 : 5, limit * size * rate / 200, watch?.fees || 0);
		if (size > item.open_sold_shares)
			return block(`回补股数超过未接回的 ${item.open_sold_shares} 股。`, "先核对剩余股数。");
		if (ask > limit || quote.price > limit || ask < stop)
			return wait("最新价或卖一已离开可回补区间。", "不追价，等待止跌并重新确认。");
		if (limit * size + reserve > Math.min(item.cash_pool, item.open_sell_amount))
			return block(`本轮净回款不足以支付 ${size} 股和预留费用。`, "只用本轮净回款，禁止补现金。");
		if ((item.open_sell_amount / item.open_sold_shares - limit) * size <= reserve)
			return block("按实际每股净回款计算，回补价差不足以覆盖费用。", "保留回款，等待更低的回补上限。");
	}
	else {
		if ((!full && !positive(plan.core_floor_shares)) || !positive(plan.max_open_shares) || size > free || (!auto && size > plan.sell_shares))
			return block(`本次卖出 ${size} 股将超过预案额度或动用底仓。`, "重新核对可卖旧仓和保护股数。", "skip");
		if (!positive(plan.sell_zone_low) || !positive(plan.sell_zone_high) || limit < plan.sell_zone_low || quote.price < limit || bid < limit || Math.max(quote.price, bid) > Math.min(cancel, plan.sell_zone_high))
			return wait("当前报价、买一或限价不在有效卖区。", "等待回到区间后重新确认，不追涨卖出。");
		const fees = Math.max(hk ? 40 : 10, limit * size * rate / 100, watch?.fees || 0);
		if (!positive(plan.buyback_price) || (limit - plan.buyback_price) * size <= fees)
			return block("按本轮股数测算，卖出和回补价差无法覆盖双边费用。", "等扣费后仍有正价差的新预案。");
	}
	const until = Math.min(quote.expiresAt, inspected + 120000, exp, auto ? autoTime + 120000 : exp, evidenceEnd || exp, evidenceAt ? evidenceAt + 120000 : exp, sessionEnd(now, hk));
	if (until <= now.getTime())
		return wait("确认已过期。", refresh);
	const ticket = terms(plan, hk, open, limit, size, until, signal);
	if (!ticket)
		return block("卖出或回补区间与保护线冲突。", "等价格边界重新计算。");
	return state(open ? "buy" : "sell", "ready", open ? "回落企稳已确认，净回款足以覆盖本次回补和费用。" : "卖区内两次报价确认，扣除预估费用后仍有价差。", open ? "只用本轮净回款，按券商剩余股数核对，不追价。" : "核对券商可卖旧仓。卖出成交后按实际净回款重算，回补须另等止跌确认。", ticket, { price: limit, shares: size, until });
}
export type Row = ReturnType<typeof classify>;
export function rank(row: Row) {
	return (row.open ? 0 : 3) + (row.tier === "ready" ? 0 : row.tier === "waiting" ? 1 : 2);
}

export function roundTrip(sell: number, buy: number, shares: number, baseline: number, fees: number, slipBp: number) {
	const amountsOK = [sell, buy, shares, baseline].every(positive) && Number.isInteger(shares) && Number.isInteger(baseline);
	if (!amountsOK || !Number.isFinite(fees) || fees < 0 || !Number.isFinite(slipBp) || slipBp < 0 || slipBp >= 10000) {
		return null;
	}
	const gross = (sell - buy) * shares;
	const friction = fees + (sell + buy) * shares * slipBp / 10000;
	const net = gross - friction;
	return { gross, friction, net, reduction: net / baseline, even: (sell * (1 - slipBp / 10000) - fees / shares) / (1 + slipBp / 10000) };
}
