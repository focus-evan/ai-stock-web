import type { UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import type { overnight } from "./overnight";
import { beijingTime, timestamp } from "#src/components/UnwindTrackingPanel/strategy-time";
import { previousWeekday } from "./overnight";

type Snapshot = ReturnType<typeof overnight>;
interface Sample { day: string, book: string, picks: number[] }

// Opaque local namespaces only. The record contains neither account nor security identifiers.
function fingerprint(value: string) {
	let a = 0x811C9DC5;
	let b = 0x9E3779B9;
	for (let i = 0; i < value.length; i++) {
		a = Math.imul(a ^ value.charCodeAt(i), 0x01000193);
		b = Math.imul(b ^ value.charCodeAt(i), 0x85EBCA6B);
	}
	return [a, b].map(x => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

function weekday(day: string) {
	const date = new Date(day);
	return /^\d{4}-\d{2}-\d{2}$/.test(day) && date.getUTCDay() > 0 && date.getUTCDay() < 6 && date.toISOString().slice(0, 10) === day;
}

function drawdown(item: UnwindPlanExt, day: string, now: Date): boolean | null {
	const analysis = item.latest_analysis;
	const t = analysis?.technical;
	if (!t || !Array.isArray(t.bars) || !weekday(t.as_of) || t.as_of < day || t.bars.at(-1)?.date !== t.as_of)
		return null;
	const meta = t as typeof t & { evaluated_at?: string, is_intraday?: boolean };
	const evaluated = timestamp(meta.evaluated_at || analysis?.generated_at);
	const end = day + (item.stock_code.length === 5 ? " 16:10" : " 15:10");
	if (!evaluated || evaluated > now || beijingTime(evaluated) < end || t.as_of > beijingTime(evaluated).slice(0, 10) || (meta.is_intraday && beijingTime(evaluated).startsWith(day))) {
		return null;
	}

	// Keep both sides of each comparison on the same complete dates. A missing weekday
	// (including a holiday) cannot silently turn a multi-day price difference into one day.
	const i = t.bars.findIndex(bar => bar?.date === day);
	if (i < 1 || t.bars[i - 1]?.date !== previousWeekday(day) || t.bars.some((bar, k) => !bar || (k > 0 && bar.date <= t.bars[k - 1].date))) {
		return null;
	}
	const prev = t.bars[i - 1];
	const row = t.bars[i];
	if (![prev, row].every(r => [r.low, r.open, r.close, r.high, r.volume].every(x => Number.isFinite(x) && x > 0) && r.low <= Math.min(r.open, r.close) && r.high >= Math.max(r.open, r.close))) {
		return null;
	}
	return row.low / prev.close <= 0.95 + Number.EPSILON;
}

/** Browser-only rolling audit. Recompute from daily bars, never infer a result from a live quote. */
export function reviewOvernight(userId: string, snapshot: Snapshot, now: Date): string {
	const { day, held, focus, gaps } = snapshot;
	if (!userId.trim() || !held.size || !Number.isFinite(now.getTime()))
		return "";
	const clock = beijingTime(now);
	if (day !== clock.slice(0, 10) || gaps.includes("未核对的持仓已排除"))
		return "持仓或日期待核，暂不留样。";
	const codes = [...held.keys()].sort();
	const items = codes.map(code => held.get(code)!);
	const cutoff = codes.some(code => code.length === 5) ? "09:00" : "09:15";
	const key = `overnight:v1:${fingerprint(userId)}`;
	const book = fingerprint(JSON.stringify([userId, items.map(p => [p.stock_code, p.watchlist_id])]));
	let rows: Sample[];
	try {
		rows = JSON.parse(localStorage.getItem(key) ?? "[]");
		if (!Array.isArray(rows) || rows.length > 30 || rows.some((r, i) => !r || !weekday(r.day) || r.day > day || (i > 0 && rows[i - 1].day >= r.day) || !/^[a-f0-9]{16}$/.test(r.book) || !Array.isArray(r.picks) || !r.picks.length || r.picks.length > 3 || new Set(r.picks).size !== r.picks.length || r.picks.some(n => !Number.isSafeInteger(n) || n < 0 || (r.book === book && n >= items.length)))) {
			return "本机记录待核，暂不统计。";
		}
		if (weekday(day) && clock.slice(11, 16) < cutoff && rows.at(-1)?.day !== day && focus.length) {
			const picks = [...new Set(focus.map(row => codes.indexOf(row.code)))];
			if (picks.includes(-1) || picks.length > 3)
				return "重点名单待核，暂不留样。";
			rows = [...rows.slice(-29), { day, book, picks }];
			localStorage.setItem(key, JSON.stringify(rows));
		}
	}
	catch { return "本机无法读写复核记录，暂不统计。"; }

	const matching = rows.filter(row => row.book === book);
	let days = 0;
	let hits = 0;
	let picks = 0;
	let rest = 0;
	for (const sample of matching) {
		const moves = items.map(item => drawdown(item, sample.day, now));
		if (moves.includes(null))
			continue;
		days++;
		picks += sample.picks.length;
		moves.forEach((dropped, i) => {
			if (dropped && sample.picks.includes(i))
				hits++;
			else if (dropped)
				rest++;
		});
	}
	const others = days * items.length - picks;
	const rule = `本浏览器按账号保留最近 30 份工作日 ${cutoff} 前首次出现的重点名单，仅复核相同持仓组合。`;
	if (!days)
		return rule + (matching.length ? "已留样，等待完整日线。" : "暂无盘前样本。");
	const compare = others ? `其余 ${rest}/${others} 股次` : "无其余持仓可对照";
	return `${rule}已复核 ${days} 个日线齐全的样本日。盘中较前收跌幅达 5% 的，重点 ${hits}/${picks} 股次，${compare}。`;
}
