import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import StrategyAuditNotice, { GuideButton, StrategyGuide } from "../src/components/strategy-audit-notice";
import { getGuide } from "../src/components/strategy-audit-notice/guides";
import SkillTacticsPage from "../src/pages/short-term-strategy/skill-tactics";

vi.mock("#src/api/strategy", () => ({ fetchSkillTacticsDashboard: async () => ({ status: "success", frameworks: [] }) }));
vi.mock("#src/components/strategy-follow-tab", () => ({ default: () => null }));
vi.mock("#src/components/RecommendationHistory", () => ({ default: () => null }));
vi.mock("#src/components/basic-content", () => ({ BasicContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

afterEach(() => cleanup());

const stock = {
	name: "测试股",
	code: "600001",
	entry_zone_low: 10,
	entry_zone_high: 11,
	avoid_chase_above: 10.5,
	stop_loss_price: 9.6,
	target_price: 11.8,
};

it.each(["dragon-head", "emotion-relay", "event-driven", "breakthrough", "volume-price", "moving-average", "northbound", "adaptive-confluence"])("explains the three questions on %s", (route) => {
	render(<StrategyAuditNotice pathname={`/short-term-strategy/${route}/`} />);
	expect(screen.getAllByRole("heading").map(h => h.textContent)).toEqual(["什么时候可以买？", "为什么考虑买？", "什么时候应该卖？"]);
	expect(screen.getByText(/今天买的股票最早下个交易日/)).toBeInTheDocument();
});

it.each(["combined", "overnight", "trend-momentum"])("keeps %s observation-only on both interfaces", (key) => {
	render(
		<>
			<StrategyAuditNotice pathname={`/mobile-strategy/${key}`} />
			<StrategyAuditNotice pathname={`/short-term-strategy/${key}`} />
			<StrategyGuide strategy={key.replaceAll("-", "_")} stock={stock} />
		</>,
	);
	expect(screen.getAllByText("暂停买入")).toHaveLength(3);
	expect(screen.getByText("这次只观察，不买入")).toBeInTheDocument();
	expect(screen.queryByText(/10.50 元/)).toBeNull();
});

it("shows a different guide on each tab even before a report is available", async () => {
	render(<SkillTacticsPage />);
	for (const [label, clue] of [["炒股养家", "多只热门股一起恢复"], ["92科比", "前面涨得少"], ["陈小群", "带动同行"], ["北京炒家", "涨停后没人卖"]]) {
		fireEvent.click(await screen.findByRole("tab", { name: new RegExp(label) }));
		expect(await screen.findByRole("tabpanel")).toHaveTextContent(clue);
		expect(screen.getByRole("tabpanel")).toHaveTextContent("14:50");
	}
});

it("uses the original numeric plan and caps the upper limit", async () => {
	render(<GuideButton strategy="breakthrough" stock={{ ...stock, breakthrough_price: 10.12 }} />);
	fireEvent.click(screen.getByRole("button", { name: /看买卖条件 测试股 600001/ }));
	const dialog = await screen.findByRole("dialog");
	expect(dialog).toHaveTextContent("突破价 10.12 元");
	expect(dialog).toHaveTextContent("10.00 元 到 10.50 元");
	expect(dialog).toHaveTextContent("9.60 元 止损");
	expect(dialog).toHaveTextContent("11.80 元");
	expect(dialog).toHaveTextContent("先卖约七成");
});

it.each([{ target_price: null }, { stop_loss_price: 12 }, { entry_zone_high: 7 }, { avoid_chase_above: 0 }, { entry_zone_low: true }])("does not manufacture or invert a price range for %o", (bad) => {
	render(<StrategyGuide strategy="volume_price" stock={{ ...stock, ...bad }} />);
	expect(screen.getByText(/暂时没有可核对的完整买卖价格/)).toBeInTheDocument();
	expect(screen.queryByText(/10.50 元/)).toBeNull();
});

it.each([{ valid_until: "2000-01-01 10:00:00" }, { valid_until: "bad" }, { execution_eligible: false }, { blocking_reasons: ["报价过期"] }, { signal_state: "no_buy" }, { guardrail_passed: false }, { decision: "观察" }, { candidate_pool: "watch" }, { recommendation_level: "关注" }])("suppresses prices for blocked or expired picks %o", (blocked) => {
	render(<StrategyGuide strategy="moving_average" stock={{ ...stock, ...blocked }} />);
	expect(screen.getByText("这次只观察，不买入")).toBeInTheDocument();
	expect(screen.queryByText(/10.50 元/)).toBeNull();
});

it("keeps the time, exit and market checks specific to the method", () => {
	expect(getGuide("northbound")?.sell).toContain("一半");
	expect(getGuide("overnight")?.sell).toContain("09:35");
	expect(getGuide("industry_ai")?.sell).toContain("20 个交易日");
	expect(getGuide("dragon_head")?.marketCheck).toBeUndefined();
	expect(getGuide("event_driven")?.marketCheck).toBe(true);
	expect(getGuide("toString")).toBeUndefined();
	const { container } = render(<StrategyAuditNotice pathname="/other/volume-price" />);
	expect(container).toBeEmptyDOMElement();
});
