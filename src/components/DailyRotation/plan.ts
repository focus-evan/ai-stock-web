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

export function classify(item: UnwindPlanExt, now: Date) {
	const day = beijingTime(now).slice(0, 10);
	const signal = item.execution?.signal as Signal | undefined;
	const plan = item.execution?.plan as UnwindAnalysisExt | undefined;
	const last = item.latest_analysis;
	const hk = /^\d{5}$/.test(item.stock_code);
	const hours = session(now, hk);
	const current = Boolean(plan?.trading_date === day && strategyTime(plan, now).current);
	const a = current ? plan : last;
	const lot = hk ? (a?.lot_size || 0) : /^(?:688|689)/.test(item.stock_code) ? 200 : 100;
	const open = item.open_sold_shares > 0;
	const riskStock = /ST|退市/i.test(item.stock_name) || Boolean(a?.is_special_treatment);
	const quote = hours === "盘中" && current ? freshUnwindQuote(item, now) : null;
	const base = { item, a, hk, current, hours, lot, open, quote, riskStock };
	function state(stage: Stage, reason: string, next: string, confirmed?: Confirmed) {
		return { ...base, stage, reason, next, confirmed };
	}
	const paused = (reason: string, next: string, fallback: Stage = "skip") => state(open ? "pending" : fallback, reason, next);
	if (riskStock || item.settings?.logic_broken || a?.decision === "EXIT_ADVISED")
		return paused("风险标记或持有逻辑需要复查。", "先核对公告、风险标记与是否继续持有，暂停滚动。", "risk");
	if (open && !(positive(item.cash_pool) && positive(item.open_sell_amount)))
		return paused("已卖份额的回款记录不完整。", "核对真实净回款，不能把其他资金当作回补预算。");
	if (!lot || (!open && item.current_shares < 2 * lot))
		return paused(!lot ? "交易单位待核实。" : "保留一手底仓后，剩余股数不足一个交易单位。", "不清空底仓做价差，不为凑整手加钱。");
	if (!current || hours !== "盘中") {
		if (open)
			return paused("尚有卖出份额未接回，不重复卖出。", "等有效盘口和回补预案。未买回之前不能确认降本。");
		if (a?.decision === "STOP_REVIEW")
			return state("risk", "最近一次保护线复核尚需处理，暂停反 T。", "先检查继续持有的依据，不能用降成本替代减仓判断。");
		if (hours === "盘中")
			return state("skip", "未取得当日有效计划，可能休市或数据延迟。", "等待当天计划。历史快照不用于下单。");
		if (a?.review?.pending || a?.decision === "REVIEW_DUE")
			return state("risk", "有待复核事项，本轮不尝试做 T。", a?.review?.reasons?.[0] ? `上次记录：${a.review.reasons[0]}。请核对发生日期与后续公告。` : "先复核公告与基本面，再等新的有效计划。");
		return state("review", hours === "盘前" && current ? "今日预案已生成，等待连续交易。" : `${hours}时段，不沿用上一时段的信号。`, "下个交易时段先核对可卖旧仓、公告与回补条件。");
	}
	const auto = signal?.validation_status === "auto_assessed";
	const pendingReview = !auto && (a?.review?.pending || ["STOP_REVIEW", "REVIEW_DUE"].includes(a?.decision || ""));
	if (!signal || signal.invalidated || signal.risk_event || signal.risk_status === "blocked" || signal.review_v2?.pending || pendingReview) {
		return paused(signal?.reason || "计划失效或风险复核未完成。", signal?.next_check || "先查基本面、公告与持仓变化，复核通过前不操作。", "risk");
	}
	if (!plan || plan.baseline_shares !== item.baseline_shares || !positive(plan.baseline_cost_price) || !positive(item.baseline_cost_price) || Math.abs(plan.baseline_cost_price - item.baseline_cost_price) > 0.0001) {
		return paused("预案与持仓基准不匹配。", "更新成交账本，等待重新计算。", "risk");
	}
	const inspected = timestamp(signal.checked_at)?.getTime();
	if (!quote || !inspected || now.getTime() - inspected > 120000 || inspected > now.getTime() + 5000)
		return paused("报价或检测结果缺失、超时。", "等待两分钟内的新行情和检测结果。");
	if (signal.action === "WAIT" || signal.suggested_action || signal.validation_status === "shadow") {
		const watchOnly = signal.suggested_action || signal.validation_status === "shadow";
		return paused(watchOnly ? "仅有模拟信号，尚未通过验证。" : signal.reason || "价格条件尚未确认。", signal.next_check || (open ? "只用本轮净回款，等回落企稳再复核。" : "触价后还需两次有效行情确认，冲高不回落就放弃。"), "wait");
	}
	if (!rotationClear(signal as UnwindSignal, now.getTime(), plan.version)) {
		const block = signal.rotation?.blocks[0];
		return paused(block?.reason || "多周期或资金证据失效。", block?.next || "等待重新核验。", "risk");
	}
	const autoTime = timestamp(signal.automatic_assessment?.checked_at)?.getTime() || 0;
	const checked = auto
		? signal.automatic_assessment?.allowed && signal.automatic_assessment.trading_date === day
		&& autoTime <= now.getTime() && now.getTime() - autoTime <= 120000
		: (plan as { validation_status?: string }).validation_status === "validated";
	const emotion = signal.market_emotion as UnwindAnalysisExt["market_emotion"];
	// The service also checks the full version (including the last transaction timestamp).
	const version = signal.account_version?.split("|") || [];
	const expected = [item.baseline_shares, item.baseline_cost_price, item.current_shares, item.open_sold_shares, item.open_sell_amount, item.cash_pool];
	const accountOK = version.length === 7 && expected.every((n, i) => version[i] !== "" && Number(version[i]) === n);
	const q = signal.quote;
	const limit = signal.limit_price;
	const size = signal.shares;
	const stop = plan.pause_buy_below;
	const cancel = plan.cancel_sell_above;
	const exp = timestamp(plan.valid_until)?.getTime();
	const basisOK = plan.basis_date && plan.basis_date === plan.technical?.as_of?.slice(0, 10) && plan.basis_date < day;
	const closeOK = positive(q?.prev_close) && positive(plan.technical?.current_price) && Math.abs(q.prev_close / plan.technical.current_price - 1) <= 0.02;
	const bid = q?.bid;
	const ask = q?.ask;
	const bookOK = positive(bid) && positive(ask) && bid <= ask && Math.max(Math.abs(bid / quote.price - 1), Math.abs(ask / quote.price - 1)) <= 0.03;
	const rangeOK = positive(stop) && positive(cancel) && quote.price >= stop && quote.price <= cancel;
	const sizeOK = Number.isInteger(size) && size >= lot && size % lot === 0 && signal.action === (open ? "BUY_BACK" : "SELL");
	const riskOK = checked && accountOK && signal.risk_status === "clear" && emotion?.allowed && emotion.trading_date === day;
	if (!riskOK || !basisOK || !closeOK || !bookOK || !rangeOK || !sizeOK || !exp || exp <= now.getTime() || !positive(limit)) {
		return paused("风险、时效、盘口或股数未通过核对。", "等待有效确认，不依据单一价格操作。", "risk");
	}
	if (open) {
		const reserve = Math.max(hk ? 20 : 5, limit * size * Number(plan.estimated_round_trip_cost_pct) / 200);
		if (!positive(reserve) || size > item.open_sold_shares || ask > limit || quote.price > limit || limit * size + reserve > Math.min(item.cash_pool, item.open_sell_amount) || limit >= item.open_sell_amount / item.open_sold_shares)
			return paused("回补价格、净回款或股数不满足。", "不追价，不额外补现金。");
	}
	else {
		const lotsOK = positive(plan.core_floor_shares) && positive(plan.max_open_shares) && size <= plan.max_open_shares && item.current_shares - size >= Math.max(lot, plan.core_floor_shares);
		const zoneOK = positive(plan.sell_zone_low) && positive(plan.sell_zone_high) && limit >= plan.sell_zone_low && quote.price >= limit && bid >= limit && Math.max(quote.price, bid) <= plan.sell_zone_high;
		const fees = positive(plan.estimated_round_trip_cost_pct) ? Math.max(hk ? 40 : 10, limit * size * plan.estimated_round_trip_cost_pct / 100) : Infinity;
		const netOK = positive(plan.buyback_price) && (limit - plan.buyback_price) * size > fees;
		if (!lotsOK || !zoneOK || !netOK || (!auto && size > plan.sell_shares) || plan.technical?.trend === "UP") {
			return state("skip", "价区、底仓、净价差或趋势不符合条件。", "不追涨卖出，等待下一次有效预案。");
		}
	}
	const evidenceExpiry = timestamp(signal.rotation?.valid_until || undefined)?.getTime();
	const until = Math.min(quote.expiresAt, inspected + 120000, exp, auto ? autoTime + 120000 : exp, evidenceExpiry || exp);
	if (until <= now.getTime())
		return paused("确认已过期。", "等待再次核验。");
	return state(open ? "buy" : "sell", signal.reason || (open ? "已卖旧仓出现回补确认。" : "冲高后的两次报价已确认。"), signal.next_check || (open ? "核对卖一和费用，回补只用该笔卖出净回款。" : "核对可卖旧仓和买一深度。继续强拉就取消，不追价回补。"), { price: limit, shares: size, until });
}
export type Row = ReturnType<typeof classify>;
export function rank(row: Row) {
	return ["buy", "pending", "sell", "risk", "wait", "review", "skip"].indexOf(row.stage);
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
