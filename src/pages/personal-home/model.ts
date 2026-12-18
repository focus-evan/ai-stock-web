import type { UnwindPlanExt, UnwindRecovery } from "#src/api/strategy/unwind-extra";
import type { WildmanHoldings } from "#src/api/wildman";
import { classify, positive, rank } from "#src/components/DailyRotation/plan";
import { beijingTime } from "#src/components/UnwindTrackingPanel/strategy-time";

export type Closed = { watchlist_id: number, stock_code: string, stock_name: string, recovery?: UnwindRecovery };
export type Book = { items: UnwindPlanExt[], archived: Closed[], total: number };
export type Checked = { active: UnwindPlanExt[], archived: Closed[], issues: string[] };
export type Currency = "CNY" | "HKD";
export function currency(code: string): Currency {
	return /^\d{5}$/.test(code) ? "HKD" : "CNY";
}
export function reconcile(book: Book, holdings: WildmanHoldings): Checked {
	if (!Array.isArray(book.items) || !Array.isArray(book.archived) || !Array.isArray(holdings.items)
		|| book.total !== book.items.length || holdings.source !== "user_recorded" || holdings.total !== holdings.items.length)
		throw Error("账本数据不完整");
	const registered = new Map(holdings.items.map(p => [p.watchlist_id, p]));
	const active: UnwindPlanExt[] = [];
	const issues: string[] = [];
	const all = [...book.items, ...book.archived];
	if (registered.size !== holdings.total || new Set(all.map(p => p.watchlist_id)).size !== all.length
		|| all.some(i => !/^\d{5,6}$/.test(i.stock_code) || !positive(i.watchlist_id) || !Number.isSafeInteger(i.watchlist_id))) throw Error("持仓标识异常");
	for (const p of book.items) {
		const r = registered.get(p.watchlist_id);
		if (!r || r.stock_code !== p.stock_code || r.position_conflict || !r.has_unwind_account || r.registration_complete === false
			|| r.current_shares !== p.current_shares || !Number.isInteger(p.current_shares) || p.current_shares < 0
			|| p.status !== "active" || (r.account_status && r.account_status !== "active") || !Number.isFinite(r.effective_cost) || !Number.isFinite(p.effective_cost)
			|| Math.abs(r.effective_cost! - p.effective_cost) > .001 || !Number.isInteger(p.open_sold_shares)
			|| p.open_sold_shares < 0 || p.baseline_shares !== p.open_sold_shares + p.current_shares) {
			issues.push(p.stock_name + " · 股数或成本待核");
		}
		else active.push(p);
		registered.delete(p.watchlist_id);
	}
	for (const r of registered.values()) issues.push(r.stock_name + " · 待核对解套账户");
	return { active, archived: book.archived, issues };
}

function pnl(rec?: UnwindRecovery) {
	if (rec?.available === true && typeof rec.total_pnl === "number" && Number.isFinite(rec.total_pnl)) return rec.total_pnl;
	return null;
}
export function total(values: Array<number | null | undefined>) {
	if (values.some(v => v == null || !Number.isFinite(v))) return null;
	return values.reduce<number>((sum, value) => sum + (value as number), 0);
}
export function holding(p: UnwindPlanExt) {
	const t = p.latest_analysis?.technical;
	const price = (p.latest_analysis as { current_price?: number } | undefined)?.current_price ?? t?.current_price;
	const dated = t?.as_of?.slice(0, 10);
	const day = dated && /^\d{4}-\d{2}-\d{2}$/.test(dated) && dated <= beijingTime(new Date()).slice(0, 10)
		&& Number.isFinite(Date.parse(dated)) && new Date(dated).toISOString().slice(0, 10) === dated ? dated : null;
	const stale = !day || (t as { data_stale?: boolean } | undefined)?.data_stale === true || p.latest_analysis?.decision === "DATA_STALE";
	const px = positive(price) && day ? price : null;
	const value = px !== null ? px * p.current_shares : p.current_shares === 0 ? 0 : null;
	const gain = value !== null ? value - p.effective_cost * p.current_shares : null;
	const earnings = pnl(p.recovery);
	const opened = p.open_sold_shares > 0;
	const gap = opened && px !== null && positive(p.open_sell_amount) ? p.open_sell_amount - px * p.open_sold_shares : null;
	return { day, stale, px, value, gain, earnings, opened, gap, curr: currency(p.stock_code) };
}

export function market(book: Checked, unit: Currency) {
	const all = book.active.filter(p => currency(p.stock_code) === unit);
	const archived = book.archived.filter(p => currency(p.stock_code) === unit);
	const levels = all.map(holding);
	const dates = [...new Set(levels.map(r => r.day).filter((v): v is string => Boolean(v)))].sort();
	const complete = !book.issues.length && dates.length <= 1 && levels.every(r => r.day && r.value !== null);
	const amount = complete ? total(levels.map(x => x.value)) : null;
	const floating = complete ? total(levels.map(x => x.gain)) : null;
	const closed = total(archived.map(a => pnl(a.recovery)));
	const lifetime = complete ? total([...levels.map(x => x.earnings), closed]) : null;
	const reduction = book.issues.length ? null : total(all.map(a => a.cumulative_cost_reduction));
	return { unit, total: all.length, archived: archived.length, dates, amount, floating, closed, lifetime, reduction, stale: levels.some(r => r.stale) };
}

export type Totals = ReturnType<typeof market>;
export function converted(a: Totals, h: Totals, rate: number) {
	const valid = positive(rate) && a.unit === "CNY" && h.unit === "HKD" && a.dates.length === 1 && h.dates.length === 1
		&& a.dates[0] === h.dates[0] && !a.stale && !h.stale;
	const combine = (x: number | null, y: number | null) => valid && x !== null && y !== null ? x + y * rate : null;
	return { amount: combine(a.amount, h.amount), lifetime: combine(a.lifetime, h.lifetime), floating: combine(a.floating, h.floating) };
}

export function assess(plan: UnwindPlanExt, now: Date) {
	const r = classify(plan, now);
	const view = holding(plan);
	const room = Math.min(r.a?.max_open_shares ?? 0, plan.current_shares - Math.max(r.lot, r.a?.core_floor_shares ?? plan.current_shares));
	const allowance = r.full ? (r.open ? 0 : r.free) : !r.open && r.lot > 0 && positive(room) ? Math.floor(room / r.lot) * r.lot : 0;
	if ((view.stale || view.px === null) && (r.confirmed || r.preview))
		return { ...r, ...view, allowance: 0, tier: "waiting" as const, ticket: undefined, preview: undefined, stage: r.open ? "pending" as const : "risk" as const, confirmed: undefined, reason: "最近分析缺失或已过期。", next: "请先核对当前持仓与基准行情。" };
	return { ...r, ...view, allowance };
}
export type Card = ReturnType<typeof assess>;
export function prioritized(book: Checked, now: Date) {
	return book.active.map(a => assess(a, now)).sort((a, b) => rank(a) - rank(b)
		|| Number(a.hk) - Number(b.hk) || (b.value ?? -1) - (a.value ?? -1)
		|| a.item.stock_code.localeCompare(b.item.stock_code));
}
export type Radar = { date: string, warning: string, score: number | null, state: string, cap: string, outlook: string, url: string, missing: boolean };
export const radarBase = "/research-library/content/a-share-macro-radar/";
export function parseRadar(lines: string, today: string): Radar | null {
	let latest: Radar | null = null;
	for (const line of lines.split(/\r?\n/)) {
		if (!line.trim()) continue;
		let r;
		try { r = JSON.parse(line); }
		catch { continue; }
		const d = r?.prediction_date;
		if (r?.event !== "prediction" || typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d > today
			|| (latest && d < latest.date) || typeof r.warning !== "string" || !r.warning.trim()) continue;
		const file = "report_" + d.replaceAll("-", "") + "_0600.html";
		if (r.source !== file || !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0,10) !== d) continue;
		latest = { date: d, warning: r.warning, score: Number.isFinite(r.radar_score) && r.radar_score >= 0 && r.radar_score <= 100 ? r.radar_score : null,
			state: typeof r.state === "string" ? r.state : "", cap: typeof r.position_ceiling === "string" ? r.position_ceiling : "",
			outlook: typeof r.direction === "string" ? r.direction : "", url: radarBase + file, missing: r.data_gap !== false };
	}
	return latest;
}
