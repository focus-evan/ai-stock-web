import type { Session } from "./market-context";
import type { BoardMap, Review } from "./verification";
import { useEffect, useState } from "react";
import { archiveEnd, beijing, feeds, pct, readClose, sessions } from "./market-context";
import { boardPath, parseBoards } from "./verification";

export function useBoardReport(reload: number) {
	const [report, setReport] = useState<BoardMap | null>();
	useEffect(() => {
		const controller = new AbortController();
		const timeout = window.setTimeout(() => controller.abort(), 18000);
		let active = true;
		setReport(undefined);
		fetch(boardPath + "report.json", { signal: controller.signal, credentials: "omit", redirect: "error", cache: "no-cache" })
			.then(response => response.ok ? response.json() : Promise.reject())
			.then(parseBoards)
			.then(data => { if (active) setReport(data); })
			.catch(() => { if (active) setReport(null); })
			.finally(() => window.clearTimeout(timeout));
		return () => {
			active = false;
			controller.abort();
			window.clearTimeout(timeout);
		};
	}, [reload]);
	return report;
}

function Context({ day, reload }: { day: string, reload: number }) {
	const [fresh, setFresh] = useState<Session>();
	const waiting = beijing() < day + " 15:25";
	useEffect(() => {
		if (sessions.has(day) || waiting) return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => controller.abort(), 12000);
		void readClose(day, controller.signal).then(data => {
			if (!controller.signal.aborted) setFresh(data);
		}).catch(() => {}).finally(() => window.clearTimeout(timer));
		return () => { controller.abort(); window.clearTimeout(timer); };
	}, [day, reload, waiting]);
	const session = sessions.get(day) || (fresh?.day === day ? fresh : undefined);
	return <div className="ph-context">
		<span>{day} · 大盘背景</span>
		{!session ? <span>{waiting ? "待收盘" : "待补收盘数据"}</span> : <>
			<span>沪指 {pct(session.sh)}</span>
			<span>创业板指 {pct(session.cyb)}</span>
			{session.source && <a href={session.source} target="_blank" rel="noreferrer">行情来源 ↗</a>}
		</>}
	</div>;
}

export function ReviewGuide() {
	return <details className="ph-guide">
		<summary>如何验证发言</summary>
		<p>按作品编号、作者与转录内容核对发言。只对明确方向、标的和期限的判断比较涨跌。收盘涨跌幅以前一交易日收盘为基准，历史回放可能受事后选择影响。大盘“修复”按沪指收涨近似核对，板块判断只对照相应板块，不据此推断个人收益。</p>
		<p>大盘背景取发布后首个完整交易日。北京时间 09:15 前看当日，其余看下一交易日，休市顺延。背景行情和旧版 ETF 对照不计入方向判断。个人交易、条件未确认及待听辨内容不计分。</p>
		<p>指数归档至 {archiveEnd}，后续按站内收盘快照补充。无数据时显示待补。请以原作为准。</p>
		<div className="ph-post-links">
			<a href={boardPath + "index.html"} target="_blank" rel="noreferrer">板块核验记录 ↗</a>
			{feeds.map((feed, i) => <a href={feed.url} key={feed.url} target="_blank" rel="noreferrer">{i ? "创业板指" : "沪指"}日线 ↗</a>)}
			<a href="https://www.sse.com.cn/disclosure/announcement/general/c/c_20251222_10802507.shtml" target="_blank" rel="noreferrer">休市安排 ↗</a>
		</div>
	</details>;
}

export function MarketReview({ result, reportState, reload }: {
	result: Review
	reportState: "loading" | "failed" | "ready"
	reload: number
}) {
	const { checks, watches, history, note, quote, label, day } = result;
	return <div className="ph-verification">
		<div className="ph-quote">
			<small>{label}</small>
			<blockquote>{quote || "没有可引用的原文"}</blockquote>
		</div>
		<div className="ph-between">
			<strong>市场验证</strong>
			{!checks.length && <span className="ph-tag">{reportState === "loading" ? "核对中" : reportState === "failed" ? "板块数据缺失" : watches.length ? "关注线索" : "未评分"}</span>}
		</div>
		{checks.map((item, i) => <div className="ph-result" key={item.name + item.date + i}>
			<div className="ph-between">
				<b>{item.name} · {item.date}</b>
				<span className="ph-tag" data-outcome={item.outcome}>{item.outcome}{item.change != null && " · " + pct(item.change)}</span>
			</div>
			{item.anchor !== quote && <blockquote>{item.anchor}</blockquote>}
			<p>{item.statement}</p>
			{item.note && <p>{item.note}</p>}
			<small>{item.replay ? "历史回放" : "事前记录"} · {item.source}</small>
		</div>)}
		{!checks.length && reportState === "ready" && <p>{note || (watches.length
			? "作品提及以下板块，未给出可独立核对的单日方向。"
			: "暂无与这条发言匹配的方向核验记录。")}</p>}
		{reportState === "failed" && <p>板块资料暂时无法读取，请刷新后再试。</p>}
		{watches.length > 0 && <details>
			<summary>查看 {watches.length} 条关注线索 · 不计分</summary>
			{watches.map(row => <div key={row.id} className="ph-watch">
				<strong>{row.name}</strong>
				{row.anchor !== quote && <blockquote>{row.anchor}</blockquote>}
				<p>{row.statement}</p>
				{row.note && row.note !== row.statement && <small>{row.note}</small>}
			</div>)}
		</details>}
		{history.length > 0 && <details>
			<summary>历史行情对照 · 不计分</summary>
			<p>旧资料按发布日收盘起算，休市取前收。行业 ETF 只作参考。</p>
			{history.map(line => <p key={line}>{line}</p>)}
		</details>}
		{day && <Context day={day} reload={reload} />}
	</div>;
}
