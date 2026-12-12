import type { UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import type { Checked } from "./model";

/** Broker totals are denominated in CNY. A position retains its original currency. */
interface PositionSnapshot {
	v: number
	recorded: string
	account: number
	accounts: number
	count: number
	code: string
	shares: number
	cost: number
	price: number
	pnl: number
	rate: number
	marketCny: number
	pnlCny: number
}

function position(item: UnwindPlanExt) {
	const analysis = item.latest_analysis as { tracking_state?: { broker_snapshot?: PositionSnapshot } } | undefined;
	const row = analysis?.tracking_state?.broker_snapshot;
	if (!row || row.v !== 1 || typeof row.recorded !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.recorded)
		|| ![row.account, row.accounts, row.count].every(n => Number.isSafeInteger(n) && n > 0)
		|| row.account > row.accounts || row.code !== item.stock_code || row.shares !== item.current_shares
		|| row.cost !== item.effective_cost || item.open_sold_shares !== 0
		|| ![row.cost, row.price, row.pnl, row.rate, row.marketCny, row.pnlCny].every(Number.isFinite)
		|| row.marketCny <= 0 || row.price <= 0 || row.marketCny <= row.pnlCny)
		return null;
	return { ...row, name: item.stock_name };
}

/** Suppress the entire comparison if any holding, account or snapshot no longer matches. */
export function brokerSummary(book: Checked) {
	if (book.issues.length || !book.active.length) return null;
	const groups = new Map<number, NonNullable<ReturnType<typeof position>>[]>();
	const first = position(book.active[0]);
	if (!first) return null;
	for (const item of book.active) {
		const row = position(item);
		if (!row || row.recorded !== first.recorded || row.accounts !== first.accounts) return null;
		const group = groups.get(row.account) ?? [];
		const header = group[0];
		if (header && (header.count !== row.count || header.marketCny !== row.marketCny || header.pnlCny !== row.pnlCny)) return null;
		group.push(row);
		groups.set(row.account, group);
	}
	if (groups.size !== first.accounts) return null;
	let market = 0;
	let pnl = 0;
	const accounts = [];
	for (const rows of groups.values()) {
		const header = rows[0];
		if (rows.length !== header.count) return null;
		const cents = (n: number) => Math.round(n * 100);
		if (rows.every(row => row.code.length === 6)
			&& (rows.reduce((sum, r) => sum + cents(r.price * r.shares), 0) !== cents(header.marketCny)
				|| rows.reduce((sum, r) => sum + cents(r.pnl), 0) !== cents(header.pnlCny))) return null;
		market += cents(header.marketCny);
		pnl += cents(header.pnlCny);
		accounts.push({ ...header, rows });
	}
	return { recorded: first.recorded, market: market / 100, pnl: pnl / 100, cost: (market - pnl) / 100,
		rate: 100 * pnl / (market - pnl), accounts: accounts.sort((a, b) => a.account - b.account) };
}
