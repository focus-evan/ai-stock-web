import { loadOvernight } from "#src/pages/personal-home/overnight-load";
import { afterEach, expect, it, vi } from "vitest";

const { get, preview } = vi.hoisted(() => ({ get: vi.fn(), preview: vi.fn() }));
vi.mock("#src/utils/request", () => ({ request: { get } }));
vi.mock("#src/api/institutional-research", () => ({ fetchInstitutionalPreview: preview }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

it("loads account notices without a client-selected portfolio and fetches only the public radar anonymously", async () => {
	get.mockReturnValue({ json: async () => ({ status: "success", data: { covered: 3 } }) });
	preview.mockResolvedValue({ data: { reports: [] } });
	const fetchPublic = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sources: [] }) });
	vi.stubGlobal("fetch", fetchPublic);
	const result = await loadOvernight(new AbortController().signal);
	expect(result).toEqual({ notices: { covered: 3 }, research: { reports: [] }, radar: { sources: [] } });
	expect(get).toHaveBeenCalledWith("strategy/combined/watchlist/overnight-disclosures", expect.objectContaining({ cache: "no-store", retry: 0, signal: expect.anything() }));
	expect(preview).toHaveBeenCalledWith(expect.objectContaining({ group: "all", page_size: 100 }), true, expect.anything());
	expect(fetchPublic).toHaveBeenCalledExactlyOnceWith("/research-library/content/global-tech-radar/latest.json", expect.objectContaining({ credentials: "omit", redirect: "error", cache: "no-store" }));
});

it("keeps working sources on partial failures and cancels with the account view", async () => {
	get.mockReturnValue({ json: async () => ({ status: "error" }) });
	preview.mockResolvedValue({ data: { reports: [] } });
	vi.stubGlobal("fetch", vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
		signal.addEventListener("abort", () => reject(new Error("cancelled")));
	})));
	const controller = new AbortController();
	const reading = loadOvernight(controller.signal);
	controller.abort();
	expect((await reading)).toEqual({ notices: undefined, research: { reports: [] }, radar: undefined });
	expect(get.mock.calls[0][1].signal.aborted).toBe(true);
});
