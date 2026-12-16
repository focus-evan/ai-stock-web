import { Modal } from "antd";
import { useState } from "react";
import { getGuide, observationOnly, strategyFromPath } from "./guides";
import "./style.css";

interface GuideProps {
	strategy: string
	stock?: object
	observeOnly?: boolean
}

function price(value: unknown) {
	if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()))
		value = Number(value);
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

const yuan = (n: number) => `${n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} 元`;

function stockFact(key: string, row: Record<string, unknown>) {
	const high = price(row.breakthrough_price);
	const ma = price(row.ma20);
	const volume = price(row.vol_ratio_5);
	if (key === "breakthrough" && high)
		return `这次要看股价回落时，能不能守住原来的突破价 ${yuan(high)}。`;
	if (key === "moving_average" && ma)
		return `这只股近 20 个交易日的平均价为 ${yuan(ma)}。可以对照它看股价回落后有没有站稳。`;
	if (key === "volume_price" && volume)
		return `这次的成交量是近 5 个交易日平均水平的 ${volume.toFixed(2)} 倍。还要看回落后股价能否回升。`;
	if (key === "combined" && price(row.overlap_count))
		return `这次有 ${row.overlap_count} 个战法选中了它。多个战法可能用了相同的依据。`;
	const theme = row.theme_name || row.theme || row.industry;
	if (typeof theme === "string" && theme && theme !== "-" && theme !== "未知")
		return `这次关注的是“${theme}”。可以对照同类股票，看它们有没有一起走强。`;
	return "";
}

function StockPlan({ strategy, stock, observeOnly }: GuideProps & { stock: object }) {
	const row = stock as Record<string, unknown>;
	const blocked = observeOnly || getGuide(strategy)?.paused || observationOnly(row);
	const plan = (row.entry_plan && typeof row.entry_plan === "object" ? row.entry_plan : row) as Record<string, unknown>;
	const low = price(plan.entry_zone_low ?? plan.entry_min);
	const high = price(plan.entry_zone_high ?? plan.entry_max);
	const cap = plan.avoid_chase_above ?? row.avoid_chase_above;
	const ceiling = price(cap);
	const limit = high && ceiling ? Math.min(high, ceiling) : high;
	const stop = price(plan.stop_loss_price);
	const target = price(plan.target_price);
	const valid = (cap == null || ceiling) && low && limit && low <= limit && stop && stop < low && target && target > limit;
	const fact = stockFact(strategy, row);
	return (
		<div className="strategy-stock-plan">
			<strong>{blocked ? "这次只观察，不买入" : "这是筛选时的记录，当前判断看“现在能买吗”"}</strong>
			{fact && <p>{fact}</p>}
			{!blocked && (valid
				? (
					<p>
						筛选时的计划价在
						{" "}
						{yuan(low)}
						{" "}
						到
						{" "}
						{yuan(limit)}
						{" "}
						之间，超过上限就不追。跌到
						{" "}
						{yuan(stop)}
						{" "}
						止损，涨到
						{" "}
						{yuan(target)}
						{" "}
						按下方规则卖出。
					</p>
				)
				: <p>暂时没有可核对的完整买卖价格。先等买入范围、止损价和目标价都确认。</p>)}
			<p>这里显示的是筛选时的记录。已经买入的股票，请在模拟持仓里看买入时定下的卖出计划。</p>
		</div>
	);
}

export function StrategyGuide({ strategy, stock, observeOnly }: GuideProps) {
	const guide = getGuide(strategy);
	if (!guide)
		return null;
	return (
		<section className="strategy-guide" aria-label={`${guide.name}买卖条件`}>
			<header>
				<strong>{guide.name}</strong>
				<span className={guide.paused ? "is-paused" : ""}>{guide.paused ? "暂停买入" : "模拟买卖规则"}</span>
				{guide.window && (
					<small>
						交易日检查时间
						{" "}
						{guide.window}
					</small>
				)}
			</header>
			{stock && <StockPlan strategy={strategy} stock={stock} observeOnly={observeOnly} />}
			<div className="strategy-guide-steps">
				<div>
					<h3>{guide.paused ? "现在能买吗？" : "什么时候可以买？"}</h3>
					<p>{guide.buy}</p>
				</div>
				<div>
					<h3>{guide.paused ? "为什么还要看？" : "为什么考虑买？"}</h3>
					<p>{guide.why}</p>
				</div>
				<div>
					<h3>什么时候应该卖？</h3>
					<p>{guide.sell}</p>
				</div>
			</div>
			<footer>
				{guide.marketCheck && <p>买前先看大盘。沪深300指数上个交易日的收盘点位要高于近 20 个交易日的平均值，否则先等。</p>}
				{!guide.paused && "上榜只供观察，还要等系统确认。"}
				今天买的股票最早下个交易日才能卖。达到计划价也可能无法成交。
				<details>
					<summary>怎么看止损价、目标价和成交记录？</summary>
					<p>止损价是为控制亏损准备卖出的价格。目标价是计划兑现收益的价格。具体价格和期限以买入时的持仓计划为准。</p>
					{guide.paused && <p>暂停期间只观察新名单、管理已有持仓。恢复买入前还要用后续的模拟成交记录验证效果。</p>}
					<p>系统要用信号发出后的买卖报价和数量核对成交。涨停时没人卖，或跌停时没人买，都可能无法成交。最终结果看模拟交易记录。</p>
				</details>
			</footer>
		</section>
	);
}

export function GuideButton(props: GuideProps) {
	const [open, setOpen] = useState(false);
	const guide = getGuide(props.strategy);
	if (!guide)
		return null;
	const stock = props.stock as Record<string, unknown> | undefined;
	const title = stock ? [stock.name || stock.stock_name, stock.code || stock.stock_code].filter(Boolean).join(" ") : guide.name;
	return (
		<>
			<button
				type="button"
				className="strategy-guide-button"
				aria-label={`看买卖条件 ${title}`}
				aria-haspopup="dialog"
				onClick={(event) => {
					event.stopPropagation();
					setOpen(true);
				}}
			>
				看买卖条件
			</button>
			{open && (
				<Modal title={title} open onCancel={() => setOpen(false)} width={860} footer={null}>
					<StrategyGuide {...props} />
				</Modal>
			)}
		</>
	);
}

export default function StrategyAuditNotice({ pathname }: { pathname: string }) {
	const strategy = strategyFromPath(pathname);
	const guide = getGuide(strategy);
	if (!guide)
		return null;
	return (
		<div className="strategy-guide-page">
			<details className="strategy-rules" key={strategy}>
				<summary>
					{guide.name}
					{guide.paused ? " · 暂停买入，查看已有持仓怎么卖" : " · 查看选股依据和买卖规则"}
				</summary>
				<StrategyGuide strategy={strategy} />
			</details>
		</div>
	);
}
