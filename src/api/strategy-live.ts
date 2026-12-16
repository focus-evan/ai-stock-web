import { request } from "#src/utils/request";

export interface LiveDecision {
	code: string
	status: "consider" | "wait" | "paused" | "blocked" | "unknown" | "closed" | "held"
	reason: string
	expires_at: string
	quote_at: string | null
	signal_at?: string
	last: number | null
	bid: number | null
	ask: number | null
	fresh: boolean
	entry: number | null
	position_pct: number
	shares: number
	amount: number
	held_shares?: number
	plan: { low: number, high: number, stop: number, target: number } | null
	exit: { target: number, stop: number, sell_pct: number, days: number, due_date: string | null } | null
}

export interface LiveDecisions {
	strategy_type: string
	trading: boolean
	assessed_at: string
	portfolio_id: number | null
	portfolios: { id: number, name: string }[]
	items: LiveDecision[]
}

export async function fetchLiveDecisions(strategy: string, codes: string, portfolio: number | undefined, signal: AbortSignal) {
	const result = await request.get("strategy/live-decisions", {
		searchParams: { strategy_type: strategy, codes, ...(portfolio ? { portfolio_id: portfolio } : {}) },
		signal,
		cache: "no-store",
		ignoreLoading: true,
		retry: 0,
		timeout: 14500,
	}).json<{ status: string, data: LiveDecisions }>();
	const data = result.data;
	if (result.status !== "success" || data?.strategy_type !== strategy || !Array.isArray(data.items))
		throw new Error("没有取得这套战法的最新结果。");
	if (!Number.isFinite(Date.parse(data.assessed_at)) || !Array.isArray(data.portfolios) || (portfolio && data.portfolio_id !== portfolio)) {
		throw new Error("本轮结果不完整，请重新核对。");
	}
	return data;
}
