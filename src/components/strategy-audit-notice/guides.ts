// 只解释模拟组合的规则。买卖资格、成交和持仓计划始终由服务端决定。
export interface Guide {
	name: string
	window?: string
	buy: string
	why: string
	sell: string
	marketCheck?: boolean
	paused?: boolean
}

function exitPlan(days: number, fraction?: string) {
	const target = fraction ? `涨到目标价先卖${fraction}。` : "涨到目标价就卖出。";
	return `跌到止损价就卖出。${target}按默认计划，买入后第 ${days} 个交易日到期，卖出剩余股票。`;
}

const nextDay = "下个交易日，跌到止损价或涨到目标价就卖出。到 14:50 还没卖完，就尝试全部卖出。";
const guides: Record<string, Guide> = {
	dragon_head: {
		name: "龙头战法",
		window: "09:45–10:10，14:30 起再检查持仓",
		buy: "先看同一行业里有没有多只股票一起涨。再看领涨的那只，回落后有人接着买、价格回到计划范围才考虑。",
		why: "如果同行也在涨，说明买家关注的是整个行业。领涨股回落后又涨起来，说明还有人愿意买。",
		sell: exitPlan(3),
	},
	emotion_relay: {
		name: "情绪接力",
		window: "09:55–11:20",
		buy: "等昨天的热门股今天还能涨，同一热点的其他股票也跟着涨，再看这只股能否在计划价附近重新走强。市场转弱就等。",
		why: "这套方法看的是热度能不能延续。只有一只股票猛涨，其他股票都在跌，就很难判断还有多少人愿意接着买。",
		sell: exitPlan(2),
	},
	event_driven: {
		name: "事件驱动",
		window: "09:55–11:20",
		marketCheck: true,
		buy: "先核实消息，再看公司哪项业务能受益。等股价在计划范围内走稳、买盘跟上才考虑。只有传闻就等。",
		why: "新订单或政策可能改变公司的收入。能说清消息和公司业务的关系，又有人愿意买，才值得继续看。",
		sell: exitPlan(5, "约七成"),
	},
	breakthrough: {
		name: "突破战法",
		window: "10:20–10:40",
		marketCheck: true,
		buy: "先等股价在成交活跃时涨过近 20 个交易日的高点。再等它回到这个价位附近，守住后才考虑。跌回去或涨得太远都不追。",
		why: "股价涨到过去的高点附近，之前买入的人可能想卖。如果这次回落时有人接住，股价就有机会在原来的高点上方站稳。",
		sell: exitPlan(5, "约七成"),
	},
	volume_price: {
		name: "量价关系",
		window: "10:50–11:15",
		marketCheck: true,
		buy: "先看股价上涨时，成交的股票有没有明显变多。等股价回到计划范围、从低点回升才考虑。近 3 个或 5 个交易日已涨两成就不追。",
		why: "上涨时交易活跃，回落后又有人愿意买，比光看涨幅更容易看出这波上涨有没有人继续参与。",
		sell: exitPlan(5, "约七成"),
	},
	moving_average: {
		name: "均线战法",
		window: "11:15–11:30",
		marketCheck: true,
		buy: "用最近一段时间的平均股价做参照。等股价回落后止跌，重新回到计划范围才考虑。近 3 个交易日已涨一成就不追。",
		why: "回落后还能涨回来，说明有人在这个价位买。只看几天的均价刚刚上升，可能会错把短暂反弹当成持续上涨。",
		sell: exitPlan(10, "一半"),
	},
	northbound: {
		name: "北向资金",
		window: "13:15–14:57",
		marketCheck: true,
		buy: "先查季度披露，确认北向资金持有这只股。再看今天有没有资金买入、价格是否合适。只有当天的大额买单就先观察。",
		why: "季度记录能说明境外投资者当时持有哪些股票。今天的大额买单只能说明交易活跃，无法确认是谁在买。",
		sell: exitPlan(15, "一半"),
	},
	adaptive_confluence: {
		name: "情绪催化自适应",
		window: "10:05–11:00、13:35–14:15",
		buy: "先看大盘是否稳定、消息是否有利。等股价下跌时成交变少，随后价格重新上涨，又在计划范围内才考虑。",
		why: "回落时成交减少，随后价格又涨起来，说明买家可能还在。消息和同行表现可以帮忙核实这次上涨的原因。",
		sell: "大盘明显转弱、跌到止损价或涨到目标价时卖出。按默认计划，买入后第 5 个交易日到期，卖出剩余股票。",
	},
	yangjia_emotion_cycle: {
		name: "炒股养家情绪周期",
		window: "10:05–11:20",
		buy: "前几天热门股纷纷下跌时先等。等领涨股稳住并回升，赚钱的股票也变多，再看其中最强的几只。",
		why: "一只股票反弹可能只是偶然。多只热门股一起恢复，说明买家可能愿意重新参与。",
		sell: nextDay,
	},
	kobe92_cycle_speculation: {
		name: "92科比周期投机",
		window: "10:15–11:20",
		buy: "等一个热点刚开始升温，再找同行里前面涨得少、今天开始跟着涨的股票。领涨股已经明显下跌时就不追。",
		why: "热点刚出现时，买家可能从最先上涨的股票转向同类公司。股价低或之前没涨，本身都不够。",
		sell: nextDay,
	},
	a_share_leader_tactics: {
		name: "陈小群龙头战法",
		window: "10:05–11:20",
		buy: "先找最能带动同类股票上涨的那只。等它从高处回落后重新走强，其他同类股票也跟上，再考虑。",
		why: "领涨股经历一轮卖出后还能涨回来，也能带动同行，说明这个热点可能还在。",
		sell: nextDay,
	},
	beijing_chaogu_first_board: {
		name: "北京炒家首板",
		window: "10:35–11:15，14:20 只复查",
		buy: "看今天刚开始涨停的股票。等买卖活跃后仍能守在涨停附近，或跌离涨停价后又涨回来。涨停后没人卖就只看。",
		why: "有股票卖出来，价格仍接近当天能涨到的最高价，说明还有买家愿意接。还要看同行是否也在涨。",
		sell: nextDay,
	},
	overnight: {
		name: "隔夜施工法",
		paused: true,
		buy: "暂停买入。14:30 筛选，14:45 再看一次。即使两次都上榜，收盘前也不买。",
		why: "这套方法看收盘前还在走强的股票，观察第二天开盘能否延续。夜里有新消息，开盘价可能变化很大。",
		sell: "已有持仓在下个交易日 09:30 先处理大幅高开或低开的情况。09:35 起，无论盈亏都尝试全部卖出。",
	},
	trend_momentum: {
		name: "趋势动量",
		paused: true,
		buy: "暂停买入。即使连续上涨、今天又涨得更快，也只记录表现，等规则恢复后再评估。",
		why: "这套方法找的是一段时间内持续上涨、最近又加速的股票。涨得快也可能意味着买得太晚。",
		sell: exitPlan(7, "约七成"),
	},
	combined: {
		name: "综合战法",
		paused: true,
		buy: "暂停买入。同一只股票被多个战法选中也只供观察。没有统一的打折买入价。",
		why: "多种方法选中了同一只股票，可能用的是同一条消息或同一次上涨。上榜次数多，不能说明一定更容易赚钱。",
		sell: exitPlan(5),
	},
	industry_ai: {
		name: "AI产业研究",
		window: "10:05–11:00、13:35–14:15",
		buy: "研究资料通过检查后，等大盘稳定、近 3 个交易日均价高于近 16 个交易日均价，股价还在计划范围内才考虑。",
		why: "公司的业务值得研究，还要看最近是否有人愿意出更高的价格买入，以及可能的收益能否覆盖风险。",
		sell: exitPlan(20),
	},
};

export function getGuide(strategy: string): Guide | undefined {
	return Object.prototype.hasOwnProperty.call(guides, strategy) ? guides[strategy] : undefined;
}

export function strategyFromPath(pathname: string) {
	const match = pathname.match(/^\/(?:short-term-strategy|mobile-strategy)\/([a-z0-9-]+)\/?$/);
	return match?.[1].replace(/-/g, "_") || "";
}

// 这层只负责把不适合买入的旧记录标出来，不推断任何实时买入资格。
export function observationOnly(stock: object) {
	const row = stock as Record<string, unknown>;
	if (typeof row.valid_until === "string") {
		const time = row.valid_until.replace(" ", "T");
		const expiry = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(time) ? time : `${time}+08:00`);
		if (!Number.isFinite(expiry) || expiry <= Date.now())
			return true;
	}
	if (row.execution_eligible === false || row.audit_blocked === true || row.guardrail_passed === false)
		return true;
	if (row.signal_state != null && row.signal_state !== "buy_now")
		return true;
	if (Array.isArray(row.blocking_reasons) && row.blocking_reasons.length)
		return true;
	if (row.candidate_pool === "avoid" || row.candidate_pool === "watch")
		return true;
	return /观察|回避|不买|淘汰|禁止|暂停|放弃|关注/.test([row.decision, row.recommendation_level, row.action_verdict].join(" "));
}

export function screeningLabel(level: string) {
	if (level === "强烈推荐")
		return "重点观察";
	return level === "推荐" ? "入选" : level;
}
