// @vitest-environment node
import { fetchRefreshToken } from "#src/api/user";
import { useGlobalStore } from "#src/store/global";
import { request } from "#src/utils/request";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("#src/router/extra-info", () => ({ loginPath: "/login" }));
vi.mock("#src/store/preferences", () => ({ usePreferencesStore: { getState: () => ({ language: "zh-CN" }) } }));
vi.mock("#src/store/auth", () => ({
	useAuthStore: { getState: () => ({ token: "test-token", refreshToken: "test-refresh" }), setState: vi.fn() },
}));
vi.mock("#src/api/user", () => ({ fetchRefreshToken: vi.fn() }));
vi.mock("#src/utils/request/go-login", () => ({ goLogin: vi.fn() }));
vi.mock("#src/utils/request/error-response", () => ({ handleErrorResponse: (response: Response) => response }));

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

const url = () => new URL("https://example.test/fixture");
const busy = () => useGlobalStore.getState().globalSpin;

afterEach(() => {
	expect(busy()).toBe(false);
	vi.clearAllMocks();
});

it("keeps overlapping foreground requests independent of a silent refresh", async () => {
	const first = deferred<Response>();
	const second = deferred<Response>();
	const background = deferred<Response>();
	const silentClient = request.extend(() => ({ ignoreLoading: true }));
	const poll = silentClient.get(url(), { fetch: () => background.promise }).text();
	expect(busy()).toBe(false);
	const a = request(url(), { fetch: () => first.promise }).json<string>();
	const b = silentClient.post(url(), { ignoreLoading: false, fetch: () => second.promise }).text();
	expect(busy()).toBe(true);
	first.resolve(Response.json("first"));
	expect(await a).toBe("first");
	expect(busy()).toBe(true);
	second.resolve(new Response("second"));
	expect(await b).toBe("second");
	expect(busy()).toBe(false);
	background.resolve(new Response("background"));
	await poll;
});

it("releases a cancelled request while another request is still pending", async () => {
	const controller = new AbortController();
	const started = deferred<void>();
	const pending = deferred<Response>();
	const other = request.get(url(), { fetch: () => pending.promise });
	const cancelled = request.get(url(), {
		signal: controller.signal,
		retry: 0,
		fetch: (input) => {
			const { signal } = input as Request;
			started.resolve();
			return new Promise<Response>((_, reject) => {
				signal.addEventListener("abort", () => reject(signal.reason), { once: true });
			});
		},
	});
	await started.promise;
	controller.abort();
	await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
	expect(busy()).toBe(true);
	pending.resolve(new Response());
	await other;
});

it("releases Ky's timeout even when a custom fetch never settles", async () => {
	const response = request.get(url(), { fetch: () => new Promise<Response>(() => {}), timeout: 15, retry: 0 });
	expect(busy()).toBe(true);
	await expect(response).rejects.toMatchObject({ name: "TimeoutError" });
});

it("releases network and HTTP errors and preserves later successful requests", async () => {
	await expect(request.get(url(), { fetch: () => Promise.reject(new TypeError("offline")), retry: 0 }))
		.rejects
		.toThrow("offline");
	expect(busy()).toBe(false);
	await expect(request.get(url(), { fetch: async () => new Response(null, { status: 503 }), retry: 0 }))
		.rejects
		.toMatchObject({ name: "HTTPError" });
	expect(busy()).toBe(false);
	expect(await request.get(url(), { fetch: async () => Response.json(12) }).json()).toBe(12);
});

it("keeps one uninterrupted loading interval across retries", async () => {
	const changes: boolean[] = [];
	const unsubscribe = useGlobalStore.subscribe(state => changes.push(state.globalSpin));
	try {
		const fetch = vi.fn()
			.mockResolvedValueOnce(new Response(null, { status: 503 }))
			.mockResolvedValueOnce(new Response("recovered"));
		const response = request.get(url(), { fetch, retry: { limit: 1, delay: () => 1 } });
		expect(await response.text()).toBe("recovered");
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(changes).toEqual([true, false]);
	}
	finally {
		unsubscribe();
	}
});

it("waits for token refresh and the authenticated resend to finish", async () => {
	const retryStarted = deferred<void>();
	const pending = deferred<Response>();
	vi.mocked(fetchRefreshToken).mockResolvedValue({ result: { token: "new-token", refreshToken: "new-refresh" } } as Awaited<ReturnType<typeof fetchRefreshToken>>);
	const fetch = vi.fn()
		.mockResolvedValueOnce(new Response(null, { status: 401 }))
		.mockImplementationOnce((input: Request) => {
			expect(input.headers.get("Authorization")).toBe("Bearer new-token");
			retryStarted.resolve();
			return pending.promise;
		});
	const response = request.get(url(), { fetch, retry: 0 }).text();
	await retryStarted.promise;
	expect(busy()).toBe(true);
	pending.resolve(new Response("authenticated"));
	expect(await response).toBe("authenticated");
});
