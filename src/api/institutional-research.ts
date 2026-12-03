import { request } from "#src/utils/request";

export interface ResearchImpact {
	net_bias?: {
		direction: "bullish" | "bearish" | "neutral" | "uncertain"
		horizon: "short_term" | "medium_term" | "long_term"
		channel: "sentiment_valuation" | "earnings_orders" | "costs" | "liquidity" | "uncertain"
		strength: "weak" | "moderate" | "strong" | "not_applicable"
		confidence: "low" | "medium" | "high"
		reason: string
		evidence_quote: string
		reversal_condition: string
		condition?: string
		longer_term?: string
	} | null
	symbol: string
	name: string
	direction: string
	relation: string
	mechanism: string
	evidence_quote: string
	watch_next: string
	report_id?: string
	title?: string
	summary?: string
	institution?: string
	published_at?: string
	analyzed_at?: string | null
	analysis_origin?: "institution_view" | "system_inference" | null
	bull_case?: string
	bear_case?: string
	horizon?: string
	verified?: boolean
	source_url?: string
	content_type?: string
}
export interface ResearchReview {
	as_of: string
	status: string
	cohort: string
	eligible: boolean
	excluded_reasons: string[]
	entry_date?: string
	entry_price?: number
	reason?: string
	note?: string
	price_source?: string
	adjustment?: string
	curve?: { date: string, stock: number, benchmark: number }[]
	event_reaction?: { date: string, stock_return: number, benchmark_return: number, note: string }
	horizons: { sessions: number, status: string, stock_return?: number, benchmark_return?: number, excess_return?: number, direction_match?: boolean, max_gain?: number, max_loss?: number, reason?: string }[]
	target: { status: string, reason?: string, deadline?: string, adjusted_target?: number, intraday_touch_date?: string | null, close_touch_date?: string | null, expiry_return?: number | null }
}
export interface ResearchReport {
	id: string
	institution: string
	published_at: string
	first_seen_at: string
	content_hash: string
	holding_impacts?: ResearchImpact[]
	holding_impact_status?: "matched" | "no_match" | "pending" | "no_positions" | "unavailable"
	payload: {
		title: string
		content_type?: "report" | "opinion" | "news"
		report_key: string
		summary: string
		source_url: string
		content?: string
		evidence_level: string
		time_precision: string
		verified: boolean
		scope: string
		direction: string
		evaluation_symbol: string | null
		verification_method?: string
		verification_notes?: string[]
		report_date?: string | null
		catalog_published_at?: string | null
		publication_basis?: string
		publication_month?: string | null
		benchmark: string
		direction_basis?: string
		published_at?: string
		target_basis_date?: string | null
		target_deadline?: string | null
		rating?: string | null
		target_price?: number | null
		impacts: ResearchImpact[]
	}
	review: ResearchReview | null
}
export interface ResearchOverview {
	reports: ResearchReport[]
	scorecards: { institution: string, direction: string, direction_basis: string, evidence_level?: string, publication_basis?: string, sessions: number, cohort: string, samples: number, hit_rate: number, excess_hit_rate: number | null, mean_excess_return: number, sample_warning: string }[]
	history: { id: string, status: string, started_at: string, error?: string, payload: { sources?: { source_id: string, source_name: string, status: string, count: number, errors?: string[] }[], errors?: string[], new_reports?: number, corrected_reports?: number, review?: { completed: number, errors: { report_id: string, reason: string }[] } } }[]
	sources: { id: string, name: string, pages: string[], limitations: string, group?: string, enabled?: boolean }[]
	diagnostics?: { archived: number, stored_versions?: number, hidden_versions?: number, verified: number, observed: number, unknown_time: number, eligible: number, focus_verified?: number, focus_covered?: number }
	institution_coverage?: { institution: string, name: string, group: string, archived: number, verified: number, original_verified?: number, reprint_verified?: number, related_reports?: number, observed: number, eligible_samples: number, unknown_time: number, waiting: number, reason: string, latest_report_id?: string }[]
	runtime: { enabled: boolean, running: boolean, time: string, timezone: string }
	holdings_status: string
	holdings_as_of: string
	holdings: { symbol: string, name: string, shares: number, impacts: ResearchImpact[], recent_focus_impacts?: ResearchImpact[] }[]
	fresh_report_ids: string[]
	coverage_note: string
	record_limit: number
}
export type ResearchListReport = Pick<ResearchReport, "id" | "institution" | "published_at" | "holding_impacts" | "holding_impact_status"> & {
	payload: Pick<ResearchReport["payload"], "title" | "summary" | "source_url" | "content_type" | "evidence_level" | "time_precision" | "verified" | "report_date" | "catalog_published_at" | "publication_month" | "verification_method" | "direction" | "rating" | "evaluation_symbol">
	review?: ResearchReview | null
};
export interface ResearchPreview {
	reports: ResearchListReport[]
	sources: ResearchOverview["sources"]
	record_limit: number
	total: number
	page: number
	page_size: number
	runtime: ResearchOverview["runtime"]
	diagnostics: Pick<NonNullable<ResearchOverview["diagnostics"]>, "archived" | "focus_verified" | "focus_covered">
	fresh_count: number
	coverage_note?: string
	holdings_status?: string
	holdings_count?: number
	affected_holdings_count?: number | null
	history?: ResearchOverview["history"]
}
export interface ResearchPageParams {
	page: number
	page_size: number
	group: string
	institution: string
	content_type: string
}
export function fetchInstitutionalPreview({ institution, content_type, ...pagination }: ResearchPageParams, enrich: boolean, signal?: AbortSignal) {
	const searchParams = { ...pagination, enrich, institution: institution || undefined, content_type: content_type || undefined };
	return request.get("institutional-research/preview", { searchParams, signal, ignoreLoading: true, retry: 0 }).json<{ data: ResearchPreview }>();
}
export const fetchInstitutionalResearch = (signal?: AbortSignal) => request.get("institutional-research", { signal, ignoreLoading: true, retry: 0 }).json<{ data: ResearchOverview }>();
export const fetchInstitutionalReport = (id: string, signal?: AbortSignal) => request.get(`institutional-research/reports/${encodeURIComponent(id)}`, { signal, ignoreLoading: true, retry: 0 }).json<{ data: ResearchReport }>();
export const refreshInstitutionalResearch = () => request.post("institutional-research/refresh", { retry: 0 }).json<{ status: string, run_id?: string }>();
export const backfillInstitutionalResearch = () => request.post("institutional-research/backfill", { retry: 0 }).json<{ status: string, run_id?: string }>();
export const backfillFocusResearch = () => request.post("institutional-research/backfill-focus", { retry: 0 }).json<{ status: string, run_id?: string }>();
export const backfillPublicResearch = (institution?: string) => request.post("institutional-research/backfill-public", { json: { days: 30, institution: institution || null }, retry: 0 }).json<{ status: string, run_id?: string }>();
export const rebuildHoldingAssociations = (institution?: string) => request.post("institutional-research/rebuild-associations", { json: { days: 30, institution: institution || null }, retry: 0 }).json<{ status: string, run_id?: string }>();
export const importInstitutionalReport = (json: Record<string, unknown>) => request.post("institutional-research/reports", { json, retry: 0 }).json<{ id: string }>();
