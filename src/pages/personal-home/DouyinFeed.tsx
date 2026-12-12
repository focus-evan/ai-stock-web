import type { Channel, Clip } from "./douyin";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { Button, Input, Skeleton } from "antd";
import { useEffect, useMemo, useState } from "react";
import { archive, channels, loadClips } from "./douyin";
import { MarketReview, ReviewGuide, useBoardReport } from "./MarketReview";
import { review, type BoardMap, type Review } from "./verification";

type Filter = "全部发言" | "有结果" | "待验证" | "未评分";
interface View {
	filter: Filter
	report: BoardMap | null | undefined
	reload: number
}

function Post({ clip, result, reload, report }: { clip: Clip, result: Review } & Omit<View, "filter">) {
	return <article>
		<time dateTime={clip.date.replace(" ", "T") + "+08:00"}>{clip.date.slice(0, 16)}</time>
		<h3>{clip.title}</h3>
		<MarketReview result={result} reload={reload} reportState={report === undefined ? "loading" : report === null ? "failed" : "ready"} />
		{clip.points.length > 0 && <ul>{clip.points.map((point, i) => <li key={i}>{point}</li>)}</ul>}
		{clip.text && <details>
			<summary>展开转录</summary>
			<p>{clip.text}</p>
		</details>}
		<div className="ph-post-links">
			<a href={"https://www.douyin.com/video/" + clip.id} target="_blank" rel="noreferrer">抖音原作 ↗</a>
			{clip.article && <a href={clip.article} target="_blank" rel="noreferrer">站内全文 ↗</a>}
		</div>
	</article>;
}

const noBoards: BoardMap = new Map();

function Column({ channel, query, visible, reload, filter, report }: { channel: Channel, query: string, visible: boolean } & View) {
	const [data, setData] = useState<Awaited<ReturnType<typeof loadClips>>>();
	const [busy, setBusy] = useState(true);
	const [failed, setFailed] = useState(false);
	const [all, setAll] = useState(false);
	const [retry, setRetry] = useState(0);
	const [limit, setLimit] = useState(3);
	useEffect(() => {
		const controller = new AbortController();
		const { signal } = controller;
		const timer = window.setTimeout(() => controller.abort(), 45000);
		let active = true;
		setBusy(true);
		setFailed(false);
		loadClips(channel, signal, all).then(result => {
			if (!active) return;
			setData(result);
			setLimit(3);
		}).catch(() => {
			if (active) setFailed(true);
		}).finally(() => {
			window.clearTimeout(timer);
			if (active) setBusy(false);
		});
		return () => {
			active = false;
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [channel, all, retry, reload]);
	useEffect(() => setLimit(3), [query, filter]);
	useEffect(() => {
		if (visible && filter === "有结果" && data && !data.complete) setAll(true);
	}, [filter, visible, data]);
	const reviewed = useMemo(() => (data?.items ?? []).map(clip => ({
		clip, result: review(channel, clip, report ?? noBoards),
	})), [channel, report, data]);
	const stats = useMemo(() => {
		const decisions = reviewed.flatMap(item => item.result.checks);
		return {
			scored: decisions.filter(c => c.change != null).length,
			pending: decisions.filter(c => c.change == null).length,
			hits: decisions.filter(c => c.outcome === "吻合").length,
			misses: decisions.filter(c => c.outcome === "偏离").length,
		};
	}, [reviewed]);
	const results = useMemo(() => {
		const term = query.trim().toLowerCase();
		return reviewed.filter(({ clip, result }) => {
			if (filter === "有结果" && !result.checked) return false;
			if (filter === "待验证" && !result.pending) return false;
			if (filter === "未评分" && (result.checks.length || !report)) return false;
			return !term || [clip.title, ...clip.points, clip.text, clip.date, result.note,
				...result.checks.flatMap(c => [c.name, c.outcome, c.statement, c.date]),
				...result.watches.map(item => item.name)].some(t => t.toLowerCase().includes(term));
		});
	}, [query, reviewed, filter, report]);
	if (!visible) return null;
	const latest = data?.items[0]?.date;
	return <section className="ph-box" aria-label={channel.name}>
		<div className="ph-between">
			<h2>{channel.name}</h2>
			<a href={archive(channel) + "index.html"} target="_blank" rel="noreferrer">账号资料 ↗</a>
		</div>
		{latest && <small>最新收录作品发布于 {latest.slice(0, 16)}</small>}
		{busy && !data && <Skeleton active paragraph={{ rows: 4 }} />}
		{busy && data && <p role="status">正在更新资料…</p>}
		{failed && <p role="alert">{data ? "更新失败，仍显示上次读取的内容。" : "暂时无法读取该账号。"}
			<Button size="small" onClick={() => setRetry(n => n + 1)}>重试</Button></p>}
		{data && <>
			<div className="ph-feed-scope">
				<span>{data.complete ? "全部收录" : "最近收录"} {data.items.length} 条{(query.trim() || filter !== "全部发言") && " · 匹配 " + results.length + " 条"}</span>
				{!data.complete && !failed && <Button type="link" size="small" disabled={busy} onClick={() => setAll(true)}>加载全部历史</Button>}
			</div>
			{report && <div className="ph-tally">
				{stats.scored || stats.pending
					? <>已加载的方向判断 · 吻合 {stats.hits} · 偏离 {stats.misses}{stats.scored > stats.hits + stats.misses && " · 持平 " + (stats.scored - stats.hits - stats.misses)} · 待核 {stats.pending}</>
					: data.complete ? "已加载作品暂无可核对的方向判断" : "近期暂无明确方向核验，选择「有结果」可查历史回放"}
			</div>}
			{!results.length && !busy && <p>{!report ? report === null ? "板块资料未就绪，请刷新。" : "正在核对验证记录…" : "在已加载的作品中没有匹配结果。"}</p>}
			{results.slice(0, limit).map(({ clip, result }) => <Post key={clip.id} clip={clip} result={result} reload={reload} report={report} />)}
			{results.length > limit && <Button block onClick={() => setLimit(n => n + 6)}>查看更多作品</Button>}
		</>}
	</section>;
}

export function DouyinFeed() {
	const [selected, select] = useState("");
	const [query, search] = useState("");
	const [reload, refresh] = useState(0);
	const [filter, setFilter] = useState<Filter>("全部发言");
	const report = useBoardReport(reload);
	return <section className="ph-feed" aria-label="抖音参考">
		<div className="ph-between">
			<div className="ph-switch" role="group" aria-label="选择账号">
				<button aria-pressed={!selected} onClick={() => select("")}>全部</button>
				{channels.map(c => <button key={c.slug} aria-pressed={selected === c.slug} onClick={() => select(c.slug)}>
					{c.slug === "ma-zong" ? "交易魔法师" : "全能的野人"}
				</button>)}
			</div>
			<div className="ph-controls">
				<Input prefix={<SearchOutlined />} allowClear placeholder="搜已加载的标题、要点和转录" aria-label="搜索抖音作品" value={query} onChange={e => search(e.target.value)} />
				<Button icon={<ReloadOutlined />} onClick={() => refresh(n => n + 1)}>刷新</Button>
			</div>
		</div>
		<div className="ph-between ph-review-tools">
			<div role="group" aria-label="市场验证筛选">
				{(["全部发言", "有结果", "待验证", "未评分"] as const).map(name =>
					<button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
			</div>
			<ReviewGuide />
		</div>
		<p>按北京时间倒序。转录可能有误。每个标的单独核对，选择「有结果」会加载历史。大盘背景不计分，作者观点不参与做 T 信号计算。</p>
		<div className="ph-grid">
			{channels.map(c => <Column key={c.slug} channel={c} query={query} visible={!selected || selected === c.slug} reload={reload}
				filter={filter} report={c.slug === "ma-zong" ? report : noBoards} />)}
		</div>
	</section>;
}
