import type { Checked } from "#src/pages/personal-home/model";
import { fetchUnwindPlans } from "#src/api/strategy";
import { fetchWildmanHoldings } from "#src/api/wildman";
import PersonalHome from "#src/pages/personal-home";
import { brokerSummary } from "#src/pages/personal-home/broker";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#src/store/user", () => ({ useUserStore: (fn: (x: object) => unknown) => fn({ id: "demo", roles: [] }) }));
vi.mock("#src/api/strategy", () => ({ fetchUnwindPlans: vi.fn() }));
vi.mock("#src/pages/personal-home/overnight-load", () => ({ loadOvernight: vi.fn(async () => ({})) }));
vi.mock("#src/api/wildman", () => ({ fetchWildmanHoldings: vi.fn() }));
function fake(id: number, code: string, name: string, n: number) {
	return {
		id,
		watchlist_id: id,
		stock_code: code,
		stock_name: name,
		status: "active",
		current_shares: n,
		baseline_shares: n,
		open_sold_shares: 0,
		effective_cost: 20,
		trades: [],
		cumulative_cost_reduction: 30,
		recovery: { available: true, total_pnl: -9 * n },
		latest_analysis: { technical: { as_of: "2025-12-05", current_price: 11 }, lot_size: 100, core_floor_shares: 200, max_open_shares: 100 },
	};
}
const items = [fake(1, "300502", "新易盛", 500), fake(2, "09988", "阿里巴巴-W", 400), fake(3, "600123", "无样本股份", 100)];
const plan = { status: "success", data: { items, total: items.length, archived: [] } };
const capture = { items: items.map(v => ({ ...v, registration_complete: true, position_conflict: false, has_unwind_account: true })), total: items.length, pending: 0, initialized: 3, source: "user_recorded" as const };
const open = () => render(<MemoryRouter><PersonalHome /></MemoryRouter>);
beforeEach(() => {
	vi.mocked(fetchUnwindPlans).mockResolvedValue(plan as unknown as Awaited<ReturnType<typeof fetchUnwindPlans>>);
	vi.mocked(fetchWildmanHoldings).mockResolvedValue(capture);
	vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => JSON.stringify({
		event: "prediction",
		prediction_date: "2025-12-05",
		warning: "橙色",
		source: "report_20251205_0600.html",
		radar_score: 46,
	}) }));
});
afterEach(() => {
	cleanup();
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});
describe("个人首页", () => {
	it("券商合计按账户折算一次，变更股数、缺失账户和隐藏时不展示", async () => {
		const active = items.map((item, i) => ({
			...item,
			latest_analysis: { ...item.latest_analysis, tracking_state: { broker_snapshot: {
				v: 1,
				recorded: "2026-12-12",
				code: item.stock_code,
				shares: item.current_shares,
				cost: 20,
				price: 11,
				pnl: -9 * item.current_shares,
				rate: -45,
				account: i < 2 ? 1 : 2,
				accounts: 2,
				count: i < 2 ? 2 : 1,
				marketCny: i < 2 ? 9020 : 1100,
				pnlCny: i < 2 ? -7381 : -900,
			} } },
		}));
		const book = { active, archived: [], issues: [] } as unknown as Checked;
		expect(brokerSummary(book)).toMatchObject({ market: 10120, pnl: -8281, cost: 18401 });
		expect(brokerSummary({ ...book, active: book.active.slice(0, 2) })).toBeNull();
		expect(brokerSummary({ ...book, active: book.active.slice(1) })).toBeNull();
		expect(brokerSummary({ ...book, active: [{ ...book.active[0], current_shares: 900 }, ...book.active.slice(1)] })).toBeNull();
		vi.mocked(fetchUnwindPlans).mockResolvedValue({ ...plan, data: { ...plan.data, items: active } } as unknown as Awaited<ReturnType<typeof fetchUnwindPlans>>);
		open();
		expect(await screen.findByText("-8,281.00")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /隐\s*藏/ }));
		expect(screen.queryByText("-8,281.00")).toBeNull();
	});

	it("按登录数据加载、标示旧报告、折算且不合并模拟损益", async () => {
		const { container } = open();
		await screen.findByText(/A\/H 合并/);
		expect(fetchUnwindPlans).toHaveBeenCalledWith(1, { ignoreLoading: true });
		expect(screen.getByText(/历史报告，非今日信号/)).toBeInTheDocument();
		expect(screen.getByRole("link", { name: /每日做T/ })).toHaveAttribute("href", "/short-term-strategy/stock-analysis?tab=t-daily");
		expect(container.querySelectorAll(".ph-balance")).toHaveLength(2);
		fireEvent.click(screen.getByText(/A\/H 合并/));
		fireEvent.change(screen.getByLabelText(/1 港元折合人民币/), { target: { value: "0.8" } });
		expect(screen.getByText("10,120.00")).toBeInTheDocument();
		fireEvent.click(screen.getByText("卖飞研究"));
		expect(screen.getByText("-549.15")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /阿里巴巴-W/ }));
		expect(screen.getByText(/参考汇率冻结时/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /无样本股份/ }));
		expect(screen.getByText(/暂无独立回测/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /隐\s*藏/ }));
		expect(container.querySelector(".ph-lines")).toBeNull();
		expect(screen.queryByText("隔夜持仓变化")).toBeNull();
		expect(container.textContent).not.toContain("阿里巴巴");
	});
	it("核对失败时不保留上次的持仓和信号", async () => {
		const { container } = open();
		await waitFor(() => expect(container.querySelectorAll(".ph-lines button")).toHaveLength(3));
		vi.mocked(fetchWildmanHoldings).mockRejectedValueOnce(new Error("offline"));
		fireEvent.click(screen.getByRole("button", { name: /刷\s*新/ }));
		await screen.findByText(/暂时无法核对持仓/);
		expect(container.querySelector(".ph-balance")).toBeNull();
		expect(container.textContent).not.toContain("新易盛");
	});
	it("持仓冲突、缺少归档和空账本不会展示假估值", async () => {
		vi.mocked(fetchWildmanHoldings).mockResolvedValueOnce({ ...capture, items: capture.items.map(i => ({ ...i, position_conflict: true })) });
		const { container } = open();
		await screen.findByText(/两份登记资料/);
		expect(container.querySelector(".ph-lines")).toBeNull();
		expect(container.querySelector(".ph-amount")).toBeNull();
	});
});
