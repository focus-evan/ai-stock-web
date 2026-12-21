import type { Row } from "./plan";
import { cash, positive } from "./plan";

// Presentation only. The decision, executable quantity and limits always come from classify().
function reviewReason(reason: string, name: string) {
	const date = reason.match(/(\d{4})-(\d{2})-(\d{2}) 触发/);
	const when = date ? `${date[1]}年${Number(date[2])}月${Number(date[3])}日` : "之前";
	const drop = reason.match(/当日跌幅达到\s*(\d+(?:\.\d+)?)%/);
	if (drop)
		return `${when}，${name}一天内跌了至少 ${drop[1]}%。这次大跌的影响是否已经过去，系统还没查清。`;
	const loss = reason.match(/距起始成本\s*-(\d+(?:\.\d+)?)%/);
	if (loss)
		return `${when}，股价比最初登记的成本低了 ${loss[1]}%。当时的亏损已经到了需要重新评估的程度。`;
	return date ? `${when}的风险提醒还没解除，公司最近的情况还需要核实。` : "公司的最新消息和经营情况还没查清，暂时无法判断风险有多大。";
}

function explanation(row: Row): [string, string] {
	const { reason, open, item, lot, confirmed, preview } = row;
	if (reason === "现在没有可用的盘中报价。")
		return ["现在不在交易时间，不能沿用刚才的价格。", row.next];
	if (row.research && reason === row.research)
		return [row.research, row.next];
	const retry = "等页面更新后再看，先不用挂单。";
	const check = "等系统核对完公司公告和经营情况，再看这里有没有「建议做T」和具体价格。";
	const reconcile = "先对照券商的成交记录，核准股数和金额后再看。";
	if (confirmed) {
		return open
			? ["股价回落后暂时止跌。按这个价格买回，之前卖出的钱够付股款和手续费。", "先核对还没买回的股数。只用上次卖出的钱，价格涨出范围就别追。"]
			: ["股价已经涨到计划卖出的范围，连续两次报价都符合条件。", "先看券商显示的可卖股数。卖出后登记成交，等页面重新算出买回价再决定。"];
	}
	if (preview)
		return ["还没开盘。这里的价格只是提前算好的参考范围。", "开盘后要再看两次报价和市场情况。出现「建议做T」前不用挂单。"];
	const capacity = reason.match(/^持有 (\d+) 股，保留 (\d+) 股，最多可动 (\d+) 股/);
	if (capacity) {
		const [, total, keep, free] = capacity;
		const left = Number(free) ? `最多只能卖 ${free} 股` : "没有多余的股票可以卖";
		return [`你持有 ${total} 股，计划至少留 ${keep} 股。这次${left}，做 T 至少需要 ${lot} 股。`, "这次跳过，不用为了凑够股数再买股票。"];
	}
	if (/触及保护线|保护线复核|达到.*回撤/.test(reason))
		return ["持仓已触及这个账本设置的移动保护线。", "先核对持仓风险，等系统重新评估这轮计划。"];
	if (row.spread && /资金缺失、过期或报价不一致/.test(reason))
		return ["最新的资金数据还没到，或和当前报价对不上。", open ? "等数据更新，再看回落后有没有止跌，只跟踪买回。" : "等数据更新，再看反弹后有没有回落，以及扣费后还剩多少差价。"];
	if (row.spread && /回补保护线|跌破支撑风控线|突破取消线|本日预案已越过/.test(reason))
		return ["股价越过了本轮计划的有效范围，原来的买卖价已经失效。", "等新的买卖区间算好，再核对盘中报价。"];
	if (/持有逻辑失效|退出评估|基本面恶化|退市标记|风险警示/.test(reason)) {
		const why = row.riskStock ? "这只股票有风险警示。" : item.settings?.logic_broken ? "你在账本里标记了原先买入的理由已经不成立。" : "系统提示需要重新考虑是否继续持有这只股票。";
		return [why, "先核对公司最近的公告和经营变化，暂停用它做差价。"];
	}
	if (/待复核|风险复核|触发 ·|历史复核记录|当日跌幅达到|距起始成本/.test(reason))
		return [reviewReason(reason, item.stock_name), check];
	if (/股数与基准|账本|持仓基准|股数.*变化|超过未接回|交易单位|已卖.*份额/.test(reason) && !/资金池不足/.test(reason)) {
		if (open && item.open_sold_shares < lot)
			return [`还差 ${item.open_sold_shares} 股没买回，比计划每次最少的 ${lot} 股少。`, "先问券商剩下的股数能怎么买回，不要再卖。"];
		return [!lot ? "还不知道这只股票每次最少要买卖多少股。" : "计划里的股数或成本和最新记录对不上。", reconcile];
	}
	if (/回款不足|资金不足|资金池不足|无法支付/.test(reason))
		return ["上次卖出后能用的钱不够支付这次买回的股款和手续费。", "先核对卖出后实际到账的钱，不要额外加钱买回。"];
	if (/回补上限|价差|费用|手续费/.test(reason))
		return [/费用率缺失/.test(reason) ? "交易要花多少钱还没算清。" : "扣掉交易费用后，剩下的差价可能不够降低成本。", "等买卖价格拉开距离，算清费用后再看。"];
	if (/中长期均线下行|两线下方/.test(reason))
		return ["过去几个月股价整体走弱，现在还没有明显好转。", "等股价稳下来，系统再判断有没有做 T 的机会。"];
	if (!open && /短期.*上行|领涨|资金净流入|趋势向上/.test(reason))
		return ["股价还在走强，现在卖了，可能要花更多钱才能买回来。", "先等上涨放缓，再看有没有合适的卖价。"];
	if (/净流出|连续止跌|等待止跌|等止跌|脱离日内低点|回补保护线/.test(reason))
		return ["股价还没稳住，现在买回可能还会继续跌。", "等股价不再往下走，系统重新确认后再看。"];
	if (/回测|回放|振幅|样本/.test(reason))
		return ["按过去的价格试算，还看不出这样买卖能不能省下钱。", "等有更多完整的买卖记录后，系统会重新判断。"];
	if (/公告|个股研究|基本面|行业.*核|研究报告/.test(reason))
		return ["公司和行业的最新情况还没核实，暂时无法判断风险。", check];
	if (/模拟|验证阶段/.test(reason))
		return ["这次只是模拟计算，实际买卖需要满足的条件还没确认。", retry];
	if (/可卖股数|动用底仓|一手仓/.test(reason)) {
		return row.spread
			? ["能卖出并按相同股数买回的旧仓不够。", "核对券商显示的可卖数量，今天刚买回的 A 股不能再算作可卖旧仓。"]
			: ["扣除这次要保留的股票，剩下能卖的股数不够。", "先看券商显示的可卖股数，不要为了做 T 把股票全部卖掉。"];
	}
	if (/已操作2只|次卖出上限/.test(reason))
		return ["已经达到计划允许的交易次数或股票数量。", "不要再开新的一轮买卖。"];
	if (/可见股数不足/.test(reason))
		return [open ? "按现在的报价，能买到的股数不够。" : "按现在的报价，想买的人接不下计划卖出的股数。", "等能成交的股数足够后再看。"];
	if (/失效|过期|超时|缺失|不足|未取得|不匹配|未通过核对|离开|暂时无法|倒挂|不符/.test(reason))
		return [/计划|预案/.test(reason) ? "当前没有可以用的最新计划。" : "最新价格或市场数据还不完整，之前的价格可能已经变了。", retry];
	if (row.hours !== "盘中") {
		const period = row.hours === "盘前" ? "还没有开盘" : row.hours === "午休" ? "现在是午休时间" : "现在已经休市";
		return [`${period}，之前的价格不能直接用来下单。`, "开盘后再看最新价格和提示。"];
	}
	if (/报价已突破|取消卖出|超过卖区|超过.*上沿|不在有效卖区/.test(reason))
		return ["现在的价格已经不适合按原计划卖出。", "不要照旧价格挂单，等系统重新计算。"];
	if (/到买回区|到卖出区|确认冲高|冲高受阻|已到价/.test(reason)) {
		return ["价格已到计划范围，还要再看一次。", row.spread
			? (open ? "等下一次报价回升，且卖一仍在买回区间内。" : "等下一次报价回落，且买一仍在卖出区间内。")
			: (open ? "等下一次报价确认股价稳住，再考虑买回。" : "等下一次报价确认股价不再往上冲，再考虑卖。")];
	}
	if (/等待价格|等.*卖一|尚未确认/.test(reason))
		return [open ? "还没跌到适合买回的价格。" : "还没涨到适合卖出的价格。", "价格合适时，系统还会再检查一次。"];
	if (/大盘|市场|资金|指数|期指/.test(reason))
		return ["目前的市场情况还不支持这次买卖。", "等大盘和这只股票的走势更稳定后再看。"];
	return [row.tier === "blocked" ? "这次买卖没有通过风险检查。" : "系统还不能确认现在买卖能不能降低成本。", retry];
}

export function plainPlan(row: Row) {
	const [why, next] = explanation(row);
	const waiting = row.tier === "waiting";
	const headline = row.confirmed ? (row.open ? "可以买回" : "可以卖出做 T") : row.open ? "先别买回，也别再卖" : row.preview ? "先看计划，不用挂单" : waiting ? (row.spread ? "等高抛机会" : "先不做 T，不用挂单") : "这次不做 T";
	const facts: string[] = [];
	const net = row.item.execution?.signal?.rotation?.watch?.net_after_fees;
	if (row.spread && row.confirmed && positive(net) && positive(row.item.baseline_shares)) {
		const unit = row.hk ? "港元" : "元";
		facts.push(`按计划价完成这轮买卖，扣费后预计省 ${cash(net)} ${unit}，摊到全部持仓每股约降 ${cash(net / row.item.baseline_shares, 4)} ${unit}。以实际成交为准。`);
	}
	facts.push(...row.notices);
	if (row.historyNote && !row.open)
		facts.push("历史模拟还不能证明能稳定降本，仅作参考。");
	if (row.sizeNote && !row.confirmed && !row.preview)
		facts.push(row.sizeNote);
	if (row.full && row.ticket?.sell && row.ticket.shares === row.item.current_shares)
		facts.push("这次会卖完全部股票。如果股价继续涨，可能无法用原来的钱买回。");
	if (row.open && row.item.current_shares === 0)
		facts.push("股票已全部卖出，仍在跟踪买回机会。");
	if (row.research && row.research !== why)
		facts.push(row.research);
	if (!row.confirmed && !row.preview && !/^持有 \d+ 股/.test(row.reason)) {
		if (row.notes.some(n => n.includes("中长期均线下行")) && !why.includes("过去几个月"))
			facts.push("过去几个月，股价整体偏弱。");
		if (row.contextGap && !why.includes("市场数据") && !why.includes("资金数据"))
			facts.push("大盘、行业或这只股票的资金数据还没更新齐。");
		if (!row.historyNote && row.notes.some(n => /(?:回测仅|回测)0次回转/.test(n)) && !why.includes("试算"))
			facts.push("用过去的价格试算，还没完成过一次先卖再买，暂时看不出能不能省钱。");
	}
	return { headline, why, next, facts };
}

export function plainLimits(row: Row) {
	const pause = row.a?.pause_buy_below;
	const cancel = row.a?.cancel_sell_above;
	const price = (n: number) => (row.hk ? "HK$" : "¥") + cash(n, row.hk ? 3 : 2);
	if (!row.ticket && !row.preview)
		return "";
	const sell = row.open ? "已经卖过，别再卖。" : positive(cancel) ? `涨过 ${price(cancel)} 就不卖了。` : "";
	const buy = positive(pause) ? `跌破 ${price(pause)} 先别买回。` : "";
	return `${sell + buy}最新股价或对方报价超出上面的范围、行情过期、持仓或风险有变化时，这个计划就不能再用。`;
}
