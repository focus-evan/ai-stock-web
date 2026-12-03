import type { FollowPriceTrial } from "#src/api/strategy";
import { Card, Space, Typography } from "antd";

export default function FollowPriceTrialPanel({ trial }: { trial: FollowPriceTrial }) {
	const paired = trial.evaluated > 0 && trial.baseline_pct != null && trial.capped_pct != null && trial.delta_pp != null;
	return (
		<Card size="small" title="隔日开盘 3% 追价上限 · 日线对照">
			<Space direction="vertical">
				<Typography.Text>{`自 ${trial.start_date} 起，比较同一批信号。次日开盘价高于信号发布时参考价 3% 时，上限方案保留现金。结果按交易日等权计算，单独记录于模拟账户收益之外。`}</Typography.Text>
				<Typography.Text>{`独立股票日 ${trial.signals} 个 · 已完成配对 ${trial.evaluated} 个 · 覆盖 ${trial.days} 天 · 上限过滤基线成交 ${trial.skipped} 个`}</Typography.Text>
				{paired
					? <Typography.Text strong>{`基线收益 ${trial.baseline_pct!.toFixed(2)}% · 上限方案 ${trial.capped_pct!.toFixed(2)}% · 差额 ${trial.delta_pp! > 0 ? "+" : ""}${trial.delta_pp!.toFixed(2)} 个百分点`}</Typography.Text>
					: <Typography.Text type="secondary">等待可结算的配对样本</Typography.Text>}
			</Space>
		</Card>
	);
}
