import { fetchFollowList, fetchPortfolioDetail, fetchPortfolioPerformance, fetchPortfolioTrades, fetchStockPnl } from "#src/api/portfolio";
import { useUserStore } from "#src/store/user";
import { useQuery, useQueryClient } from "@tanstack/react-query";

async function read<T>(request: Promise<{ status: string, data: T, message?: string }>) {
	const response = await request;
	if (response.status !== "success")
		throw new Error(response.message || "读取失败");
	return response.data;
}

export default function usePortfolioAccount(id: number | null, page: number, pageSize: number) {
	const user = useUserStore(state => state.id);
	const client = useQueryClient();
	const key = ["simulation-account", user, id];
	const options = { enabled: id !== null, retry: false };
	const detail = useQuery({ ...options, queryKey: [...key, "detail"], queryFn: () => read(fetchPortfolioDetail(id!)) });
	const performance = useQuery({ ...options, queryKey: [...key, "performance"], queryFn: () => read(fetchPortfolioPerformance(id!, 60)) });
	const trades = useQuery({ ...options, queryKey: [...key, "trades", page, pageSize], queryFn: () => read(fetchPortfolioTrades(id!, page, pageSize)) });
	const pnl = useQuery({ ...options, queryKey: [...key, "pnl"], queryFn: () => read(fetchStockPnl(id!)) });
	const follow = useQuery({ ...options, queryKey: [...key, "follow"], queryFn: () => read(fetchFollowList({ portfolio_id: id!, limit: 10 })) });
	const failed = [
		detail.isError && "组合详情",
		performance.isError && "收益曲线",
		trades.isError && "交易记录",
		pnl.isError && "个股盈亏",
		follow.isError && "跟投快照",
	].filter(Boolean).join("、");
	return {
		detail: detail.data,
		performance: performance.data?.performance ?? [],
		trades: trades.data?.trades ?? [],
		tradesTotal: trades.data?.total ?? 0,
		tradesLoading: trades.isFetching,
		stockPnl: pnl.data?.stock_pnl ?? [],
		followList: follow.data?.recommendations ?? [],
		followLoading: follow.isFetching,
		failed,
		refresh: () => client.invalidateQueries({ queryKey: key }),
		refreshFollow: () => client.invalidateQueries({ queryKey: [...key, "follow"] }),
	};
}
