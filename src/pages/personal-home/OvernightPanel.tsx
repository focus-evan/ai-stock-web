import type { Checked } from "./model";
import type { Feeds, News } from "./overnight";
import { beijingTime } from "#src/components/UnwindTrackingPanel/strategy-time";
import { useUserStore } from "#src/store/user";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { overnight, positions } from "./overnight";
import { loadOvernight } from "./overnight-load";
import { reviewOvernight } from "./overnight-review";
import "./overnight.css";

function Story({ row, name, compact }: { row: News, name?: string, compact?: boolean }) {
	return (
		<article>
			<div className="ph-news-label">
				{name && <b>{name}</b>}
				<span>{row.type}</span>
				{row.event && (
					<time dateTime={row.event}>
						事件
						{row.event.slice(5)}
					</time>
				)}
			</div>
			<h3>{row.title}</h3>
			{row.fact && row.fact !== row.title && <p>{row.fact}</p>}
			{!compact && row.check && (
				<p className="ph-news-check">
					<b>影响和待核事项</b>
					{row.check}
				</p>
			)}
			<footer>
				{row.date && (
					<time dateTime={row.date.replace(" ", "T")}>
						{row.date.slice(5, 16)}
						{" "}
						{row.date.length === 10 ? "披露日" : "发布"}
					</time>
				)}
				<a href={row.href} rel="noopener noreferrer" target="_blank">
					{row.source}
					{" "}
					↗
				</a>
			</footer>
		</article>
	);
}
function Changes({ book, feeds, now, read }: { book: Checked, feeds: Feeds, now: Date, read: string }) {
	const user = useUserStore(s => s.id);
	const [validation, setValidation] = useState("");
	const minute = Math.floor(now.getTime() / 60000);
	const result = useMemo(() => overnight(book, feeds, new Date(`${read.replace(" ", "T")}+08:00`)), [book, feeds, read]);
	const { held, ordered, calendar, focus, gaps, from, overseas, background } = result;
	useEffect(() => {
		if (user)
			setValidation(reviewOvernight(String(user), result, new Date(minute * 60000)));
	}, [result, minute, user]);
	const list = (rows: News[], compact = false) => (
		<div className="ph-news-grid">
			{rows.map(item => <Story row={item} name={held.get(item.code)?.stock_name} key={JSON.stringify([item.code, item.href, item.event])} compact={compact} />)}
		</div>
	);
	const remaining = ordered.filter(row => !focus.includes(row));
	return (
		<>
			<p className="ph-news-meta">
				{from.slice(5)}
				{" "}
				收盘后至
				{" "}
				{read.slice(5, 16)}
				{" "}
				· 公告覆盖
				{" "}
				{result.covered}
				/
				{held.size}
				{" "}
				只 · 按已核对登记持仓
				{focus.length > 0 && ` · 重点关注 ${focus.length} 只`}
			</p>
			{gaps.length > 0 && (
				<p className="ph-news-gap" role="status">
					{gaps.join("，")}
					。
					{!focus.length && "暂不能确认是否有重大新增变化。"}
				</p>
			)}
			{focus.length > 0 ? list(focus) : !gaps.length && !background.length && !calendar.length && <p className="ph-news-quiet">暂无重大新增变化</p>}
			{calendar.length > 0 && (
				<div className="ph-news-calendar">
					<h3>
						近期日历
						<span>今天至未来 7 天</span>
					</h3>
					{calendar.map(item => (
						<a href={item.href} target="_blank" rel="noopener noreferrer" key={JSON.stringify([item.code, item.href, item.event])}>
							<time dateTime={item.event}>{item.event?.slice(5)}</time>
							<b>
								{held.get(item.code)?.stock_name}
								{" "}
								·
								{" "}
								{item.type}
							</b>
							<span>
								{item.title}
								{item.fact && ` · ${item.fact}`}
								{" "}
								↗
							</span>
						</a>
					))}
				</div>
			)}
			{!!remaining.length && (
				<details>
					<summary>
						其余持仓变化 ·
						{remaining.length}
						{" "}
						条
					</summary>
					{list(remaining)}
				</details>
			)}
			{!!overseas.length && (
				<details>
					<summary>
						海外产业链 ·
						{overseas.length}
						{" "}
						条
					</summary>
					<p>全球科技雷达的行业线索。需要公司披露来确认订单和利润影响。</p>
					{list(overseas)}
				</details>
			)}
			{!!background.length && (
				<details>
					<summary>
						上个工作日披露，具体时点待核 ·
						{background.length}
						{" "}
						条
					</summary>
					{list(background, true)}
				</details>
			)}
			<details className="ph-news-method">
				<summary>来源、排序与复核</summary>
				<p>北京时间，取上一工作日 A 股 15:00、港股 16:00 至今，未单独延长节假日窗口。公告日和事件日期分开。仅提供日期的上个工作日资料不进重点名单。</p>
				<p>按重大公告、直接经营变化、产业链线索的顺序，每家公司最多入选一次，最多展示三家。机构观点与外部线索需要原始披露印证。这里未读取个人买入理由，需对照自己的持有依据核实。</p>
				{feeds.notices?.scope_note && <p>{feeds.notices.scope_note}</p>}
				{validation && <p>{validation}</p>}
				<p>
					<Link to="/institutional-research">机构观点与消息</Link>
					{" "}
					<a href="/research-library/content/global-tech-radar/latest.html" target="_blank" rel="noopener noreferrer">全球科技雷达 ↗</a>
					{" "}
					<a href="/research-library/content/quarterly-disclosure-monitor/summary.html" target="_blank" rel="noopener noreferrer">历史财报追踪（已停更）↗</a>
				</p>
			</details>
		</>
	);
}
function Panel({ book, now, revision }: { book: Checked, now: Date, revision: number }) {
	const [snapshot, setSnapshot] = useState<{ feeds: Feeds, read: string }>();
	const [retry, setRetry] = useState(0);
	const [loading, setLoading] = useState(false);
	const [offset] = useState(() => now.getTime() - Date.now());
	useEffect(() => {
		const controller = new AbortController();
		let busy = false;
		async function load() {
			if (document.hidden || busy)
				return;
			busy = true;
			setLoading(true);
			const feeds = await loadOvernight(controller.signal).catch(() => ({}));
			if (controller.signal.aborted)
				return;
			setSnapshot({ feeds, read: beijingTime(new Date(Date.now() + offset)) });
			setLoading(false);
			busy = false;
		}
		void load();
		const timer = window.setInterval(load, 10 * 60000);
		return () => {
			controller.abort();
			window.clearInterval(timer);
		};
	}, [retry, revision, offset]);
	return (
		<section className="ph-box ph-news" aria-labelledby="overnight-heading">
			<div className="ph-between">
				<h2 id="overnight-heading">隔夜持仓变化</h2>
				<button type="button" disabled={loading} onClick={() => setRetry(n => n + 1)}>{loading ? "核对中…" : "更新消息"}</button>
			</div>
			{snapshot
				? <Changes book={book} now={now} feeds={snapshot.feeds} read={snapshot.read} />
				: <p className="ph-news-meta">正在核对公司公告、机构资料和海外产业链…</p>}
		</section>
	);
}
export function Overnight({ book, now, revision }: { book: Checked, now: Date, revision: number }) {
	const user = useUserStore(s => s.id);
	const held = [...positions(book).values()];
	if (!user || !held.length)
		return null;
	return <Panel key={`${String(user)}|${beijingTime(now).slice(0, 10)}${held.map(p => `${p.watchlist_id}-${p.stock_code}`).sort().join(",")}`} book={book} now={now} revision={revision} />;
}
