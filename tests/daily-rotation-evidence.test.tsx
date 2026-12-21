import type { UnwindExecution, UnwindSignal } from "#src/api/strategy";
import type { UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { morning } from "../scripts/daily-rotation/brief";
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

describe("页面与晨报三层判断", () => {
	function snapshot(stock = fixture(), observed = true) {
		return {
			状态: "只读快照",
			读取时间: stamp,
			登记只数: 1,
			逐只: [{
				名称: stock.stock_name,
				代码: stock.stock_code,
				币种: "CNY",
				反T待回补股数: stock.open_sold_shares,
				_row: stock,
				_checks: { hard: [] as string[], missing: [] as string[], observed, preview: true },
			}],
		};
	}
	function spreadFixture(buy = false) {
		const stock = fixture(buy);
		Object.assign(stock.execution!.plan!, {
			allow_full_rotation: true,
			spread_rotation: true,
			core_floor_shares: 0,
			max_open_shares: 1000,
			round_trip_max: 1000,
			decision: "STOP_REVIEW",
			sell_shares: 0,
			rotation_gate: { advisory: true, allowed: false, reason: "历史模拟样本不足，仅供参考，不限制本轮做 T。" },
			rotation: { blocks: [{ reason: "中长期均线下行，股价同时在两线下方" }] },
		});
		Object.assign(stock.execution!.signal.rotation!, {
			requires_turn: true,
			notices: ["股价已从跟踪高点回落至少 8%。暂停补仓，仍跟踪做 T 的差价。", "中长期走势偏弱，买回后股价仍可能继续下跌。"],
		});
		return stock;
	}
	it.each([true, false])("旧持仓保护线只提示风险，确认后显示预计每股降本，买回 %s", (buy) => {
		const stock = spreadFixture(buy);
		const row = classify(stock, now);
		const { container } = render(<Detail row={row} onLedger={vi.fn()} />);
		expect(row.tier).toBe("ready");
		const card = container.querySelector(".td-verdict");
		expect(card).toHaveTextContent("每股约降 0.0290 元");
		expect(card).toHaveTextContent("暂停补仓，仍跟踪做 T 的差价");
		expect(card).not.toHaveTextContent("暂停滚动");
		expect(morning(snapshot(stock), now)).toMatchObject({ 逐只: [{ 结论: "建议做T", 盘中确认: { 预计每股降本: 0.029, 完成整轮预计净差额: 29 } }] });
		expect(morning(snapshot(stock, false), now)).toMatchObject({ 逐只: [{ 结论: "等待做T", 盘中确认: null }] });
	});
	it("回撤后资金数据断流说明实际缺口，新风险和失效线仍然优先", () => {
		const stock = spreadFixture();
		const signal = stock.execution!.signal;
		const reason = "大盘、行业或个股资金缺失、过期或报价不一致";
		Object.assign(signal, { action: "WAIT", reason, shares: 0, limit_price: null, validation_status: undefined });
		signal.rotation!.blocks.push({ reason, next: "等待" });
		signal.rotation!.valid_until = null;
		const row = classify(stock, now);
		expect(row).toMatchObject({ tier: "waiting", contextGap: true, ticket: undefined });
		const { container } = render(<Detail row={row} onLedger={vi.fn()} />);
		expect(container.querySelector(".td-verdict")).toHaveTextContent("最新的资金数据还没到");
		expect(container.querySelector(".td-verdict")).not.toHaveTextContent(/反复买卖|这次不做 T|每股约降/);
		expect(morning(snapshot(stock), now)).toMatchObject({ 逐只: [{ 结论: "等待做T", 盘中确认: null }] });
		for (const risk of [{ risk_status: "blocked" }, { invalidated: true }, { risk_event: true }]) {
			const blocked = spreadFixture();
			Object.assign(blocked.execution!.signal, risk);
			expect(classify(blocked, now)).toMatchObject({ tier: "blocked", ticket: undefined });
		}
	});
	it("自选账本不截断第三只机会，其他账本仍只列两只", () => {
		const data = snapshot(spreadFixture());
		data.登记只数 = 3;
		data.逐只.push(snapshot(spreadFixture(true)).逐只[0], snapshot(spreadFixture()).逐只[0]);
		const result = morning(data, now, "brief");
		expect("优先核对" in result && result.优先核对).toHaveLength(3);
	});
	it("有明确的模拟提醒时允许盘前参考，过期或其他账户仍不展示", () => {
		const early = "2026-12-15T09:18:00+08:00";
		const stock = spreadFixture();
		const plan = stock.execution!.plan!;
		Object.assign(plan, {
			generated_at: early,
			decision: "SELL_SLICE",
			sell_shares: 200,
			expected_net_reduction: 90,
			fundamentals: { verdict: "HEALTHY", stale: false },
			rotation: { blocks: [] },
		});
		expect(classify(stock, new Date(early))).toMatchObject({ tier: "waiting", preview: { shares: 200 }, ticket: undefined });
		plan.spread_rotation = false;
		expect(classify(stock, new Date(early)).preview).toBeUndefined();
	});
	it.each([true, false])("同一笔盘中确认使用相同区间、数量、失效和方向，买回 %s", (buy) => {
		const stock = fixture(buy);
		const row = classify(stock, now);
		const report = morning(snapshot(stock), now);
		if (!("逐只" in report))
			throw new Error("missing rows");
		const result = report.逐只[0];
		expect(row.tier).toBe("ready");
		expect(result.结论).toBe("建议做T");
		expect(row.ticket).toMatchObject({ sell: buy ? null : "¥11.00 – ¥11.30", buy: buy ? "¥9.00 – ¥10.83" : "¥9.00 – ¥10.50", shares: 200 });
		expect(result.盘中确认).toMatchObject({ 方向: buy ? "回补" : "卖出", 回补区间: row.ticket?.buy, 股数上限: 200, 最迟失效: "2026-12-15 10:01:00" });
		expect(result.盘中确认?.失效条件).toContain(buy ? "禁止再卖" : "突破 ¥11.50");
		expect(JSON.stringify(report)).not.toMatch(/_row|_checks|account_version/);
		const { container } = render(<Detail row={row} onLedger={vi.fn()} />);
		expect(container.querySelector(".td-terms")).toHaveTextContent(row.ticket!.buy);
		expect(container.querySelector(".td-terms")).toHaveTextContent("失效条件");
		expect(container.querySelector(".td-tag")).toHaveTextContent("建议做T");
	});
	it("风险、现金、底仓、费用明确不符时给出原因并清空价格", () => {
		const cases = [fixture(), fixture(true), fixture(), fixture(), fixture(true)];
		cases[0].execution!.signal.risk_event = true;
		cases[1].cash_pool = 0;
		cases[2].execution!.plan!.core_floor_shares = 950;
		cases[3].execution!.signal.rotation!.watch!.net_after_fees = 0;
		cases[4].execution!.plan!.min_spread_pct = 5;
		for (const [i, stock] of cases.entries()) {
			const row = classify(stock, now);
			expect(row.tier).toBe("blocked");
			expect(row.ticket).toBeUndefined();
			expect(row.preview).toBeUndefined();
			expect(row.reason).toContain(["风险", "回款", "差 50 股", "费用", "最小价差"][i]);
			expect(morning(snapshot(stock), now)).toMatchObject({ 三层统计: { 禁止做T: 1 }, 逐只: [{ 盘中确认: null }] });
		}
	});
	it("留档不一致、缺失行情、模拟信号和过期确认不转为可执行", () => {
		expect(morning(snapshot(fixture(), false), now)).toMatchObject({ 三层统计: { 等待做T: 1 }, 逐只: [{ 盘中确认: null }] });
		for (const patch of [{ quote: undefined }, { validation_status: "shadow" }, { valid_until: stamp }, { suggested_action: "SELL" }]) {
			const stock = fixture();
			Object.assign(stock.execution!.signal, patch);
			expect(classify(stock, now)).toMatchObject({ tier: "waiting", ticket: undefined });
			expect(morning(snapshot(stock), now)).toMatchObject({ 三层统计: { 等待做T: 1 }, 逐只: [{ 盘中确认: null }] });
		}
	});
	it("盘前只有合规预案显示条件，既不显示实盘确认也不挪用前一天的价格", () => {
		const early = "2026-12-15T09:18:00+08:00";
		const stock = fixture();
		Object.assign(stock.execution!.plan!, {
			generated_at: early,
			decision: "SELL_SLICE",
			expected_net_reduction: 80,
			fundamentals: { verdict: "HEALTHY", stale: false },
			rotation_gate: { allowed: true },
		});
		const row = classify(stock, new Date(early));
		expect(row).toMatchObject({ tier: "waiting", confirmed: undefined, ticket: undefined, preview: { shares: 200 } });
		const data = { ...snapshot(stock), 读取时间: early };
		expect(morning(data, new Date(early))).toMatchObject({ 三层统计: { 建议做T: 0 }, 逐只: [{ 盘中确认: null, 盘前条件预案: { 股数上限: 200 } }] });
		data.逐只[0]._checks.hard.push("人工禁止");
		expect(morning(data, new Date(early))).toMatchObject({ 三层统计: { 禁止做T: 1 }, 逐只: [{ 盘前条件预案: null }] });
		stock.execution!.plan!.trading_date = "2026-12-14";
		expect(classify(stock, new Date(early)).preview).toBeUndefined();
	});
	it("历史复核要显示触发日，不误报成今天的跌幅", () => {
		const stock = fixture();
		Object.assign(stock.execution!.plan!, { review: { pending: true, reasons: ["当日跌幅达到8%"], triggered_at: "2026-12-07 13:00:00" } });
		stock.execution!.signal.quote = undefined;
		const row = classify(stock, now);
		expect(row.reason).toContain("2026-12-07 触发");
		expect(row.notes[0]).toContain("120 秒");
	});
	it("风险事件保留实际触发日，资金断流不掩盖有效的价格风险", () => {
		const stock = fixture();
		const signal = stock.execution!.signal;
		Object.assign(signal, {
			action: "WAIT",
			reason: "当日跌幅达到8%，需要事件后复核。系统会自动复核。",
			review_v2: { triggered_at: "2026-11-16 13:56:34", pending: true, reasons: ["当日跌幅达到8%，需要事件后复核"] },
			risk_event: true,
		});
		signal.rotation!.valid_until = null;
		signal.rotation!.blocks.push({ reason: "大盘、行业或个股资金缺失、过期或报价不一致", next: "等待" });
		const row = classify(stock, now);
		expect(row).toMatchObject({ tier: "blocked", contextGap: true, ticket: undefined });
		expect(row.reason).toContain("2026-11-16 触发");
		expect(morning(snapshot(stock), now)).toMatchObject({ 市场或资金数据不全只数: 1, 有效报价只数: 1 });
		Object.assign(signal, { risk_event: false, review_v2: undefined });
		signal.rotation!.blocks.push({ reason: "中长期均线下行，股价同时在两线下方", next: "复核" });
		expect(classify(stock, now)).toMatchObject({ tier: "blocked", ticket: undefined });
	});
	it("午休前到期、上限收紧及区间冲突", () => {
		const stock = fixture();
		const near = "2026-12-15T11:29:40+08:00";
		const high = "2026-12-15T11:31:00+08:00";
		const signal = stock.execution!.signal;
		Object.assign(signal, { checked_at: near, valid_until: high, automatic_assessment: { allowed: true, trading_date: day, checked_at: near } });
		signal.quote!.as_of = near;
		Object.assign(signal.rotation!, { as_of: near, valid_until: high });
		signal.rotation!.watch!.high = 11.2;
		stock.execution!.plan!.valid_until = high;
		expect(classify(stock, new Date(near)).ticket).toMatchObject({ sell: "¥11.00 – ¥11.20", until: Date.parse("2026-12-15T11:30:00+08:00") });
		stock.execution!.plan!.pause_buy_below = 10.8;
		expect(classify(stock, new Date(near)).ticket).toBeUndefined();
	});
	it("摘要去除个股，晨报优先处理未接回、只给两只，超时和缺行拒绝输出", () => {
		const data = snapshot();
		data.登记只数 = 3;
		data.逐只.push(snapshot().逐只[0], snapshot(fixture(true)).逐只[0]);
		expect(JSON.stringify(morning(data, now, "summary"))).not.toMatch(/测试股票|300001|逐只/);
		const brief = morning(data, now, "brief");
		if (!("优先核对" in brief))
			throw new Error("missing priority");
		expect(brief.优先核对).toHaveLength(2);
		expect(brief.优先核对[0].计划?.方向).toBe("回补");
		expect(() => morning(data, new Date(now.getTime() + 120000))).toThrow();
		expect(() => morning({ ...data, 登记只数: 5 }, now)).toThrow();
	});
});

describe("持仓卡片的一句话说明", () => {
	it("先交代现在怎么做，区分过去那次大跌与今天，把专业指标折叠", () => {
		const stock = fixture();
		stock.stock_name = "测试股份";
		const review = { pending: true, triggered_at: "2026-11-16 13:56:34", reasons: ["当日跌幅达到8%，需要事件后复核"] };
		Object.assign(stock.execution!.plan!, {
			review,
			decision: "REVIEW_DUE",
			rotation_gate: { allowed: false, reason: "回测仅0次回转，不足8次，样本不够，仅观察" },
			rotation: { blocks: [{ reason: "中长期均线下行，股价同时在两线下方" }] },
		});
		Object.assign(stock.execution!.signal, { action: "WAIT", quote: undefined, review_v2: review, reason: review.reasons[0] });
		const row = classify(stock, now);
		const { container } = render(<Detail row={row} onLedger={vi.fn()} />);
		const main = container.querySelector(".td-verdict");
		expect(main).toHaveTextContent("先不做 T，不用挂单");
		expect(main).toHaveTextContent("2026年11月16日，测试股份一天内跌了至少 8%");
		expect(main).toHaveTextContent("接下来");
		expect(main).toHaveTextContent("公司公告");
		expect(main).toHaveTextContent("过去几个月");
		expect(main).toHaveTextContent("还没完成过一次先卖再买");
		expect(main).not.toHaveTextContent(/触发|风控|回测|回转|基本面|盘中趋势|复核|均线|MA\d+|盘口/);
		const details = container.querySelector(".td-expert") as HTMLDetailsElement;
		expect(details.open).toBe(false);
		expect(details).toHaveTextContent("中长期均线下行");
		expect(details).toHaveTextContent("净占比");
		expect(container.querySelector(".td-terms")).toBeNull();
	});
	it("解释底仓不足，不把剩余股数写成卖出建议", () => {
		const stock = fixture();
		stock.execution!.plan!.core_floor_shares = 950;
		const { container } = render(<Detail row={classify(stock, now)} onLedger={vi.fn()} />);
		const main = container.querySelector(".td-verdict");
		expect(main).toHaveTextContent("这次不做 T");
		expect(main).toHaveTextContent("最多只能卖 50 股");
		expect(main).toHaveTextContent("至少需要 100 股");
		expect(main).not.toHaveTextContent(/底仓|滚动|回补|挂单价/);
	});
	it("已卖待买的解释包含剩余股数且不推荐重复卖出", () => {
		const stock = fixture(true);
		stock.cash_pool = 0;
		const { container } = render(<Detail row={classify(stock, now)} onLedger={vi.fn()} />);
		const main = container.querySelector(".td-verdict");
		expect(main).toHaveTextContent("先别买回，也别再卖");
		expect(main).toHaveTextContent("还有 200 股没买回");
		expect(main).toHaveTextContent("手续费");
		expect(main).not.toHaveTextContent(/资金池|净回款/);
	});
	it("已确认时保留区间、股数、截止时间和具体停手条件", () => {
		const { container } = render(<Detail row={classify(fixture(), now)} onLedger={vi.fn()} />);
		const main = container.querySelector(".td-verdict");
		expect(main).toHaveTextContent("涨过 ¥11.50 就不卖了");
		expect(main).toHaveTextContent("跌破 ¥9.00 先别买回");
		expect(main).toHaveTextContent("下单前");
		expect(main).not.toHaveTextContent(/风控|卖一|买一|回补/);
	});
});

describe("个人底仓和自动复核", () => {
	it.each([["688008", 600, 200, 600], ["300475", 300, 100, 300], ["688300", 260, 200, 260], ["300502", 1060, 100, 1000]] as const)("允许全卖但限制同股数买回且不自动下单 %s", (stock_code, qty, lot, cap) => {
		const stock = fixture();
		Object.assign(stock, { stock_code, baseline_shares: qty, current_shares: qty });
		Object.assign(stock.execution!.plan!, { allow_full_rotation: true, round_trip_max: cap, baseline_shares: qty, lot_size: lot, max_open_shares: qty, core_floor_shares: 0, sell_shares: 0, decision: "REVIEW_DUE" });
		Object.assign(stock.execution!.signal, { action: "WAIT", validation_status: undefined, shares: 0, limit_price: null, automatic_fundamental_review: { status: "QUEUED" } });
		const row = classify(stock, now);
		expect(row.tier).toBe("waiting");
		expect(row.ticket).toBeUndefined();
		const { container } = render(<Detail row={row} onLedger={vi.fn()} />);
		expect(container.querySelector(".td-verdict")).toHaveTextContent(`${cap} 股`);
		expect(row.free).toBe(cap);
		expect(container.querySelector(".td-verdict")).toHaveTextContent("还在排队");
	});
	it.each([["FAILED", "这次分析超时了"], ["BLOCKED", "报告仍提示风险"], ["PENDING", "系统正在更新"], ["INCOMPLETE", "报告资料不足"]])("复核状态显示真实结果并撤销旧操作 %s", (status, text) => {
		const stock = fixture();
		Object.assign(stock.execution!.signal, { automatic_fundamental_review: { status, failure: "TIMEOUT", retry_after: "2026-12-15 10:30:00" } });
		const row = classify(stock, now);
		expect(row.ticket).toBeUndefined();
		expect(row.research).toContain(text);
		if (status === "FAILED")
			expect(row.research).toContain("10:30 后可重试");
	});
	it("复核通过不能单独产生卖出建议", () => {
		const stock = fixture();
		Object.assign(stock.execution!.plan!, { decision: "REVIEW_DUE", review: { pending: true } });
		Object.assign(stock.execution!.signal, { action: "WAIT", validation_status: undefined, shares: 0, limit_price: null, reason: "还没到卖价", automatic_fundamental_review: { status: "PASSED" }, review_v2: { completed: true, pending: false } });
		expect(classify(stock, now)).toMatchObject({ tier: "waiting", ticket: undefined, reason: "还没到卖价" });
	});
});

it("科创板全卖后持仓为零，260 股可以按原数量回补", () => {
	const stock = fixture(true);
	Object.assign(stock, { stock_code: "688300", baseline_shares: 260, current_shares: 0, open_sold_shares: 260, open_sell_amount: 2860, cash_pool: 2860 });
	Object.assign(stock.execution!.plan!, { baseline_shares: 260, allow_full_rotation: true, max_open_shares: 260, core_floor_shares: 0, round_trip_max: 260, lot_size: 200 });
	Object.assign(stock.execution!.signal, { shares: 260, account_version: "260|12|0|260|2860|2860|None" });
	const row = classify(stock, now);
	expect(row).toMatchObject({ tier: "ready", open: true, ticket: { sell: null, shares: 260 } });
	Object.assign(stock.execution!.signal, { action: "SELL" });
	expect(classify(stock, now).ticket).toBeUndefined();
});
it("旧计划和缺少授权的计划不能仅凭底仓为零给出全卖提示", () => {
	const stock = fixture();
	Object.assign(stock, { baseline_shares: 200, current_shares: 200 });
	Object.assign(stock.execution!.plan!, { baseline_shares: 200, max_open_shares: 200, core_floor_shares: 0, round_trip_max: 200 });
	Object.assign(stock.execution!.signal, { account_version: "200|12|200|0|0|0|None" });
	expect(classify(stock, now).ticket).toBeUndefined();
	stock.execution!.plan!.allow_full_rotation = true;
	expect(classify(stock, now).ticket?.shares).toBe(200);
});

it("区分报告已生成但行业信息不足和程序失败", () => {
	const stock = fixture();
	Object.assign(stock.execution!.signal, { automatic_fundamental_review: { status: "INCOMPLETE", analyzed_at: stamp, layers: { company: "有利", industry: "数据不足", valuation: "承压" } } });
	const row = classify(stock, now);
	expect(row.ticket).toBeUndefined();
	expect(row.research).toContain("行业数据不足、公司经营有利、估值承压");
});

it("收盘只留今天的复核结果，不沿用过期交易提示", () => {
	const stock = fixture();
	stock.execution!.signal.automatic_fundamental_review = { status: "BLOCKED", message: "今天的检查", analyzed_at: stamp, layers: { valuation: "承压" } };
	const row = classify(stock, new Date("2026-12-15T16:05:00+08:00"));
	expect(row.research).toContain("估值承压");
	expect(row.tier).toBe("blocked");
	expect(row.ticket).toBeUndefined();
	expect(classify(stock, new Date("2026-12-16T09:18:00+08:00")).research).toBe("");
});

describe("行业长期走势和估值只作提醒", () => {
	it.each([true, false])("风险提醒不取消已独立核验的买卖条件，买回 %s", (buy) => {
		const stock = fixture(buy);
		const signal = stock.execution!.signal;
		signal.automatic_fundamental_review = { status: "ADVISORY", message: "", analyzed_at: stamp, layers: { industry: "承压", company: "有利", valuation: "承压" } };
		signal.review_v2 = { completed: true, pending: false };
		const row = classify(stock, now);
		expect(row.tier).toBe("ready");
		expect(row.research).toContain("行业长期偏弱、估值偏高，仅作提醒");
		expect(row.ticket?.shares).toBe(200);
		signal.risk_status = "blocked";
		expect(classify(stock, now).ticket).toBeUndefined();
		signal.risk_status = "clear";
		signal.review_v2.pending = true;
		expect(classify(stock, now).ticket).toBeUndefined();
	});
	it("收盘保留估值提醒，绝不显示买卖价格", () => {
		const stock = fixture();
		stock.execution!.signal.automatic_fundamental_review = { status: "ADVISORY", message: "", layers: { company: "有利", valuation: "承压" } };
		const row = classify(stock, new Date("2026-12-15T16:05:00+08:00"));
		expect(row).toMatchObject({ tier: "waiting", ticket: undefined, preview: undefined });
		expect(row.reason).not.toContain("估值");
		const { container } = render(<Detail row={row} onLedger={vi.fn()} />);
		expect(container.querySelector(".td-verdict")).toHaveTextContent("估值偏高，仅作提醒");
		expect(container.querySelector(".td-verdict")).not.toHaveTextContent("行业长期偏弱");
	});
});
