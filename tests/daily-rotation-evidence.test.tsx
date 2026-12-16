import type { UnwindExecution, UnwindSignal } from "#src/api/strategy";
import type { UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Detail } from "../src/components/DailyRotation";
import { classify } from "../src/components/DailyRotation/plan";
import { effectiveSignal } from "../src/components/UnwindTrackingPanel/execution-signal";
import ExecutionStatus from "../src/components/UnwindTrackingPanel/ExecutionStatus";
import { priceAlertForPlan } from "../src/components/UnwindTrackingPanel/price-alerts";

vi.mock("#src/api/strategy", () => ({ fetchUnwindPlans: vi.fn() }));
vi.mock("#src/store/user", () => ({ useUserStore: vi.fn() }));

const day = "2026-12-15";
const stamp = "2026-12-15T10:00:00+08:00";
const now = new Date(stamp);
const until = "2026-12-15T10:01:00+08:00";
const version = "unwind-execution-v3";
const mockFactors = ["short", "medium", "long", "macro", "index", "sector", "company", "flow"].map((key, i) => ({
	key,
	label: ["短期", "中期", "长期", "盘前环境", "大盘", "行业", "个股研究", "个股资金"][i],
	value: i === 7 ? "净占比 +3.50%" : "震荡",
	detail: "示例",
	as_of: stamp,
}));

function fixture(buy = false): UnwindPlanExt {
	const side = buy ? "BUY_BACK" : "SELL";
	const stock = {
		id: 1,
		stock_code: "300001",
		stock_name: "测试股票",
		watchlist_id: 42,
		baseline_shares: 1000,
		baseline_cost_price: 12,
		current_shares: buy ? 800 : 1000,
		open_sold_shares: buy ? 200 : 0,
		cash_pool: buy ? 2200 : 0,
		open_sell_amount: buy ? 2200 : 0,
		effective_cost: 12,
		cumulative_cost_reduction: 0,
		analysis_history: [],
		trades: [],
	};
	const plan = {
		...stock,
		version,
		trading_date: day,
		basis_date: "2026-12-14",
		generated_at: stamp,
		valid_until: until,
		market: "a",
		technical: { current_price: 10, as_of: "2026-12-14", trend: "RANGE" },
		core_floor_shares: 700,
		max_open_shares: 300,
		sell_shares: 200,
		estimated_round_trip_cost_pct: 0.5,
		sell_zone_low: 11,
		sell_zone_high: 11.3,
		buyback_price: 10.5,
		pause_buy_below: 9,
		cancel_sell_above: 11.5,
	};
	const signal = {
		phase: "intraday",
		action: side,
		checked_at: stamp,
		valid_until: until,
		shares: 200,
		limit_price: buy ? 10.83 : 11,
		target_price: buy ? 10.83 : 11,
		planned_shares: 200,
		risk_status: "clear",
		validation_status: "auto_assessed",
		reason: "两次报价已确认。",
		next_check: "先检查券商可用余额。",
		market_emotion: { allowed: true, trading_date: day },
		automatic_assessment: { allowed: true, trading_date: day, checked_at: stamp },
		account_version: [1000, 12, stock.current_shares, stock.open_sold_shares, stock.open_sell_amount, stock.cash_pool, "None"].join("|"),
		quote: { as_of: stamp, price: buy ? 10.7 : 11.1, bid: buy ? 10.69 : 11.09, ask: buy ? 10.71 : 11.11, prev_close: 10 },
		rotation: { version, side, as_of: stamp, valid_until: until, requires_turn: false, factors: mockFactors, blocks: [], watch: { low: buy ? 9 : 11, high: buy ? 10.83 : 11.3, book: buy ? 10.71 : 11.09, net_after_fees: 29, fees: 5 } },
		activity: { observed: 10, sell_zone: 2, buy_zone: 3, confirmed: 1 },
	};
	return { ...stock, execution: { plan, signal, events: [], server_time: stamp } } as unknown as UnwindPlanExt;
}

afterEach(cleanup);

describe("跨页面持仓做T", () => {
	it.each([true, false])("用同一信号展示动作、限价与失效时间，买回 %s", (buy) => {
		const stock = fixture(buy);
		const row = classify(stock, now);
		expect(row.stage).toBe(buy ? "buy" : "sell");
		const { container } = render(<Detail row={row} onLedger={vi.fn()} />);
		expect(container.querySelector(".td-verdict")).toHaveTextContent(buy ? "买回 200 股 · 限价不高于 ¥10.83" : "卖出 200 股 · 限价不低于 ¥11.00");
		expect(container.querySelector(".td-verdict")).toHaveTextContent("10:01:00 失效");
		expect(screen.getByText(buy ? "买回观察区" : "卖出观察区")).toBeInTheDocument();
		expect(screen.getByText("净占比 +3.50%")).toBeInTheDocument();
		expect(screen.getByText(/估算净价差 ¥29.00/)).toBeInTheDocument();
		expect(screen.getByText(/当日观察 10 次/)).toBeInTheDocument();
		for (const { label } of mockFactors)
			expect(screen.getByText(label)).toBeInTheDocument();
	});
	it("价格到达但个股资金仍在流出时不发操作提示", () => {
		const stock = fixture(true);
		const signal = stock.execution!.signal;
		const reason = "个股资金净流出，暂不买回。";
		const next = "等相对强度修复。";
		Object.assign(signal, { action: "WAIT", reason, next_check: next, shares: 0, limit_price: null });
		signal.rotation!.blocks.push({ reason, next });
		const row = classify(stock, now);
		expect(row.confirmed).toBeUndefined();
		expect(priceAlertForPlan(stock, now)).toBeNull();
		render(<Detail row={row} onLedger={vi.fn()} />);
		expect(screen.getByText("已到价，条件未通过")).toBeInTheDocument();
		expect(screen.getByText(reason)).toBeInTheDocument();
		expect(screen.getByText(next)).toBeInTheDocument();
		expect(screen.queryByText(/估算净价差/)).toBeNull();
	});
	it("资金证据过期、缺失或方向不符时，两个页面同时撤回确认", () => {
		for (const patch of [{ valid_until: stamp }, { archived: true }, { side: "BUY_BACK" }, { blocks: [{ reason: "风险", next: "等复核" }] }, null]) {
			const stock = fixture();
			const signal = stock.execution!.signal;
			signal.rotation = patch ? { ...signal.rotation, ...patch } as UnwindSignal["rotation"] : undefined;
			expect(classify(stock, now).confirmed).toBeUndefined();
			expect(effectiveSignal(stock.execution, now.getTime()).action).toBe("WAIT");
		}
	});
	it("收盘保留判断依据和当日回顾，清除报价区间和模拟收益", () => {
		const data = fixture().execution as UnwindExecution;
		data.signal.phase = "review";
		data.signal.rotation!.archived = true;
		render(<ExecutionStatus data={data} currency="¥" />);
		expect(screen.getByText("最近判断留档")).toBeInTheDocument();
		expect(screen.getByText("现在：暂不操作")).toBeInTheDocument();
		expect(screen.queryByText("卖出观察区")).toBeNull();
		expect(screen.queryByText(/估算净价差/)).toBeNull();
	});
});
