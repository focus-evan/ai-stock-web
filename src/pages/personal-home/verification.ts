import type { Channel, Clip } from "./douyin";
import { magicianClaims } from "./magician-claims";
import { beijing, firstSession, pct, sessions, validDay } from "./market-context";
import { wildmanClaims } from "./wildman-claims";

export interface TranscriptClaim {
	anchor: string
	note: string
	target?: string
	direction?: "up" | "down"
	index?: "sh" | "cyb"
}
export const boardPath = "/research-library/content/douyin/magician-review/";
type Result = "吻合" | "偏离" | "持平" | "待验证" | "待补行情";
interface Check {
	name: string
	date: string
	statement: string
	anchor: string
	source: string
	outcome: Result
	change?: number
	replay: boolean
	note?: string
}
interface Board {
	id: string
	published: string
	anchor: string
	name: string
	statement: string
	note: string
	direction?: "up" | "down"
	target?: string
	change?: number
	source?: string
	replay?: boolean
}

export type BoardMap = Map<string, Board[]>;
const plain = (s: unknown) => typeof s === "string" ? s.trim() : "";
const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
const record = (x: unknown): Record<string, unknown> =>
	x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : {};

export function parseBoards(payload: unknown): BoardMap {
	const data = record(payload);
	if (data.method !== "board-direction-v1" || !Array.isArray(data.judgments)) throw Error("板块验证格式不符");
	const map: BoardMap = new Map();
	const seen = new Set<string>();
	for (const raw of data.judgments) {
		const row = record(raw);
		const post = record(row.source);
		const key = plain(post.id);
		const published = plain(post.published_at);
		const id = plain(row.id);
		const anchor = normalize(plain(row.anchor));
		const name = plain(row.board_label);
		const statement = plain(row.statement);
		if (!/^\d{19}$/.test(key) || !id.startsWith(key + ":") || !published.endsWith("+08:00")
			|| !anchor || !name || !statement || seen.has(id)) continue;
		const input: Board = { id, name, published: published.replace("T", " ").slice(0, 16), anchor, statement, note: plain(row.reason) };
		if (row.kind === "direction") {
			const benchmark = record(row.benchmark);
			if (!validDay(row.date) || row.window !== "daily" || !plain(benchmark.name)
				|| !plain(benchmark.code) || benchmark.code !== row.benchmark_code
				|| (row.expected !== "up" && row.expected !== "down")) continue;
			input.direction = row.expected;
			input.target = row.date;
			input.source = [plain(benchmark.provider), plain(benchmark.name), plain(benchmark.code)].filter(Boolean).join(" · ");
			const logged = Date.parse(plain(row.recorded_at));
			input.replay = row.scope !== "live" || !Number.isFinite(logged) || logged >= Date.parse(row.date + "T09:15:00+08:00");
			if ((row.status === "hit" || row.status === "miss" || row.status === "flat")
				&& typeof row.change_pct === "number" && Number.isFinite(row.change_pct) && Math.abs(row.change_pct) <= 100) {
				const outcome = compare(row.expected, row.change_pct);
				const expectedStatus = outcome === "持平" ? "flat" : outcome === "吻合" ? "hit" : "miss";
				if (row.status === expectedStatus) input.change = row.change_pct;
			}
		}
		else if (row.kind !== "watch") continue;
		seen.add(id);
		const group = map.get(key) ?? [];
		group.push(input);
		map.set(key, group);
	}
	return map;
}

function compare(direction: "up" | "down", change: number) {
	return Math.abs(change) < 0.005 ? "持平" : (change > 0) === (direction === "up") ? "吻合" : "偏离";
}

function result(direction: "up" | "down", change: number | undefined, day: string, now: string): Pick<Check, "outcome" | "change"> {
	if (now < day + " 15:00") return { outcome: "待验证" };
	if (change === undefined) return { outcome: "待补行情" };
	return { outcome: compare(direction, change), change };
}

// Preserve legacy ETF proxy results as separate evidence, never as a new hit.
function historicalEvidence(clip: Clip, now: string) {
	const legacy = record(clip.legacy);
	const evidence: string[] = [];
	if (!validDay(legacy.as_of) || legacy.as_of > now.slice(0, 10)
		|| legacy.published_date !== clip.date.slice(0, 10) || !Array.isArray(legacy.observations)) return evidence;
	for (const observation of legacy.observations) {
		const metrics = record(observation).metrics;
		if (!Array.isArray(metrics)) continue;
		for (const metric of metrics) {
			const row = record(metric);
			const data = record(row.data);
			const name = plain(row.proxy_name);
			const end = data.end_date;
			const change = data.close_return_pct;
			if (!name || !validDay(end) || end <= clip.date.slice(0, 10) || end > legacy.as_of
				|| typeof change !== "number" || !Number.isFinite(change)) continue;
			evidence.push(name + " · 至 " + end + " 收盘 " + pct(change));
		}
	}
	return [...new Set(evidence)];
}

function excerpt(clip: Clip, focus: string) {
	const text = normalize(clip.text);
	const audio = clip.transcriptSource === "audio_asr";
	const label = audio ? "发言节选 · 语音转录" : clip.transcriptSource === "image_ocr" ? "画面文字 · 非口播"
		: clip.transcriptSource === "published_caption" ? "发布正文 · 非口播" : clip.transcriptSource === "title_metadata" ? "标题资料 · 无口播" : "作品文字";
	if (focus && text.includes(focus)) return { label, quote: focus };
	const start = text.startsWith("问：") && text.includes("马总：") ? text.indexOf("马总：") : 0;
	const slice = text.slice(start, start + 108);
	const stop = Math.max(slice.lastIndexOf("。"), slice.lastIndexOf("！"), slice.lastIndexOf("？"));
	const quote = stop > 32 ? slice.slice(0, stop + 1) : slice + (text.length > start + slice.length ? "…" : "");
	return { label, quote };
}

export function review(channel: Channel, clip: Clip, boards: BoardMap, now = beijing()) {
	const magician = channel.slug === "ma-zong";
	const text = normalize(clip.text);
	const draft = (magician ? magicianClaims : wildmanClaims)[clip.id];
	const claim = draft && text.includes(normalize(draft.anchor)) ? draft : undefined;
	const rows = magician ? (boards.get(clip.id) ?? []).filter(row => row.published === clip.date.slice(0, 16) && text.includes(row.anchor)) : [];
	const checks: Check[] = [];
	const watches = rows.filter(row => !row.direction);
	const day = firstSession(clip.date);
	for (const row of rows) {
		if (!row.direction || !row.target || !row.source || !day || row.target < day) continue;
		checks.push({
			name: row.name, date: row.target, statement: row.statement, anchor: row.anchor, source: row.source,
			replay: !!row.replay, note: row.note, ...result(row.direction, row.change, row.target, now),
		});
	}
	if (claim?.direction && validDay(claim.target) && day && claim.target >= day && clip.transcriptSource === "audio_asr") {
		const index = claim.index ?? "sh";
		const name = index === "sh" ? "上证指数" : "创业板指";
		checks.push({
			name, date: claim.target, anchor: normalize(claim.anchor), statement: claim.note,
			source: "腾讯财经 · " + name + " · 方向代理", replay: true,
			...result(claim.direction, sessions.get(claim.target)?.[index], claim.target, now),
		});
	}
	const focus = checks[0]?.anchor || (claim && normalize(claim.anchor)) || watches[0]?.anchor || "";
	const checked = checks.some(c => c.change != null);
	const pending = checks.some(c => c.change == null);
	return {
		...excerpt(clip, focus), checks, watches, day, checked, pending,
		note: claim && !claim.direction ? claim.note : "",
		history: historicalEvidence(clip, now),
	};
}
export type Review = ReturnType<typeof review>;
