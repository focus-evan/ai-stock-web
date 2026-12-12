export const channels = [
	{ name: "全能的野人", slug: "quan-neng-ye-ren", uid: "86057203756" },
	{ name: "交易魔法师（马总）", slug: "ma-zong", uid: "970212462308560" },
] as const;
export type Channel = typeof channels[number];

export interface Clip {
	id: string
	title: string
	date: string
	points: string[]
	text: string
	transcriptSource: string
	legacy?: unknown
	article?: string
}

export const archive = (channel: Channel) => "/research-library/content/douyin/accounts/" + channel.slug + "/";
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";

export function parseClips(channel: Channel, source: string): Clip[] {
	const data = JSON.parse(source);
	if (data?.account?.slug !== channel.slug || data.account.name !== channel.name
		|| String(data?.profile?.uid) !== channel.uid || !Array.isArray(data.items))
		throw new Error("账号资料无法核对");
	const clips = new Map<string, Clip>();
	for (const row of data.items) {
		const id = row?.aweme_id;
		if (typeof id !== "string" || !/^\d{19}$/.test(id) || clips.has(id)
			|| row.author !== channel.name || (row.deleted != null && row.deleted !== false)) continue;
		const date = clean(row.published_at);
		if (!/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(date)) continue;
		const day = new Date(date.slice(0, 10));
		if (!Number.isFinite(day.getTime()) || !day.toISOString().startsWith(date.slice(0, 10))) continue;
		const title = clean(row.display_title) || clean(row.title) || "未命名作品";
		const text = clean(row.transcript);
		const points = Array.isArray(row.points) ? row.points.map(clean).filter(Boolean) : [];
		const index = Number.isSafeInteger(row.index) && row.index > 0 ? String(row.index).padStart(3, "0") : "";
		const file = clean(row.html_file) || (index ? "videos/" + index + "_" + id + ".html" : "");
		const valid = /^videos\/(?:new|\d{3,})_\d{19}\.html$/.test(file) && file.endsWith("_" + id + ".html");
		clips.set(id, {
			id, date, title, text, points, article: valid ? archive(channel) + file : undefined,
			transcriptSource: clean(row.transcript_source), legacy: row.market_validation,
		});
	}
	return [...clips.values()].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

// The publisher writes newest-first JSON. Use complete records from a small byte range
// on mobile. If the serialization changes or the first page is empty, read the full file.
export async function loadClips(channel: Channel, signal: AbortSignal, all = false): Promise<{ items: Clip[], complete: boolean }> {
	const response = await fetch(archive(channel) + "account_data.json", {
		credentials: "omit", redirect: "error", cache: "no-cache", signal,
		headers: all ? {} : { Range: "bytes=0-131071" },
	});
	if (!all && response.status === 416) return loadClips(channel, signal, true);
	if (!response.ok) throw new Error("资料未就绪");
	const text = await response.text();
	if (response.status === 206) {
		if (all) throw new Error("数据不完整");
		const boundary = "\n    },";
		const end = text.lastIndexOf(boundary);
		if (end > 0) {
			try {
				const items = parseClips(channel, text.slice(0, end + boundary.length - 1) + "]}");
				if (items.length) return { items, complete: false };
			}
			catch { /* A compact or re-indented archive needs a full read. */ }
		}
		return loadClips(channel, signal, true);
	}
	return { items: parseClips(channel, text), complete: true };
}
