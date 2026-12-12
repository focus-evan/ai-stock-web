import type { ResearchListReport, ResearchPreview } from "#src/api/institutional-research";
import type { Checked } from "#src/pages/personal-home/model";
import type { Feeds, Notice } from "#src/pages/personal-home/overnight";
import { overnight } from "#src/pages/personal-home/overnight";
import { loadOvernight } from "#src/pages/personal-home/overnight-load";
import { Overnight } from "#src/pages/personal-home/OvernightPanel";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("#src/pages/personal-home/overnight-load", () => ({ loadOvernight: vi.fn() }));
vi.mock("#src/store/user", () => ({ useUserStore: (fn: (x: object) => unknown) => fn({ id: "test-account" }) }));
const now = new Date("2026-12-14T06:30:00+08:00");
const codes = ["600123", "09999", "000201", "688123"];
const book = {
	active: [...codes, "123456"].map((stock_code, i) => ({ stock_code, current_shares: i === 4 ? 0 : 100, watchlist_id: i + 1, stock_name: ["甲方科技", "海岛电子-W", "丙方集成", "丁方材料", "空仓股份"][i] })),
	issues: [],
	archived: [],
} as unknown as Checked;

function notice(patch: Partial<Notice> = {}): Notice {
	return { stock_code: "600123", title: "限售股份上市", source: "交易所", url: "https://example.org/unlock.pdf", published_at: "2026-12-12", event_date: null, kind: "unlock", detail: "", ...patch };
}
const report = {
	holding_impacts: [{ symbol: "hk09999", relation: "industry_chain", evidence_quote: "行业订单更新", mechanism: "客户采购进度待核" }],
	published_at: "2026-12-11T08:25:00Z",
	institution: "样本机构",
	holding_impact_status: "matched",
	payload: { verified: true, time_precision: "minute", source_url: "https://example.org/article", title: "行业线索" },
} as ResearchListReport;
function feeds(items: Notice[] = [], reports = [report]): Feeds {
	return {
		notices: { as_of: "2026-12-14T06:29:00+08:00", total: 4, covered: 4, status: "ok", covered_codes: codes, items, gaps: [] },
		research: { reports, holdings_status: "ok", holdings_count: 4, total: reports.length } as ResearchPreview,
		radar: { generated_at_beijing: "2026-12-14 06:00", sources: [] },
	};
}
afterEach(() => {
	cleanup();
	vi.resetAllMocks();
	localStorage.clear();
});

describe("持仓隔夜变化", () => {
	it("周一从周五收盘计时，按市场区分，剔除零仓、跨账户、未来与不安全链接", () => {
		const data = feeds([notice({ published_at: "2026-12-11T15:30:00+08:00" }), notice({ stock_code: "09999", published_at: "2026-12-11T15:30:00+08:00" }), notice({ stock_code: "123456" }), notice({ stock_code: "600999" }), notice({ url: "javascript:alert(1)" }), notice({ published_at: "2026-12-14 09:25:00", url: "https://example.org/future" })]);
		const result = overnight(book, data, now);
		expect(result.held.size).toBe(4);
		expect(result.focus.map(f => f.code)).toEqual(["600123", "09999"]);
		expect(result.focus[1]).toMatchObject({ type: "产业链推断", date: "2026-12-11 16:25:00" });
		expect(result.ordered).toHaveLength(2);
	});
	it("同公司只占一个重点席位，按重大公告优先，不用重复报道挤占名额", () => {
		const result = overnight(book, feeds([notice(), notice(), notice({ kind: "other", url: "https://example.org/c" }), notice({ stock_code: "688123", kind: "earnings" }), notice({ stock_code: "000201", kind: "reduction" })]), now);
		expect(result.focus.map(f => f.code)).toEqual(["600123", "688123", "000201"]);
		expect(result.ordered).toHaveLength(5);
	});
	it("日历和披露分开，过期和超窗口的事件不进入日历", () => {
		const result = overnight(book, feeds([notice({ event_date: "2026-12-21", published_at: "" }), notice({ event_date: "2026-12-13", published_at: "2026-11-20" }), notice({ event_date: "2026-12-22", published_at: "" }), notice({ published_at: "2026-12-11" })], []), now);
		expect(result.calendar.map(i => i.event)).toEqual(["2026-12-21"]);
		expect(result.background).toHaveLength(1);
		expect(result.focus).toHaveLength(0);
	});
	it("不可核验、仅有月份、过期的研报均不入选", () => {
		const data = feeds([], [{ ...report, payload: { ...report.payload, verified: false } }, { ...report, payload: { ...report.payload, time_precision: "month" } }, { ...report, published_at: "2026-11-01" }]);
		expect(overnight(book, data, now).focus).toEqual([]);
	});
	it("全球行业动态无直接点名时不算个股，不能用抓取时间代替原文发布日期", () => {
		const data = feeds([], []);
		const link = "https://example.org/tsmc";
		data.radar!.sources.push({ url: link, published_at: "2026-12-12" });
		data.radar!.capex = { items: [{ entity: "TSMC", signal: "新增产线投产", impact: "观察产能", url: link }] };
		const result = overnight(book, data, now);
		expect(result.overseas).toHaveLength(1);
		expect(result.focus).toEqual([]);
		data.radar!.capex.items[0].impact = "海岛电子可能关联";
		expect(overnight(book, data, now).focus[0].code).toBe("09999");
		data.radar!.sources[0].published_at = "2026-11-27";
		expect(overnight(book, data, now).overseas).toEqual([]);
	});
	it("不把空白接口、跨日缓存及清仓当作没有风险", () => {
		expect(overnight(book, {}, now).gaps).toHaveLength(3);
		const data = feeds([notice()]);
		data.notices!.as_of = "2026-12-12";
		const result = overnight({ ...book, issues: ["一条冲突"] }, data, now);
		expect(result.covered).toEqual(0);
		expect(result.focus).toHaveLength(1);
		expect(result.gaps).toContain("未核对的持仓已排除");
	});
	it("不沿用同一天超过半小时的旧公告快照", () => {
		const data = feeds([notice()], []);
		data.notices!.as_of = "2026-12-14T05:59:59+08:00";
		const result = overnight(book, data, now);
		expect(result.gaps).toContain("公告及日历暂未更新");
		expect(result.focus).toEqual([]);
		expect(result.covered).toBe(0);
	});
	it("缺失时提示，重试只在来源齐全后显示无重大变化", async () => {
		vi.mocked(loadOvernight).mockResolvedValueOnce({}).mockResolvedValueOnce(feeds([], [{ ...report, holding_impacts: [], holding_impact_status: "no_match" }]));
		render(<MemoryRouter><Overnight book={book} now={now} revision={0} /></MemoryRouter>);
		await screen.findByText(/暂不能确认/);
		expect(screen.queryByText("暂无重大新增变化")).toBeNull();
		fireEvent.click(screen.getByText("更新消息"));
		await screen.findByText("暂无重大新增变化");
		expect(screen.queryByText(/暂不能确认/)).toBeNull();
	});
	it("切换持仓时隐藏旧消息，忽略旧请求", async () => {
		let finish!: (value: Feeds) => void;
		vi.mocked(loadOvernight).mockReturnValueOnce(new Promise((resolve) => {
			finish = resolve;
		})).mockResolvedValueOnce({});
		const renderBook = (b: Checked) => <MemoryRouter><Overnight book={b} now={now} revision={0} /></MemoryRouter>;
		const view = render(renderBook(book));
		view.rerender(renderBook({ ...book, active: book.active.slice(1) }));
		await screen.findByText(/暂不能确认/);
		finish(feeds([notice()]));
		await waitFor(() => expect(vi.mocked(loadOvernight).mock.calls[0][0].aborted).toBe(true));
		expect(screen.queryByText("限售股份上市")).toBeNull();
		view.rerender(renderBook({ ...book, active: [] }));
		expect(screen.queryByText("隔夜持仓变化")).toBeNull();
	});
});
