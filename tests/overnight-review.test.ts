import type { UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { overnight } from "../src/pages/personal-home/overnight";
import { reviewOvernight } from "../src/pages/personal-home/overnight-review";

const friday = "2026-12-11";
const monday = "2026-12-14";
const tuesday = "2026-12-15";
const time = (day: string, clock: string) => new Date(`${day}T${clock}:00+08:00`);
const user = "test-account-alpha";
const codes = ["600123", "300987", "600456"];
const bar = (date: string, low = 100) => ({ date, open: 100, close: 100, high: 101, low, volume: 200 });
function snapshot(day = monday, focus = [0], symbols = codes) {
	const active = symbols.map((code, i) => ({
		stock_code: code,
		stock_name: "测试证券",
		watchlist_id: 945730 + i,
		current_shares: 57428,
		effective_cost: 123.45,
		latest_analysis: {
			generated_at: `${monday} 16:30:00`,
			technical: { as_of: monday, bars: [bar(friday), bar(monday, [95, 96, 91][i])] },
		},
	} as UnwindPlanExt));
	return overnight({ active, issues: [], archived: [] }, {
		notices: {
			as_of: `${day} 07:59:00`,
			total: active.length,
			covered: active.length,
			covered_codes: symbols,
			gaps: [],
			status: "ok",
			items: focus.map(i => ({
				stock_code: symbols[i],
				title: "测试公告",
				kind: "earnings",
				detail: "",
				source: "公司",
				published_at: `${day} 06:00:00`,
				event_date: null,
				url: `https://example.test/${i}`,
			})),
		},
	}, time(day, "08:00"));
}
const before = time(monday, "08:00");
const after = time(monday, "17:00");

describe("本浏览器盘前名单的独立复核", () => {
	beforeEach(() => localStorage.clear());

	it("只冻结当天第一份非空名单，刷新、列表换序和后续新消息不改结果", () => {
		expect(reviewOvernight(user, snapshot(monday, []), before)).toContain("暂无盘前样本");
		expect(localStorage.length).toBe(0);
		expect(reviewOvernight(user, snapshot(), before)).toContain("已留样");
		const key = localStorage.key(0)!;
		const record = localStorage.getItem(key)!;
		for (const value of [user, ...codes, "测试证券", "测试公告", "945730", "57428", "123.45", "watchlist_id", "close", "volume"])
			expect(key + record).not.toContain(value);
		const reordered = snapshot(monday, [1]);
		reordered.held = new Map([...reordered.held].reverse());
		reviewOvernight(user, reordered, time(monday, "09:14"));
		expect(localStorage.getItem(key)).toEqual(record);
		expect(reviewOvernight(user, reordered, time(monday, "14:55"))).toContain("等待完整日线");
		expect(reviewOvernight(user, reordered, after)).toContain("重点 1/1 股次，其余 1/2 股次");
		expect(reviewOvernight(user, reordered, after)).toContain("已复核 1 个");
	});

	it("按用户和持仓集合隔离，持仓重新登记后不挪用旧结果", () => {
		expect(reviewOvernight("", snapshot(), before)).toBe("");
		reviewOvernight(user, snapshot(), before);
		expect(reviewOvernight("another-account", snapshot(), after)).toContain("暂无盘前样本");
		reviewOvernight("another-account", snapshot(monday, [1]), before);
		expect(reviewOvernight("another-account", snapshot(), after)).toContain("重点 0/1 股次，其余 2/2 股次");
		const changed = snapshot();
		changed.held.get(codes[1])!.watchlist_id++;
		expect(reviewOvernight(user, changed, after)).toContain("暂无盘前样本");
		expect(reviewOvernight(user, snapshot(monday, [0], codes.slice(0, 2)), after)).toContain("暂无盘前样本");
		expect(reviewOvernight(user, snapshot(), after)).toContain("重点 1/1 股次");
	});

	it("周末、竞价开始后、跨日旧快照或持仓未核对不补录", () => {
		const weekend = "2026-12-12";
		reviewOvernight(user, snapshot(weekend), time(weekend, "08:00"));
		reviewOvernight(user, snapshot(), time(monday, "09:15"));
		reviewOvernight(user, snapshot(monday, [0], ["09909"]), time(monday, "09:00"));
		reviewOvernight(user, snapshot(), time(tuesday, "08:00"));
		reviewOvernight(user, { ...snapshot(), gaps: ["未核对的持仓已排除"] }, before);
		expect(localStorage.length).toBe(0);
	});

	it("有一只停牌、缺前收、时间过早或日线不合法，整日两组均不计入", () => {
		reviewOvernight(user, snapshot(), before);
		const invalid = [
			[bar(friday)],
			[bar(monday)],
			[bar("2026-12-10"), bar(monday)],
			[bar(friday), bar(monday), bar(monday)],
			[bar(friday), bar(monday, Number.NaN)],
			[bar(friday), bar(monday, 0)],
			[bar(friday), bar(monday, 105)],
			[bar(friday), { ...bar(monday), volume: 0 }],
		];
		for (const bars of invalid) {
			const snap = snapshot();
			snap.held.get(codes[2])!.latest_analysis!.technical.bars = bars;
			expect(reviewOvernight(user, snap, after)).toContain("等待完整日线");
		}
		const intraday = snapshot();
		intraday.held.get(codes[1])!.latest_analysis!.generated_at = `${monday} 14:35:00`;
		expect(reviewOvernight(user, intraday, after)).toContain("等待完整日线");
	});

	it("港股收盘确认前不结算，全部入选时不编造对照组", () => {
		const snap = snapshot(monday, [0], ["09909"]);
		const analysis = snap.held.get("09909")!.latest_analysis!;
		reviewOvernight(user, snap, before);
		analysis.generated_at = `${monday} 15:30:00`;
		expect(reviewOvernight(user, snap, after)).toContain("等待完整日线");
		analysis.generated_at = `${monday} 16:10:00`;
		expect(reviewOvernight(user, snap, after)).toContain("无其余持仓可对照");
	});

	it("多日复核只取当时冻结名单和对应日期，盘中可复核前日", () => {
		reviewOvernight(user, snapshot(), before);
		const later = snapshot(tuesday, [1, 2]);
		expect(reviewOvernight(user, later, time(tuesday, "08:02"))).toContain("重点 1/1 股次，其余 1/2 股次");
		for (const item of later.held.values()) {
			const analysis = item.latest_analysis!;
			analysis.technical.as_of = tuesday;
			analysis.technical.bars.push(bar(tuesday, 96));
			analysis.generated_at = `${tuesday} 16:30:00`;
		}
		expect(reviewOvernight(user, later, time(tuesday, "17:00"))).toContain("重点 1/3 股次，其余 1/3 股次");
	});

	it("本机存储禁用或记录损坏时不显示虚假统计", () => {
		vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {
			throw new Error("disabled");
		} });
		try {
			expect(reviewOvernight(user, snapshot(), before)).toContain("暂不统计");
		}
		finally { vi.unstubAllGlobals(); }
		reviewOvernight(user, snapshot(), before);
		const key = localStorage.key(0)!;
		const sample = JSON.parse(localStorage.getItem(key)!)[0];
		for (const value of ["{", "null", JSON.stringify([sample, sample]), JSON.stringify([{ ...sample, picks: [-1] }])]) {
			localStorage.setItem(key, value);
			expect(reviewOvernight(user, snapshot(), after)).toContain("暂不统计");
		}
	});
});
