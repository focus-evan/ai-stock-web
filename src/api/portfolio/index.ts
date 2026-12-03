import type { DashboardResponse } from "./dashboard";
import type {
	CreatePortfolioRequest,
	FollowDetailResponse,
	FollowListResponse,
	PerformanceResponse,
	PortfolioDetailResponse,
	PortfolioListResponse,
	PortfolioResponse,
	ReviewDetailResponse,
	ReviewListResponse,
	StockPnlResponse,
	TradesResponse,
} from "./types";
import { request } from "#src/utils/request";

export * from "./types";

/**
 * 获取首页大屏数据
 */
export function fetchDashboard() {
	return request
		.get("portfolio/dashboard", { timeout: 30000, retry: 0, ignoreLoading: true })
		.json<DashboardResponse>();
}

/**
 * 列出所有模拟交易组合
 */
export function fetchPortfolioList(strategyType?: string) {
	const searchParams: Record<string, string> = { status: "active" };
	if (strategyType) {
		searchParams.strategy_type = strategyType;
	}
	return request
		.get("portfolio/list", { searchParams, timeout: 15000 })
		.json<PortfolioListResponse>();
}

/**
 * 获取组合详情
 */
export function fetchPortfolioDetail(portfolioId: number) {
	return request
		.get(`portfolio/${portfolioId}`, { timeout: 15000 })
		.json<PortfolioDetailResponse>();
}

/**
 * 获取收益曲线
 */
export function fetchPortfolioPerformance(portfolioId: number, days: number = 30) {
	return request
		.get(`portfolio/${portfolioId}/performance`, {
			searchParams: { days },
			timeout: 15000,
		})
		.json<PerformanceResponse>();
}

/**
 * 获取交易记录（分页）
 */
export function fetchPortfolioTrades(
	portfolioId: number,
	page: number = 1,
	pageSize: number = 20,
) {
	return request
		.get(`portfolio/${portfolioId}/trades`, {
			searchParams: { page, page_size: pageSize },
			timeout: 15000,
		})
		.json<TradesResponse>();
}

/**
 * 获取个股盈亏汇总
 */
export function fetchStockPnl(portfolioId: number) {
	return request
		.get(`portfolio/${portfolioId}/stock-pnl`, { timeout: 15000 })
		.json<StockPnlResponse>();
}

/**
 * 创建模拟交易组合
 */
export function createPortfolio(data: CreatePortfolioRequest) {
	return request
		.post("portfolio/create", { json: data, timeout: 120000 })
		.json<PortfolioResponse>();
}

/**
 * 手动触发调仓
 */
export function triggerRebalance(portfolioId: number) {
	return request
		.post(`portfolio/${portfolioId}/trigger`, { timeout: 120000 })
		.json<PortfolioResponse>();
}

/**
 * 手动结算收益（仅更新价格+计算收益，不交易）
 */
export function settlePortfolio(portfolioId: number, tradingDate?: string) {
	const searchParams: Record<string, string> = {};
	if (tradingDate)
		searchParams.trading_date = tradingDate;
	return request
		.post(`portfolio/${portfolioId}/settle`, {
			searchParams,
			timeout: 180000,
		})
		.json<PortfolioResponse>();
}

/**
 * 开启/暂停自动交易
 */
export function toggleAutoTrade(portfolioId: number, autoTrade: boolean) {
	return request
		.put(`portfolio/${portfolioId}/toggle`, {
			searchParams: { auto_trade: String(autoTrade) },
			timeout: 10000,
		})
		.json<PortfolioResponse>();
}

/**
 * 获取复盘列表
 */
export function fetchReviews(params?: {
	portfolio_id?: number
	strategy_type?: string
	limit?: number
}) {
	return request
		.get("portfolio/reviews/list", {
			searchParams: params as Record<string, string>,
			timeout: 15000,
		})
		.json<ReviewListResponse>();
}

/**
 * 获取某日复盘详情
 */
export function fetchReviewDetail(portfolioId: number, tradingDate?: string) {
	const searchParams: Record<string, string> = {};
	if (tradingDate)
		searchParams.trading_date = tradingDate;
	return request
		.get(`portfolio/${portfolioId}/review`, {
			searchParams,
			timeout: 15000,
		})
		.json<ReviewDetailResponse>();
}

/**
 * 手动触发复盘
 */
export function triggerReview(portfolioId: number) {
	return request
		.post(`portfolio/${portfolioId}/review/trigger`, { timeout: 120000 })
		.json<PortfolioResponse>();
}

/**
 * 手动触发所有策略推荐生成（首次使用或缓存为空时调用）
 */
export function triggerRecommendations() {
	return request
		.post("portfolio/trigger-recommendations", { timeout: 300000 })
		.json<PortfolioResponse>();
}

/**
 * 获取跟投建议列表
 */
export function fetchFollowList(params?: {
	portfolio_id?: number
	strategy_type?: string
	limit?: number
}) {
	return request
		.get("portfolio/follow/list", {
			searchParams: params as Record<string, string>,
			timeout: 15000,
		})
		.json<FollowListResponse>();
}

/**
 * 获取某组合最新跟投建议
 */
export function fetchLatestFollow(portfolioId: number) {
	return request
		.get(`portfolio/${portfolioId}/follow/latest`, { timeout: 15000 })
		.json<FollowDetailResponse>();
}

/**
 * 手动触发跟投建议
 */
export function triggerFollowRecommendation(portfolioId: number) {
	return request
		.post(`portfolio/${portfolioId}/follow/trigger`, { timeout: 120000 })
		.json<PortfolioResponse>();
}

export function fetchPortfolioQualityAudit() {
	return request.get("portfolio/quality-audit", { timeout: 60000 })
		.json<{ status: string, data: { accounts: import("./types").PortfolioQualityAudit[] } }>();
}
