import { DetailsButton, StatusNotice } from "#src/components/status-notice";

export default function StrategyAuditNotice({ pathname }: { pathname: string }) {
	const name = pathname.replace(/\/$/, "").split("/").pop() || "";
	const paused = ["overnight", "trend-momentum", "combined"].includes(name);
	const gated = ["breakthrough", "moving-average", "volume-price", "northbound", "event-driven"].includes(name);
	const board = ["dragon-head", "emotion-relay", "skill-tactics", "adaptive-confluence"].includes(name);
	if (!pathname.startsWith("/short-term-strategy/") || !(paused || gated || board))
		return null;
	if (paused)
		return <StatusNotice showIcon type="warning" style={{ margin: "12px 16px" }} message="暂停新开仓" description="继续观察和管理已有持仓退出。规则恢复前需积累可核验的前向成交样本。" />;
	return (
		<div style={{ margin: "8px 16px" }}>
			<DetailsButton label="开仓规则">
				<p>{gated ? "开仓前先检查上一交易日沪深300是否站上MA20。" : "缺少排队成交证据的涨停候选仅观察。"}</p>
				<p>模拟成交使用信号发布后的有效盘口。推荐价供观察，评分与前向验证状态在战法复盘中查看。</p>
			</DetailsButton>
		</div>
	);
}
