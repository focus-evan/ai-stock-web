import type { UnwindExecution } from "#src/api/strategy";
import { beijingClock, executionMoney, executionTime } from "./execution-presentation";
import "./rotation-readout.css";

const trendKeys = ["short", "medium", "long"];
const marketKeys = ["macro", "index", "sector", "company", "flow"];

function when(value?: string | null) {
	if (!value)
		return "";
	return value.length === 10 ? value : beijingClock(value, true);
}

export default function RotationReadout({ data, currency, live, confirmed, buyback }: {
	data?: UnwindExecution
	currency: string
	live: boolean
	confirmed: boolean
	buyback?: boolean
}) {
	const signal = data?.signal;
	const plan = data?.plan;
	const context = signal?.rotation || plan?.rotation;
	if (!context?.factors?.length)
		return null;
	const buy = context.side === "BUY_BACK";
	const current = live && signal?.phase === "intraday" && context === signal.rotation && !context.archived;
	const blocked = signal?.risk_event || signal?.invalidated || signal?.risk_status === "blocked" || signal?.review_v2?.pending;
	const valid = current && !blocked && (buyback == null || buyback === buy);
	const watch = valid ? context.watch : undefined;
	const activity = signal?.activity;
	const price = signal?.quote?.price || 0;
	const money = (v?: number | null) => executionMoney(v, currency);
	const barrier = buy ? plan?.pause_buy_below : plan?.cancel_sell_above;
	const expired = !current;
	const extra = context.blocks?.filter(b => b.reason && b.reason !== signal?.reason) || [];
	const display = (key: string) => {
		const f = context.factors.find(item => item.key === key);
		if (!f)
			return null;
		const sourceTime = when(f.as_of);
		return (
			<div key={key} className="rotation-factor">
				<dt>{f.label}</dt>
				<dd>
					<b>{f.value}</b>
					<small>{f.detail}</small>
					{sourceTime && !trendKeys.includes(key) && <small>{sourceTime}</small>}
				</dd>
			</div>
		);
	};
	let progress = "";
	if (watch && !confirmed) {
		const distance = buy ? Math.max(watch.book, price) - watch.high : watch.low - Math.min(watch.book, price);
		const outside = buy ? Math.min(watch.book, price) < watch.low : Math.max(watch.book, price) > watch.high;
		progress = outside
			? (buy ? "低于保护线" : "已越过卖区")
			: distance > 0
				? `还需${buy ? "回落" : "上涨"} ${money(distance)}`
				: context.blocks.length ? "已到价，条件未通过" : signal?.candidate ? "已到价，等待第二次确认" : "已到价，暂不操作";
	}
	const stamp = executionTime(context.as_of);
	return (
		<section aria-label="做T判断依据" className="rotation-readout">
			{watch && (
				<div className="rotation-watch">
					<div>
						<b>{buy ? "买回观察区" : "卖出观察区"}</b>
						{" "}
						{money(watch.low)}
						{" – "}
						{money(watch.high)}
						{progress && <strong>{progress}</strong>}
					</div>
					<div>
						{buy ? "卖一" : "买一"}
						{" "}
						{money(watch.book)}
						{barrier != null && ` · ${buy ? "跌破" : "突破"} ${money(barrier)} ${buy ? "暂停买回" : "取消卖出"}`}
					</div>
					{confirmed && watch.net_after_fees != null && (
						<div>
							{buy ? "若按买回上限成交" : `若按卖出下限成交并在 ${money(plan?.buyback_price)} 买回`}
							{`，估算净价差 ${money(watch.net_after_fees)}（已预留费用 ${money(watch.fees)}），未计滑点。`}
						</div>
					)}
				</div>
			)}
			{valid && extra.length > 0 && (
				<details>
					<summary>{`另有 ${extra.length} 项条件未通过`}</summary>
					{extra.map(b => <p key={b.reason}>{b.reason}</p>)}
				</details>
			)}
			<header>
				<b>{expired ? "最近判断留档" : "判断依据"}</b>
				<span>{Number.isFinite(stamp) && when(context.as_of)}</span>
			</header>
			<dl className="rotation-trends">{trendKeys.map(display)}</dl>
			<dl className="rotation-market">{marketKeys.map(display)}</dl>
			<div className="rotation-foot">
				{plan?.basis_date && `均线取 ${plan.basis_date} 及之前的完整日线。`}
				{context.source && `${context.source}资金净占比为当日累计统计，无法识别交易者身份。`}
			</div>
			{Boolean(activity?.observed) && (
				<details>
					<summary>{`当日观察 ${activity?.observed} 次 · 进入卖区 ${activity?.sell_zone || 0} 次 · 进入买回区 ${activity?.buy_zone || 0} 次`}</summary>
					<p>{`其中 ${activity?.confirmed || 0} 次报价通过确认。按不同报价时间统计，连续确认可能属于同一机会。只统计已登记成交的盈亏。`}</p>
					{activity?.last_wait && <p>{`最近一次到价后等待的原因是${activity.last_wait}`}</p>}
				</details>
			)}
		</section>
	);
}
