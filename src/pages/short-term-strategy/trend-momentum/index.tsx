import type { TrendMomentumData, TrendMomentumStock } from "#src/api/strategy/types";
import type { ColumnsType } from "antd/es/table";
import { fetchTrendMomentumRecommendations, refreshTrendMomentumRecommendations } from "#src/api/strategy";
import RecommendationHistory from "#src/components/RecommendationHistory";
import { StatusNotice } from "#src/components/status-notice";
import StrategyFollowTab from "#src/components/strategy-follow-tab";
import { ArrowUpOutlined, ReloadOutlined, RiseOutlined, StockOutlined } from "@ant-design/icons";
import { Badge, Button, Card, Col, Empty, message, Row, Skeleton, Space, Statistic, Table, Tabs, Tag, Typography } from "antd";
import React, { useEffect, useState } from "react";

import "#src/pages/short-term-strategy/strategy-visuals.css";

const { Title, Text, Paragraph } = Typography;

const levelColors: Record<string, string> = {
	强烈推荐: "#f5222d",
	推荐: "#fa8c16",
	关注: "#1890ff",
	回避: "#8c8c8c",
};

const levelBg: Record<string, string> = {
	强烈推荐: "#fff1f0",
	推荐: "#fff7e6",
	关注: "#e6f7ff",
	回避: "#f5f5f5",
};

const signalColors: Record<string, string> = {
	"强趋势动量": "red",
	"MACD金叉启动": "volcano",
	"中期动量新高": "orange",
	"多头排列趋势": "blue",
	"动量关注": "default",
	"动量减速关注": "gold",
	"⚠️ 动量衰竭预警": "#ff4d4f",
};

const TrendMomentumPage: React.FC = () => {
	const [data, setData] = useState<TrendMomentumData | null>(null);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [refreshSeconds, setRefreshSeconds] = useState(0);
	const [error, setError] = useState<string | null>(null);

	const fetchData = async () => {
		setLoading(true);
		setError(null);
		try {
			const response = await fetchTrendMomentumRecommendations(13);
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

	const handleRefresh = async () => {
		setRefreshing(true);
		setRefreshSeconds(0);
		message.loading({ content: "正在刷新推荐，需要2-3分钟（AI逐股分析中）...", key: "refresh", duration: 0 });
		const timer = setInterval(() => {
			setRefreshSeconds(prev => prev + 1);
		}, 1000);
		try {
			const response = await refreshTrendMomentumRecommendations(13);
			if (response.status === "success") {
				setData(response.data);
				message.success({ content: `刷新完成，共 ${response.data?.recommendations?.length || 0} 只推荐股`, key: "refresh" });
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

	const columns: ColumnsType<TrendMomentumStock> = [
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
			width: 140,
			render: (_: any, record: TrendMomentumStock) => (
				<Space direction="vertical" size={0}>
					<Text strong>{record.name}</Text>
					<Text type="secondary" style={{ fontSize: 12 }}>{record.code}</Text>
				</Space>
			),
		},
		{
			title: "现价",
			dataIndex: "price",
			key: "price",
			width: 80,
			align: "right",
			render: (v: number) => (
				<Text strong>
					¥
					{v?.toFixed(2)}
				</Text>
			),
		},
		{
			title: "涨幅",
			dataIndex: "change_pct",
			key: "change_pct",
			width: 80,
			align: "right",
			render: (v: number) => (
				<Text style={{ color: v >= 0 ? "#f5222d" : "#52c41a", fontWeight: "bold" }}>
					{v >= 0 ? "+" : ""}
					{v?.toFixed(2)}
					%
				</Text>
			),
		},
		{
			title: "信号类型",
			dataIndex: "signal_type",
			key: "signal_type",
			width: 120,
			render: (type: string) => (
				<Tag color={signalColors[type] || "default"} icon={<RiseOutlined />}>
					{type}
				</Tag>
			),
		},
		{
			title: "5日动量",
			dataIndex: "momentum_5d",
			key: "momentum_5d",
			width: 80,
			align: "right",
			render: (v: number) => (
				<Text style={{ color: v > 0 ? "#f5222d" : v < 0 ? "#52c41a" : "#8c8c8c", fontWeight: "bold" }}>
					{v > 0 ? "+" : ""}
					{(v ?? 0).toFixed(1)}
					%
				</Text>
			),
		},
		{
			title: "20日动量",
			dataIndex: "momentum_20d",
			key: "momentum_20d",
			width: 80,
			align: "right",
			render: (v: number) => (
				<Text style={{ color: v > 0 ? "#f5222d" : "#52c41a", fontWeight: "bold" }}>
					{v > 0 ? "+" : ""}
					{v?.toFixed(1)}
					%
				</Text>
			),
		},
		{
			title: "60日动量",
			dataIndex: "momentum_60d",
			key: "momentum_60d",
			width: 90,
			align: "right",
			render: (v: number) => (
				<Text style={{ color: v > 0 ? "#f5222d" : "#52c41a", fontWeight: "bold" }}>
					{v > 0 ? "+" : ""}
					{v?.toFixed(1)}
					%
				</Text>
			),
		},
		{
			title: "MACD",
			key: "macd",
			width: 90,
			align: "center",
			render: (_: any, record: TrendMomentumStock) => (
				record.macd_golden
					? <Tag color="red">🔥 金叉</Tag>
					: record.macd_bullish
						? <Tag color="green">多头</Tag>
						: <Tag>空头</Tag>
			),
		},
		{
			title: "ADX",
			dataIndex: "adx",
			key: "adx",
			width: 70,
			align: "right",
			render: (v: number | null) => (
				v != null
					? (
						<Text style={{ color: v >= 25 ? "#52c41a" : "#8c8c8c", fontWeight: "bold" }}>
							{v.toFixed(0)}
						</Text>
					)
					: <Text type="secondary">-</Text>
			),
		},
		{
			title: "评分",
			dataIndex: "momentum_score",
			key: "score",
			width: 70,
			align: "center",
			render: (v: number) => (
				<Text
					strong
					style={{
						color: v >= 85 ? "#f5222d" : v >= 65 ? "#fa8c16" : "#1890ff",
						fontSize: 16,
					}}
				>
					{v}
				</Text>
			),
		},
		{
			title: "推荐级别",
			dataIndex: "recommendation_level",
			key: "level",
			width: 90,
			align: "center",
			render: (level: string) => (
				<Tag
					style={{
						color: levelColors[level] || "#1890ff",
						backgroundColor: levelBg[level] || "#e6f7ff",
						border: `1px solid ${levelColors[level] || "#1890ff"}`,
						fontWeight: "bold",
					}}
				>
					{level}
				</Tag>
			),
		},
		{
			title: "推荐理由",
			dataIndex: "reasons",
			key: "reasons",
			width: 280,
			render: (reasons: string[]) => (
				<Space direction="vertical" size={2}>
					{(reasons || []).map(r => (
						<Text key={r} style={{ fontSize: 12 }}>
							•
							{r}
						</Text>
					))}
				</Space>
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

	return (
		<Tabs
			defaultActiveKey="main"
			items={[
				{
					key: "main",
					label: "趋势动量",
					children: (
						<div className="strategy-workspace" style={{ padding: 24 }}>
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
											<StockOutlined style={{ fontSize: 32, color: "#fff" }} />
											<div>
												<Title level={3} style={{ margin: 0, color: "#fff" }}>趋势动量</Title>
												<Text style={{ color: "rgba(255,255,255,0.85)" }}>
													捕捉中期趋势确立+动量加速的个股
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
												{refreshing ? `AI分析中 ${refreshSeconds}s...` : "刷新推荐"}
											</Button>
										</Space>
									</Col>
									<Col xs={24} xl={12}>
										<Row gutter={16} justify="end">
											<Col>
												<Statistic
													title={<span style={{ color: "rgba(255,255,255,0.65)" }}>信号总数</span>}
													value={data?.total ?? 0}
													valueStyle={{ color: "#fff", fontWeight: "bold" }}
													suffix="只"
												/>
											</Col>
											<Col>
												<Statistic
													title={<span style={{ color: "rgba(255,255,255,0.65)" }}>AI增强</span>}
													value={data?.llm_enhanced ? "已增强" : "基础"}
													valueStyle={{ color: data?.llm_enhanced ? "#52c41a" : "#faad14", fontWeight: "bold" }}
												/>
											</Col>
											{data?.generated_at && (
												<Col>
													<div>
														<span style={{ color: "rgba(255,255,255,0.65)", fontSize: 14 }}>推荐时间</span>
														<div style={{ color: "#fff", fontSize: 14, fontWeight: "bold", marginTop: 4 }}>{data.generated_at}</div>
													</div>
												</Col>
											)}
										</Row>
									</Col>
								</Row>
							</Card>

							{isEmpty
								? (
									<Card bordered={false} style={{ borderRadius: 12 }}>
										<Empty description="暂无趋势动量信号" image={Empty.PRESENTED_IMAGE_SIMPLE}>
											<Text type="secondary">当前暂无符合条件的趋势动量信号股，点击上方「刷新推荐」手动触发分析</Text>
										</Empty>
									</Card>
								)
								: (
									<>

										{data!.signal_summary && Object.keys(data!.signal_summary).length > 0 && (
											<Card
												size="small"
												bordered={false}
												style={{ marginBottom: 16, borderRadius: 8 }}
											>
												<Space wrap>
													<Text strong>信号类型分布：</Text>
													{Object.entries(data!.signal_summary).map(([type, count]) => (
														<Tag key={type} color={signalColors[type] || "default"}>
															{type}
															:
															{count}
															只
														</Tag>
													))}
												</Space>
											</Card>
										)}

										<Card
											bordered={false}
											style={{ borderRadius: 12 }}
											title={(
												<Space>
													<ArrowUpOutlined style={{ color: "#fa541c" }} />
													<Text strong>趋势动量信号股</Text>
													<Tag color="orange">
														{data!.recommendations.length}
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
												dataSource={data!.recommendations}
												rowKey="code"
												pagination={false}
												size="small"
												scroll={{ x: 1300 }}
												rowClassName={(record) => {
													if (record.recommendation_level === "强烈推荐")
														return "row-highlight-red";
													if (record.recommendation_level === "推荐")
														return "row-highlight-orange";
													return "";
												}}
											/>
										</Card>

										{data!.strategy_report && (
											<Card
												bordered={false}
												style={{ marginTop: 16, borderRadius: 12, background: "#fafafa" }}
												title="📊 策略分析报告"
											>
												<Paragraph style={{ whiteSpace: "pre-wrap" }}>
													{data!.strategy_report}
												</Paragraph>
											</Card>
										)}

									</>
								)}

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

							<RecommendationHistory strategyType="trend_momentum" />

						</div>
					),
				},
				{
					key: "follow",
					label: "交易跟进",
					children: <StrategyFollowTab strategyType="trend_momentum" isOvernight={false} />,
				},
			]}
		/>
	);
};

export default TrendMomentumPage;
