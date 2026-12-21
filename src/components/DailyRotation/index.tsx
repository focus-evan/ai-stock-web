import type { UnwindPlanExt } from "#src/api/strategy/unwind-extra";
import type { Row } from "./plan";
import { fetchUnwindPlans } from "#src/api/strategy";
import RotationReadout from "#src/components/UnwindTrackingPanel/RotationReadout";
import { beijingTime, timestamp } from "#src/components/UnwindTrackingPanel/strategy-time";
import { useUserStore } from "#src/store/user";
import { ReloadOutlined, RightOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Skeleton } from "antd";
import { useEffect, useRef, useState } from "react";
import Method from "./Method";
import { plainLimits, plainPlan } from "./plain";
import { cash, classify, positive, rank, roundTrip, session, tierTitles, titles } from "./plan";
import "./desk.css";

function MiniTrend({ row }: { row: Row }) {
	const bars = row.a?.technical?.bars?.filter(b => positive(b.close)).slice(-20) || [];
	if (bars.length < 2)
		return null;
	const values = bars.map(b => b.close);
	const low = Math.min(...values);
	const high = Math.max(...values);
	const top = high - low;
	const pts = values.map((v, i) => [i * 300 / (bars.length - 1), top ? 60 - (v - low) * 52 / top : 34]);
	const change = (values[values.length - 1] / values[0] - 1) * 100;
	return (
		<div className="td-trend">
			<div>
				<span>
					近
					{values.length}
					{" "}
					个收盘价
				</span>
				<b>
					{change > 0 ? "+" : ""}
					{cash(change)}
					%
				</b>
			</div>
			<svg viewBox="0 0 300 68" role="img" aria-label={`区间最低 ${cash(low)}，最高 ${cash(high)}`}>
				<polygon fill="currentColor" opacity=".09" points={`0,68 ${pts.join(" ")} 300,68`} />
				<polyline fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" points={pts.join(" ")} />
			</svg>
			<div>
				<span>{bars[0].date}</span>
				<span>{bars[bars.length - 1].date}</span>
			</div>
		</div>
	);
}

function Numbers({ facts }: { facts: Array<[string, string]> }) {
	return (
		<dl className="td-facts">
			{facts.map(([label, value]) => (
				<div key={label}>
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
	);
}

function Calculator({ row }: { row: Row }) {
	const { item, a, open, lot, hk } = row;
	const [sell, sellSet] = useState("");
	const [buy, buySet] = useState("");
	const [qty, qtySet] = useState(String(lot || ""));
	const [fees, feesSet] = useState("");
	const [slip, slipSet] = useState("5");
	const shares = Number(qty);
	const unit = hk ? "港元" : "元";
	const max = open ? item.open_sold_shares : row.full ? row.free : Math.max(0, Math.min(item.current_shares - Math.max(lot, a?.core_floor_shares || 0), a?.max_open_shares ?? 0));
	const validQty = lot > 0 && shares >= lot && shares <= max && Number.isSafeInteger(shares) && ((row.star && row.full) || shares % lot === 0);
	const result = validQty && fees.trim() && slip.trim()
		? roundTrip(Number(sell), Number(buy), shares, item.baseline_shares, Number(fees), Number(slip))
		: null;
	function field(label: string, value: string, set: (s: string) => void, hint: string) {
		return (
			<label>
				{label}
				<input type="number" inputMode="decimal" min="0" step="any" value={value} placeholder={hint} onChange={e => set(e.target.value)} />
			</label>
		);
	}
	return (
		<details className="td-fold">
			<summary>
				价差试算 ·
				{item.stock_name}
			</summary>
			<p>
				按相同股数完成一次卖出和买回。使用真实成交价时，滑点填 0。
				{hk ? "港股请填入双边税费、佣金与其他费用。" : "费用请计入两笔佣金、卖出印花税、过户费等。"}
			</p>
			{!lot || max < lot
				? <p>当前没有可用于试算的整手额度。</p>
				: (
					<>
						<div className="td-fields">
							{field(`卖出价（${unit}）`, sell, sellSet, "填入卖价")}
							{field(`接回价（${unit}）`, buy, buySet, "填入买价")}
							{field(row.star && row.full ? "股数 · 至少 200 股" : "股数 · 仅整手试算", qty, qtySet, String(lot))}
							{field(`两边总费用（${unit}）`, fees, feesSet, "按券商费率估算")}
							{field("单边滑点（万分之几）", slip, slipSet, "如 5")}
						</div>
						{!validQty && (
							<p role="alert">
								{row.full && row.star ? "科创板每次至少 200 股，最多" : `按 ${lot} 股的整数倍试算，最多`}
								{max}
								{" "}
								股。请另核对券商可卖数。
							</p>
						)}
						{result && (
							<div aria-live="polite">
								<Numbers facts={[[`毛差价（${unit}）`, cash(result.gross)], ["费用与滑点", cash(result.friction)], ["预计净额", cash(result.net)], ["摊至每股", cash(result.reduction, 4)]]} />
								<p>
									{result.net > 0 ? "按输入值有净价差。" : "差价未覆盖全部摩擦成本。"}
									{result.even > 0 && ` 买回价低于 ${cash(result.even, 4)} ${unit}才有正净额。`}
									{" "}
									以基准
									{item.baseline_shares}
									{" "}
									股摊算，未回补不算降本。
								</p>
							</div>
						)}
					</>
				)}
		</details>
	);
}

export function Detail({ row, onLedger }: { row: Row, onLedger: () => void }) {
	const { item, a, lot, open, hk, quote, current, confirmed } = row;
	const tech = a?.technical;
	const sold = item.open_sold_shares;
	const info = item.recovery;
	const maximum = Math.max(0, Math.min(a?.max_open_shares || 0, item.current_shares - Math.max(lot, a?.core_floor_shares || 0)));
	const review = item.latest_analysis;
	const gate = a?.rotation_gate;
	const bt = a?.backtest || review?.backtest;
	const rotation = item.execution?.signal.rotation || item.execution?.plan?.rotation;
	const ticket = row.ticket || row.preview;
	const currency = hk ? "港元" : "人民币";
	const date = tech?.as_of?.slice(0, 10) || "待更新";
	const ready = Boolean(confirmed);
	const message = plainPlan(row);
	const saved = item.cumulative_cost_reduction;
	return (
		<section className="td-panel td-detail" aria-label="持仓计划详情">
			<div className="td-line">
				<h2>
					{item.stock_name}
					{" "}
					<small>{item.stock_code}</small>
				</h2>
				<span className={`td-tag td-${row.tier}`}>{tierTitles[row.tier]}</span>
			</div>
			<p className="td-caption">
				{currency}
				{" · "}
				{quote ? `最新报价 ${beijingTime(quote.at).slice(11)}` : `参考收盘价来自 ${date}`}
			</p>
			<div className={`td-verdict${ready ? " td-lit" : ""}`} aria-live="polite">
				{confirmed
					? (
						<strong>
							{open ? "买回" : "卖出"}
							{" "}
							{confirmed.shares}
							{" "}
							股 · 限价
							{open ? "不高于" : "不低于"}
							{" "}
							{hk ? "HK$" : "¥"}
							{cash(confirmed.price, hk ? 3 : 2)}
							{" "}
							<span className="td-expiry">
								{beijingTime(new Date(confirmed.until)).slice(11)}
								{" "}
								失效
							</span>
						</strong>
					)
					: <strong>{message.headline}</strong>}
				{ticket && (
					<div className="td-terms">
						{row.preview && <b>{`开盘前仅供参考 · 最多 ${ticket.shares} 股 · ${beijingTime(new Date(ticket.until)).slice(11)} 到期`}</b>}
						<Numbers facts={[
							[ticket.sell ? "卖出区间" : "已卖出 · 每股实际收到", ticket.sell || (hk ? "HK$" : "¥") + cash(item.open_sell_amount / sold, 3)],
							[open ? "可以买回的价格" : "预计买回价 · 卖出后再算", ticket.buy],
						]}
						/>
						<p className="td-cancel">
							<b>什么时候停止（失效条件）</b>
							{plainLimits(row)}
						</p>
					</div>
				)}
				{open && <p className="td-open-count">{`上次卖出的股票中，还有 ${sold} 股没买回。`}</p>}
				<dl className="td-explain">
					<div>
						<dt>为什么</dt>
						<dd>{message.why}</dd>
					</div>
					<div>
						<dt>{ready ? "下单前" : "接下来"}</dt>
						<dd>{message.next}</dd>
					</div>
				</dl>
				{message.facts.length > 0 && <p className="td-extra">{message.facts.join("")}</p>}
			</div>
			<Numbers facts={[
				[quote ? "最新股价" : "参考收盘价", cash(quote?.price ?? tech?.current_price, hk ? 3 : 2)],
				["你持有的股数", `${item.current_shares} 股`],
				["每股成本", cash(item.effective_cost, 3)],
				[saved < 0 ? "做 T 累计多花的钱" : "做 T 累计省下的钱", Number.isFinite(saved) ? cash(Math.abs(saved)) : "—"],
			]}
			/>
			<details className="td-fold td-expert">
				<summary>查看详细数据和判断依据</summary>
				<div className="td-source">
					<div>{row.reason}</div>
					<div>{row.next}</div>
					{row.notes.map(note => <div key={note}>{note}</div>)}
				</div>
				<RotationReadout data={item.execution} currency={hk ? "HK$" : "¥"} live={ready || row.showObservation} confirmed={ready} buyback={open} />
				{open && (
					<div className="td-order">
						已卖待接
						{sold}
						{" "}
						股 · 净回款
						{cash(item.open_sell_amount)}
						{" "}
						· 资金池
						{cash(item.cash_pool)}
						{" "}
						{currency}
						。
						{positive(item.open_sell_amount) && ` 每股净收 ${cash(item.open_sell_amount / sold, 3)}。`}
						{" "}
						先核对成交，禁止重复卖出。
					</div>
				)}
				{open && positive(quote?.price) && positive(item.open_sell_amount) && (
					<p>
						按报价与原仓不动相比，未接部分暂差
						{cash(item.open_sell_amount - sold * quote.price)}
						{" "}
						{currency}
						，尚未扣未来买入费用。
					</p>
				)}
				{quote && (
					<p className="td-caption">
						报价
						{beijingTime(quote.at).slice(11)}
						{" "}
						· 买一
						{cash(item.execution?.signal?.quote?.bid, 3)}
						{" "}
						· 卖一
						{cash(item.execution?.signal?.quote?.ask, 3)}
					</p>
				)}
				<div className="td-basis">
					<div>
						<h3>{open ? "回补约束" : "底仓约束"}</h3>
						<p>
							{lot ? `每手按 ${lot} 股试算。` : "交易单位待核。"}
							{open ? "先核回补资金是否覆盖买价和费用。" : row.full ? row.sizeNote : positive(a?.core_floor_shares) ? `预案保留 ${a.core_floor_shares} 股，滚动上限 ${maximum} 股。` : "底仓额度尚未核准。"}
							{!hk && " 当天新买的 A 股不能当日卖出。"}
						</p>
						<h3>日线快照</h3>
						<p>
							{a?.diagnosis?.label || "尚未生成"}
							{" "}
							·
							{" "}
							{a?.fundamentals?.verdict_label || "基本面待核"}
							{!open && !ready && gate && !gate.allowed && !rotation ? ` · ${gate.reason}` : ""}
						</p>
						{positive(tech?.ma16) && (
							<p>
								基准日 16 日均线
								{cash(tech.ma16)}
								{" "}
								· 近 10 日低点
								{cash(tech.support_10d)}
								，高点
								{cash(tech.resistance_10d)}
								。
							</p>
						)}
					</div>
					<MiniTrend row={row} />
				</div>
				{!current && review && (
					<p className="td-note">
						最近分析
						{review.generated_at?.slice(0, 16).replace("T", " ")}
						{" "}
						· 仅用于复盘，不沿用旧挂单价。
					</p>
				)}
			</details>
			<details className="td-fold">
				<summary>查看交易记录和过去的模拟结果</summary>
				<Numbers facts={[["累计总损益", info?.available ? cash(info.total_pnl) : "待核"], ["摊回成本所需价格", info?.available ? cash(info.remaining_breakeven_price, 3) : "待核"], ["历史模拟完整轮数", String(bt?.cycles ?? "—")], ["模拟相对持有增益", cash(bt?.incremental_equity)]]} />
				<p>
					总损益以最近一次分析价及登记流水计算。单纯减仓与待回补的卖款不计入做 T 降本。
					{bt?.cycles ? "模拟结果不代表真实收益。" : "尚无完整轮次可证明有效。"}
				</p>
				{item.trades?.slice(0, 4).map(t => (
					<div key={t.id} className="td-trade">
						{t.trade_date}
						{" "}
						·
						{" "}
						{({ sell: "滚动卖", buy: "接回", reduce: "减仓", add: "补仓" })[t.side]}
						{" "}
						{t.shares}
						{" "}
						股 ×
						{" "}
						{cash(t.price, 3)}
						{" "}
						· 费用
						{" "}
						{cash(t.fees)}
					</div>
				))}
			</details>
			<Calculator key={item.watchlist_id} row={row} />
			<Button block onClick={onLedger}>查看持仓，登记实际买卖</Button>
		</section>
	);
}

function Desk({ onLedger }: { onLedger: () => void }) {
	const [items, setItems] = useState<UnwindPlanExt[] | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [selected, setSelected] = useState<number>();
	const [group, setGroup] = useState("全部");
	const [tick, setTick] = useState(0);
	const [clock, setClock] = useState(() => Date.now());
	const [read, setRead] = useState("");
	const offset = useRef(0);
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let alive = true;
		let busy = false;
		let generation = 0;
		async function load() {
			if (busy || document.hidden)
				return;
			busy = true;
			const request = ++generation;
			setLoading(true);
			try {
				const result = await fetchUnwindPlans(1, { ignoreLoading: true });
				if (!alive || request !== generation)
					return;
				if (result.status !== "success" || !Array.isArray(result.data?.items))
					throw new Error("持仓数据不完整");
				const all = result.data.items as UnwindPlanExt[];
				const server = timestamp(all[0]?.execution?.server_time)?.getTime();
				offset.current = server ? server - Date.now() : 0;
				const at = Date.now() + offset.current;
				setClock(at);
				setRead(beijingTime(new Date(at)));
				setItems(all);
				setError(false);
			}
			catch {
				if (alive && request === generation) {
					setItems(null);
					setError(true);
				}
			}
			finally {
				if (alive && request === generation) {
					setLoading(false);
					busy = false;
				}
			}
		}
		const resume = () => {
			if (document.hidden) {
				generation++;
				busy = false;
				setItems(null);
			}
			else {
				void load();
			}
		};
		void load();
		const timer = window.setInterval(() => setClock(Date.now() + offset.current), 1000);
		const poll = window.setInterval(() => void load(), 60000);
		document.addEventListener("visibilitychange", resume);
		return () => {
			alive = false;
			clearInterval(timer);
			clearInterval(poll);
			document.removeEventListener("visibilitychange", resume);
		};
	}, [tick]);
	const now = new Date(clock);
	const value = (r: Row) => (r.a?.technical?.current_price || 0) * r.item.current_shares;
	const rows = (items || []).map(p => classify(p, now)).sort((a, b) => rank(a) - rank(b) || Number(a.hk) - Number(b.hk) || value(b) - value(a) || a.item.stock_code.localeCompare(b.item.stock_code));
	const ready = rows.filter(r => r.confirmed);
	const pending = rows.filter(r => r.open);
	const filter = (r: Row, k: string) => k === "全部" || k === tierTitles[r.tier] || (k === "待接回" && r.open) || (k === "港股" && r.hk) || (k === "A股" && !r.hk);
	const list = rows.filter(r => filter(r, group));
	const focus = list.find(r => r.item.watchlist_id === selected) || list[0];
	const settled = (hk: boolean) => {
		const part = rows.filter(r => r.hk === hk);
		return part.length && part.every(r => Number.isFinite(r.item.cumulative_cost_reduction)) ? cash(part.reduce((s, r) => s + r.item.cumulative_cost_reduction, 0)) : "—";
	};
	const weekEnd = session(now, false) === "周末";
	return (
		<div className="t-desk">
			<header className="td-hero">
				<div className="td-line">
					<div>
						<span className="td-day">
							{beijingTime(now).slice(0, 10)}
							{" "}
							· 北京时间 ·
							{" "}
							{weekEnd ? "周末" : `A 股${session(now, false)} / 港股${session(now, true)}`}
						</span>
						<h1>每日做T计划</h1>
					</div>
					<Button loading={loading} icon={<ReloadOutlined />} onClick={() => setTick(t => t + 1)}>刷新</Button>
				</div>
				{items && (
					<>
						<div className="td-callout">{ready.length ? `买回 ${ready.filter(r => r.open).length} 只 · 卖出 ${ready.filter(r => !r.open).length} 只` : pending.length ? "已有卖出待接回，暂不操作" : weekEnd ? "周末休市，先复盘" : "暂无可执行的做 T 信号"}</div>
						<div className="td-line td-meta">
							<span>
								持仓
								{rows.length}
								{" "}
								只 · 待接
								{pending.length}
								{" "}
								只 ·
								{rows.filter(r => r.current).length}
								{" "}
								份有效预案
								{rows.some(r => r.hours === "盘中") && ` · ${rows.filter(r => r.quote).length} 只有效报价`}
							</span>
							<span>
								读取于
								{read.slice(11)}
								{" "}
								· 每分钟刷新
							</span>
						</div>
						<div className="td-stats">
							<div>
								<span>A 股降本 · 元</span>
								<b>{settled(false)}</b>
							</div>
							<div>
								<span>港股降本 · 港元</span>
								<b>{settled(true)}</b>
							</div>
						</div>
					</>
				)}
			</header>
			{error
				? <Alert type="error" showIcon message="无法读取持仓，暂停建议。请检查登录状态后刷新。" />
				: !items
					? <Skeleton active />
					: !rows.length
						? <Empty description="还没有登记持仓"><Button onClick={onLedger}>打开持仓账本</Button></Empty>
						: (
							<>
								<div className="td-notice">优先处理已卖待接。只动可卖旧仓，回补只用本轮净回款。建议须在券商核对股数、盘口和费用，全卖后可能买不回相同股数。本页不会下单。</div>
								{rows.some(r => r.contextGap) && (
									<p className="td-note td-gap">
										{rows.filter(r => r.contextGap).length}
										{" "}
										只持仓的大盘、行业或个股资金数据不完整，相关建议暂停。
									</p>
								)}
								<div className="td-tiers" role="group" aria-label="按做T结论筛选">
									{Object.entries(tierTitles).map(([tier, label]) => (
										<button
											key={tier}
											type="button"
											className={`td-${tier}`}
											aria-pressed={group === label}
											onClick={() => {
												setGroup(group === label ? "全部" : label);
												setSelected(undefined);
											}}
										>
											{label}
											<b>{rows.filter(r => r.tier === tier).length}</b>
										</button>
									))}
								</div>
								<label className="td-picker">
									查看持仓
									<select
										value={focus?.item.watchlist_id ?? ""}
										onChange={(event) => {
											setSelected(Number(event.target.value));
											setGroup("全部");
										}}
									>
										{!focus && <option value="">选择股票</option>}
										{rows.map(r => (
											<option key={r.item.watchlist_id} value={r.item.watchlist_id}>
												{r.item.stock_name}
												{" "}
												·
												{" "}
												{r.item.current_shares}
												{" "}
												股 ·
												{" "}
												{tierTitles[r.tier]}
											</option>
										))}
									</select>
								</label>
								{ready.filter(r => filter(r, group)).map(r => (
									<button
										type="button"
										className="td-prompt"
										key={r.item.id}
										onClick={() => {
											setGroup("全部");
											setSelected(r.item.watchlist_id);
											box.current?.scrollIntoView?.({ block: "start" });
										}}
									>
										{r.item.stock_name}
										{" "}
										·
										{" "}
										{titles[r.stage]}
										{" "}
										·
										{" "}
										{r.confirmed?.shares}
										{" "}
										股，查看条件
										{" "}
										<RightOutlined />
									</button>
								))}
								<div className="td-board">
									<section className="td-panel td-list">
										<div className="td-line">
											<h2>我的持仓</h2>
											<Button size="small" type="link" onClick={onLedger}>成交账本</Button>
										</div>
										<div className="td-filters">
											{["全部", "A股", "港股", "待接回"].map(k => (
												<button
													type="button"
													key={k}
													aria-pressed={k === group}
													onClick={() => {
														setGroup(k);
														setSelected(undefined);
													}}
												>
													{k}
												</button>
											))}
										</div>
										{list.length === 0 && <p>此分类暂无持仓。</p>}
										{list.map(r => (
											<button
												type="button"
												className="td-item"
												key={r.item.watchlist_id}
												aria-pressed={focus === r}
												onClick={() => {
													setSelected(r.item.watchlist_id);
													if (window.innerWidth <= 820)
														box.current?.scrollIntoView?.({ block: "start" });
												}}
											>
												<span>
													<b>{r.item.stock_name}</b>
													<small>
														{r.item.stock_code}
														{" "}
														·
														{" "}
														{r.item.current_shares}
														{" "}
														股
													</small>
												</span>
												<span className={`td-tag td-${r.tier}`}>{tierTitles[r.tier]}</span>
												<RightOutlined />
												<small className="td-row-reason">
													{r.open && `待接 ${r.item.open_sold_shares} 股 · `}
													{r.ticket ? `${(r.open ? "回补 " : "卖出 ") + r.ticket.shares} 股 · ${r.ticket.sell || r.ticket.buy}` : r.reason}
												</small>
											</button>
										))}
									</section>
									<div className="td-focus" ref={box}>
										{focus ? <Detail key={focus.item.watchlist_id} row={focus} onLedger={onLedger} /> : <Empty description="请选择其他分类" />}
									</div>
								</div>
							</>
						)}
			<Method spread={rows.some(row => row.spread)} />
		</div>
	);
}

export default function DailyRotation({ onLedger }: { onLedger: () => void }) {
	const user = useUserStore(s => s.id);
	return <Desk key={String(user)} onLedger={onLedger} />;
}
