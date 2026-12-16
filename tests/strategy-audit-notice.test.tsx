import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import StrategyAuditNotice from "../src/components/strategy-audit-notice";

afterEach(cleanup);
it("keeps the pause visible and shows next-day exits when opening the rules", () => {
	render(<StrategyAuditNotice pathname="/short-term-strategy/overnight" />);
	const rules = screen.getByText(/暂停买入，查看已有持仓怎么卖/);
	expect(rules).toBeVisible();
	fireEvent.click(rules);
	expect(screen.getByText(/已有持仓在下个交易日/)).toHaveTextContent("09:35");
	expect(screen.queryByText(/什么时候可以买/)).not.toBeInTheDocument();
});
it("keeps the strategy and fill rules available alongside live checks", () => {
	render(<StrategyAuditNotice pathname="/short-term-strategy/breakthrough" />);
	fireEvent.click(screen.getByText(/查看选股依据和买卖规则/));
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
