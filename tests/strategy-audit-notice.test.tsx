import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import StrategyAuditNotice from "../src/components/strategy-audit-notice";

afterEach(cleanup);
it("shows the pause and next-day exits without requiring a click", () => {
	render(<StrategyAuditNotice pathname="/short-term-strategy/overnight" />);
	expect(screen.getByText("暂停买入")).toBeVisible();
	expect(screen.getByText(/已有持仓在下个交易日/)).toHaveTextContent("09:35");
	expect(screen.queryByText(/什么时候可以买/)).not.toBeInTheDocument();
});
it("shows the market rule up front and explains simulated fills in details", () => {
	render(<StrategyAuditNotice pathname="/short-term-strategy/breakthrough" />);
	expect(screen.getByText(/沪深300指数上个交易日/)).toBeVisible();
	expect(screen.getByText(/上榜只供观察/)).toBeVisible();
	const summary = screen.getByText(/怎么看止损价/);
	const details = summary.closest("details");
	expect(details).not.toHaveAttribute("open");
	fireEvent.click(summary);
	expect(details).toHaveAttribute("open");
	expect(details).toHaveTextContent(/信号发出后的买卖报价和数量/);
});
it("does not apply unrelated policy to other products", () => {
	const { container } = render(<StrategyAuditNotice pathname="/short-term-strategy/stock-analysis" />);
	expect(container.textContent).toBe("");
});
