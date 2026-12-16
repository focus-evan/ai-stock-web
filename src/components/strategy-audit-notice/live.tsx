import type { LiveDecision, LiveDecisions } from "#src/api/strategy-live";
import { fetchLiveDecisions } from "#src/api/strategy-live";
import { useUserStore } from "#src/store/user";
import { useEffect, useRef, useState } from "react";
import { getGuide } from "./guides";
import "./live.css";

interface Pick {
	code: string
	name: string
}
interface Props {
	strategy: string
	stocks?: object[]
	day?: string
	version?: string
	suspended?: boolean
}

interface Snapshot {
	result: LiveDecisions
	started: number
	monotonic: number
}

function positive(n: number | null | undefined): n is number {
	return typeof n === "number" && Number.isFinite(n) && n > 0;
}

function yuan(n: number) {
	return `${n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} 元`;
}

function clockTime(time?: string | null) {
	return time?.slice(11, 19) || "—";
}

function remaining(snapshot: Snapshot, item: LiveDecision) {
	const server = Date.parse(snapshot.result.assessed_at);
	const life = Math.min(15000, Date.parse(item.expires_at) - server, Date.parse(item.quote_at || "") + 30000 - server);
	// Count the complete request time. Moving the device clock back cannot extend a quote.
	return life - Math.max(performance.now() - snapshot.monotonic, Date.now() - snapshot.started);
}

function sellText(levels: NonNullable<LiveDecision["exit"]>, strategy: string) {
	const share = levels.sell_pct === 100 ? "卖出全部" : levels.sell_pct === 70 ? "先卖约七成" : "先卖一半";
	const due = levels.due_date ? `${levels.due_date} 到期` : levels.days ? `买入后第 ${levels.days} 个交易日到期` : "";
	const time = strategy === "overnight" ? "下个交易日 09:35 起尝试卖完。" : due ? `${due}，剩余卖出。` : "到期日待核对。";
	return `涨到 ${yuan(levels.target)} ${share}。跌到 ${yuan(levels.stop)} 止损。${time}`;
}

function action(item: LiveDecision | undefined, snapshot: Snapshot | null, locked: boolean) {
	if (!item || !snapshot)
		return "unknown";
	if (item.status === "paused")
		return "paused";
	if (item.status === "held")
		return "held";
	if (locked)
		return "blocked";
	if (item.status !== "consider")
		return item.status;
	if (!snapshot.result.trading || !snapshot.result.portfolio_id || !item.fresh || !(remaining(snapshot, item) > 0))
		return "unknown";
	if (!positive(item.entry) || item.entry !== item.ask || !Number.isInteger(item.shares) || !(item.shares > 0))
		return "unknown";
	if (!positive(item.amount) || !positive(item.position_pct) || item.position_pct > 100)
		return "unknown";
	if (!item.exit || !positive(item.exit.stop) || !(item.exit.stop < item.entry && item.entry < item.exit.target))
		return "unknown";
	return "consider";
}

const labels = {
	consider: "现在可考虑买入",
	held: "已持有，不加仓",
	wait: "等条件满足再买",
	paused: "暂停买入",
	closed: "当前不买",
	blocked: "现在不买",
	unknown: "暂不买，等核实",
};

function DecisionCard({ stock, item, snapshot, strategy, locked, loading, failed }: {
	stock: Pick
	item?: LiveDecision
	snapshot: Snapshot | null
	strategy: string
	locked: boolean
	loading: boolean
	failed: boolean
}) {
	const state = action(item, snapshot, locked);
	const live = !!(item?.fresh && snapshot?.result.trading && remaining(snapshot, item) > 0);
	const plan = item?.plan;
	const buy = state === "consider" && item?.entry && item.exit ? { ...item, entry: item.entry } : null;
	const holding = state === "held";
	const levels = buy?.exit || (holding ? item?.exit : undefined);
	let why = item?.reason || "最新名单里没有这只股票，等下一次筛选。";
	if (loading && !item)
		why = "正在核对当前报价和组合余额，确认前先不买。";
	else if (failed)
		why = "暂时无法取得最新结果。旧的买入结论已停用，请重新核对。";
	else if (locked && !holding)
		why = getGuide(strategy)?.paused ? "这个战法已暂停买入，名单只供观察。" : "当前页面是旧名单或数据不完整，先刷新战法名单。";
	else if ((item?.fresh && !live) || (item?.status === "consider" && !buy))
		why = "这次报价已过期或条件不全，先等新报价。";
	return (
		<article className="live-decision-card" data-state={state} aria-label={`${stock.name}买卖判断`}>
			<div className="live-stock-heading">
				<div>
					<strong>{stock.name}</strong>
					<small>{stock.code}</small>
				</div>
				<b>{labels[state]}</b>
			</div>
			<div className="live-stock-price">
				{positive(item?.last)
					? `${live ? "现价" : "上次报价"} ${yuan(item.last)} · ${live ? clockTime(item.quote_at) : item.quote_at?.slice(5, 19).replace("T", " ")}`
					: loading && !item ? "正在查行情…" : "缺少有效报价"}
				{live && positive(item?.ask) && <span>{`最低卖价 ${yuan(item.ask)}`}</span>}
			</div>
			<p>{why}</p>
			<dl>
				<dt>怎么买</dt>
				<dd>
					{buy
						? `按 ${yuan(buy.entry)} 限价，涨过就等`
						: holding ? `已持有 ${item?.held_shares} 股` : "现在不下单"}
				</dd>
				<dt>买多少</dt>
				<dd className="live-size">
					{buy ? `${buy.shares} 股，约 ${yuan(buy.amount)}（${buy.position_pct}%）` : "新增 0 股（0%）"}
				</dd>
				<dt>怎么卖</dt>
				<dd>{levels ? sellText(levels, strategy) : holding ? "请核对买入时的持仓记录" : "未新增持仓，暂不设卖点"}</dd>
			</dl>
			{buy && levels && (
				<div className="live-original">
					{`按这个价格，目标价高出 ${yuan(levels.target - buy.entry)}，止损价低 ${yuan(buy.entry - levels.stop)}（每股，未扣费用）。实际成交价可能不同。`}
				</div>
			)}
			{!holding && !buy && plan && !locked && (
				<div className="live-original">
					{ `筛选时计划买价 ${yuan(plan.low)} 至 ${yuan(plan.high)}，目标 ${yuan(plan.target)}，止损 ${yuan(plan.stop)}。只作对照，买入前须重新确认。` }
				</div>
			)}
		</article>
	);
}

export function LiveList({ strategy, picks, day, suspended }: {
	strategy: string
	picks: Pick[]
	day?: string
	suspended?: boolean
}) {
	const container = useRef<HTMLElement>(null);
	const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
	const [portfolio, setPortfolio] = useState<number>();
	const [attempt, setAttempt] = useState(0);
	const [failed, setFailed] = useState(false);
	const [loading, setLoading] = useState(true);
	const [expanded, setExpanded] = useState(false);
	const [clock, tick] = useState(0);
	const codes = picks.map(stock => stock.code).join(",");
	useEffect(() => {
		let running = true;
		let visible = true;
		let controller: AbortController | undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const active = () => running && visible && !document.hidden;
		const load = async () => {
			if (!active() || controller)
				return;
			controller = new AbortController();
			const { signal } = controller;
			const started = Date.now();
			const monotonic = performance.now();
			let interval = 10000;
			setLoading(true);
			try {
				const result = await fetchLiveDecisions(strategy, codes, portfolio, signal);
				if (!active() || signal.aborted)
					return;
				setSnapshot({ result, started, monotonic });
				setFailed(false);
				if (!result.trading)
					interval = 60000;
			}
			catch {
				if (active() && !signal.aborted) {
					setSnapshot(null);
					setFailed(true);
				}
			}
			finally {
				if (active() && !signal.aborted) {
					controller = undefined;
					setLoading(false);
					timer = setTimeout(load, Math.max(2000, interval - (performance.now() - monotonic)));
				}
			}
		};
		const update = () => {
			clearTimeout(timer);
			if (active()) {
				void load();
			}
			else {
				controller?.abort();
				controller = undefined;
				setSnapshot(null);
			}
		};
		const observer = typeof IntersectionObserver !== "undefined"
			? new IntersectionObserver(([entry]) => {
				visible = !!entry?.isIntersecting;
				update();
			}, { rootMargin: "400px" })
			: undefined;
		if (observer && container.current)
			observer.observe(container.current);
		else
			void load();
		document.addEventListener("visibilitychange", update);
		return () => {
			running = false;
			controller?.abort();
			clearTimeout(timer);
			observer?.disconnect();
			document.removeEventListener("visibilitychange", update);
		};
	}, [strategy, codes, portfolio, attempt]);

	useEffect(() => {
		if (!snapshot?.result.trading)
			return;
		const delays = snapshot.result.items.filter(item => item.fresh || item.status === "consider").map(item => remaining(snapshot, item));
		const next = Math.min(...delays.filter(delay => delay > 0));
		if (!Number.isFinite(next))
			return;
		const timer = setTimeout(() => tick(n => n + 1), Math.ceil(next) + 1);
		return () => clearTimeout(timer);
	}, [snapshot, clock]);

	const data = snapshot?.result;
	const latest = new Map(data?.items.map(item => [item.code, item]));
	const checkedDay = data?.assessed_at.slice(0, 10);
	const locked = !!(suspended || getGuide(strategy)?.paused || (day && checkedDay && day.slice(0, 10) !== checkedDay));
	const ordered = picks.map(stock => ({ stock, item: latest.get(stock.code) }));
	const priority = (item?: LiveDecision) => {
		const label = action(item, snapshot, locked);
		return label === "consider" ? 0 : label === "held" ? 1 : 2;
	};
	ordered.sort((a, b) => priority(a.item) - priority(b.item));
	const count = ordered.filter(({ item }) => priority(item) === 0).length;
	return (
		<section className="live-decisions" ref={container} aria-label="逐只股票的实时买卖判断">
			<div className="live-toolbar">
				<div>
					<h2>现在能买吗？</h2>
					<span role="status">
						{failed ? "本次核对失败" : data ? `${clockTime(data.assessed_at)} 核对 · ${count} 只可考虑买入` : "核对行情中"}
					</span>
				</div>
				<div>
					{data && data.portfolios.length > 1 && (
						<select
							aria-label="选择模拟组合"
							value={data.portfolio_id ?? ""}
							onChange={(event) => {
								setSnapshot(null);
								setFailed(false);
								setLoading(true);
								setPortfolio(Number(event.target.value));
							}}
						>
							{data.portfolios.map(p => <option key={p.id} value={p.id}>{`${p.name} · ${p.id}`}</option>)}
						</select>
					)}
					<button type="button" disabled={loading} onClick={() => setAttempt(n => n + 1)}>
						{loading ? "核对中…" : "重新核对"}
					</button>
				</div>
			</div>
			<div className="live-context">
				{data?.portfolios.length === 1 && `${data.portfolios[0].name} · `}
				仓位按模拟组合总资产计算。盘中约每 10 秒核对，报价超过 30 秒失效。今天买的最早下个交易日卖，本页只做测算，不下单。
			</div>
			<div className="live-grid">
				{ordered.slice(0, expanded ? undefined : Math.max(6, count)).map(({ stock, item }) => (
					<DecisionCard key={stock.code} stock={stock} item={item} snapshot={snapshot} strategy={strategy} locked={locked} loading={loading} failed={failed} />
				))}
			</div>
			{ordered.length > Math.max(6, count) && (
				<button type="button" className="live-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
					{expanded ? "收起" : `查看全部 ${ordered.length} 只股票`}
				</button>
			)}
		</section>
	);
}

export function LiveBoard({ strategy, stocks, day, version, suspended }: Props) {
	const user = useUserStore(s => s.id);
	if (!user || !stocks?.length || !getGuide(strategy))
		return null;
	const picks = new Map<string, Pick>();
	for (const source of stocks) {
		const stock = source as Record<string, unknown>;
		const code = String(stock.code || stock.stock_code || stock.symbol || "").trim();
		if (/^\d{6}$/.test(code) && !picks.has(code))
			picks.set(code, { code, name: String(stock.name || stock.stock_name || code) });
	}
	if (!picks.size)
		return null;
	const items = [...picks.values()];
	return (
		<LiveList
			key={[user, strategy, day, version, ...picks.keys()].join("-")}
			strategy={strategy}
			picks={items}
			day={day}
			suspended={suspended}
		/>
	);
}
