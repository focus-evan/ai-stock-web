// Frozen public-price simulations. Never use these rows to populate the trade ledger.
const labels = {
	A: "固定价差",
	B: "波动价差",
	C: "衰竭确认",
	reference: "参考汇率冻结",
	netHKD: "港元即时复用",
} as const;

export interface StudyRow {
	key: keyof typeof labels
	label: string
	trainingNet: number | null
	sold: number
	paired: number
	missed: number
	locked: number
	open: number
	net: number
	carry: number | null
}

export interface Research {
	code: string
	name: string
	market: "a" | "hk"
	period: string
	qty: number
	trainSelected: "C" | "无" | "未筛选"
	note: string
	assumption: string
	friction: string
	rows: StudyRow[]
}

export const studyDisclaimer = "历史模拟，金额为相对持有不动的人民币差额。每日重置假设每天都有可卖旧仓，连续账本在接回前不重复卖出。两种结果不能相加。未接回的差额按收盘估值，不能计入已赚价差。模拟不代表实际成交或未来收益。";
const period = "2026-11-12 至 2026-12-11 · 22 个交易日";
const aShare = {
	market: "a",
	period,
	assumption: "前 101 个交易日筛选，后 22 日检验。A 按涨 2% 触发，B 按近期振幅调整间距，C 再等冲高回落确认。15 分钟信号后按下一根开盘模拟卖出，仅用本轮净回款接回。",
	friction: "假设双边各收佣金万 2.5（最低 5 元）、过户费十万分之一，卖出印花税万 5，单边滑点万 5。",
} as const;

type Sample = Omit<StudyRow, "label" | "net">;
type RecordSet = Omit<Research, "rows"> & { rows: Sample[] };

// summary.csv (test, plus train.pnl) and hk/summary.csv (main, one tick, HK$5 minimum).
// missed counts only unpaired days closing above the sale, not all incomplete rounds.
const studies: RecordSet[] = [
	{
		...aShare,
		code: "300502",
		name: "新易盛",
		qty: 100,
		trainSelected: "C",
		note: "只有 C 通过前段筛选。后段 5 笔接回的差价未抵消 2 次卖飞。连续模拟中，11 月 23 日卖出的份额到期末仍未接回。",
		rows: [
			{ key: "A", trainingNet: -2018.39, sold: 14, paired: 10, missed: 3, locked: 2581.45, open: -1458.24, carry: 2114.99 },
			{ key: "B", trainingNet: -2186.08, sold: 10, paired: 7, missed: 2, locked: 2852.42, open: -3358.76, carry: 2986.39 },
			{ key: "C", trainingNet: 4701.50, sold: 7, paired: 5, missed: 2, locked: 1958.97, open: -4424.58, carry: -549.15 },
		],
	},
	{
		...aShare,
		code: "002837",
		name: "英维克",
		qty: 100,
		trainSelected: "无",
		note: "三种规则均未通过前段筛选。后段 C 有 6 次接回，另外 2 次卖飞抵消了价差。小幅波动时尤其要核对最低佣金。",
		rows: [
			{ key: "A", trainingNet: -912.44, sold: 12, paired: 6, missed: 5, locked: 247.13, open: -568.49, carry: -209.96 },
			{ key: "B", trainingNet: -561.45, sold: 8, paired: 6, missed: 2, locked: 268.29, open: -360.43, carry: -227.26 },
			{ key: "C", trainingNet: -273.68, sold: 8, paired: 6, missed: 2, locked: 264.39, open: -264.48, carry: -206.25 },
		],
	},
	{
		...aShare,
		code: "301566",
		name: "达利凯普",
		qty: 100,
		trainSelected: "无",
		note: "三种规则均未通过前段筛选。每次只滚动 100 股时，双边最低佣金占比较高。后段 A 的连续差额不足 1 元。",
		rows: [
			{ key: "A", trainingNet: -472.38, sold: 12, paired: 6, missed: 4, locked: 90.20, open: -253.55, carry: 0.39 },
			{ key: "B", trainingNet: -386.70, sold: 11, paired: 6, missed: 3, locked: 84.33, open: -172.66, carry: -3.53 },
			{ key: "C", trainingNet: -40.49, sold: 11, paired: 6, missed: 3, locked: 86.31, open: -183.67, carry: -18.52 },
		],
	},
	{
		...aShare,
		code: "688008",
		name: "澜起科技",
		qty: 200,
		trainSelected: "无",
		note: "三种规则均未通过前段筛选。200 股仅是科创板对照样本，后段三种规则的连续账本均落后于持有。",
		rows: [
			{ key: "A", trainingNet: -1688.40, sold: 9, paired: 4, missed: 5, locked: 1617.26, open: -5765.14, carry: -2352.83 },
			{ key: "B", trainingNet: -4379.10, sold: 10, paired: 6, missed: 4, locked: 2235.49, open: -4805.77, carry: -1696.35 },
			{ key: "C", trainingNet: -13172.46, sold: 9, paired: 5, missed: 4, locked: 1888.66, open: -6279.64, carry: -2258.97 },
		],
	},
	{
		market: "hk",
		period,
		code: "09988",
		name: "阿里巴巴-W",
		qty: 100,
		trainSelected: "未筛选",
		note: "参考汇率冻结时，7 次模拟卖出均未在当日接回。正差额全来自未接回估值。连续账本只卖出一次，期末仍未接回。需核实券商卖款可用规则。",
		assumption: "深港通两种资金假设。5 分钟线涨至昨收上方 2% 后模拟卖出，回落 2% 后另等企稳再尝试接回。港元即时复用情形未测连续账本。",
		friction: "按深港通汇率折人民币，含双边印花税和规费。佣金假设单边万 3（最低 5 港元），单边滑点一格。参考汇率预冻结与实际结算分开计算。",
		rows: [
			{ key: "reference", trainingNet: null, sold: 7, paired: 0, missed: 2, locked: 0, open: 208.07, carry: -217.43 },
			{ key: "netHKD", trainingNet: null, sold: 7, paired: 2, missed: 2, locked: 243.41, open: -314.44, carry: null },
		],
	},
];

/** Explicit exchanges must agree with the instrument. Never infer a code from a partial name. */
export function resFor(code: string): Research | undefined {
	const match = /^(sh|sz|hk)?(\d{5,6})(?:\.(sh|sz|hk))?$/i.exec(code.trim());
	if (!match || (match[1] && match[3]))
		return undefined;
	const study = studies.find(s => s.code === match[2]);
	if (!study)
		return undefined;
	const exchange = (match[1] || match[3])?.toLowerCase();
	const expected = study.market === "hk" ? "hk" : study.code.startsWith("6") ? "sh" : "sz";
	if (exchange && exchange !== expected)
		return undefined;
	return {
		...study,
		rows: study.rows.map(r => ({
			...r,
			label: labels[r.key],
			net: (Math.round(r.locked * 100) + Math.round(r.open * 100)) / 100,
		})),
	};
}
