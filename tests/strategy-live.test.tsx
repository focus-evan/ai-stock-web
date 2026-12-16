import type { LiveDecision, LiveDecisions } from "../src/api/strategy-live";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchLiveDecisions } from "../src/api/strategy-live";
import { LiveBoard } from "../src/components/strategy-audit-notice/live";

vi.mock("../src/api/strategy-live", () => ({ fetchLiveDecisions: vi.fn() }));
vi.mock("#src/store/user", () => ({ useUserStore: vi.fn((pick: (state: { id: string }) => string) => pick({ id: "owner" })) }));

const request = vi.mocked(fetchLiveDecisions);
const stocks = [{ name: "测试股票", code: "600001" }];
const common = { stocks, strategy: "volume_price", day: "2026-12-16" };

function sample(overrides: Partial<LiveDecision> = {}): LiveDecisions {
	return {
		strategy_type: "volume_price",
		assessed_at: "2026-12-16T10:55:00+08:00",
		trading: true,
		portfolio_id: 1,
		portfolios: [{ id: 1, name: "组合一" }, { id: 2, name: "组合二" }],
		items: [{
			code: "600001",
			status: "consider",
			entry: 10.01,
			last: 10,
			ask: 10.01,
			bid: 10,
			fresh: true,
			quote_at: "2026-12-16T10:54:59+08:00",
			expires_at: "2026-12-16T10:55:15+08:00",
			reason: "价格回升，成交变多。",
			position_pct: 5.01,
			shares: 500,
			amount: 5005,
			plan: { low: 9.9, high: 10.1, stop: 9.5, target: 11.5 },
			exit: { target: 11, stop: 9.65, sell_pct: 70, days: 5, due_date: "2026-12-23" },
			...overrides,
		}],
	};
}

beforeEach(() => {
	vi.stubGlobal("IntersectionObserver", undefined);
	request.mockReset();
	request.mockResolvedValue(sample());
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("shows an actionable price, reason, share count, percent and both exits without a click", async () => {
	render(<LiveBoard {...common} stocks={[...stocks, ...stocks, { code: "bad" }]} />);
	expect(await screen.findByText("现在可考虑买入")).toBeVisible();
	expect(screen.getByText("价格回升，成交变多。")).toBeVisible();
	const card = screen.getByRole("article");
	expect(card).toHaveTextContent("按 10.01 元 限价");
	expect(card).toHaveTextContent("500 股，约 5,005.00 元（5.01%）");
	expect(card).toHaveTextContent("涨到 11.00 元 先卖约七成。跌到 9.65 元 止损");
	expect(card).toHaveTextContent("2026-12-23 到期");
	expect(request).toHaveBeenCalledWith("volume_price", "600001", undefined, expect.any(AbortSignal));
});

it.each([{ fresh: false }, { ask: 10.2 }, { shares: 0 }, { exit: null }, { position_pct: -1 }, { quote_at: "2026-12-16T10:53:00+08:00" }])("suppresses invalid or stale positive results %o", async (change) => {
	request.mockResolvedValue(sample(change));
	render(<LiveBoard {...common} />);
	await screen.findByText(/报价已过期/);
	expect(screen.queryByText("现在可考虑买入")).toBeNull();
	expect(screen.getByText("新增 0 股（0%）")).toBeVisible();
});

it("clears a positive assessment when a quote expires even without a response", async () => {
	vi.useFakeTimers();
	request.mockResolvedValue(sample({ quote_at: "2026-12-16T10:54:31+08:00" }));
	render(<LiveBoard {...common} />);
	await act(async () => vi.advanceTimersByTimeAsync(20));
	expect(screen.getByText("现在可考虑买入")).toBeVisible();
	await act(async () => vi.advanceTimersByTimeAsync(1050));
	expect(screen.queryByText("现在可考虑买入")).toBeNull();
	expect(screen.getByText("新增 0 股（0%）")).toBeVisible();
});

it("never recycles a quote after switching portfolios or a failed refresh", async () => {
	render(<LiveBoard {...common} />);
	await screen.findByText("现在可考虑买入");
	request.mockRejectedValueOnce(new Error("offline"));
	fireEvent.change(screen.getByLabelText("选择模拟组合"), { target: { value: "2" } });
	expect(await screen.findByText("本次核对失败")).toBeVisible();
	expect(request).toHaveBeenLastCalledWith("volume_price", "600001", 2, expect.any(AbortSignal));
	expect(screen.queryByText("现在可考虑买入")).toBeNull();
});

it("returns to zero when a successful screen is superseded by no rows", async () => {
	render(<LiveBoard {...common} />);
	await screen.findByText("现在可考虑买入");
	request.mockResolvedValueOnce({ ...sample(), items: [] });
	fireEvent.click(screen.getByText("重新核对"));
	await screen.findByText(/最新名单里没有这只股票/);
	expect(screen.queryByText("现在可考虑买入")).toBeNull();
});

it("keeps holdings on their original exit plan while buying is paused", async () => {
	request.mockResolvedValue(sample({ status: "held", held_shares: 300, reason: "已持有，不重复买。" }));
	render(<LiveBoard {...common} strategy="combined" />);
	await screen.findByText("已持有，不加仓");
	expect(screen.getByText("已持有 300 股")).toBeVisible();
	expect(screen.getByText(/9.65 元 止损/)).toBeVisible();
	expect(screen.queryByText(/9.50 元/)).toBeNull();
});

it("blocks data from another date or suspended strategy", async () => {
	const { rerender } = render(<LiveBoard {...common} day="2026-12-15" />);
	await screen.findByText(/当前页面是旧名单/);
	expect(screen.queryByText("现在可考虑买入")).toBeNull();
	rerender(<LiveBoard {...common} strategy="overnight" />);
	await screen.findByText(/战法已暂停买入/);
	expect(screen.queryByText("现在可考虑买入")).toBeNull();
});
