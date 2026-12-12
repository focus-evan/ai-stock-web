import { fetchUnwindPlans } from "#src/api/strategy";
import PersonalHome from "#src/pages/personal-home";
import { channels, loadClips, parseClips } from "#src/pages/personal-home/douyin";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("#src/store/user", () => ({ useUserStore: (fn: (x: object) => unknown) => fn({ id: "demo", roles: [] }) }));
vi.mock("#src/api/strategy", () => ({ fetchUnwindPlans: vi.fn() }));
vi.mock("#src/pages/personal-home/overnight-load", () => ({ loadOvernight: vi.fn(async () => ({})) }));
vi.mock("#src/api/wildman", () => ({ fetchWildmanHoldings: vi.fn() }));

function record(i: number, who = 0) {
	return {
		author: channels[who].name,
		aweme_id: `700000000000000000${i}`,
		published_at: `2026-12-0${i} 11:30:10`,
		display_title: `观点 ${i}`,
		transcript: `演示原文 ${i}`,
		points: [`摘要 ${i}`],
		index: i,
	};
}
function encode(items: unknown[], who = 0) {
	return JSON.stringify({
		account: channels[who],
		profile: { uid: channels[who].uid },
		items,
	}, null, 2);
}
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});
describe("个人首页的抖音参考", () => {
	it("keeps the channel owner only, with stable IDs and safe transcript paths", () => {
		const latest = record(4);
		const rows = parseClips(channels[0], encode([
			record(1),
			{ ...record(2), deleted: true },
			record(3, 1),
			{ ...latest, html_file: "https://other.example/" },
			latest,
			{ ...record(5), aweme_id: 123 },
			{ ...record(6), published_at: "2026-02-29 20:02" },
		]));
		expect(rows.map(r => r.title)).toEqual(["观点 4", "观点 1"]);
		expect(rows[0].article).toBeUndefined();
		expect(rows[1].article).toContain("/videos/001_7000000000000000001.html");
		expect(() => parseClips(channels[1], encode([record(2)]))).toThrow();
	});
	it("discards the incomplete last row in a byte range, fetching without credentials", async () => {
		const raw = encode([record(4), record(3), record(1)]);
		const mock = vi.fn().mockResolvedValue(new Response(raw.slice(0, raw.lastIndexOf("演示原文")), { status: 206 }));
		vi.stubGlobal("fetch", mock);
		const data = await loadClips(channels[0], new AbortController().signal);
		expect(data.items).toHaveLength(2);
		expect(data.complete).toBe(false);
		expect(mock).toHaveBeenCalledTimes(1);
		expect(mock.mock.calls[0][1]).toMatchObject({ credentials: "omit", headers: { Range: "bytes=0-131071" } });
	});
	it("falls back to full JSON when a partial response has a new layout", async () => {
		const mock = vi.fn().mockResolvedValueOnce(new Response("{\"account\":", { status: 206 })).mockResolvedValueOnce(new Response(encode([record(1)])));
		vi.stubGlobal("fetch", mock);
		const result = await loadClips(channels[0], new AbortController().signal);
		expect(result.complete).toBe(true);
		expect(mock.mock.calls[1][1].headers).toEqual({});
	});
	it("does not request holdings on a direct reference link, and keeps the working column if its peer fails", async () => {
		const mock = vi.fn().mockImplementation((url: string) => url.includes("ma-zong")
			? Promise.reject(new Error("offline"))
			: Promise.resolve(new Response(encode([record(1), record(2)]))));
		vi.stubGlobal("fetch", mock);
		render(<MemoryRouter initialEntries={["/personal-home?tab=douyin"]}><PersonalHome /></MemoryRouter>);
		expect(await screen.findByText("观点 2")).toBeInTheDocument();
		expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法读取该账号");
		expect(fetchUnwindPlans).not.toHaveBeenCalled();
		fireEvent.change(screen.getByLabelText("搜索抖音作品"), { target: { value: "演示原文 1" } });
		expect(screen.queryByText("观点 2")).toBeNull();
		expect(screen.getByRole("link", { name: /抖音原作/ })).toHaveAttribute("href", "https://www.douyin.com/video/7000000000000000001");
		fireEvent.click(screen.getByRole("button", { name: "交易魔法师" }));
		expect(screen.queryByText("观点 1")).toBeNull();
	});
});
