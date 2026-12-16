import { CompanyBasicInfo } from "#src/components/CompanyBasicInfo";
import { DetailsButton } from "#src/components/status-notice";
import { GuideButton } from "#src/components/strategy-audit-notice";
import { getGuide, observationOnly, screeningLabel } from "#src/components/strategy-audit-notice/guides";
import { ReloadOutlined } from "@ant-design/icons";
import {
	Badge,
	Button,
	Empty,
	Skeleton,
	Space,
	Tag,
	Typography,
} from "antd";
import React from "react";
import "#src/pages/short-term-strategy/strategy-visuals.css";

const { Text } = Typography;

// ===== 通用工具函数 =====

export function fmtPrice(v: any): string {
	if (!v && v !== 0)
		return "-";
	if (typeof v === "number")
		return `¥${v.toFixed(2)}`;
	return String(v);
}

export function fmtAmount(val: number): string {
	if (!val)
		return "-";
	if (val >= 1e12)
		return `${(val / 1e12).toFixed(2)}万亿`;
	if (val >= 1e8)
		return `${(val / 1e8).toFixed(2)}亿`;
	if (val >= 1e4)
		return `${(val / 1e4).toFixed(2)}万`;
	return val.toFixed(2);
}

export function getLevelStyle(level: string): { border: string, bg: string, tag: string } {
	switch (level) {
		case "强烈推荐": return { border: "#ff4d4f", bg: "#fff1f0", tag: "red" };
		case "推荐": return { border: "#ff7a00", bg: "#fff7e6", tag: "orange" };
		case "关注": return { border: "#1677ff", bg: "#e6f4ff", tag: "blue" };
		case "回避": return { border: "#d9d9d9", bg: "#fafafa", tag: "default" };
		default: return { border: "#1677ff", bg: "#e6f4ff", tag: "blue" };
	}
}

// ===== 移动端通用 Loading Skeleton =====
export function MobilePageSkeleton() {
	return (
		<div style={{ padding: "12px 16px" }}>
			<Skeleton active paragraph={{ rows: 3 }} />
			<div style={{ marginTop: 16 }}>
				{[1, 2, 3].map(i => (
					<div key={i} style={{ marginBottom: 12, borderRadius: 12, overflow: "hidden", background: "var(--app-surface)", padding: "12px 16px" }}>
						<Skeleton active paragraph={{ rows: 2 }} />
					</div>
				))}
			</div>
		</div>
	);
}

// ===== 移动端通用页面头部 =====
interface MobilePageHeaderProps {
	icon: React.ReactNode
	title: string
	date?: string
	count?: number
	refreshing: boolean
	refreshSeconds?: number
	onRefresh: () => void
}

export function MobilePageHeader({
	icon,
	title,
	date,
	count,
	refreshing,
	refreshSeconds = 0,
	onRefresh,
}: MobilePageHeaderProps) {
	return (
		<div
			className="mobile-strategy-hero"
			style={{
				background: "var(--app-hero)",
				padding: "16px",
				paddingTop: "max(env(safe-area-inset-top), 24px)",
			}}
		>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
				<div>
					<Space size={8} align="center">
						<span style={{ fontSize: 22 }}>{icon}</span>
						<Text strong style={{ fontSize: 18, color: "#fff" }}>{title}</Text>
						{count !== undefined && (
							<Badge
								count={count}
								style={{ backgroundColor: "#ff4d4f" }}
								overflowCount={99}
							/>
						)}
					</Space>
					{date && (
						<Tag
							style={{ marginTop: 8, marginLeft: 30, fontSize: 12, background: "rgba(255,255,255,0.12)", color: "#fff", borderColor: "rgba(255,255,255,0.2)" }}
						>
							📅
							{" "}
							{date}
						</Tag>
					)}
				</div>
				<Button
					type="primary"
					ghost
					size="small"
					icon={<ReloadOutlined spin={refreshing} />}
					loading={refreshing}
					onClick={onRefresh}
					style={{ fontSize: 12, borderColor: "rgba(255,255,255,0.4)", color: "#fff" }}
				>
					{refreshing ? `${refreshSeconds}s...` : "刷新"}
				</Button>
			</div>
		</div>
	);
}

// ===== 推荐等级 Badge =====
interface LevelBadgeProps {
	level: string
}

export function LevelBadge({ level }: LevelBadgeProps) {
	const { tag } = getLevelStyle(level);
	return (
		<Tag color={tag} style={{ margin: 0, fontSize: 11, fontWeight: 600 }}>
			{screeningLabel(level)}
		</Tag>
	);
}

// ===== 涨跌幅显示 =====
interface ChangePctProps {
	value: number
	prefix?: string
}

export function ChangePct({ value, prefix = "" }: ChangePctProps) {
	const isUp = value >= 0;
	return (
		<Text style={{ color: isUp ? "#ff4d4f" : "#52c41a", fontWeight: 700, fontSize: 16 }}>
			{prefix}
			{isUp ? "+" : ""}
			{value.toFixed(2)}
			%
		</Text>
	);
}

// ===== 单个股票移动端卡片 =====
interface MobileStockCardProps {
	stock: any
	strategyType: string
	extraContent?: React.ReactNode
}

export function MobileStockCard({ stock, strategyType, extraContent }: MobileStockCardProps) {
	const code = stock.code || stock.stock_code || stock.symbol || "";
	const name = stock.name || stock.stock_name || "未知";
	const changePct: number = stock.change_pct ?? 0;
	const paused = getGuide(strategyType)?.paused || observationOnly(stock);
	const bp = stock.suggested_buy_price || stock.buy_price_range || "";
	const sp = stock.suggested_sell_price || stock.target_price || "";
	const sl = stock.stop_loss_price || "";
	const advice = paused ? "" : stock.operation_advice || stock.operation_suggestion || stock.llm_operation || "";
	const allReasons: string[] = Array.isArray(stock.reasons) ? stock.reasons : [];
	const companyReason = allReasons.find(item => item.startsWith("公司基本说明："));
	const strategyReasons = allReasons.filter(item => !item.startsWith("公司基本说明："));
	const companySummary = stock.company_basic_info || companyReason?.replace(/^公司基本说明：/, "") || "";
	const reason = paused ? "" : stock.buy_reason || stock.llm_reason || strategyReasons.join("；") || "";
	const level: string = paused ? "只观察" : stock.recommendation_level || "";
	const ls = getLevelStyle(level);

	return (
		<div style={{
			borderRadius: 14,
			border: "1px solid var(--app-border)",
			borderTop: `3px solid ${ls.border}`,
			background: "var(--app-surface)",
			marginBottom: 12,
			overflow: "hidden",
		}}
		>
			{/* 卡片头部 */}
			<div style={{
				background: ls.bg,
				padding: "12px 14px 10px",
				borderBottom: `1px solid ${ls.border}33`,
			}}
			>
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
					<div>
						<Text strong style={{ fontSize: 17, color: "#1a1a1a" }}>{name}</Text>
						<Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>{code}</Text>
					</div>
					<div style={{ display: "flex", alignItems: "center", gap: 6 }}>
						{level && <LevelBadge level={screeningLabel(level)} />}
						{changePct !== 0 && <ChangePct value={changePct} prefix="涨" />}
					</div>
				</div>
				{/* 特殊标签 */}
				<div style={{ marginTop: 6, display: "flex", gap: 4, flexWrap: "wrap" }}>
					{stock.in_main_theme && <Tag color="volcano" style={{ fontSize: 11, margin: 0 }}>🔥 主线</Tag>}
					{stock.limit_up_days > 0 && (
						<Tag
							color={stock.limit_up_days >= 3 ? "red" : "orange"}
							style={{ fontSize: 11, margin: 0, fontWeight: 700 }}
						>
							{stock.limit_up_days}
							连板
						</Tag>
					)}
					{stock.score !== undefined && (
						<Tag color="purple" style={{ fontSize: 11, margin: 0 }}>
							评分
							{typeof stock.score === "number" ? stock.score.toFixed(1) : stock.score}
						</Tag>
					)}
					{stock.first_limit_time && (
						<Tag color="green" style={{ fontSize: 11, margin: 0 }}>
							⏰
							{stock.first_limit_time}
							封板
						</Tag>
					)}
				</div>
			</div>

			<div style={{ padding: "0 14px" }}>
				<GuideButton strategy={strategyType} stock={stock} />
			</div>

			{/* 价格区 */}
			{!paused && (bp || sp || sl) && (
				<div style={{
					padding: "10px 14px",
					display: "flex",
					gap: 8,
					flexWrap: "wrap",
					borderBottom: "1px solid #f0f0f0",
				}}
				>
					{bp && (
						<div style={{ textAlign: "center", flex: 1, minWidth: 70 }}>
							<Text style={{ fontSize: 11, color: "#8c8c8c", display: "block" }}>筛选时的价格</Text>
							<Text style={{ fontSize: 15, fontWeight: 700, color: "#389e0d" }}>{fmtPrice(bp)}</Text>
						</div>
					)}
					{sp && (
						<div style={{ textAlign: "center", flex: 1, minWidth: 70 }}>
							<Text style={{ fontSize: 11, color: "#8c8c8c", display: "block" }}>当时目标价</Text>
							<Text style={{ fontSize: 15, fontWeight: 700, color: "#cf1322" }}>{fmtPrice(sp)}</Text>
						</div>
					)}
					{sl && (
						<div style={{ textAlign: "center", flex: 1, minWidth: 70 }}>
							<Text style={{ fontSize: 11, color: "#8c8c8c", display: "block" }}>当时止损价</Text>
							<Text style={{ fontSize: 15, fontWeight: 700, color: "#8c8c8c" }}>{fmtPrice(sl)}</Text>
						</div>
					)}
				</div>
			)}

			{/* 公司主营业务与所属赛道 */}
			{companySummary && (
				<div style={{ padding: "8px 14px", borderBottom: (reason || advice) ? "1px solid #f0f0f0" : undefined, background: "#fafafa" }}>
					<CompanyBasicInfo
						summary={companySummary}
						mainBusiness={stock.main_business}
						businessTrack={stock.business_track}
					/>
				</div>
			)}

			{/* 推荐理由 */}
			{reason && (
				<div style={{ padding: "10px 14px", borderBottom: advice ? "1px solid #f0f0f0" : undefined }}>
					<Text style={{ fontSize: 12, color: "var(--app-muted)", lineHeight: "18px", display: "block" }}>
						💡
						{" "}
						{reason}
					</Text>
				</div>
			)}

			{/* 操作建议 */}
			{advice && (
				<div style={{
					padding: "10px 14px",
					background: "var(--app-accent-soft)",
				}}
				>
					<details style={{ fontSize: 13, color: "var(--app-accent-text)", lineHeight: "20px" }}>
						<summary>查看筛选时的分析</summary>
						{advice}
					</details>
				</div>
			)}

			{/* 额外内容（各策略定制） */}
			{extraContent && (
				<div style={{ padding: "10px 14px" }}>
					{extraContent}
				</div>
			)}
		</div>
	);
}

// ===== 移动端统计数字行 =====
interface MobileStatItem {
	label: string
	value: string | number
	color?: string
}

interface MobileStatRowProps {
	items: MobileStatItem[]
}

export function MobileStatRow({ items }: MobileStatRowProps) {
	return (
		<div style={{
			display: "flex",
			background: "var(--app-surface)",
			borderRadius: 12,
			padding: "12px 0",
			margin: "0 16px 12px",
			boxShadow: "0 1px 6px rgba(0,0,0,0.06)",
		}}
		>
			{items.map((item, i) => (
				<div
					key={i}
					style={{
						flex: 1,
						minWidth: 0,
						overflowWrap: "anywhere",
						textAlign: "center",
						borderRight: i < items.length - 1 ? "1px solid #f0f0f0" : undefined,
					}}
				>
					<Text style={{ fontSize: 20, fontWeight: 700, color: item.color || "var(--app-text)", display: "block", lineHeight: 1.2 }}>
						{item.value}
					</Text>
					<Text type="secondary" style={{ fontSize: 11, marginTop: 2, display: "block" }}>
						{item.label}
					</Text>
				</div>
			))}
		</div>
	);
}

// ===== 移动端提示 Alert 区 =====
interface MobileAlertBannerProps {
	type: "success" | "warning" | "error" | "info"
	message: string
	description?: string
}

export function MobileAlertBanner({ type, message, description }: MobileAlertBannerProps) {
	const colors: Record<string, { bg: string, border: string, text: string }> = {
		success: { bg: "#f6ffed", border: "#b7eb8f", text: "#389e0d" },
		warning: { bg: "#fffbe6", border: "#ffe58f", text: "#d48806" },
		error: { bg: "#fff1f0", border: "#ffa39e", text: "#cf1322" },
		info: { bg: "#e6f7ff", border: "#91d5ff", text: "#096dd9" },
	};
	const c = colors[type] || colors.info;
	return (
		<div style={{
			margin: "0 16px 12px",
			padding: "10px 14px",
			background: c.bg,
			border: `1px solid ${c.border}`,
			borderRadius: 10,
		}}
		>
			<Space wrap>
				<Text strong style={{ color: c.text, fontSize: 13 }}>{message}</Text>
				{description && <DetailsButton>{description}</DetailsButton>}
			</Space>
		</div>
	);
}

// ===== 空状态 =====
export function MobileEmpty({ description }: { description?: string }) {
	return (
		<div style={{ padding: "60px 20px", textAlign: "center" }}>
			<Empty description={description || "暂无数据"} image={Empty.PRESENTED_IMAGE_SIMPLE} />
		</div>
	);
}

// ===== 通用数据加载容器 =====
interface MobileStrategyContainerProps {
	loading: boolean
	children: React.ReactNode
}

export function MobileStrategyContainer({ loading, children }: MobileStrategyContainerProps) {
	return (
		<div style={{
			minHeight: "100vh",
			background: "var(--app-canvas, #f7f5f5)",
			overflowY: "auto",
			WebkitOverflowScrolling: "touch",
		}}
		>
			{loading
				? <MobilePageSkeleton />
				: children}
		</div>
	);
}

// ===== 通用信息行显示（key-value） =====
interface MobileInfoRowProps {
	label: string
	value: React.ReactNode
}

export function MobileInfoRow({ label, value }: MobileInfoRowProps) {
	return (
		<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid #f5f5f5" }}>
			<Text type="secondary" style={{ fontSize: 12 }}>{label}</Text>
			<div style={{ maxWidth: "65%", textAlign: "right" }}>{value}</div>
		</div>
	);
}

// ===== 卡片内Section标题 =====
export function SectionTitle({ children }: { children: React.ReactNode }) {
	return (
		<div style={{
			display: "flex",
			alignItems: "center",
			margin: "8px 16px 8px",
		}}
		>
			<div style={{ width: 3, height: 14, background: "var(--app-accent)", borderRadius: 2, marginRight: 8 }} />
			<Text strong style={{ fontSize: 13, color: "var(--app-text)" }}>{children}</Text>
		</div>
	);
}

// ===== 分割线 =====
export function MobileDivider({ label }: { label?: string }) {
	return (
		<div style={{ display: "flex", alignItems: "center", margin: "8px 16px 8px", gap: 8 }}>
			<div style={{ flex: 1, height: 1, background: "#e8e8e8" }} />
			{label && <Text type="secondary" style={{ fontSize: 11, whiteSpace: "nowrap" }}>{label}</Text>}
			<div style={{ flex: 1, height: 1, background: "#e8e8e8" }} />
		</div>
	);
}
