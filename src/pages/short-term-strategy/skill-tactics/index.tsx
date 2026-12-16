import type {
	SkillTacticsCandidate,
	SkillTacticsReport,
	SkillTacticsStrategyType,
	StrategyFollowType,
	StrategyPerformanceDashboardItem,
} from "#src/api/strategy";
import type { ColumnsType } from "antd/es/table";
import {
	fetchSkillTacticsDashboard,
	fetchStrategyPerformanceDashboard,
	refreshAllSkillTactics,
	refreshSkillTacticsFramework,
} from "#src/api/strategy";
import { BasicContent } from "#src/components/basic-content";
import { CompanyBasicInfo } from "#src/components/CompanyBasicInfo";
import RecommendationHistory from "#src/components/RecommendationHistory";
import { DetailsButton, StatusNotice } from "#src/components/status-notice";
import { GuideButton, StrategyGuide } from "#src/components/strategy-audit-notice";
import { LiveBoard } from "#src/components/strategy-audit-notice/live";
import StrategyFollowTab from "#src/components/strategy-follow-tab";
import {
	BarChartOutlined,
	CheckCircleOutlined,
	ClockCircleOutlined,
	ExperimentOutlined,
	FireOutlined,
	ReloadOutlined,
	SafetyCertificateOutlined,
	ThunderboltOutlined,
} from "@ant-design/icons";
import {
	Button,
	Card,
	Col,
	Empty,
	message,
	Progress,
	Result,
	Row,
	Skeleton,
	Space,
	Statistic,
	Table,
	Tabs,
	Tag,
	Typography,
} from "antd";
import { useCallback, useEffect, useState } from "react";
import FollowPriceTrialPanel from "./follow-price-trial";
import "#src/pages/short-term-strategy/strategy-visuals.css";

const { Paragraph, Text, Title } = Typography;

interface TacticConfig {
	type: SkillTacticsStrategyType
	label: string
	color: string
}

const TACTICS: TacticConfig[] = [
	{
		type: "yangjia_emotion_cycle",
		label: "炒股养家情绪周期",
		color: "red",
	},
	{
		type: "kobe92_cycle_speculation",
		label: "92科比周期投机",
		color: "purple",
	},
	{
		type: "a_share_leader_tactics",
		label: "陈小群龙头战法",
		color: "volcano",
	},
	{
		type: "beijing_chaogu_first_board",
		label: "北京炒家首板",
		color: "orange",
	},
];

function actionColor(action?: string, decision?: string) {
	const text = `${action || ""}${decision || ""}`;
	if (text.includes("空仓") || text.includes("淘汰") || text.includes("回避"))
		return "default";
	if (text.includes("不追") || text.includes("不做") || text.includes("不打"))
		return "red";
	if (text.includes("可排") || text.includes("介入") || text.includes("试错") || text.includes("分歧"))
		return "green";
	if (text.includes("等") || text.includes("观察") || text.includes("回封"))
		return "blue";
	return "gold";
}

function followActionColor(action?: string) {
	const text = action || "";
	if (text.includes("可买"))
		return "red";
	if (text.includes("触发"))
		return "blue";
	if (text.includes("不买"))
		return "default";
	return "gold";
}

function riskColor(risk?: string) {
	if (!risk)
		return "default";
	if (risk.toLowerCase().includes("red") || risk.includes("高"))
		return "red";
	if (risk.toLowerCase().includes("green") || risk.includes("低"))
		return "green";
	return "orange";
}

function formatPrice(value?: number) {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
		return "-";
	return `¥${value.toFixed(2)}`;
}

function findReport(reports: SkillTacticsReport[], type: SkillTacticsStrategyType) {
	return reports.find(item => item.strategy_type === type);
}

function signalStateLabel(state?: string) {
	return ({
		buy_now: "初选通过，待核实",
		wait_trigger: "等条件满足",
		premarket_plan: "盘前计划",
		review_only: "收盘复盘",
		seal_validation: "再看能否保持涨停",
		no_buy: "不买",
	} as Record<string, string>)[state || ""] || state || "待确认";
}

function pct(value?: number | null) {
	if (value == null)
		return "--";
	return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

const EVOLUTION_LABELS: Record<string, { label: string, color: string }> = {
	applied: { label: "已应用新参数", color: "green" },
	rollback: { label: "已自动回滚", color: "red" },
	observed: { label: "持续观察", color: "blue" },
	rejected: { label: "参数未通过留出验证", color: "orange" },
	insufficient_data: { label: "样本积累中", color: "gold" },
	frozen: { label: "进化已冻结", color: "default" },
	not_analyzed: { label: "尚未分析", color: "default" },
};

function SkillTacticsPerformancePanel({ strategyType }: { strategyType: SkillTacticsStrategyType }) {
	const [item, setItem] = useState<StrategyPerformanceDashboardItem | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		const loadPerformance = async () => {
			setLoading(true);
			try {
				const response = await fetchStrategyPerformanceDashboard(12);
				if (!active)
					return;
				const matched = response.data?.strategies?.find(row => row.strategy_type === strategyType) || null;
				setItem(matched);
				setError(matched ? null : "暂无该战法的成熟收益样本");
			}
			catch (cause: any) {
				if (active)
					setError(cause?.message || "收益复盘加载失败");
			}
			finally {
				if (active)
					setLoading(false);
			}
		};
		void loadPerformance();
		return () => {
			active = false;
		};
	}, [strategyType]);

	if (loading)
		return <Skeleton active paragraph={{ rows: 8 }} />;
	if (!item)
		return <Empty description={error || "暂无收益复盘"} />;

	const evolution = EVOLUTION_LABELS[item.last_decision] || EVOLUTION_LABELS.not_analyzed;
	const weekly = [...(item.weekly || [])].reverse().slice(0, 8);
	return (
		<Space direction="vertical" size={16} style={{ width: "100%" }}>
			<Space wrap>
				<Tag>{`前向成熟样本 ${item.trade.forward_sample_count ?? 0} 笔`}</Tag>
				<DetailsButton label="收益口径">
					{`结算取${item.settlement_rule.label}。自动进化使用前向成交样本，排除历史重建和异常基线。`}
				</DetailsButton>
				<DetailsButton label="跟投核验">
					{`${item.trust_reason || "信号收益待验证"}\n胜率 95% 区间 ${item.trade.win_rate_ci95_pct?.map(v => `${v.toFixed(1)}%`).join(" ～ ") || "未验证"}`}
				</DetailsButton>
			</Space>
			<Row gutter={[12, 12]}>
				<Col xs={12} md={6}><Card size="small"><Statistic title="已到期的买入记录" value={item.trade.sample_count || 0} /></Card></Col>
				<Col xs={12} md={6}><Card size="small"><Statistic title="固定周期推荐胜率" value={item.trade.win_rate_pct ?? "未验证"} suffix={item.trade.win_rate_pct == null ? undefined : "%"} precision={1} /></Card></Col>
				<Col xs={12} md={6}><Card size="small"><Statistic title="信号平均收益" value={item.trade.avg_return_pct ?? "未验证"} suffix={item.trade.avg_return_pct == null ? undefined : "%"} precision={2} /></Card></Col>
				<Col xs={12} md={6}><Card size="small"><Statistic title="最近10笔平均" value={item.trade.recent_avg_return_pct ?? "未验证"} suffix={item.trade.recent_avg_return_pct == null ? undefined : "%"} precision={2} /></Card></Col>
			</Row>
			{item.strategy_type === "a_share_leader_tactics" && item.trade.shadow_progress?.follow_price_trial && (
				<FollowPriceTrialPanel trial={item.trade.shadow_progress.follow_price_trial} />
			)}
			<Card
				size="small"
				title={(
					<Space>
						<ExperimentOutlined />
						<span>受约束自动进化</span>
					</Space>
				)}
				extra={<Tag color={evolution.color}>{evolution.label}</Tag>}
			>
				<Space direction="vertical" size={6}>
					<Text>
						参数版本：v
						{item.current_version}
						；累计分析：
						{item.analysis_run_count}
						次；参数更新：
						{item.parameter_update_count}
						次。
					</Text>
					<Text>
						最近结论：
						{item.last_reason || "尚未形成参数调整结论"}
					</Text>
					<Text type="secondary">自动进化只允许有限步长、留出样本验证和自动回滚，不允许模型改写历史信号或直接修改代码。</Text>
				</Space>
			</Card>
			<Table
				size="small"
				pagination={false}
				rowKey={row => row.week_start}
				dataSource={weekly}
				columns={[
					{ title: "周", key: "week", render: (_, row) => `${row.week_start.slice(5)}~${row.week_end.slice(5)}` },
					{ title: "样本", dataIndex: "sample_count", key: "sample_count" },
					{ title: "胜率", key: "win_rate", render: (_, row) => pct(row.win_rate_pct) },
					{ title: "平均收益", key: "avg_return", render: (_, row) => pct(row.avg_return_pct) },
					{ title: "进化状态", key: "status", render: (_, row) => <Tag>{row.evolution_status}</Tag> },
					{ title: "版本", key: "version", render: (_, row) => row.version_end ? `v${row.version_end}` : "--" },
				]}
			/>
		</Space>
	);
}

function SkillTacticPanel({ report }: { report: SkillTacticsReport }) {
	const isCacheWarning = ["stale_logic_version", "missing_cache", "data_source_fallback", "data_source_unavailable"].includes(report.cache_status || "");
	const candidateColumns: ColumnsType<SkillTacticsCandidate> = [
		{
			title: "股票",
			key: "stock",
			width: 150,
			render: (_, record) => (
				<Space direction="vertical" size={0}>
					<Text strong>{record.name}</Text>
					<Text type="secondary">{record.code}</Text>
					<GuideButton strategy={report.strategy_type} stock={record} observeOnly={isCacheWarning || !report.session_policy?.can_open_new_position} />
				</Space>
			),
		},
		{
			title: "特点和行业",
			key: "role",
			width: 260,
			render: (_, record) => (
				<Space direction="vertical" size={4}>
					<Tag color="cyan">{record.role || "待确认角色"}</Tag>
					<Text type="secondary">{record.theme || "-"}</Text>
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
			title: "价格",
			key: "price",
			width: 120,
			render: (_, record) => (
				<Space direction="vertical" size={0}>
					<Text>{formatPrice(record.current_price)}</Text>
					<Text type={record.change_pct && record.change_pct < 0 ? "success" : "danger"}>
						{typeof record.change_pct === "number" ? `${record.change_pct > 0 ? "+" : ""}${record.change_pct.toFixed(2)}%` : "-"}
					</Text>
				</Space>
			),
		},
		{
			title: "筛选时的判断",
			key: "action",
			width: 150,
			render: (_, record) => (
				<Space direction="vertical" size={4}>
					<Tag color={record.signal_state === "buy_now" ? "red" : record.signal_state === "wait_trigger" ? "blue" : "default"}>
						{signalStateLabel(record.signal_state)}
					</Tag>
					<Tag color={actionColor(record.native_action, record.decision)}>{record.native_action || "观察"}</Tag>
					<Text type="secondary">{record.decision || "-"}</Text>
				</Space>
			),
		},
		{
			title: "还要等什么",
			key: "execution",
			width: 420,
			render: (_, record) => (
				<Space direction="vertical" size={6}>
					<Space wrap size={4}>
						<Tag color={followActionColor(record.follow_action || record.execution_plan?.follow_action)}>
							{record.follow_action || record.execution_plan?.follow_action || record.decision || "-"}
						</Tag>
						{(record.buy_price || record.execution_plan?.buy_price) && (record.buy_price || record.execution_plan?.buy_price) !== "-"
							? (
								<Tag color="red">
									计划价
									{(record.buy_price || record.execution_plan?.buy_price)}
								</Tag>
							)
							: null}
					</Space>
					<Text>
						<Text strong>先看</Text>
						{record.observation_focus || record.execution_plan?.observation_focus || "-"}
					</Text>
					<Text>
						<Text strong>等这些条件满足</Text>
						{record.buy_signal || record.execution_plan?.buy_signal || record.price_trigger || "-"}
					</Text>
					{(record.trigger_checklist || record.execution_plan?.trigger_checklist || []).length > 0
						? (
							<Space wrap size={4}>
								{(record.trigger_checklist || record.execution_plan?.trigger_checklist || []).map(item => (
									<Tag key={item} color="processing">{item}</Tag>
								))}
							</Space>
						)
						: null}
					{record.invalid_condition
						? (
							<Text type="warning">
								出现这些情况就放弃
								{record.invalid_condition}
							</Text>
						)
						: null}
				</Space>
			),
		},
		{
			title: "评分/理由",
			key: "score",
			width: 240,
			render: (_, record) => (
				<Space direction="vertical" size={6} style={{ width: "100%" }}>
					<Progress percent={Math.max(0, Math.min(100, Math.round(record.score || 0)))} size="small" />
					<Text>{record.reason || "-"}</Text>
				</Space>
			),
		},
	];

	const yieldRows = Array.isArray(report.yield_tracking) ? report.yield_tracking : [];
	const strategyReport = Array.isArray(report.strategy_report)
		? report.strategy_report
		: report.strategy_report ? [String(report.strategy_report)] : [];
	const summary = report.yield_summary;
	const avgScore = summary?.avg_score ?? (
		report.candidates.length > 0
			? report.candidates.reduce((sum, item) => sum + (item.score || 0), 0) / report.candidates.length
			: 0
	);
	const missingCacheWarning = report.cache_status === "missing_cache" ? "还没有这套战法的结果，请稍后再看或点“刷新当前”。" : "";
	const cacheWarning = report.source?.cache_warning || missingCacheWarning;
	const alertType = isCacheWarning ? "warning" : "info";

	return (
		<Space direction="vertical" size={16} style={{ width: "100%" }}>
			<Row gutter={[16, 16]}>
				<Col xs={24} lg={16}>
					<StatusNotice
						type={alertType}
						showIcon
						message={report.top_verdict || report.mode}
						description={(
							<Space direction="vertical" size={6}>
								{cacheWarning ? <Text type="warning">{cacheWarning}</Text> : null}
								{report.session_policy?.reason
									? (
										<Text strong>
											{report.session_policy.label || "当前时点"}
											：
											{report.session_policy.reason}
										</Text>
									)
									: null}
								<Text>{report.source?.note || "四种方法用了同一批行情，筛选条件各不相同。"}</Text>
							</Space>
						)}
					/>
					<Space wrap style={{ marginTop: 8 }}>
						{(report.mainlines || []).map(item => <Tag key={item} color="processing">{item}</Tag>)}
					</Space>
				</Col>
				<Col xs={24} lg={8}>
					<Card size="small">
						<Space direction="vertical" size={4}>
							<Text type="secondary">行情更新时间</Text>
							<Text>{report.source?.base_generated_at || report.generated_at || report.timestamp}</Text>
							<Text type="secondary">下次检查</Text>
							<Text>{report.next_checkpoint || "-"}</Text>
							<Text type="secondary">这次能买吗</Text>
							<Text>{!isCacheWarning && report.session_policy?.can_open_new_position ? "允许检查买入条件，成交还要再确认" : "只观察，暂不买入"}</Text>
						</Space>
					</Card>
				</Col>
			</Row>

			<Row gutter={[16, 16]}>
				<Col xs={12} md={6}>
					<Card size="small"><Statistic title="本次检查" value={report.checkpoint || "-"} prefix={<ClockCircleOutlined />} /></Card>
				</Col>
				<Col xs={12} md={6}>
					<Card size="small"><Statistic title="初选通过" value={report.direct_buy_count || 0} prefix={<CheckCircleOutlined />} /></Card>
				</Col>
				<Col xs={12} md={6}>
					<Card size="small"><Statistic title="平均评分" value={avgScore.toFixed(1)} prefix={<BarChartOutlined />} /></Card>
				</Col>
				<Col xs={12} md={6}>
					<Card size="small">
						<Statistic
							title="风险检查"
							value={report.risk_gate || "-"}
							prefix={<SafetyCertificateOutlined />}
							valueStyle={{ color: riskColor(report.risk_gate) === "red" ? "#cf1322" : undefined }}
						/>
					</Card>
				</Col>
			</Row>

			<Tabs
				items={[
					{
						key: "recommend",
						label: "推荐策略",
						children: (
							<Space direction="vertical" size={16} style={{ width: "100%" }}>
								<Table
									rowKey={(record, index) => `${record.code}-${index}`}
									size="small"
									columns={candidateColumns}
									dataSource={report.candidates || []}
									pagination={false}
									scroll={{ x: 1320 }}
								/>
								<Row gutter={[16, 16]}>
									<Col xs={24} lg={12}>
										<Card
											size="small"
											title={(
												<Space>
													<ExperimentOutlined />
													<span>策略复盘口径</span>
												</Space>
											)}
										>
											{strategyReport.length > 0
												? strategyReport.map(item => <Paragraph key={item} style={{ marginBottom: 8 }}>{item}</Paragraph>)
												: <Empty description="暂无策略报告" />}
										</Card>
									</Col>
									<Col xs={24} lg={12}>
										<Card
											size="small"
											title={(
												<Space>
													<FireOutlined />
													<span>收益跟踪摘要</span>
												</Space>
											)}
										>
											<Row gutter={[12, 12]}>
												<Col span={8}><Statistic title="跟踪数" value={summary?.tracked_count || 0} /></Col>
												<Col span={8}><Statistic title="待触发" value={summary?.watch_count || 0} /></Col>
												<Col span={8}><Statistic title="空仓席位" value={summary?.empty_seat_count || 0} /></Col>
											</Row>
											{yieldRows.length > 0
												? (
													<Table
														size="small"
														style={{ marginTop: 12 }}
														rowKey={(record: any, index) => `${record.code || "yield"}-${index}`}
														dataSource={yieldRows}
														pagination={false}
														columns={[
															{ title: "股票", key: "stock", render: (_, record: any) => `${record.name || "-"} ${record.code || ""}` },
															{ title: "动作", dataIndex: "native_action", key: "native_action" },
															{ title: "评分", dataIndex: "score", key: "score" },
															{ title: "状态", dataIndex: "status", key: "status" },
														]}
													/>
												)
												: null}
										</Card>
									</Col>
								</Row>
							</Space>
						),
					},
					{
						key: "follow",
						label: "交易跟进",
						children: <StrategyFollowTab strategyType={report.strategy_type as StrategyFollowType} title={`${report.short_name || report.strategy_name} 推荐跟进`} />,
					},
					{
						key: "history",
						label: "历史信号/复盘",
						children: <RecommendationHistory strategyType={report.strategy_type} skillTacticsMode title="不可改写历史信号" />,
					},
					{
						key: "performance",
						label: "收益复盘/自动进化",
						children: <SkillTacticsPerformancePanel strategyType={report.strategy_type} />,
					},
				]}
			/>
		</Space>
	);
}

export default function SkillTacticsPage() {
	const [loading, setLoading] = useState(false);
	const [refreshing, setRefreshing] = useState(false);
	const [activeType, setActiveType] = useState<SkillTacticsStrategyType>("yangjia_emotion_cycle");
	const [reports, setReports] = useState<SkillTacticsReport[]>([]);
	const [generatedAt, setGeneratedAt] = useState<string>("");
	const [error, setError] = useState<string | null>(null);

	const loadDashboard = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await fetchSkillTacticsDashboard(5);
			if (res.status === "success") {
				setReports(res.frameworks || []);
				setGeneratedAt(res.generated_at || "");
			}
			else {
				setError("短线四法数据获取失败");
			}
		}
		catch (err: any) {
			setError(err?.message || "短线四法数据获取失败");
		}
		finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		loadDashboard();
	}, [loadDashboard]);

	const handleRefreshCurrent = useCallback(async () => {
		setRefreshing(true);
		message.loading({ content: "正在刷新当前战法...", key: "skill-tactics-refresh", duration: 0 });
		try {
			const res = await refreshSkillTacticsFramework(activeType, 5);
			if (res.status === "success" && res.data) {
				setReports((prev) => {
					const next = prev.filter(item => item.strategy_type !== activeType);
					return [...next, res.data].sort((a, b) => TACTICS.findIndex(t => t.type === a.strategy_type) - TACTICS.findIndex(t => t.type === b.strategy_type));
				});
				setGeneratedAt(res.data.generated_at || res.data.timestamp || "");
				message.success({ content: res.message || "刷新完成", key: "skill-tactics-refresh" });
			}
			else {
				message.error({ content: "刷新失败", key: "skill-tactics-refresh" });
			}
		}
		catch (err: any) {
			message.error({ content: err?.message || "刷新失败", key: "skill-tactics-refresh" });
		}
		finally {
			setRefreshing(false);
		}
	}, [activeType]);

	const handleRefreshAll = useCallback(async () => {
		setRefreshing(true);
		message.loading({ content: "正在刷新四种战法…", key: "skill-tactics-refresh", duration: 0 });
		try {
			const res = await refreshAllSkillTactics(5);
			if (res.status === "success") {
				setReports(res.frameworks || []);
				setGeneratedAt(res.generated_at || "");
				message.success({ content: res.message || "四个战法刷新完成", key: "skill-tactics-refresh" });
			}
			else {
				message.error({ content: "刷新失败", key: "skill-tactics-refresh" });
			}
		}
		catch (err: any) {
			message.error({ content: err?.message || "刷新失败", key: "skill-tactics-refresh" });
		}
		finally {
			setRefreshing(false);
		}
	}, []);

	if (loading && reports.length === 0)
		return <BasicContent><Skeleton active paragraph={{ rows: 12 }} /></BasicContent>;

	if (error && reports.length === 0) {
		return (
			<BasicContent>
				<Result
					status="error"
					title="短线四法加载失败"
					subTitle={error}
					extra={<Button type="primary" icon={<ReloadOutlined />} onClick={loadDashboard}>重新加载</Button>}
				/>
			</BasicContent>
		);
	}

	return (
		<BasicContent>
			<div className="app-page-hero strategy-heading" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
				<Space>
					<ThunderboltOutlined style={{ color: "#ffb0c0", fontSize: 24 }} />
					<div>
						<Title level={4} style={{ margin: 0 }}>短线四法跟踪</Title>
						<Text type="secondary">选择下方战法看买卖条件。名单按最近一次筛选展示，请先看更新时间。</Text>
					</div>
				</Space>
				<Space>
					{generatedAt
						? (
							<Text type="secondary">
								更新于
								{generatedAt}
							</Text>
						)
						: null}
					<Button icon={<ReloadOutlined />} onClick={handleRefreshCurrent} loading={refreshing}>刷新当前</Button>
					<Button type="primary" icon={<ReloadOutlined />} onClick={handleRefreshAll} loading={refreshing}>刷新全部</Button>
				</Space>
			</div>

			<Tabs
				activeKey={activeType}
				onChange={key => setActiveType(key as SkillTacticsStrategyType)}
				items={TACTICS.map((tactic) => {
					const report = findReport(reports, tactic.type);
					const buyCount = report?.direct_buy_count || report?.yield_summary?.recommended_buy_count || 0;
					const watchCount = report?.yield_summary?.watch_count || 0;
					return {
						key: tactic.type,
						label: (
							<Space>
								<Tag color={tactic.color}>
									初选
									{buyCount}
									/观察
									{watchCount}
								</Tag>
								<span>{tactic.label}</span>
							</Space>
						),
						children: (
							<>
								{activeType === tactic.type && report && (
									<LiveBoard
										strategy={tactic.type}
										stocks={report.candidates}
										day={report.trading_date}
										version={report.generated_at || report.timestamp}
										suspended={!report.session_policy?.can_open_new_position || (!!report.cache_status && report.cache_status !== "hit")}
									/>
								)}
								<StrategyGuide strategy={tactic.type} />
								{report
									? <SkillTacticPanel report={report} />
									: <Card><Empty description="暂时没有符合条件的股票" /></Card>}
							</>
						),
					};
				})}
			/>
		</BasicContent>
	);
}
