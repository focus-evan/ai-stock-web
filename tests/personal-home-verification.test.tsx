import type { Clip } from "#src/pages/personal-home/douyin";
import { channels } from "#src/pages/personal-home/douyin";
import { firstSession, parseClose, sessions } from "#src/pages/personal-home/market-context";
import { MarketReview } from "#src/pages/personal-home/MarketReview";
import { parseBoards, review } from "#src/pages/personal-home/verification";
import { wildmanClaims } from "#src/pages/personal-home/wildman-claims";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const [wildman, magician] = channels;
const now = "2026-12-13 00:00";
const clip: Clip = {
	id: "7000000000000000001", title: "方向判断", date: "2026-12-03 22:59",
	text: "先回顾一下。明天我看\n板块反弹。", points: [], transcriptSource: "audio_asr",
};
const entry = {
	id: clip.id + ":sector", kind: "direction", board_label: "板块甲",
	anchor: "明天我看 板块反弹", statement: "预期次日反弹", expected: "up", window: "daily", date: "2026-12-04",
	source: { id: clip.id, published_at: "2026-12-03T22:59:00+08:00" },
	benchmark_code: "XX", benchmark: { code: "XX", name: "测试指数" },
	status: "miss", change_pct: -1.5, scope: "live", recorded_at: "2026-12-05T22:00:00+08:00",
};
const report = (...judgments: unknown[]) => parseBoards({ method: "board-direction-v1", judgments });
afterEach(cleanup);

describe("发言与市场验证", () => {
	it("matches source, time, literal transcript and board separately, with no duplicate score", () => {
		const next = { ...entry, id: clip.id + ":b", board_label: "板块乙", change_pct: 1.2, status: "hit" };
		const boards = report(entry, entry, next, { ...entry, id: clip.id + ":c", kind: "watch" });
		const item = review(magician, clip, boards, now);
		expect(item.checks.map(c => c.outcome)).toEqual(["偏离", "吻合"]);
		expect(item.watches).toHaveLength(1);
		expect(item.checks.every(c => c.replay)).toBe(true);
		expect(review(wildman, clip, boards, now).checks).toEqual([]);
		expect(review(magician, { ...clip, date: "2026-12-03 21:59" }, boards, now).checks).toEqual([]);
		expect(review(magician, { ...clip, text: "并未说过" }, boards, now).checks).toEqual([]);
		render(<MarketReview result={item} reportState="ready" reload={0} />);
		expect(screen.getByText("明天我看 板块反弹")).toBeInTheDocument();
		expect(screen.getByText(/1 条关注线索/)).toBeInTheDocument();
		expect(screen.getByText(/偏离 · -1.50%/)).toBeInTheDocument();
		expect(screen.getByText(/吻合 · \+1.20%/)).toBeInTheDocument();
	});
	it("does not show a future return, even when present, or score missing or inconsistent evidence", () => {
		const pending = { ...entry, date: "2026-12-14", recorded_at: "2026-12-12T15:57:00+08:00" };
		const item = review(magician, clip, report(pending), now);
		expect(item.checks[0]).toMatchObject({ outcome: "待验证", replay: false });
		expect(item.checks[0].change).toBeUndefined();
		for (const row of [{ ...entry, change_pct: null }, { ...entry, change_pct: 3 }, { ...entry, status: "pending" }]) {
			expect(review(magician, clip, report(row), now).checks[0].outcome).toBe("待补行情");
		}
		for (const row of [{ ...entry, date: "2026-12-03" }, { ...entry, window: "morning" }, { ...entry, benchmark_code: "YY" }])
			expect(review(magician, clip, report(row), now).checks).toHaveLength(0);
	});
	it("only applies manual index readings when the quote matches a speech transcript", () => {
		for (const [id, target, outcome] of [
			["7695686963952648547", "2026-10-13", "吻合"],
			["7696059402587155042", "2026-10-14", "偏离"],
		]) {
			const sample = { ...clip, id, date: target === "2026-10-13" ? "2026-10-12 15:55" : "2026-10-13 16:01", text: wildmanClaims[id].anchor };
			expect(review(wildman, sample, report(), now).checks[0]).toMatchObject({ date: target, outcome, replay: true });
			expect(review(wildman, { ...sample, text: "换稿" }, report(), now).checked).toBe(false);
			expect(review(wildman, { ...sample, transcriptSource: "image_ocr" }, report(), now).checked).toBe(false);
		}
	});
	it("keeps an OCR post, archive proxy and broad index comparison out of directional results", () => {
		const legacy = { published_date: "2026-12-03", as_of: "2026-12-10", observations: [
			{ metrics: [{ proxy_name: "行业 ETF", data: { end_date: "2026-12-07", close_return_pct: 2 } }] },
		] };
		const item = review(wildman, { ...clip, transcriptSource: "image_ocr", legacy }, report(), now);
		expect(item.label).toContain("非口播");
		expect(item.history).toHaveLength(1);
		expect(item.checked || item.pending).toBe(false);
	});
	it("uses a complete exchange session with a previous close and skips weekends and exchange holidays", () => {
		expect(firstSession("2026-12-11 09:14")).toBe("2026-12-11");
		expect(firstSession("2026-12-11 09:15")).toBe("2026-12-14");
		expect(firstSession("2026-12-12 14:21")).toBe("2026-12-14");
		expect(firstSession("2026-09-30 11:00")).toBe("2026-10-08");
		expect(firstSession("2027-01-01 08:22")).toBeNull();
		expect(sessions.get("2026-12-11")?.sh).toBeCloseTo(-0.65, 2);
	});
	it("rejects stale or pre-close quotes and misidentified benchmarks", () => {
		const sh = { time: "20261211152700", name: "上证指数", code: "000001", p: "3629.10", pct: "-0.65" };
		const cyb = { ...sh, name: "创业板指", code: "399006", p: "2316.96", pct: "-0.96" };
		expect(parseClose("2026-12-11", { indices: [sh, cyb] })).toMatchObject({ sh: -0.65, cyb: -0.96 });
		for (const bad of [{ time: "20261210150100" }, { time: "20261211145800" }, { name: "平安银行" }, { pct: "" }])
			expect(parseClose("2026-12-11", { quotes: [{ ...sh, ...bad }, cyb] })).toBeUndefined();
	});
});
