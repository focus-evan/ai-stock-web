import market from "./index-closes.json";

export interface Session {
	day: string
	sh: number
	cyb: number
	source?: string
}

// Session closes from the index series named in index-closes.json. The row before
// the first post is retained so the first return has its actual denominator.
export const sessions = new Map<string, Session>();
export const archiveEnd = market.closes[market.closes.length - 1].day;
export const feeds = market.sources;
export const pct = (n: number) => (n > 0 ? "+" : "") + n.toFixed(2) + "%";
export const beijing = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16).replace("T", " ");

export function validDay(day: unknown): day is string {
	return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
		&& Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
}

for (let i = 1; i < market.closes.length; i++) {
	const row = market.closes[i];
	const prev = market.closes[i - 1];
	sessions.set(row.day, { day: row.day, sh: (row.sh / prev.sh - 1) * 100, cyb: (row.cyb / prev.cyb - 1) * 100 });
}

// Use observed sessions for the archive. After its cutoff the SSE holiday
// schedule confirms no other closures through the end of December 2026.
export function firstSession(published: string) {
	const date = published.slice(0, 10);
	if (!validDay(date) || date < market.closes[1].day) return null;
	const beforeAuction = published.slice(11, 16) < "09:15";
	for (const day of sessions.keys()) {
		if (day > date || (day === date && beforeAuction)) return day;
	}
	const next = new Date(date);
	if (!beforeAuction) next.setUTCDate(next.getUTCDate() + 1);
	while ([0, 6].includes(next.getUTCDay())) next.setUTCDate(next.getUTCDate() + 1);
	const day = next.toISOString().slice(0, 10);
	return day <= "2026-12-31" ? day : null;
}

export function parseClose(day: string, body: unknown): Session | undefined {
	const record = body as { indices?: unknown, quotes?: unknown };
	const rows = record?.indices ?? record?.quotes;
	if (!validDay(day) || !Array.isArray(rows)) return;
	function findIndex(code: string, name: string) {
		const row = (rows as Record<string, unknown>[]).find(r => r?.code === code && r.name === name);
		if (!row || typeof row.time !== "string" || !/^\d{14}$/.test(row.time)
			|| row.time.slice(0, 8) !== day.replaceAll("-", "") || row.time.slice(8, 12) < "1500"
			|| !/^[+-]?\d+(\.\d+)?$/.test(String(row.pct)) || !(Number(row.p) > 0)) return;
		const value = Number(row.pct);
		return Math.abs(value) <= 100 ? value : undefined;
	}
	const sh = findIndex("000001", "上证指数");
	const cyb = findIndex("399006", "创业板指");
	if (sh != null && cyb != null) return { day, sh, cyb };
}

// Only request a first-party daily file once its scheduled close has passed.
// A missing file, SPA fallback or stale quote cannot stand in for a result.
export async function readClose(day: string, signal: AbortSignal): Promise<Session | undefined> {
	if (!validDay(day) || day <= archiveEnd || day + " 15:25" > beijing()) return;
	const source = "/research-library/content/a-share-four-strategies/market-close-" + day.replaceAll("-", "") + "-1525.json";
	const response = await fetch(source, { signal, credentials: "omit", redirect: "error", cache: "no-cache" });
	if (!response.ok) return;
	const session = parseClose(day, await response.json());
	return session && { ...session, source };
}
