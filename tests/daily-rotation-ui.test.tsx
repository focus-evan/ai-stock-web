import type { UnwindPlan } from "#src/api/strategy";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { fetchUnwindPlans } from "#src/api/strategy";
import DailyRotation from "#src/components/DailyRotation";

vi.mock("#src/api/strategy", () => ({ fetchUnwindPlans: vi.fn() }));
vi.mock("#src/store/user", () => ({ useUserStore: () => "demo" }));
const mockGet = vi.mocked(fetchUnwindPlans);
const card = {
	id: 1, stock_code: "600123", stock_name: "测试股票", current_shares: 1000, baseline_shares: 1000, watchlist_id: 1,
	effective_cost: 12, open_sold_shares: 0, cumulative_cost_reduction: 80, trades: [],
	latest_analysis: { decision: "REVIEW_DUE", decision_label: "等待复核", lot_size: 100, max_open_shares: 300, core_floor_shares: 700,
		technical: { current_price: 10, as_of: "2020-01-02", bars: [] }, sell_zone_low: 9876.54, sell_zone_high: 9999.99 },
} as unknown as UnwindPlan;
const hk = { ...card, stock_code: "01234", stock_name: "港股样本", watchlist_id: 2, id: 2, cumulative_cost_reduction: 65 };
const data = { status: "success", data: { items: [card, hk], total: 2 } } as Awaited<ReturnType<typeof fetchUnwindPlans>>;
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it("loads read-only, keeps currencies separate and never shows stale execution levels", async () => {
	mockGet.mockResolvedValue(data);
	const ledger = vi.fn();
	const { container } = render(<DailyRotation onLedger={ledger} />);
	await waitFor(() => expect(container.querySelectorAll(".td-item")).toHaveLength(2));
	expect(mockGet).toHaveBeenCalledWith(1, { ignoreLoading: true });
	expect(container.querySelector(".td-stats")).toHaveTextContent("80.00");
	expect(container.querySelector(".td-stats")).toHaveTextContent("65.00");
	expect(container.textContent).not.toContain("9,876.54");
	fireEvent.change(screen.getByRole("combobox"), { target: { value: "2" } });
	expect(container.querySelector(".td-detail")).toHaveTextContent("港股样本");
	fireEvent.click(screen.getByText("成交账本"));
	expect(ledger).toHaveBeenCalledOnce();
	const waiting = screen.getByRole("button", { name: /等待做T.*2/ });
	fireEvent.click(waiting);
	expect(waiting).toHaveAttribute("aria-pressed", "true");
	expect(container.querySelectorAll(".td-row-reason")).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: /建议做T.*0/ }));
	expect(container.querySelectorAll(".td-item")).toHaveLength(0);
	fireEvent.click(screen.getByText("待接回"));
	expect(container.querySelectorAll(".td-item")).toHaveLength(0);
});
it("clears old data on network failure and supports retry", async () => {
	mockGet.mockResolvedValueOnce(data).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(data);
	const { container } = render(<DailyRotation onLedger={vi.fn()} />);
	await waitFor(() => expect(container.querySelectorAll(".td-item")).toHaveLength(2));
	fireEvent.click(screen.getByRole("button", { name: /刷\s*新/ }));
	await screen.findByText(/无法读取持仓/);
	expect(container.querySelectorAll(".td-item")).toHaveLength(0);
	fireEvent.click(screen.getByRole("button", { name: /刷\s*新/ }));
	await waitFor(() => expect(container.querySelectorAll(".td-item")).toHaveLength(2));
});
