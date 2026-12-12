import type { ResearchPreview } from "#src/api/institutional-research";
import type { Checked } from "./model";
import { beijingTime, timestamp } from "#src/components/UnwindTrackingPanel/strategy-time";
import { safeLink } from "#src/pages/institutional-research/data";

export interface Notice {
	stock_code: string
	title: string
	kind: "unlock" | "meeting" | "reduction" | "earnings" | "buyback" | "other"
	published_at: string
	event_date: string | null
	source: string
	url: string
	detail: string
}
export interface Notices {
	as_of: string
	status: "ok" | "partial" | "unavailable" | "empty"
	total: number
	covered: number
	covered_codes: string[]
	gaps: string[]
	scope_note?: string
	items: Notice[]
}
export interface RadarFeed {
	generated_at_beijing: string
	sources: { url: string, published_at: string }[]
	top_changes?: { title: string, fact: string, impact: string, url: string }[]
	capex?: { items: { entity: string, signal: string, impact: string, url: string }[] }
	tech_catalysts?: { items: { event: string, evidence: string, affected_chain: string, url: string }[] }
}
export interface Feeds { notices?: Notices, research?: ResearchPreview, radar?: RadarFeed }
export interface News {
	code: string
	title: string
	date: string
	event?: string
	type: string
	fact: string
	check: string
	href: string
	source: string
	priority: number
}
const kinds = {
	unlock: "限售解禁",
	meeting: "股东会",
	reduction: "股东减持",
	earnings: "业绩披露",
	buyback: "回购",
	other: "公司公告",
};
// Separate evidence of a change in operations from capital structure or sentiment.
function question(kind: Notice["kind"], title: string) {
	if (/终止|終止|取消|延期|更正|补充|補充|变更|變更/.test(title))
		return "对照原公告，确认哪些条款已变更、原时间表是否仍有效。";
	if (/中标|中標|订单|訂單|合同/.test(title))
		return "订单能否兑现要看合同金额、履约周期、毛利和回款。";
	if (/立案|处罚|處罰|诉讼|訴訟/.test(title))
		return "核实涉及的业务、金额和实际经营限制，跟进公司后续披露。";
	if (kind === "unlock")
		return "可流通股份增加，尚不能推断股东将出售或主营业务转弱。";
	if (kind === "reduction")
		return "先区分计划和实际成交，再看持股比例及控制权变化。";
	if (/注销|註銷/.test(title))
		return "核对注销比例和完成时间。股本下降本身不能证明盈利改善。";
	if (kind === "buyback")
		return "回购影响现金和股本，核对实际支出及股份用途。";
	if (kind === "meeting")
		return "关注议案是否通过、何时生效，区分会议通知和最终决议。";
	if (kind === "earnings")
		return "核对主营利润、经营现金流及同口径预期，区分一次性损益。";
	return "核实对主营业务、订单或现金流的实际影响。";
}
function clean(value: unknown, max = 140) {
	if (typeof value !== "string")
		return "";
	const text = value.replace(/\s+/g, " ").trim();
	return text.length > max ? `${text.slice(0, max)}…` : text;
}
function local(raw: string) {
	if (typeof raw !== "string")
		return "";
	const suffix = raw.length === 10 ? " 00:00:00" : raw.length === 16 ? ":00" : "";
	const at = timestamp(raw + suffix);
	return at ? beijingTime(at).slice(0, raw.length === 10 ? 10 : 19) : "";
}
const nextDay = (day: string, delta: number) => new Date(Date.parse(day) + delta * 86400000).toISOString().slice(0, 10);
export function previousWeekday(day: string) {
	const weekday = new Date(day).getUTCDay();
	return nextDay(day, weekday === 1 ? -3 : weekday === 0 ? -2 : -1);
}
export function positions(book: Checked) {
	return new Map(book.active.filter(p => p.current_shares > 0).map(p => [p.stock_code, p]));
}

export function overnight(book: Checked, feeds: Feeds, now: Date) {
	const held = positions(book);
	const asOf = beijingTime(now);
	const day = asOf.slice(0, 10);
	const from = previousWeekday(day);
	const gaps = new Set<string>();
	const rows: News[] = [];
	const calendar: News[] = [];
	const background: News[] = [];
	const overseas: News[] = [];
	const recent = (when: string, code: string) => when <= asOf && when >= from + (code.length === 5 ? " 16:00:00" : " 15:00:00");
	const period = (when: string, code: string) => when.length === 10 ? when >= from && when <= day : recent(when, code);
	if (book.issues.length)
		gaps.add("未核对的持仓已排除");
	const { notices: n, research, radar } = feeds;
	const checked = local(n?.as_of ?? "");
	const covered = new Set<string>();
	if (!n || !checked || checked.slice(0, 10) !== day || checked < beijingTime(new Date(now.getTime() - 30 * 60000)) || checked > beijingTime(new Date(now.getTime() + 60000)) || !Array.isArray(n.items) || !Array.isArray(n.covered_codes) || !["ok", "partial"].includes(n.status)) {
		gaps.add("公告及日历暂未更新");
	}
	else {
		for (const code of n.covered_codes) {
			if (held.has(code))
				covered.add(code);
		}
		if (covered.size !== held.size || n.status !== "ok" || n.total !== held.size) {
			for (const note of (Array.isArray(n.gaps) ? n.gaps : []).slice(0, 3)) {
				if (clean(note))
					gaps.add(clean(note));
			}
			if (!n.gaps?.length || covered.size !== held.size)
				gaps.add("部分公告或日历未覆盖");
		}
		for (const item of n.items) {
			const code = item?.stock_code;
			const href = safeLink(item?.url);
			const date = local(item?.published_at);
			const event = local(item?.event_date ?? "");
			if (!held.has(code) || !href || !clean(item.title) || date > asOf)
				continue;
			const type = Object.hasOwn(kinds, item.kind) ? kinds[item.kind] : kinds.other;
			const check = question(item.kind, item.title);
			const scheduled = event.length === 10 && event >= day && event <= nextDay(day, 7);
			const change = { code, title: clean(item.title), date, type, href, check, fact: clean(item.detail), event: scheduled ? event : undefined, source: clean(item.source, 36) || "公告原文", priority: ["unlock", "reduction", "earnings"].includes(item.kind) ? 5 : item.kind === "meeting" ? 3 : 4 };
			if (scheduled)
				calendar.push(change);
			if (!date || !period(date, code))
				continue;
			// Day-only evidence at the start boundary may have been known before the close.
			if (date !== from)
				rows.push(change);
			else if (!scheduled)
				background.push(change);
		}
	}

	if (!research || research.holdings_status !== "ok" || !Array.isArray(research.reports)) {
		gaps.add("机构资料未能关联");
	}
	else {
		const reports = research.reports;
		if (research.holdings_count !== held.size)
			gaps.add("机构资料与登记范围不同");
		if (reports.length < research.total && (!reports.length || local(reports[reports.length - 1]?.published_at) >= from))
			gaps.add("机构资料只覆盖最近一页");
		if (research.history?.[0]?.status === "failed" || !reports.some(r => local(r?.published_at) >= from && local(r?.published_at) <= asOf))
			gaps.add("机构资料尚无近期更新");
		for (const r of reports) {
			const p = r?.payload;
			const url = safeLink(p?.source_url);
			if (!p || !["date", "minute"].includes(p.time_precision))
				continue;
			const date = local(r.published_at).slice(0, p.time_precision === "date" ? 10 : 19);
			if (!date || date < from || date > asOf)
				continue;
			if (["pending", "unavailable", "no_positions"].includes(r.holding_impact_status ?? ""))
				gaps.add("部分机构资料待关联");
			if (!url || !p.verified || !clean(p.title) || !Array.isArray(r.holding_impacts))
				continue;
			for (const impact of r.holding_impacts) {
				const code = /^(?:hk\d{5}|(?:sh|sz|bj)\d{6})$/i.test(impact?.symbol) ? impact.symbol.slice(2) : "";
				if (!held.has(code) || !period(date, code) || !["direct", "industry_chain"].includes(impact.relation))
					continue;
				const direct = impact.relation === "direct";
				const original = direct && impact.analysis_origin === "institution_view";
				const channel = impact.net_bias?.channel;
				const watch = clean(impact.watch_next || impact.net_bias?.reversal_condition);
				const check = clean(impact.mechanism || impact.net_bias?.reason, 85);
				const txt = [check, watch].filter(Boolean).join(" · ");
				const news = { code, title: clean(p.title), date, type: original ? "机构观点" : direct ? "公司线索" : "产业链推断", href: url, fact: clean(impact.evidence_quote || p.summary), source: clean(r.institution, 36) || "查看来源", check: txt || "等待公司披露确认影响。", priority: direct && ["earnings_orders", "costs"].includes(channel ?? "") ? 3 : direct ? 2 : 1 };
				if (date === from)
					background.push(news);
				else rows.push(news);
			}
		}
	}

	const generated = local(radar?.generated_at_beijing ?? "");
	if (!radar || generated > asOf || generated < `${from} 15:00:00` || !Array.isArray(radar.sources)) {
		gaps.add("全球科技雷达尚未更新");
	}
	else {
		const dates = new Map(radar.sources.filter(s => s?.url).map(s => [s.url, local(s.published_at)]));
		const signals = [
			...(Array.isArray(radar.top_changes) ? radar.top_changes : []),
			...(Array.isArray(radar.capex?.items) ? radar.capex.items : []).map(i => ({ title: i?.entity, fact: i?.signal, impact: i?.impact, url: i?.url })),
			...(Array.isArray(radar.tech_catalysts?.items) ? radar.tech_catalysts.items : []).map(i => ({ title: i?.event, fact: i?.evidence, impact: i?.affected_chain, url: i?.url })),
		];
		for (const s of signals) {
			const href = safeLink(s?.url);
			const date = dates.get(s?.url);
			if (!href || !date || date < from || date > generated || !clean(s?.title) || !clean(s.fact))
				continue;
			const text = [s.title, s.fact, s.impact].join(" ");
			const signal = { date, title: clean(s.title), fact: clean(s.fact), href, type: "全球科技", source: "原始来源", check: clean(s.impact, 95) || "等待行业数据确认。", priority: 1, code: "" };
			for (const [code, item] of held) {
				const name = item.stock_name?.replace(/[-－](?:SW|[WHS])$/i, "");
				if (!name || name.length < 3 || !text.includes(name) || !period(date, code))
					continue;
				const row = { ...signal, code, type: "外部线索" };
				if (date === from)
					background.push(row);
				else rows.push(row);
			}
			// Broad industry signals stay outside the individual priority ranking.
			if (/海外|美股|美国|美联储|美元|美债|英伟达|台积电|博通|谷歌|微软|亚马逊|海力士|三星|Nvidia|TSMC|Broadcom|Meta\b|OpenAI|Oracle|Marvell|AMD\b|Alphabet|Microsoft|Amazon|Apple\b|Ciena|Lumentum|Vertiv|Micron|ASML/i.test(text))
				overseas.push(signal);
		}
	}
	const unique = (items: News[]) => {
		const seen = new Set<string>();
		return items.filter((item) => {
			const key = `${item.code}|${item.href}|${item.event ?? ""}`;
			if (seen.has(key))
				return false;
			seen.add(key);
			return true;
		});
	};
	const ordered = unique(rows.sort((a, b) => b.priority - a.priority || b.date.localeCompare(a.date)));
	const focus: News[] = [];
	for (const row of ordered) {
		if (focus.length === 3)
			break;
		if (!focus.some(i => i.code === row.code))
			focus.push(row);
	}
	return {
		day,
		from,
		held,
		checked,
		covered: covered.size,
		gaps: [...gaps],
		focus,
		ordered,
		calendar: unique(calendar.sort((a, b) => a.event!.localeCompare(b.event!))),
		background: unique(background),
		overseas: unique(overseas.sort((a, b) => b.date.localeCompare(a.date))).slice(0, 3),
	};
}
