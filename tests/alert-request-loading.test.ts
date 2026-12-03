import { beforeEach, expect, it, vi } from "vitest";
import { fetchDashboard } from "../src/api/portfolio";
import { acknowledgeUnwindAlerts, fetchTodayStrategyBuys, fetchUnwindAlerts, fetchUnwindPlans } from "../src/api/strategy";
import { fetchRefreshToken } from "../src/api/user";
import { request } from "../src/utils/request";

vi.mock("#src/utils/request", () => ({ request: { get: vi.fn(), post: vi.fn() } }));

beforeEach(() => {
	vi.resetAllMocks();
	const response = { json: async () => ({}) } as ReturnType<typeof request.get>;
	vi.mocked(request.get).mockReturnValue(response);
	vi.mocked(request.post).mockReturnValue(response);
});

it("updates the home dashboard and today's buys without covering the page", async () => {
	const { signal } = new AbortController();
	await fetchDashboard();
	await fetchTodayStrategyBuys(signal);
	expect(request.get).toHaveBeenCalledWith("portfolio/dashboard", expect.objectContaining({ ignoreLoading: true }));
	expect(request.get).toHaveBeenCalledWith("strategy/today-buys", expect.objectContaining({ ignoreLoading: true, signal }));
});

it("keeps an automatic session refresh inside the initiating request's loading lifecycle", async () => {
	await fetchRefreshToken({ refreshToken: "test-refresh" });
	expect(request.post).toHaveBeenCalledWith("system/refresh-token", {
		json: { refreshToken: "test-refresh" },
		ignoreLoading: true,
	});
});

it("keeps monitor polling and delivery silent, while history and read confirmation stay interactive", async () => {
	await fetchUnwindPlans(10, { ignoreLoading: true });
	await fetchUnwindAlerts(false, { ignoreLoading: true });
	await acknowledgeUnwindAlerts([1], "delivered");
	expect(request.get).toHaveBeenCalledWith("strategy/combined/watchlist/unwind-plans", expect.objectContaining({ ignoreLoading: true }));
	expect(request.get).toHaveBeenCalledWith("strategy/combined/watchlist/unwind-alerts", expect.objectContaining({ ignoreLoading: true }));
	expect(request.post).toHaveBeenLastCalledWith("strategy/combined/watchlist/unwind-alerts/receipts", expect.objectContaining({ ignoreLoading: true }));
	await fetchUnwindAlerts(true);
	expect(vi.mocked(request.get).mock.lastCall?.[1]?.ignoreLoading).toBeFalsy();
	await acknowledgeUnwindAlerts([1], "read");
	expect(vi.mocked(request.post).mock.lastCall?.[1]?.ignoreLoading).toBeFalsy();
});
