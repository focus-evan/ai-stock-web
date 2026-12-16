import type { CombinedData, CombinedStock } from "#src/api/strategy/types";
import type { ColumnsType } from "antd/es/table";
import { fetchCombinedRecommendations, refreshCombinedRecommendations } from "#src/api/strategy";
import { CompanyBasicInfo } from "#src/components/CompanyBasicInfo";
import RecommendationHistory from "#src/components/RecommendationHistory";
import { StatusNotice } from "#src/components/status-notice";
import { GuideButton } from "#src/components/strategy-audit-notice";
import { LiveBoard } from "#src/components/strategy-audit-notice/live";
import StrategyFollowTab from "#src/components/strategy-follow-tab";
import WatchlistModal from "#src/components/WatchlistModal";
import WatchlistPanel from "#src/components/WatchlistPanel";
import {
	CheckCircleFilled,
	MergeCellsOutlined,
	ReloadOutlined,
	StarFilled,
	TrophyOutlined,
} from "@ant-design/icons";
import {
	Badge,
	Button,
	Card,
	Col,
	Empty,
	message,
	Progress,
	Row,
	Skeleton,
	Space,
	Statistic,
	Table,
	Tag,
	Tooltip,
	Typography,
} from "antd";
import React, { useEffect, useState } from "react";

import "#src/pages/short-term-strategy/strategy-visuals.css";

const { Title, Text } = Typography;

/** 战法标签配色 */
const strategyColors: Record<string, string> = {
	龙头战法: "#f5222d",
	情绪战法: "#eb2f96",
	事件驱动: "#722ed1",
	突破战法: "#1890ff",
	量价关系: "#13c2c2",
	隔夜施工法: "#faad14",
	均线战法: "#52c41a",
};

/** 覆盖数量颜色 */
const overlapColors: Record<number, string> = {
	2: "#1890ff",
	3: "#722ed1",
	4: "#f5222d",
	5: "#cf1322",
	6: "#820014",
	7: "#5c0011",
};

const CombinedPage: React.FC = () => {
	const [data, setData] = useState<CombinedData | null>(null);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [watchlistTarget, setWatchlistTarget] = useState<CombinedStock | null>(null);
	const [watchlistRefreshKey, setWatchlistRefreshKey] = useState(0);

	const fetchData = async () => {
		setLoading(true);
		setError(null);
		try {
			const response = await fetchCombinedRecommendations(10, 2);
			if (response.status === "success") {
				setData(response.data);
			}
			else {
				setError(response.message || "获取数据失败");
			}
		}
		catch (e: any) {
			setError(e?.message || "网络请求失败");
		}
		finally {
			setLoading(false);
		}
	};

	const [refreshSeconds, setRefreshSeconds] = useState(0);

	const handleRefresh = async () => {
		setRefreshing(true);
		setRefreshSeconds(0);
		message.loading({ content: "正在刷新名单，需要2-3分钟（AI逐股分析中）...", key: "refresh", duration: 0 });

		// 计时器
		const timer = setInterval(() => {
			setRefreshSeconds(prev => prev + 1);
		}, 1000);

		try {
			const response = await refreshCombinedRecommendations(13, 2);
			if (response.status === "success") {
				setData(response.data);
				message.success({ content: `刷新完成，共 ${response.data?.recommendations?.length || 0} 只观察股`, key: "refresh" });
			}
			else {
				message.error({ content: "刷新失败", key: "refresh" });
			}
		}
		catch (e: any) {
			message.error({ content: e?.message || "刷新超时，请稍后重试", key: "refresh" });
		}
		finally {
			clearInterval(timer);
			setRefreshing(false);
			setRefreshSeconds(0);
		}
	};

	useEffect(() => {
		fetchData();
	}, []);

	const columns: ColumnsType<CombinedStock> = [
		{
			title: "排名",
			dataIndex: "rank",
			key: "rank",
			width: 60,
			align: "center",
			render: (rank: number) => (
				<Badge
					count={rank}
					style={{
						backgroundColor: rank <= 3 ? "#f5222d" : rank <= 6 ? "#fa8c16" : "#1890ff",
						fontWeight: "bold",
					}}
				/>
			),
		},
		{
			title: "股票",
			key: "stock",
			width: 260,
			render: (_: any, record: CombinedStock) => (
				<Space direction="vertical" size={0}>
					<Text strong>{record.name}</Text>
					<Text type="secondary" style={{ fontSize: 12 }}>{record.code}</Text>
					{Number(record.current_price) > 0 && (
						<Text type="secondary">
							{Number(record.current_price).toFixed(2)}
							{" "}
							元
						</Text>
					)}
					<GuideButton strategy="combined" stock={record} />
					<CompanyBasicInfo
						summary={record.company_basic_info}
						mainBusiness={record.main_business}
						businessTrack={record.business_track}
						maxWidth={230}
					/>
				</Space>
			),
		},
		{
			title: "覆盖战法数",
			dataIndex: "overlap_count",
			key: "overlap_count",
			width: 110,
			align: "center",
			sorter: (a, b) => a.overlap_count - b.overlap_count,
			render: (count: number) => (
				<Space>
					<Badge
						count={count}
						style={{
							backgroundColor: overlapColors[count] || "#1890ff",
							fontWeight: "bold",
							fontSize: 14,
						}}
						overflowCount={10}
					/>
					<Text
						strong
						style={{
							color: overlapColors[count] || "#1890ff",
							fontSize: 13,
						}}
					>
						个战法
					</Text>
				</Space>
			),
		},
		{
			title: "命中战法",
			dataIndex: "strategy_names",
			key: "strategies",
			width: 300,
			render: (names: string[]) => (
				<Space wrap size={[4, 4]}>
					{(names || []).map(name => (
						<Tag
							key={name}
							color={strategyColors[name] || "#1890ff"}
							style={{ margin: 0, fontWeight: 500 }}
						>
							{name}
						</Tag>
					))}
				</Space>
			),
		},
		{
			title: "综合评分",
			dataIndex: "combined_score",
			key: "combined_score",
			width: 100,
			align: "center",
			sorter: (a, b) => a.combined_score - b.combined_score,
			render: (score: number) => (
				<Text
					strong
					style={{
						color: score >= 80 ? "#f5222d" : score >= 60 ? "#fa8c16" : "#1890ff",
						fontSize: 16,
					}}
				>
					{score}
				</Text>
			),
		},
		{
			title: "平均分",
			dataIndex: "avg_score",
			key: "avg_score",
			width: 80,
			align: "center",
			render: (score: number) => (
				<Text style={{ color: "#595959" }}>
					{score}
				</Text>
			),
		},
		{
			title: "最高分",
			dataIndex: "max_score",
			key: "max_score",
			width: 80,
			align: "center",
			render: (score: number) => (
				<Text strong style={{ color: "#fa8c16" }}>
					{score}
				</Text>
			),
		},
		{
			title: "各战法评分详情",
			key: "details",
			width: 350,
			render: (_: any, record: CombinedStock) => (
				<Space direction="vertical" size={2}>
					{(record.strategies || []).map((strategyKey, idx) => {
						const detail = record.strategy_details[strategyKey];
						const name = (record.strategy_names || [])[idx] || strategyKey;
						const score = detail?.score ?? "-";
						const rank = detail?.rank;
						return (
							<Space key={strategyKey} size={4}>
								<Tag
									color={strategyColors[name] || "#1890ff"}
									style={{ margin: 0, minWidth: 68, textAlign: "center" }}
								>
									{name}
								</Tag>
								<Text style={{ fontSize: 12 }}>
									评分:
									{" "}
									<Text strong>{score}</Text>
								</Text>
								{rank && (
									<Text type="secondary" style={{ fontSize: 12 }}>
										(第
										{rank}
										名)
									</Text>
								)}
								{detail?.reason && (
									<Tooltip title={detail.reason}>
										<Text
											type="secondary"
											style={{
												fontSize: 11,
												maxWidth: 120,
												overflow: "hidden",
												textOverflow: "ellipsis",
												whiteSpace: "nowrap",
												display: "inline-block",
												verticalAlign: "middle",
											}}
										>
											{detail.reason}
										</Text>
									</Tooltip>
								)}
							</Space>
						);
					})}
				</Space>
			),
		},
		{
			title: "自选",
			key: "watchlist",
			width: 80,
			align: "center",
			fixed: "right" as const,
			render: (_: any, record: CombinedStock) => (
				<Button
					type="text"
					icon={<StarFilled style={{ color: "#faad14" }} />}
					onClick={() => setWatchlistTarget(record)}
					style={{ fontSize: 12 }}
				>
					自选
				</Button>
			),
		},
	];

	if (loading) {
		return (
			<div className="strategy-workspace" style={{ padding: 24 }}>
				<Skeleton active paragraph={{ rows: 2 }} />
				<Skeleton active paragraph={{ rows: 8 }} />
			</div>
		);
	}

	if (error) {
		return (
			<div className="strategy-workspace" style={{ padding: 24 }}>
				<StatusNotice
					message="加载失败"
					description={error}
					type="error"
					showIcon
					action={<a onClick={fetchData}>重试</a>}
				/>
			</div>
		);
	}

	const isEmpty = !data || data.recommendations.length === 0;
	// 统计数据
	const recs = data?.recommendations ?? [];
	const avgOverlap = recs.length > 0
		? (recs.reduce((s, r) => s + r.overlap_count, 0) / recs.length).toFixed(1)
		: "0";
	const maxOverlap = recs.length > 0
		? Math.max(...recs.map(r => r.overlap_count))
		: 0;
	const contribution = data?.strategy_contribution ?? {};
	const sourceStrategies = data?.source_strategies ?? {};

	return (
		<div className="strategy-workspace" style={{ padding: 24 }}>
			<LiveBoard strategy="combined" stocks={recs} day={data?.trading_date} version={data?.generated_at} />
			{/* 顶部 Banner */}
			<Card
				className="app-page-hero strategy-page-hero"
				bordered={false}
				style={{
					marginBottom: 24,
					background: "var(--app-hero)",
					borderRadius: 12,
				}}
			>
				<Row gutter={[24, 16]} align="middle">
					<Col xs={24} xl={12}>
						<Space align="center" wrap>
							<MergeCellsOutlined style={{ fontSize: 32, color: "#fff" }} />
							<div>
								<Title level={3} style={{ margin: 0, color: "#fff" }}>综合战法</Title>
								<Text style={{ color: "rgba(255,255,255,0.85)" }}>
									只观察被多个战法同时选中的股票，暂停买入
								</Text>
							</div>
							<Button
								type="primary"
								ghost
								icon={<ReloadOutlined spin={refreshing} />}
								loading={refreshing}
								onClick={handleRefresh}
								style={{
									borderColor: "rgba(255,255,255,0.5)",
									color: "#fff",
									marginLeft: 12,
								}}
							>
								{refreshing ? `AI分析中 ${refreshSeconds}s...` : "刷新名单"}
							</Button>
						</Space>
					</Col>
					<Col xs={24} xl={12}>
						<Row gutter={16} justify="end">
							<Col>
								<Statistic
									title={<span style={{ color: "rgba(255,255,255,0.65)" }}>交集股数</span>}
									value={data?.total ?? 0}
									valueStyle={{ color: "#fff", fontWeight: "bold" }}
									suffix="只"
								/>
							</Col>
							<Col>
								<Statistic
									title={<span style={{ color: "rgba(255,255,255,0.65)" }}>最高覆盖</span>}
									value={maxOverlap}
									valueStyle={{ color: "#ffd666", fontWeight: "bold" }}
									suffix="个战法"
								/>
							</Col>
							<Col>
								<Statistic
									title={<span style={{ color: "rgba(255,255,255,0.65)" }}>平均覆盖</span>}
									value={avgOverlap}
									valueStyle={{ color: "#fff", fontWeight: "bold" }}
									suffix="个"
								/>
							</Col>
							{data?.generated_at && (
								<Col>
									<div>
										<span style={{ color: "rgba(255,255,255,0.65)", fontSize: 14 }}>更新时间</span>
										<div style={{ color: "#fff", fontSize: 14, fontWeight: "bold", marginTop: 4 }}>{data?.generated_at}</div>
									</div>
								</Col>
							)}
						</Row>
					</Col>
				</Row>
			</Card>

			{/* 无推荐时的空状态 */}
			{isEmpty
				? (
					<Card bordered={false} style={{ borderRadius: 12 }}>
						<Empty description="暂无共同关注的股票" image={Empty.PRESENTED_IMAGE_SIMPLE}>
							<Text type="secondary">
								当前没有被 2 个及以上战法同时推荐的股票，点击上方「刷新名单」重新生成
							</Text>
						</Empty>
					</Card>
				)
				: (
					<>
						{/* 战法贡献度 */}
						{Object.keys(contribution).length > 0 && (
							<Card
								bordered={false}
								size="small"
								style={{ marginBottom: 16, borderRadius: 8 }}
								title={(
									<Space>
										<TrophyOutlined style={{ color: "#faad14" }} />
										<Text strong>各战法贡献度</Text>
										<Text type="secondary" style={{ fontSize: 12 }}>（贡献了多少只交集股票）</Text>
									</Space>
								)}
							>
								<Row gutter={[16, 12]}>
									{Object.entries(contribution).map(([name, count]) => {
										const total = data?.total ?? 0;
										const pct = total > 0 ? Math.round((count / total) * 100) : 0;
										const sourceCount = sourceStrategies[name] ?? 0;
										return (
											<Col key={name} xs={12} sm={8} md={6}>
												<Card
													size="small"
													bordered={false}
													style={{
														background: "#fafafa",
														borderRadius: 8,
														textAlign: "center",
													}}
												>
													<Tag
														color={strategyColors[name] || "#1890ff"}
														style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}
													>
														{name}
													</Tag>
													<div style={{ marginBottom: 4 }}>
														<Text strong style={{ fontSize: 20 }}>{count}</Text>
														<Text type="secondary">
															{" "}
															/
															{sourceCount}
															{" "}
															只
														</Text>
													</div>
													<Progress
														percent={pct}
														size="small"
														strokeColor={strategyColors[name] || "#1890ff"}
														showInfo={false}
													/>
												</Card>
											</Col>
										);
									})}
								</Row>
							</Card>
						)}

						{/* 核心推荐卡片 - Top 3 */}
						{recs.length >= 3 && (
							<Row gutter={16} style={{ marginBottom: 16 }}>
								{recs.slice(0, 3).map((stock, idx) => (
									<Col key={stock.code} xs={24} sm={8}>
										<Card
											bordered={false}
											style={{
												borderRadius: 12,
												background: idx === 0
													? "linear-gradient(135deg, #fff2e8, #fff7e6)"
													: idx === 1
														? "linear-gradient(135deg, #f0f5ff, #e6f7ff)"
														: "linear-gradient(135deg, #f6ffed, #fcffe6)",
												border: `1px solid ${idx === 0 ? "#ffd591" : idx === 1 ? "#91d5ff" : "#b7eb8f"}`,
											}}
										>
											<Space direction="vertical" style={{ width: "100%" }}>
												<Space>
													<StarFilled style={{
														color: idx === 0 ? "#faad14" : idx === 1 ? "#1890ff" : "#52c41a",
														fontSize: 20,
													}}
													/>
													<Text strong style={{ fontSize: 18 }}>{stock.name}</Text>
													<Text type="secondary">{stock.code}</Text>
												</Space>
												<Space>
													<Tag
														color={overlapColors[stock.overlap_count] || "#1890ff"}
														style={{ fontWeight: 600 }}
													>
														{stock.overlap_count}
														{" "}
														个战法选中
													</Tag>
													<Text strong style={{ fontSize: 16, color: "#f5222d" }}>
														综合评分:
														{" "}
														{stock.combined_score}
													</Text>
												</Space>
												<Space wrap size={[4, 4]}>
													{(stock.strategy_names || []).map(name => (
														<Tag
															key={name}
															color={strategyColors[name] || "#1890ff"}
															icon={<CheckCircleFilled />}
															style={{ margin: 0 }}
														>
															{name}
														</Tag>
													))}
												</Space>
												{stock.current_price && stock.current_price > 0
													? (
														<Text>
															筛选时股价
															{Number(stock.current_price).toFixed(2)}
															{" "}
															元
														</Text>
													)
													: null}
												<GuideButton strategy="combined" stock={stock} />
											</Space>
										</Card>
									</Col>
								))}
							</Row>
						)}

						{/* 详细推荐表格 */}
						<Card
							bordered={false}
							style={{ borderRadius: 12 }}
							title={(
								<Space>
									<MergeCellsOutlined style={{ color: "#722ed1" }} />
									<Text strong>多个战法共同关注的股票</Text>
									<Tag color="purple">
										{data.recommendations.length}
										{" "}
										只
									</Tag>
								</Space>
							)}
							extra={(
								<a onClick={fetchData}>
									<ReloadOutlined />
									{" "}
									刷新
								</a>
							)}
						>
							<Table
								columns={columns}
								dataSource={recs}
								rowKey="code"
								pagination={false}
								size="small"
								scroll={{ x: 2000 }}
								rowClassName={(record) => {
									if (record.overlap_count >= 4)
										return "row-highlight-red";
									if (record.overlap_count >= 3)
										return "row-highlight-orange";
									return "";
								}}
							/>
						</Card>

						<style>
							{`
				.row-highlight-red {
					background-color: #fff1f0 !important;
				}
				.row-highlight-red:hover > td {
					background-color: #ffccc7 !important;
				}
				.row-highlight-orange {
					background-color: #fff7e6 !important;
				}
				.row-highlight-orange:hover > td {
					background-color: #ffe7ba !important;
				}
			`}
						</style>

					</>
				)}

			<WatchlistPanel key={watchlistRefreshKey} />

			<RecommendationHistory strategyType="combined" />

			<Card bordered={false} style={{ marginTop: 16, borderRadius: 12 }}>
				<StrategyFollowTab strategyType="combined" title="综合战法跟进" />
			</Card>

			{/* 加入自选弹窗 */}
			<WatchlistModal
				open={!!watchlistTarget}
				onClose={() => setWatchlistTarget(null)}
				onSuccess={() => setWatchlistRefreshKey(k => k + 1)}
				stockCode={watchlistTarget?.code || ""}
				stockName={watchlistTarget?.name || ""}
				strategies={watchlistTarget?.strategies || []}
				strategyNames={watchlistTarget?.strategy_names || []}
				overlapCount={watchlistTarget?.overlap_count || 1}
				suggestedBuyPrice={watchlistTarget?.suggested_buy_price}
				sourceDate={data?.trading_date || ""}
				sourceSession={data?.session_type || ""}
			/>

		</div>
	);
};

export default CombinedPage;
