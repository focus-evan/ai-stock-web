import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import FollowPriceTrialPanel from "../src/pages/short-term-strategy/skill-tactics/follow-price-trial";

it("shows a paired day-weighted trial only after both outcomes mature", () => {
	const pending = { start_date: "2026-12-04", signals: 2, evaluated: 0, days: 0, skipped: 0, baseline_pct: null, capped_pct: null, delta_pp: null };
	const { rerender } = render(<FollowPriceTrialPanel trial={pending} />);
	expect(screen.getByText("等待可结算的配对样本")).toBeInTheDocument();
	expect(screen.queryByText(/基线收益/)).not.toBeInTheDocument();
	rerender(<FollowPriceTrialPanel trial={{ ...pending, evaluated: 2, days: 1, skipped: 1, baseline_pct: -0.3, capped_pct: 0, delta_pp: 0.3 }} />);
	expect(screen.getByText("基线收益 -0.30% · 上限方案 0.00% · 差额 +0.30 个百分点")).toBeInTheDocument();
});
