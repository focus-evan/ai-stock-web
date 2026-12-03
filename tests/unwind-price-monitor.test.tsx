import type { UnwindAlertEvent, UnwindPlan } from "../src/api/strategy";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConfigProvider } from "antd";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeUnwindAlerts, fetchUnwindAlerts, fetchUnwindPlans, refreshUnwindExecution } from "../src/api/strategy";
import GlobalPriceMonitor from "../src/components/UnwindTrackingPanel/GlobalPriceMonitor";
import { freshUnwindQuote, MONITOR_INTERVAL, newPriceAlerts, priceAlertForPlan } from "../src/components/UnwindTrackingPanel/price-alerts";
import PriceMonitor from "../src/components/UnwindTrackingPanel/PriceMonitor";
import { useAuthStore } from "../src/store/auth";
import { useUserStore } from "../src/store/user";

vi.mock("#src/api/strategy", () => ({ acknowledgeUnwindAlerts: vi.fn(), fetchUnwindAlerts: vi.fn(), fetchUnwindPlans: vi.fn(), refreshUnwindExecution: vi.fn() }));
const now = new Date("2026-10-21T10:00:00+08:00");
function plan(): UnwindPlan {
	return { watchlist_id: 66, stock_code: "301566", stock_name: "测试持仓", open_sold_shares: 0, execution: { plan: { trading_date: "2026-10-21", technical: { as_of: "2026-10-20" }, generated_at: "2026-10-21 09:00:00", valid_until: "2026-10-21T14:57:00+08:00", sell_zone_low: 10, sell_zone_high: 10.1, buyback_price: 9.8, pause_buy_below: 9, cancel_sell_above: 12 }, signal: { action: "WAIT", phase: "intraday", target_price: 10, buyback_target_price: 9.8, planned_shares: 100, reason: "等待连续报价确认", quote: { price: 10.2, as_of: now.toISOString() }, valid_until: new Date(now.getTime() + 120000).toISOString() } } } as UnwindPlan;
}
function event(id = 1, stage: UnwindAlertEvent["stage"] = "confirmed"): UnwindAlertEvent {
	return { id, stock_code: "301566", stock_name: "测试持仓", trading_date: "2026-10-21", stage, delivered_at: null, read_at: null, payload: { ...plan().execution!.signal, checked_at: now.toISOString(), action: stage === "confirmed" ? "SELL" : "WAIT", shares: stage === "confirmed" ? 100 : 0, limit_price: stage === "confirmed" ? 10 : null, event_action: "SELL" } };
}
function alerts(items: UnwindAlertEvent[]) {
	return { status: "success", data: { items, server_time: new Date().toISOString() } };
}
async function mount() {
	let view!: ReturnType<typeof render>;
	await act(async () => {
		view = render(
			<ConfigProvider theme={{ token: { motion: false } }}>
				<GlobalPriceMonitor />
				<PriceMonitor />
			</ConfigProvider>,
		);
	});
	return view;
}
beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
	vi.setSystemTime(now);
	vi.resetAllMocks();
	localStorage.clear();
	useAuthStore.setState({ token: "test", refreshToken: "" });
	useUserStore.setState({ id: "user-1" });
	vi.mocked(fetchUnwindPlans).mockResolvedValue({ status: "success", data: { items: [plan()], total: 1, method: {} as never } });
	vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([]));
	vi.mocked(acknowledgeUnwindAlerts).mockResolvedValue({ status: "success" });
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe("durable unwind notifications", () => {
	it("keeps the popup focused on planned sell and buyback prices", async () => {
		const saved = event();
		saved.payload.invalid_conditions = ["突破45.41取消卖出", "跌破35.09暂停买回", "报价超过120秒失效"];
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		const popup = screen.getByRole("dialog");
		expect(popup).toHaveTextContent("计划卖出价（不低于）¥10.000");
		expect(popup).toHaveTextContent("计划买回价（不高于）¥9.800");
		expect(popup).not.toHaveTextContent("风控参考线");
		expect(popup).not.toHaveTextContent("突破¥45.410");
		expect(popup).toHaveTextContent("当前买卖提醒");
		expect(popup).toHaveTextContent("现价：¥10.200");
		expect(popup).toHaveTextContent("本次最多100 股");
	});
	it("does not invent historical boundaries or show a zero target for risk alerts", async () => {
		const saved = event(1, "risk");
		saved.payload.target_price = undefined;
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		expect(screen.getByRole("dialog")).toHaveTextContent("计划卖出价（不低于）¥10.000");
		expect(screen.getByRole("dialog")).toHaveTextContent("计划买回价（不高于）¥9.800");
		expect(screen.getByRole("dialog")).toHaveTextContent("风险复核中");
		expect(screen.getByRole("dialog")).not.toHaveTextContent("¥0.000");
		expect(screen.getByRole("dialog")).toHaveTextContent("风险复核提醒");
		expect(screen.getByRole("dialog")).toHaveTextContent("现价：¥10.200");
		expect(screen.getByRole("dialog")).not.toHaveTextContent("下单限价：暂无");
	});
	it("does not let risk reference lines crowd the two planned prices", async () => {
		const saved = event(1, "risk");
		saved.payload.invalid_conditions = ["突破47.4取消卖出", "跌破35.05暂停买回"];
		saved.payload.reason = "距起始成本-29.8%，到达复核线";
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		const popup = screen.getByRole("dialog");
		expect(popup).toHaveTextContent("现价：¥10.200");
		expect(popup).toHaveTextContent("计划卖出价（不低于）¥10.000");
		expect(popup).toHaveTextContent("计划买回价（不高于）¥9.800");
		expect(popup).not.toHaveTextContent("风控参考线（非下单价）");
		expect(popup).not.toHaveTextContent("突破¥47.400 取消卖出");
	});
	it("does not substitute an expired quote or check timestamp for a fresh market price", async () => {
		const saved = event(1, "risk");
		saved.payload.quote = { price: 10.2, as_of: new Date(now.getTime() - 121000).toISOString() };
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		const popup = screen.getByRole("dialog");
		expect(popup).toHaveTextContent("现价：行情待更新");
		expect(popup).toHaveTextContent(/上次报价\s*¥10\.200（仅供参考）/);
		expect(popup).not.toHaveTextContent("现价：¥10.200");
	});
	it("shows missing risk quotes explicitly without fabricating a zero price", async () => {
		const saved = event(1, "risk");
		saved.payload.quote = undefined;
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		const popup = screen.getByRole("dialog");
		expect(popup).toHaveTextContent("行情待更新");
		expect(popup).toHaveTextContent("行情时间未取得");
		expect(popup).not.toHaveTextContent("¥0.000");
	});
	it("shows the quote for an exit review without inventing a sell order", async () => {
		const saved = event(1, "recovery");
		saved.payload.event_action = "EXIT_REVIEW";
		saved.payload.target_price = 12.5;
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		const popup = screen.getByRole("dialog");
		expect(popup).toHaveTextContent("退出评估提醒");
		expect(popup).toHaveTextContent("现价：¥10.200");
		expect(popup).toHaveTextContent("计划卖出价（不低于）¥10.000");
		expect(popup).toHaveTextContent("计划买回价（不高于）¥9.800");
		expect(popup).not.toHaveTextContent("现在可卖出");
		expect(popup).not.toHaveTextContent("¥12.500");
		expect(popup).toHaveTextContent("暂停执行");
	});
	it("uses the confirmed buyback limit ahead of an earlier target", async () => {
		const saved = event();
		saved.payload = { ...saved.payload, action: "BUY_BACK", event_action: "BUY_BACK", limit_price: 9.7, target_price: 9.7 };
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		expect(screen.getByRole("dialog")).toHaveTextContent("计划买回价（不高于）¥9.700");
	});
	it("does not fill missing prices from an old-day plan or risk target", async () => {
		const old = plan();
		old.execution!.plan!.trading_date = "2026-10-20";
		vi.mocked(fetchUnwindPlans).mockResolvedValue({ status: "success", data: { items: [old], total: 1, method: {} as never } });
		const saved = event(1, "risk");
		saved.payload.event_action = "WAIT";
		saved.payload.target_price = 35;
		saved.payload.buyback_target_price = undefined;
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([saved]));
		await mount();
		const popup = screen.getByRole("dialog");
		expect(popup).toHaveTextContent("计划卖出价（不低于）待生成");
		expect(popup).toHaveTextContent("计划买回价（不高于）待生成");
		expect(popup).not.toHaveTextContent("¥35.000");
	});
	it("reads every thirty seconds without invoking the execution writer", async () => {
		await mount();
		expect(refreshUnwindExecution).not.toHaveBeenCalled();
		await act(async () => {
			vi.advanceTimersByTime(MONITOR_INTERVAL);
		});
		expect(fetchUnwindAlerts).toHaveBeenCalledTimes(2);
		expect(fetchUnwindPlans).toHaveBeenCalledTimes(2);
		expect(fetchUnwindAlerts).toHaveBeenLastCalledWith(false, { ignoreLoading: true });
		expect(fetchUnwindPlans).toHaveBeenLastCalledWith(10, { ignoreLoading: true });
		fireEvent.click(screen.getByRole("switch"));
		await act(async () => {
			vi.advanceTimersByTime(MONITOR_INTERVAL);
		});
		expect(fetchUnwindAlerts).toHaveBeenCalledTimes(2);
	});
	it("keeps expired unread events out of popups and exposes them only in explicit history", async () => {
		const old = event();
		old.payload.valid_until = "2026-10-21T09:42:00+08:00";
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([old]));
		await mount();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(screen.getByText("暂无需要操作的提醒")).toBeInTheDocument();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "历史记录" }));
		});
		expect(fetchUnwindAlerts).toHaveBeenCalledWith(true);
		expect(screen.getByRole("dialog")).toHaveTextContent("已过期 · 仅供复盘");
		expect(acknowledgeUnwindAlerts).not.toHaveBeenCalled();
	});
	it("waits through candidates and opens only when an actual instruction arrives", async () => {
		vi.mocked(fetchUnwindAlerts).mockResolvedValueOnce(alerts([event(1, "candidate")])).mockResolvedValue(alerts([event(2)]));
		await mount();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		await act(async () => {
			vi.advanceTimersByTime(MONITOR_INTERVAL);
		});
		expect(screen.getByRole("dialog")).toHaveTextContent("现在可卖出");
	});
	it("never promotes a shadow confirmation into an operation reminder", async () => {
		const shadow = event();
		shadow.payload = { ...shadow.payload, action: "WAIT", shares: 0, limit_price: null, suggested_action: "SELL", validation_status: "shadow" };
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([shadow]));
		await mount();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(acknowledgeUnwindAlerts).not.toHaveBeenCalled();
	});
	it("withdraws a visible signal at expiry without waiting for the next poll", async () => {
		const hit = event();
		hit.payload.valid_until = new Date(now.getTime() + 2000).toISOString();
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([hit]));
		await mount();
		expect(screen.getByRole("dialog")).toHaveTextContent("现在可卖出");
		await act(async () => {
			vi.advanceTimersByTime(3000);
		});
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(screen.getByText("暂无需要操作的提醒")).toBeInTheDocument();
	});
	it("replaces the live list instead of retaining withdrawn signals", async () => {
		vi.mocked(fetchUnwindAlerts).mockResolvedValueOnce(alerts([event()])).mockResolvedValue(alerts([]));
		await mount();
		await act(async () => {
			vi.advanceTimersByTime(MONITOR_INTERVAL);
		});
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(screen.getByText("暂无需要操作的提醒")).toBeInTheDocument();
	});
	it("expires against server time even when the computer clock is years ahead", async () => {
		const hit = event();
		hit.payload.valid_until = new Date(now.getTime() + 2000).toISOString();
		vi.setSystemTime(new Date("2030-01-01T10:00:00+08:00"));
		vi.mocked(fetchUnwindAlerts).mockResolvedValue({ status: "success", data: { items: [hit], server_time: now.toISOString() } });
		await mount();
		expect(screen.getByRole("dialog")).toHaveTextContent("现在可卖出");
		await act(async () => {
			vi.advanceTimersByTime(3000);
		});
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});
	it("withdraws an old action if its latest refresh fails", async () => {
		vi.mocked(fetchUnwindAlerts).mockResolvedValueOnce(alerts([event()])).mockRejectedValue(new Error("offline"));
		await mount();
		await act(async () => {
			vi.advanceTimersByTime(MONITOR_INTERVAL);
		});
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(screen.getByText(/暂停展示操作提醒/)).toBeInTheDocument();
	});
	it("delivers saved events even when the holding snapshot fails", async () => {
		vi.mocked(fetchUnwindPlans).mockRejectedValue(new Error("unavailable"));
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([event()]));
		await mount();
		expect(screen.getByRole("dialog")).toHaveTextContent("测试持仓");
	});
	it("reports delivery failure while preserving healthy quote coverage", async () => {
		vi.mocked(fetchUnwindAlerts).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(alerts([event()]));
		await mount();
		expect(screen.getByText(/有效报价 1 只/)).toBeInTheDocument();
		expect(screen.getByText(/提醒同步失败/)).toBeInTheDocument();
		await act(async () => {
			vi.advanceTimersByTime(MONITOR_INTERVAL);
		});
		expect(screen.getByRole("dialog")).toHaveTextContent("测试持仓");
	});
	it("retains unread state if acknowledgment fails", async () => {
		vi.mocked(fetchUnwindAlerts).mockResolvedValue(alerts([event()]));
		vi.mocked(acknowledgeUnwindAlerts).mockRejectedValue(new Error("offline"));
		await mount();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "我已知晓，继续监控" }));
		});
		expect(screen.getByRole("dialog")).toHaveTextContent("已读保存失败");
	});
	it("cancels late results on logout and isolates the next login", async () => {
		let resolve!: (value: ReturnType<typeof alerts>) => void;
		vi.mocked(fetchUnwindAlerts).mockReturnValueOnce(new Promise((done) => {
			resolve = done;
		}));
		await mount();
		act(() => useAuthStore.setState({ token: "" }));
		await act(async () => {
			resolve(alerts([event()]));
		});
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(acknowledgeUnwindAlerts).not.toHaveBeenCalled();
	});
	it("allows independent confirmation keys and prices above the original narrow zone", () => {
		const p = plan();
		expect(priceAlertForPlan(p, now)).not.toBeNull();
		const seen = new Set<string>();
		expect(newPriceAlerts([p], seen, now)).toHaveLength(1);
		p.execution!.signal.action = "SELL";
		expect(newPriceAlerts([p], seen, now)).toHaveLength(1);
		expect(newPriceAlerts([p], seen, now)).toHaveLength(0);
	});
	it("still rejects stale, future and invalidated quotes", () => {
		const p = plan();
		p.execution!.signal.quote!.as_of = "2026/10/21 10:00:00";
		expect(freshUnwindQuote(p, now)).not.toBeNull();
		expect(freshUnwindQuote(p, new Date(now.getTime() + 121000))).toBeNull();
		expect(freshUnwindQuote(p, new Date(now.getTime() - 6000))).toBeNull();
		p.execution!.signal.invalidated = true;
		expect(priceAlertForPlan(p, now)).toBeNull();
	});
});
