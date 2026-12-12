import type { Channel, Clip } from "./douyin";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { Button, Input, Skeleton } from "antd";
import { useEffect, useMemo, useState } from "react";
import { archive, channels, loadClips } from "./douyin";

function Post({ clip }: { clip: Clip }) {
	return <article>
		<time dateTime={clip.date.replace(" ", "T") + "+08:00"}>{clip.date.slice(0, 16)}</time>
		<h3>{clip.title}</h3>
		{clip.points.length > 0
			? <ul>{clip.points.map((point, i) => <li key={i}>{point}</li>)}</ul>
			: clip.text && <p>{clip.text.slice(0, 150)}{clip.text.length > 150 && "…"}</p>}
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

function Column({ channel, query, visible, reload }: { channel: Channel, query: string, visible: boolean, reload: number }) {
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
	useEffect(() => setLimit(3), [query]);
	const results = useMemo(() => {
		const term = query.trim().toLowerCase();
		const items = data?.items ?? [];
		return !term ? items : items.filter(row => [row.title, ...row.points, row.text, row.date].some(t => t.toLowerCase().includes(term)));
	}, [query, data]);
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
				<span>{data.complete ? "全部收录" : "最近收录"} {data.items.length} 条{query.trim() && " · 匹配 " + results.length + " 条"}</span>
				{!data.complete && !failed && <Button type="link" size="small" disabled={busy} onClick={() => setAll(true)}>加载全部历史</Button>}
			</div>
			{!results.length && <p>{query.trim() ? "在已加载的作品中没有匹配结果。" : "暂无可展示的作品。"}</p>}
			{results.slice(0, limit).map(clip => <Post key={clip.id} clip={clip} />)}
			{results.length > limit && <Button block onClick={() => setLimit(n => n + 6)}>查看更多作品</Button>}
		</>}
	</section>;
}

export function DouyinFeed() {
	const [selected, select] = useState("");
	const [query, search] = useState("");
	const [reload, refresh] = useState(0);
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
		<p>来自站内抖音资料库，按北京时间倒序展示。转录和摘要可能有误，作者观点仅供参考，不参与做 T 信号计算。</p>
		<div className="ph-grid">
			{channels.map(c => <Column key={c.slug} channel={c} query={query} visible={!selected || selected === c.slug} reload={reload} />)}
		</div>
	</section>;
}
