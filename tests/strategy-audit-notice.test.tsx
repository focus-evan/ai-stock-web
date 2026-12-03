import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import StrategyAuditNotice from "../src/components/strategy-audit-notice";

afterEach(cleanup);
it("shows paused entries while keeping the exit rule in details", async () => {
	render(<StrategyAuditNotice pathname="/short-term-strategy/overnight" />);
	expect(screen.getByText("暂停新开仓")).toBeVisible();
	expect(screen.queryByText(/管理已有持仓退出/)).not.toBeInTheDocument();
	const details = screen.getByRole("button", { name: "查看详情" });
	expect(details).toHaveAttribute("aria-expanded", "false");
	fireEvent.click(details);
	expect(details).toHaveAttribute("aria-expanded", "true");
	expect(await screen.findByText(/管理已有持仓退出/)).toBeInTheDocument();
});
it("shows opening rules and price methodology on request", async () => {
	render(<StrategyAuditNotice pathname="/short-term-strategy/breakthrough" />);
	expect(screen.queryByText(/上一交易日沪深300/)).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "开仓规则" }));
	expect(await screen.findByText(/上一交易日沪深300/)).toBeInTheDocument();
	expect(screen.getByText(/推荐价供观察/)).toBeInTheDocument();
});
it("does not apply unrelated policy to other products", () => {
	const { container } = render(<StrategyAuditNotice pathname="/short-term-strategy/stock-analysis" />);
	expect(container.textContent).toBe("");
});
