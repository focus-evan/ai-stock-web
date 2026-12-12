import type { UnwindPlanExt } from "../src/api/strategy/unwind-extra";
import { describe, expect, it } from "vitest";
import { classify, rank, roundTrip, session } from "../src/components/DailyRotation/plan";

const day = "2026-12-11";
const previous = "2026-12-10";
const now = new Date("2026-12-11T02:00:00Z");
const at = (clock: string) => new Date(`${day}T${clock}+08:00`);
const offset = (seconds: number) => new Date(now.getTime() + seconds * 1000).toISOString();

// Synthetic API response. The live assessment is separate from the frozen morning plan.
function fixture(open = false, code = "600000", lot = 100) {
	const hk = code.length === 5;
	const stock = {
		id: 1, watchlist_id: 8, stock_code: code, stock_name: "测试股份",
		baseline_shares: 5000, baseline_cost_price: 12, effective_cost: 12,
		current_shares: open ? 4500 : 5000, open_sold_shares: open ? 500 : 0,
		open_sell_amount: open ? 5240 : 0, cash_pool: open ? 5240 : 0,
		last_trade_at: "2026-12-10 13:45:00", cumulative_cost_reduction: 0, status: "active",
	};
	const plan = {
		version: "unwind-execution-v2", strategy_version: "unwind-v2",
		validation_status: "shadow", origin: "盘前预案", basis_date: previous,
		trading_date: day, generated_at: at("09:01:00").toISOString(),
		valid_until: at(hk ? "16:00:00" : "14:57:00").toISOString(),
		baseline_shares: 5000, baseline_cost_price: 12, lot_size: lot,
		market: hk ? "hk" : "a", currency_symbol: hk ? "HK$" : "¥",
		technical: { as_of: previous, current_price: 10, trend: "SIDEWAYS" },
		review: { pending: false }, decision: open ? "BUY_BACK" : "SELL_READY",
		is_special_treatment: false, sell_shares: 500, core_floor_shares: 3500,
		max_open_shares: 1500, sell_zone_low: 10.5, sell_zone_high: 10.9,
		pause_buy_below: 9, cancel_sell_above: 11, buyback_price: 10,
		expected_net_reduction: 240, estimated_round_trip_cost_pct: 0.2,
	};
	const signal = {
		action: open ? "BUY_BACK" : "SELL", phase: "intraday",
		checked_at: offset(-8), valid_until: offset(100),
		limit_price: open ? 10 : 10.5, shares: 500, risk_status: "clear", risk_event: false,
		validation_status: "auto_assessed", invalidated: false, suggested_action: null as string | null,
		automatic_assessment: { allowed: true, trading_date: day, checked_at: offset(-8) },
		review_v2: { pending: false }, market_emotion: { allowed: true, trading_date: day, status: "READY" },
		account_version: [5000, "12.0", stock.current_shares, stock.open_sold_shares,
			stock.open_sell_amount, stock.cash_pool, stock.last_trade_at].join("|"),
		quote: {
			price: open ? 9.99 : 10.52, bid: open ? 9.98 : 10.51, ask: open ? 10 : 10.53,
			prev_close: 10, as_of: offset(-20),
		},
	};
	return {
		...stock, latest_analysis: null, analysis_history: [], trades: [],
		settings: { logic_broken: false, add_budget: 0, review_line_pct: -25, max_wait_days: 90 },
		execution: { plan, signal, review: null, events: [], refresh_seconds: 60, server_time: now.toISOString() },
	};
}

type Fixture = ReturnType<typeof fixture>;
const inspect = (item: Fixture, stamp = now) => classify(item as unknown as UnwindPlanExt, stamp);

function setCash(item: Fixture, amount: number) {
	item.cash_pool = amount;
	const fields = item.execution.signal.account_version.split("|");
	fields[5] = String(amount);
	item.execution.signal.account_version = fields.join("|");
}

describe("当日做 T 复核", () => {
	it("当日自动评估可覆盖早盘尚待复核的冻结快照，但不会写入成交", () => {
		const item = fixture();
		Object.assign(item.execution.plan, { decision: "REVIEW_DUE", review: { pending: true }, sell_shares: 0 });
		const before = JSON.stringify(item);
		const row = inspect(item);
		expect(row.stage).toBe("sell");
		expect(row.confirmed).toEqual({ price: 10.5, shares: 500, until: now.getTime() + 100000 });
		expect(JSON.stringify(item)).toBe(before);
	});

	it("已验证的预案须受限于冻结股数和最早失效时间", () => {
		const item = fixture();
		item.execution.plan.validation_status = "validated";
		item.execution.plan.valid_until = offset(30);
		Object.assign(item.execution.signal, { validation_status: undefined, automatic_assessment: undefined });
		expect(inspect(item).confirmed?.until).toBe(now.getTime() + 30000);
		item.execution.plan.sell_shares = 100;
		expect(inspect(item).confirmed).toBeUndefined();
	});

	it("普通等待、模拟观察和待接回状态都不提供确认价", () => {
		for (const patch of [{ action: "WAIT" }, { suggested_action: "SELL" }, { validation_status: "shadow" }]) {
			const item = fixture();
			Object.assign(item.execution.signal, patch);
			expect(inspect(item)).toMatchObject({ stage: "wait", confirmed: undefined });
		}
		const open = fixture(true);
		open.execution.signal.action = "WAIT";
		expect(inspect(open)).toMatchObject({ stage: "pending", confirmed: undefined });
		expect(rank(inspect(open))).toBeLessThan(rank(inspect(fixture())));
	});

	it.each([
		["原始确认过时", { checked_at: offset(-121) }],
		["未来时间", { checked_at: offset(6) }],
		["有效期已到", { valid_until: offset(0) }],
		["临时失效", { invalidated: true }],
		["盘后", { phase: "review" }],
		["复核待办", { review_v2: { pending: true } }],
		["风险事件", { risk_event: true }],
		["风控阻断", { risk_status: "blocked" }],
		["风控缺证据", { risk_status: "unknown" }],
		["情绪数据缺失", { market_emotion: undefined }],
		["上一日情绪", { market_emotion: { allowed: true, trading_date: previous } }],
		["自动确认过时", { automatic_assessment: { allowed: true, trading_date: day, checked_at: offset(-121) } }],
		["自动确认缺失", { automatic_assessment: undefined }],
		["持仓变动", { account_version: "5000|12|4900|0|0|0|2026-12-10 13:45:00" }],
		["反向动作", { action: "BUY_BACK" }],
	])("%s 时清空确认", (_, patch) => {
		const item = fixture();
		Object.assign(item.execution.signal, patch);
		expect(inspect(item).confirmed).toBeUndefined();
	});

	it.each([
		{ as_of: offset(-121) }, { as_of: offset(6) }, { prev_close: 10.25 },
		{ bid: 10.54 }, { ask: 11.2 }, { bid: 0 }, { bid: 10.49 }, { price: Number.NaN },
	])("拒绝失效报价 %j", (patch) => {
		const item = fixture();
		Object.assign(item.execution.signal.quote, patch);
		expect(inspect(item).confirmed).toBeUndefined();
	});

	it("风险标记、基准变化、向上趋势及不足以覆盖费用的价差均阻止确认", () => {
		for (const patch of [
			{ is_special_treatment: true }, { baseline_cost_price: 12.1 },
			{ basis_date: "2026-12-09" }, { baseline_shares: 4900 },
			{ cancel_sell_above: 10.51 }, { sell_zone_high: 10.51 }, { buyback_price: 10.49 },
			{ sell_zone_low: 10.6 }, { core_floor_shares: 4700 },
		]) {
			const item = fixture();
			Object.assign(item.execution.plan, patch);
			expect(inspect(item).confirmed).toBeUndefined();
		}
		const item = fixture();
		item.execution.plan.technical.trend = "UP";
		expect(inspect(item).stage).toBe("skip");
		item.settings.logic_broken = true;
		expect(inspect(item).stage).toBe("risk");
	});

	it.each([
		["600000", 100, 0.1, 5],
		["00700", 500, 0.2, 20],
		["600000", 100, 0.8, 20],
	] as const)("回补 %s 须在本金外留足单边费用", (code, lot, rate, fees) => {
		const item = fixture(true, code, lot);
		item.execution.plan.estimated_round_trip_cost_pct = rate;
		setCash(item, 5000 + fees);
		expect(inspect(item)).toMatchObject({ stage: "buy", confirmed: { price: 10, shares: 500 } });
		setCash(item, 5000 + fees - 0.01);
		expect(inspect(item)).toMatchObject({ stage: "pending", confirmed: undefined });
	});

	it("回补不能超出未回补数量、净卖出款或卖一价格约束", () => {
		for (const size of [600, 0, 450]) {
			const item = fixture(true);
			item.execution.signal.shares = size;
			expect(inspect(item).confirmed).toBeUndefined();
		}
		const item = fixture(true);
		item.execution.signal.quote.ask = 10.01;
		expect(inspect(item).stage).toBe("pending");
		item.execution.signal.quote.ask = 10;
		item.open_sell_amount = 5004;
		item.execution.signal.account_version = item.execution.signal.account_version.replace("|5240|5240|", "|5004|5240|");
		expect(inspect(item)).toMatchObject({ stage: "pending", confirmed: undefined });
	});

	it("港股须有已核实手数，科创板采用保守的200股单位", () => {
		const hk = fixture(false, "00700", 500);
		hk.execution.signal.quote.as_of = "2026/12/11 09:59:40";
		expect(inspect(hk)).toMatchObject({ hk: true, lot: 500, stage: "sell" });
		hk.execution.signal.shares = 100;
		expect(inspect(hk).confirmed).toBeUndefined();
		hk.execution.plan.lot_size = 0;
		expect(inspect(hk).stage).toBe("skip");
		for (const code of ["688001", "689001"]) {
			const item = fixture(false, code, 200);
			expect(inspect(item)).toMatchObject({ lot: 200, confirmed: undefined });
			item.execution.signal.shares = 400;
			expect(inspect(item).stage).toBe("sell");
			item.current_shares = 200;
			expect(inspect(item).stage).toBe("skip");
		}
	});

	it("过期快照只用于复盘，未回补状态跨日仍保留", () => {
		const weekend = new Date("2026-12-12T10:00:00+08:00");
		expect(inspect(fixture(), weekend)).toMatchObject({ stage: "review", confirmed: undefined });
		expect(inspect(fixture(true), weekend)).toMatchObject({ stage: "pending", confirmed: undefined });
		const item = fixture();
		item.execution.plan.trading_date = previous;
		expect(inspect(item)).toMatchObject({ stage: "skip", confirmed: undefined });
	});
});

describe("北京时间交易时段", () => {
	it.each([
		["09:29:59", "盘前", "盘前"], ["09:30:00", "盘中", "盘中"],
		["11:30:00", "午休", "盘中"], ["12:00:00", "午休", "午休"],
		["13:00:00", "盘中", "盘中"], ["14:57:00", "盘后", "盘中"],
		["16:00:00", "盘后", "盘后"],
	])("%s 的沪深与港股状态", (time, cn, hk) => {
		expect(session(at(time), false)).toBe(cn);
		expect(session(at(time), true)).toBe(hk);
	});
});

describe("单轮费后降本", () => {
	it("双边滑点各计一次，按全部基准股数摊薄并反算回补保本价", () => {
		const result = roundTrip(11, 10, 500, 5000, 12, 10);
		expect(result?.gross).toBe(500);
		expect(result?.friction).toBeCloseTo(22.5);
		expect(result?.net).toBeCloseTo(477.5);
		expect(result?.reduction).toBeCloseTo(0.0955, 6);
		expect(roundTrip(11, result!.even, 500, 5000, 12, 10)?.net).toBeCloseTo(0, 8);
		expect(roundTrip(10, 10, 500, 5000, 12, 0)?.net).toBe(-12);
	});
	it("拒绝无效价格、非整数股数、零基准和不合法的费用或滑点", () => {
		expect(roundTrip(Number.NaN, 10, 100, 500, 1, 0)).toBeNull();
		expect(roundTrip(11, 0, 100, 500, 1, 0)).toBeNull();
		expect(roundTrip(11, 10, 100.5, 500, 1, 0)).toBeNull();
		expect(roundTrip(11, 10, 100, 0, 1, 0)).toBeNull();
		expect(roundTrip(11, 10, 100, 500, -1, 0)).toBeNull();
		expect(roundTrip(11, 10, 100, 500, 1, 10000)).toBeNull();
	});
});
