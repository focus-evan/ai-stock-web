import type { OvernightData, OvernightStock } from "#src/api/strategy/types";
import type { ColumnsType } from "antd/es/table";
import { fetchOvernightRecommendations, refreshOvernightRecommendations } from "#src/api/strategy";
import { BasicContent } from "#src/components/basic-content";
import RecommendationHistory from "#src/components/RecommendationHistory";
import { StatusNotice } from "#src/components/status-notice";
import { GuideButton } from "#src/components/strategy-audit-notice";
import { getGuide } from "#src/components/strategy-audit-notice/guides";
import { LiveBoard } from "#src/components/strategy-audit-notice/live";
import StrategyFollowTab from "#src/components/strategy-follow-tab";
import { AlertOutlined, LineChartOutlined, MoonOutlined, ReloadOutlined, RiseOutlined, SafetyOutlined, StockOutlined } from "@ant-design/icons";

import { Badge, Button, Card, Col, Empty, message, Row, Skeleton, Space, Statistic, Table, Tabs, Tag, Typography } from "antd";
import React, { useEffect, useState } from "react";
import "#src/pages/short-term-strategy/strategy-visuals.css";

const { Title, Text, Paragraph } = Typography;

const OvernightPage: React.FC = () => {
	const [data, setData] = useState<OvernightData | null>(null);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [refreshSeconds, setRefreshSeconds] = useState(0);
	const [error, setError] = useState<string | null>(null);

	const fetchData = async () => {
		setLoading(true);
		setError(null);
		try {
			const response = await fetchOvernightRecommendations(13);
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
		message.loading({ content: "正在七步筛选+AI分析，需要2-3分钟...", key: "refresh", duration: 0 });
		const timer = setInterval(() => {
			setRefreshSeconds(prev => prev + 1);
		}, 1000);
		try {
			const response = await refreshOvernightRecommendations(13);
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

	const columns: ColumnsType<OvernightStock> = [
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
			render: (_: any, record: OvernightStock) => (
				<Space direction="vertical" size={0}>
					<Text strong>{record.name}</Text>
					<Text type="secondary" style={{ fontSize: 12 }}>{record.code}</Text>
					<GuideButton strategy="overnight" stock={record} />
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
					{v.toFixed(2)}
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
					{v.toFixed(2)}
					%
				</Text>
			),
		},
		{
			title: "信号类型",
			dataIndex: "signal_type",
			key: "signal_type",
			width: 200,
			render: (type: string) => (
				<Space wrap size={2}>
					{type.split(" + ").map(t => (
						<Tag
							key={t}
							color={
								t.includes("涨停")
									? "red"
									: t.includes("多头")
										? "green"
										: t.includes("台阶")
											? "blue"
											: "purple"
							}
							icon={
								t.includes("涨停")
									? <RiseOutlined />
									: t.includes("多头")
										? <LineChartOutlined />
										: t.includes("量能")
											? <StockOutlined />
											: undefined
							}
						>
							{t}
						</Tag>
					))}
				</Space>
			),
		},
		{
			title: "量比",
			dataIndex: "volume_ratio",
			key: "volume_ratio",
			width: 70,
			align: "right",
			render: (v: number) => (
				<Text style={{ color: v >= 2 ? "#f5222d" : v >= 1.5 ? "#fa8c16" : "#1890ff", fontWeight: "bold" }}>
					{v.toFixed(1)}
				</Text>
			),
		},
		{
			title: "换手率",
			dataIndex: "turnover_rate",
			key: "turnover_rate",
			width: 80,
			align: "right",
			render: (v: number) => (
				<Text>
					{v.toFixed(1)}
					%
				</Text>
			),
		},
		{
			title: "评分",
			dataIndex: "signal_score",
			key: "score",
			width: 70,
			align: "center",
			render: (v: number) => (
				<Text
					strong
					style={{
						color: v >= 80 ? "#f5222d" : v >= 65 ? "#fa8c16" : "#1890ff",
						fontSize: 16,
					}}
				>
					{v}
				</Text>
			),
		},
		{
			title: "当前状态",
			key: "level",
			width: 100,
			render: () => <Tag>只观察</Tag>,
		},
		{
			title: "为什么上榜",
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

	const renderStrategyContent = (payload: OvernightData | null) => {
		if (!payload || payload.recommendations.length === 0) {
			return (
				<BasicContent>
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
								<Col xs={24} xl={14}>
									<Space align="center" wrap>
										<MoonOutlined style={{ fontSize: 32, color: "#ffd93d" }} />
										<div>
											<Title level={3} style={{ margin: 0, color: "#fff" }}>
												🌙 隔夜施工法
											</Title>
											<Text style={{ color: "rgba(255,255,255,0.85)" }}>
												收盘前筛选，第二天看开盘表现。当前只观察
											</Text>
										</div>
									</Space>
								</Col>
								<Col xs={24} xl={10} style={{ textAlign: "right" }}>
									<Button
										type="primary"
										size="large"
										icon={<ReloadOutlined spin={refreshing} />}
										loading={refreshing}
										onClick={handleRefresh}
										style={{
											background: "var(--app-accent)",
											border: "none",
											fontWeight: "bold",
											height: 44,
											paddingInline: 28,
											borderRadius: 8,
											boxShadow: "0 5px 18px rgba(207, 35, 62, 0.25)",
										}}
									>
										{refreshing ? `AI筛选中 ${refreshSeconds}s...` : "立即筛选"}
									</Button>
								</Col>
							</Row>
						</Card>

						<Card bordered={false} style={{ borderRadius: 12, textAlign: "center", padding: "40px 0" }}>
							<Empty
								image={Empty.PRESENTED_IMAGE_SIMPLE}
								description={(
									<Space direction="vertical" size={8}>
										<Text strong style={{ fontSize: 16 }}>暂时没有符合条件的股票</Text>
										<Text type="secondary">定时任务将在每个交易日 14:30 自动执行七步筛选</Text>
										<Text type="secondary">你也可以点击上方「立即筛选」手动触发</Text>
									</Space>
								)}
							/>
						</Card>

						<Card
							bordered={false}
							style={{ borderRadius: 12, marginTop: 16 }}
							title={(
								<Space>
									<MoonOutlined style={{ color: "#0f3460" }} />
									<Text strong>筛选时看什么</Text>
								</Space>
							)}
						>
							<Row gutter={[16, 12]}>
								{[
									{ step: "①", label: "涨幅3-5%", desc: "对比上个交易日收盘价" },
									{ step: "②", label: "交易比平时活跃", desc: "成交活跃度高于平均" },
									{ step: "③", label: "约 5%–10% 的流通股成交", desc: "用成交股数除以流通股数" },
									{ step: "④", label: "市值50-200亿", desc: "按公司总市值筛选" },
									{ step: "⑤", label: "成交量逐步增加", desc: "一段时间比上一段更活跃" },
									{ step: "⑥", label: "近期均价高于长期均价", desc: "5>10>20>60日均线" },
									{ step: "⑦", label: "股价高于当天均价", desc: "盘中维持强势运行" },
								].map(item => (
									<Col xs={12} sm={8} md={6} key={item.step}>
										<Card size="small" style={{ borderRadius: 8, borderLeft: "3px solid #0f3460", background: "#f8f9ff" }}>
											<Text strong style={{ color: "#0f3460" }}>
												{item.step}
												{" "}
												{item.label}
											</Text>
											<br />
											<Text type="secondary" style={{ fontSize: 12 }}>{item.desc}</Text>
										</Card>
									</Col>
								))}
							</Row>
						</Card>

						<RecommendationHistory strategyType="overnight" />
					</div>
				</BasicContent>
			);
		}

		return (
			<BasicContent>
				<div className="strategy-workspace" style={{ padding: 24 }}>
					<LiveBoard strategy="overnight" stocks={payload?.recommendations} day={payload?.trading_date} version={payload?.generated_at} />
					<Card className="app-page-hero strategy-page-hero" bordered={false} style={{ marginBottom: 24, background: "var(--app-hero)", borderRadius: 12 }}>
						<Row gutter={[24, 16]} align="middle">
							<Col xs={24} xl={12}>
								<Space align="center" wrap>
									<MoonOutlined style={{ fontSize: 32, color: "#ffd93d" }} />
									<div>
										<Title level={3} style={{ margin: 0, color: "#fff" }}>🌙 隔夜施工法</Title>
										<Text style={{ color: "rgba(255,255,255,0.85)" }}>收盘前筛选，第二天看开盘表现。当前只观察</Text>
									</div>
									<Button
										type="primary"
										ghost
										icon={<ReloadOutlined spin={refreshing} />}
										loading={refreshing}
										onClick={handleRefresh}
										style={{ borderColor: "rgba(255,255,255,0.5)", color: "#fff", marginLeft: 12 }}
									>
										{refreshing ? `AI分析中 ${refreshSeconds}s...` : "刷新名单"}
									</Button>
								</Space>
							</Col>
							<Col xs={24} xl={12}>
								<Row gutter={16} justify="end">
									<Col><Statistic title={<span style={{ color: "rgba(255,255,255,0.65)" }}>候选股</span>} value={payload.total} valueStyle={{ color: "#ffd93d", fontWeight: "bold" }} suffix="只" /></Col>
									<Col><Statistic title={<span style={{ color: "rgba(255,255,255,0.65)" }}>AI增强</span>} value={payload.llm_enhanced ? "已增强" : "基础"} valueStyle={{ color: payload.llm_enhanced ? "#52c41a" : "#faad14", fontWeight: "bold" }} /></Col>
									{payload.generated_at && (
										<Col>
											<div>
												<span style={{ color: "rgba(255,255,255,0.65)", fontSize: 14 }}>筛选时间</span>
												<div style={{ color: "#fff", fontSize: 14, fontWeight: "bold", marginTop: 4 }}>{payload.generated_at}</div>
											</div>
										</Col>
									)}
								</Row>
							</Col>
						</Row>
					</Card>

					<Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
						<Col xs={24} md={8}><Card className="app-metric-card"><Statistic title="候选股" value={payload.total} valueStyle={{ color: "#0f3460" }} /></Card></Col>
						<Col xs={24} md={16}><Card className="app-metric-card"><Statistic title="模拟买入" value="已暂停" /></Card></Col>
					</Row>

					<Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
						<Col xs={24} lg={12}>
							<Card title={(
								<Space>
									<SafetyOutlined />
									<span>已有持仓怎么卖</span>
								</Space>
							)}
							>
								<Paragraph>暂停买入。当天的观察名单只用来回看这些股票第二天的表现。</Paragraph>
								<Paragraph>{getGuide("overnight")?.sell}</Paragraph>
							</Card>
						</Col>
						<Col xs={24} lg={12}>
							<Card title={(
								<Space>
									<MoonOutlined />
									<span>筛选时看什么</span>
								</Space>
							)}
							>
								<Row gutter={[12, 12]}>
									{[
										{ step: "①", label: "涨幅3-5%" },
										{ step: "②", label: "交易比平时活跃" },
										{ step: "③", label: "约 5%–10% 的流通股成交" },
										{ step: "④", label: "市值50-200亿" },
										{ step: "⑤", label: "成交量逐步增加" },
										{ step: "⑥", label: "近期均价高于长期均价" },
										{ step: "⑦", label: "股价高于当天均价" },
									].map(item => (
										<Col xs={12} sm={8} key={item.step}>
											<Tag color="blue">
												{item.step}
												{" "}
												{item.label}
											</Tag>
										</Col>
									))}
								</Row>
							</Card>
						</Col>
					</Row>

					{payload.signal_summary && Object.keys(payload.signal_summary).length > 0 && (
						<Card size="small" bordered={false} style={{ marginBottom: 16, borderRadius: 8 }}>
							<Space wrap>
								<Text strong>信号分布：</Text>
								{Object.entries(payload.signal_summary).map(([type, count]) => (
									<Tag key={type} color={type.includes("涨停") ? "red" : type.includes("多头") ? "green" : type.includes("台阶") ? "blue" : "purple"}>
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
						style={{ borderRadius: 12, marginBottom: 16 }}
						title={(
							<Space>
								<MoonOutlined style={{ color: "#0f3460" }} />
								<Text strong>隔夜施工候选股</Text>
								<Tag color="blue">
									{payload.recommendations.length}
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
							dataSource={payload.recommendations}
							rowKey="code"
							pagination={false}
							size="small"
							scroll={{ x: 1200 }}
							rowClassName={(record) => {
								if (record.recommendation_level === "强烈推荐")
									return "row-highlight-red";
								if (record.recommendation_level === "推荐")
									return "row-highlight-orange";
								return "";
							}}
						/>
					</Card>

					{payload.strategy_report && (
						<Card
							bordered={false}
							style={{ marginBottom: 16, borderRadius: 12, background: "#fafafa" }}
							title={(
								<Space>
									<AlertOutlined />
									<span>筛选时的分析</span>
								</Space>
							)}
						>
							<details>
								<summary>查看当时的报告，当前已暂停买入</summary>
								<Paragraph style={{ whiteSpace: "pre-wrap" }}>{payload.strategy_report}</Paragraph>
							</details>
						</Card>
					)}

					<style>
						{`
							.row-highlight-red { background-color: #fff1f0 !important; }
							.row-highlight-red:hover > td { background-color: #ffccc7 !important; }
							.row-highlight-orange { background-color: #fff7e6 !important; }
							.row-highlight-orange:hover > td { background-color: #ffe7ba !important; }
						`}
					</style>

					<RecommendationHistory strategyType="overnight" />
				</div>
			</BasicContent>
		);
	};

	const renderExecutionContent = () => (
		<BasicContent>
			<Card title="已经买了，下个交易日怎么卖？">
				<Paragraph>{getGuide("overnight")?.sell}</Paragraph>
				<Paragraph>遇到跌停没人买时，可能暂时卖不出去。请到“交易跟进”查看剩余数量和实际成交时间。</Paragraph>
			</Card>
			{data?.recommendations?.some(item => item.overnight_risk || item.risk_warning) && (
				<Card title="观察名单里的过夜风险" style={{ marginTop: 16 }}>
					{data.recommendations.filter(item => item.overnight_risk || item.risk_warning).map(item => (
						<Paragraph key={item.code}>
							<Text strong>{item.name}</Text>
							{" "}
							{item.overnight_risk || item.risk_warning}
						</Paragraph>
					))}
				</Card>
			)}
		</BasicContent>
	);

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
				<StatusNotice message="加载失败" description={error} type="error" showIcon action={<a onClick={fetchData}>重试</a>} />
			</div>
		);
	}

	return (
		<Tabs
			defaultActiveKey="main"
			items={[
				{
					key: "main",
					label: "策略研判",
					children: renderStrategyContent(data),
				},
				{
					key: "execution",
					label: "已有持仓怎么卖",
					children: renderExecutionContent(),
				},
				{
					key: "follow",
					label: "交易跟进",
					children: <StrategyFollowTab strategyType="overnight" isOvernight={true} />,
				},
			]}
		/>
	);
};

export default OvernightPage;
