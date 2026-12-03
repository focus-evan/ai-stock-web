import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import usePortfolioAccount from "../src/pages/short-term-strategy/portfolio/use-portfolio-account";

const requests = vi.hoisted(() => ({
	fetchPortfolioDetail: vi.fn(),
	fetchPortfolioPerformance: vi.fn(),
	fetchPortfolioTrades: vi.fn(),
	fetchStockPnl: vi.fn(),
	fetchFollowList: vi.fn(),
}));
vi.mock("#src/api/portfolio", () => requests);
vi.mock("#src/store/user", () => ({ useUserStore: vi.fn().mockReturnValue("simulation-tester") }));

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

it("keeps account and page identity when older responses complete last and refreshes all account reads", async () => {
	const slowAccount = deferred<void>();
	const slowPage = deferred<void>();
	const success = (data: unknown) => ({ status: "success", data });
	const waitAccount = async (id: number) => {
		if (id === 1)
			await slowAccount.promise;
	};
	requests.fetchPortfolioDetail.mockImplementation(async (id: number) => {
		await waitAccount(id);
		return success({ portfolio: { id } });
	});
	requests.fetchPortfolioPerformance.mockImplementation(async (id: number) => {
		await waitAccount(id);
		return success({ performance: [{ total_profit_pct: id }] });
	});
	requests.fetchStockPnl.mockImplementation(async (id: number) => {
		await waitAccount(id);
		return success({ stock_pnl: [{ stock_name: String(id) }] });
	});
	requests.fetchFollowList.mockImplementation(async ({ portfolio_id: id }) => {
		await waitAccount(id);
		return success({ recommendations: [{ portfolio_id: id }] });
	});
	requests.fetchPortfolioTrades.mockImplementation(async (id: number, page: number) => {
		await waitAccount(id);
		if (id === 2 && page === 1)
			await slowPage.promise;
		return success({ trades: [{ id: page, portfolio_id: id }], total: 2 });
	});
	const client = new QueryClient();
	const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
	const { result, rerender, unmount } = renderHook(({ id, page }) => usePortfolioAccount(id, page, 20), { initialProps: { id: 1, page: 1 }, wrapper });
	await waitFor(() => expect(requests.fetchPortfolioDetail).toHaveBeenCalledWith(1));
	rerender({ id: 2, page: 1 });
	await waitFor(() => expect(result.current.detail?.portfolio.id).toBe(2));
	rerender({ id: 2, page: 2 });
	await waitFor(() => expect(result.current.trades[0]?.id).toBe(2));
	await act(async () => {
		slowAccount.resolve();
		slowPage.resolve();
	});
	expect(result.current.detail?.portfolio.id).toBe(2);
	expect(result.current.performance[0]?.total_profit_pct).toBe(2);
	expect(result.current.stockPnl[0]?.stock_name).toBe("2");
	expect(result.current.followList[0]?.portfolio_id).toBe(2);
	expect(result.current.trades[0]).toMatchObject({ id: 2, portfolio_id: 2 });
	Object.values(requests).forEach(mock => mock.mockClear());
	await act(() => result.current.refresh());
	expect(requests.fetchPortfolioDetail).toHaveBeenCalledWith(2);
	expect(requests.fetchPortfolioTrades).toHaveBeenCalledWith(2, 2, 20);
	expect(requests.fetchStockPnl).toHaveBeenCalledWith(2);
	expect(requests.fetchPortfolioPerformance).toHaveBeenCalledWith(2, 60);
	expect(requests.fetchFollowList).toHaveBeenCalledWith({ portfolio_id: 2, limit: 10 });
	unmount();
	client.clear();
});
