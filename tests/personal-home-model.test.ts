import type { UnwindAnalysisExt, UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import type { WildmanHoldings } from "#src/api/wildman";
import type { Book, Checked, Closed } from "../src/pages/personal-home/model";
import { describe, expect, it } from "vitest";
import { assess, converted, currency, holding, market, parseRadar, prioritized, radarBase, reconcile, total } from "../src/pages/personal-home/model";

// Synthetic holdings only. No browser, user store, network, or account fixtures.
const today = "2026-12-12";
const day = "2026-12-11";
const weekend = new Date("2026-12-12T10:00:00+08:00");
function snapshot(price: number, date = "2024-11-29") {
	return {
		technical: { current_price: price, as_of: date },
		lot_size: 100, core_floor_shares: 600, max_open_shares: 350,
	} as unknown as UnwindAnalysisExt;
}
function position(patch: Partial<UnwindPlanExt> = {}): UnwindPlanExt {
	return {
		id: 1, watchlist_id: 11, stock_code: "600123", stock_name: "示例股份",
		status: "active", baseline_shares: 1000, current_shares: 1000, baseline_cost_price: 12,
		effective_cost: 12, cumulative_cost_reduction: 10, cash_pool: 0, open_sell_amount: 0,
		open_sold_shares: 0, trades: [], analysis_history: [], latest_analysis: snapshot(10),
		recovery: { available: true, total_pnl: -2300 },
		...patch,
	};
}
function registration(items: UnwindPlanExt[]): WildmanHoldings {
	return {
		source: "user_recorded", total: items.length, pending: 0, initialized: items.length,
		items: items.map(p => ({
			watchlist_id: p.watchlist_id, stock_name: p.stock_name, stock_code: p.stock_code,
			current_shares: p.current_shares, effective_cost: p.effective_cost, has_unwind_account: true,
			position_conflict: false, registration_complete: true, account_status: "active",
		})),
	};
}
function book(items: UnwindPlanExt[], archived: Closed[] = []): Book {
	return { items, archived, total: items.length };
}
const previous: Closed = {
	watchlist_id: 21, stock_code: "000123", stock_name: "历史样本",
	recovery: { available: true, total_pnl: -100 },
};
const prediction = {
	event: "prediction", prediction_date: day, source: "report_20261211_0600.html",
	warning: "红色", radar_score: 33.2, state: "S0", position_ceiling: "0%-20%",
	direction: "只作风险提醒", data_gap: true,
};

describe("盘前预警留档", () => {
	it("按日期选择最新预警，不拿事后复核或未来记录替代", () => {
		const earlier = { ...prediction, prediction_date: "2026-12-10", source: "report_20261210_0600.html", warning: "橙色" };
		const future = { ...prediction, prediction_date: "2026-12-14", source: "report_20261214_0600.html" };
		const review = { ...prediction, event: "review", warning: "命中" };
		const lines = [prediction, earlier, review, future].map(row => JSON.stringify(row)).join("\r\n");
		expect(parseRadar("not JSON\n\n" + lines, today)).toEqual({
			date: day, warning: "红色", score: 33.2, state: "S0", cap: "0%-20%",
			outlook: "只作风险提醒", url: radarBase + prediction.source, missing: true,
		});
		expect(parseRadar(JSON.stringify(review), today)).toBeNull();
		expect(parseRadar(JSON.stringify(future), today)).toBeNull();
	});

	it.each([
		"https://wrong.invalid/report_20261211_0600.html", "//wrong.invalid/file",
		"javascript:alert(1)", "../report_20261211_0600.html", "report_20261211_0600.html?next=//wrong.invalid",
		"report_20261211_0600.html#fragment", "report_20261210_0600.html", "daily_review_20261211.html",
	])("拒绝非当日规范文件链接 %s", (source) => {
		expect(parseRadar(JSON.stringify({ ...prediction, source }), today)).toBeNull();
	});

	it("跳过空文本、错误日期和坏行，保留有效的零分", () => {
		for (const row of [null, [], {}, { ...prediction, warning: "  " },
			{ ...prediction, prediction_date: "2026-02-30", source: "report_20260230_0600.html" }])
			expect(parseRadar(JSON.stringify(row), today)).toBeNull();
		expect(parseRadar("", today)).toBeNull();
		expect(parseRadar(JSON.stringify({ ...prediction, radar_score: 0 }), day)?.score).toBe(0);
		expect(parseRadar(JSON.stringify({ ...prediction, radar_score: 100, data_gap: false }), day)).toMatchObject({ score: 100, missing: false });
		for (const score of ["33.2", -1, 100.01, null])
			expect(parseRadar(JSON.stringify({ ...prediction, radar_score: score, data_gap: undefined }), day)).toMatchObject({ score: null, missing: true });
	});
});

describe("持仓登记对账", () => {
	it("区分明确空仓、登记缺失与单独归档", () => {
		const empty = reconcile(book([]), registration([]));
		expect(prioritized(empty, weekend)).toEqual([]);
		expect(market(empty, "CNY")).toMatchObject({ total: 0, archived: 0, dates: [] });
		expect(market(reconcile(book([], [previous]), registration([])), "CNY")).toMatchObject({ total: 0, closed: -100, lifetime: -100 });
		expect(() => reconcile({ ...book([]), total: 1 }, registration([]))).toThrow();
		expect(() => reconcile(book([]), { ...registration([]), total: 1 })).toThrow();
		expect(() => reconcile(book([]), { ...registration([]), source: "simulation" } as unknown as WildmanHoldings)).toThrow();
	});

	it("同一持仓不能既在持又入归档，登记端也不能有重复 ID", () => {
		const p = position();
		expect(() => reconcile(book([p], [{ ...previous, watchlist_id: 11 }]), registration([p]))).toThrow();
		expect(() => reconcile(book([p]), registration([p, p]))).toThrow();
		expect(() => reconcile(book([position({ stock_code: "unknown" })]), registration([]))).toThrow();
	});

	it("登记缺项、资金冲突或股数不守恒不产生可计入的持仓", () => {
		const p = position();
		for (const bad of [
			{ current_shares: 999 }, { current_shares: null }, { position_conflict: true },
			{ effective_cost: null }, { effective_cost: 12.1 }, { stock_code: "600111" },
			{ has_unwind_account: false }, { registration_complete: false },
		]) {
			const data = registration([p]);
			Object.assign(data.items[0], bad);
			const result = reconcile(book([p]), data);
			expect(result.active).toEqual([]);
			expect(result.issues.length).toBeGreaterThan(0);
			expect(market(result, "CNY")).toMatchObject({ amount: null, lifetime: null, floating: null, reduction: null });
		}
		for (const patch of [{ open_sold_shares: 100 }, { current_shares: -1 }, { current_shares: 2.5 }, { status: "closed" }]) {
			const bad = position(patch);
			expect(reconcile(book([bad]), registration([bad])).active).toHaveLength(0);
		}
		expect(reconcile(book([p]), registration([])).issues).toHaveLength(1);
		expect(reconcile(book([]), registration([p])).issues).toHaveLength(1);
	});
});

describe("收益与币种", () => {
	it("按币种汇总，累计含归档，不能重复加上做 T 降本或浮动损益", () => {
		const a = position();
		const h = position({ id: 2, watchlist_id: 12, stock_code: "01234", effective_cost: 9, recovery: { available: true, total_pnl: 800 } });
		const hkClosed = { ...previous, watchlist_id: 22, stock_code: "02345", recovery: { available: true, total_pnl: -50 } };
		const checked = reconcile(book([a, h], [previous, hkClosed]), registration([h, a]));
		expect(checked.issues).toEqual([]);
		expect(currency(a.stock_code)).toBe("CNY");
		expect(currency(h.stock_code)).toBe("HKD");
		const cn = market(checked, "CNY");
		const hk = market(checked, "HKD");
		expect(cn).toMatchObject({ amount: 10000, floating: -2000, closed: -100, lifetime: -2400, reduction: 10 });
		expect(hk).toMatchObject({ amount: 10000, floating: 1000, closed: -50, lifetime: 750, reduction: 10 });
		expect(converted(cn, hk, 0.8)).toEqual({ amount: 18000, floating: -1200, lifetime: -1800 });
		for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
			expect(converted(cn, hk, rate)).toEqual({ amount: null, lifetime: null, floating: null });
		expect(converted(hk, cn, 1).amount).toBeNull();
	});

	it("缺一份归档或当期损益即不报累计，合法的 0 仍参与计算", () => {
		const live = position({ recovery: { available: true, total_pnl: 0 } });
		for (const recovery of [undefined, { available: false, total_pnl: 10 }, { available: true, total_pnl: Number.NaN }]) {
			const archive = market({ active: [live], archived: [{ ...previous, recovery }], issues: [] }, "CNY");
			expect(archive).toMatchObject({ closed: null, lifetime: null, amount: 10000, floating: -2000 });
			expect(market({ active: [position({ recovery })], archived: [], issues: [] }, "CNY").lifetime).toBeNull();
		}
		expect(market({ active: [live], archived: [], issues: [] }, "CNY").lifetime).toBe(0);
		expect(total([0, 1, -1])).toBe(0);
		for (const v of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY])
			expect(total([12, v])).toBeNull();
	});

	it("当前市值需要同日完整快照，缺价不能按零估值", () => {
		for (const incomplete of [null, snapshot(0), snapshot(Number.NaN), snapshot(10, ""), snapshot(10, "2024-11-28")]) {
			const group: Checked = { active: [position(), position({ id: 2, watchlist_id: 12, latest_analysis: incomplete })], archived: [previous], issues: [] };
			expect(market(group, "CNY")).toMatchObject({ amount: null, floating: null, lifetime: null, closed: -100 });
		}
	});

	it("过期快照可作历史参考，但不能合并错日、空白或过期的两市估值", () => {
		const h = position({ id: 2, watchlist_id: 12, stock_code: "00999" });
		const group: Checked = { active: [position(), h], archived: [], issues: [] };
		const cn = market(group, "CNY");
		const excluded = { amount: null, lifetime: null, floating: null };
		expect(converted(cn, market({ ...group, active: [] }, "HKD"), 0.8)).toEqual(excluded);
		h.latest_analysis = snapshot(10, "2024-11-28");
		expect(converted(cn, market(group, "HKD"), 0.8)).toEqual(excluded);
		for (const date of ["2024-02-30", "9999-12-31", "bad-date"]) {
			h.latest_analysis = snapshot(10, date);
			expect(holding(h)).toMatchObject({ day: null, px: null, stale: true });
			expect(converted(cn, market(group, "HKD"), 0.8)).toEqual(excluded);
		}
		const flagged = snapshot(10);
		Object.assign(flagged.technical, { data_stale: true });
		for (const stale of [flagged, { ...snapshot(10), decision: "DATA_STALE" }]) {
			h.latest_analysis = stale;
			expect(holding(h)).toMatchObject({ px: 10, stale: true, value: 10000 });
			expect(converted(cn, market(group, "HKD"), 0.8)).toEqual(excluded);
		}
	});
});

describe("已卖待接与优先级", () => {
	it("未接部分用净卖出款减等股市值，不叠加资金池或手续费", () => {
		const open = position({ current_shares: 800, open_sold_shares: 200, open_sell_amount: 1980, cash_pool: 2100 });
		expect(reconcile(book([open]), registration([open])).issues).toEqual([]);
		expect(holding(open)).toMatchObject({ opened: true, value: 8000, gap: -20, gain: -1600 });
		expect(holding({ ...open, open_sell_amount: 2000 }).gap).toBe(0);
		expect(holding({ ...open, open_sell_amount: 2060 }).gap).toBe(60);
		expect(holding({ ...open, latest_analysis: null }).gap).toBeNull();
		expect(holding({ ...open, open_sell_amount: 0 }).gap).toBeNull();
		expect(holding(position()).gap).toBeNull();
		expect(holding(position({ current_shares: 0, open_sold_shares: 1000, open_sell_amount: 9900 }))).toMatchObject({ value: 0, gap: -100, gain: 0 });
	});

	it("先处理待接份额，未接回时可新增滚动量为 0", () => {
		const open = position({ id: 2, watchlist_id: 12, stock_code: "600234", current_shares: 800, open_sold_shares: 200, open_sell_amount: 2100, cash_pool: 2100 });
		const order = prioritized({ active: [position(), open], archived: [], issues: [] }, weekend);
		expect(order[0]).toMatchObject({ stage: "pending", opened: true, allowance: 0, item: { watchlist_id: 12 } });
		expect(assess(position(), weekend).allowance).toBe(300);
	});
});
