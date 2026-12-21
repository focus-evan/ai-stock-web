import type { UnwindPlanExt } from "../../src/api/strategy/unwind-extra";
import type { Terms, Tier } from "../../src/components/DailyRotation/plan";
import { classify, rank, tierTitles } from "../../src/components/DailyRotation/plan";
import { beijingTime } from "../../src/components/UnwindTrackingPanel/strategy-time";

interface Input {
	_row: UnwindPlanExt
	_checks: { hard: string[], missing: string[], observed: boolean, preview: boolean }
	名称: string
	币种: string
	代码: string
	反T待回补股数: number
}

interface Snapshot {
	状态: string
	读取时间: string
	登记只数: number
	逐只: Input[]
}

function display(ticket: Terms, preview: boolean) {
	return {
		性质: preview ? "盘前条件预案，未触发" : "盘中确认，须再核券商",
		方向: ticket.sell ? "卖出" : "回补",
		卖出区间: ticket.sell || "已卖待接，禁止再卖",
		回补区间: ticket.buy,
		回补条件: ticket.sell ? "预计区间，成交后按本轮实际净回款重算，另等止跌确认。" : "仅限已卖股数和本轮净回款，不加资金。",
		股数上限: ticket.shares,
		最迟失效: beijingTime(new Date(ticket.until)),
		失效条件: ticket.invalidation,
	};
}

function evaluate(input: Input, now: Date) {
	const { _row: item, _checks: checks, ...fields } = input;
	if (item.stock_code !== fields.代码 || item.stock_name !== fields.名称)
		throw new Error("SnapshotMismatch");
	const row = classify(item, now);
	const missing = [...checks.missing];
	if (row.ticket && !checks.observed)
		missing.push("缺少与当前信号、盘口及持仓版本一致的有效观察记录。");
	// Ledger and calendar checks may veto a recommendation. They never promote a waiting row.
	const tier: Tier = checks.hard.length || row.tier === "blocked"
		? "blocked"
		: missing.length ? "waiting" : row.tier;
	const reasons = [...new Set([...checks.hard, ...(row.ticket ? [] : [row.reason]), ...missing, ...row.notes, ...[row.research].filter(Boolean)])];
	const ticket = tier === "ready" && row.ticket ? display(row.ticket, false) : null;
	const net = item.execution?.signal?.rotation?.watch?.net_after_fees;
	const saving = row.spread && ticket && net && net > 0 && item.baseline_shares > 0
		? { 完成整轮预计净差额: net, 预计每股降本: Number((net / item.baseline_shares).toFixed(4)) }
		: {};
	const preview = tier === "waiting" && row.preview && checks.preview && !missing.length ? display(row.preview, true) : null;
	const next = checks.hard.length ? "先核对持仓、成交和当日风险限制，不开新一轮。"
		: missing.length && row.ticket ? "先补齐记录，等待重新核验。" : row.next;
	return {
		order: rank({ ...row, tier }),
		contextGap: row.contextGap,
		quoted: Boolean(row.quote),
		result: {
			...fields,
			结论: tierTitles[tier],
			原因: reasons.length ? reasons : [row.reason],
			下一步: next,
			股数说明: row.sizeNote || null,
			盘中确认: ticket ? { ...ticket, ...saving } : null,
			盘前条件预案: preview,
		},
	};
}

export function morning(data: Snapshot, now: Date, mode = "full") {
	const { 逐只: items, ...meta } = data;
	const age = now.getTime() - Date.parse(data.读取时间);
	if (data.状态 !== "只读快照" || !Array.isArray(items) || items.length !== data.登记只数
		|| !Number.isFinite(age) || age < -5000 || age >= 120000 || data.读取时间.slice(0, 10) !== beijingTime(now).slice(0, 10))
		throw new Error("SnapshotExpiredOrIncomplete");
	const evaluated = items.map(item => evaluate(item, now)).sort((a, b) => a.order - b.order);
	const rows = evaluated.map(i => i.result);
	const count = (tier: Tier) => rows.filter(r => r.结论 === tierTitles[tier]).length;
	const counts = { 建议做T: count("ready"), 等待做T: count("waiting"), 禁止做T: count("blocked") };
	const summary = {
		三层统计: counts,
		有效报价只数: evaluated.filter(i => i.quoted).length,
		市场或资金数据不全只数: evaluated.filter(i => i.contextGap).length,
		结论: !rows.length ? "没有登记持仓" : counts.建议做T ? "存在盘中确认，先核对券商" : "当前没有确认机会",
		条件预案只数: rows.filter(r => r.盘前条件预案).length,
		待接只数: rows.filter(r => r.反T待回补股数 > 0).length,
	};
	if (mode === "summary")
		return { ...meta, ...summary };
	if (mode === "brief") {
		return {
			状态: data.状态,
			读取时间: data.读取时间,
			...summary,
			优先核对: rows.filter(r => r.反T待回补股数 > 0 || r.盘中确认 || r.盘前条件预案).slice(0, items.some(i => i._row.execution?.plan?.spread_rotation) ? rows.length : 2).map(r => ({
				名称: r.名称, 结论: r.结论, 计划: r.盘中确认 || r.盘前条件预案, 原因: r.原因, 下一步: r.下一步,
			})),
			受限原因: rows.filter(r => !r.盘中确认).reduce<Record<string, number>>((acc, r) => {
				const reason = r.原因[0].replace(/^持有 \d+ 股，保留 .+/, "保留底仓后不足一个交易单位");
				acc[reason] = (acc[reason] || 0) + 1;
				return acc;
			}, {}),
		};
	}
	return { ...meta, ...summary, 逐只: rows };
}
