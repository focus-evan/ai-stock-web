import { useState } from "react";
import { cash } from "./plan";

function RiskBudget() {
	const [base, setBase] = useState("");
	const [now, setNow] = useState("");
	const [risk, setRisk] = useState("");
	const diff = Number(base) - Number(now);
	const limit = Number(risk);
	const valid = Number(base) > 0 && now.trim() !== "" && Number(now) >= 0 && limit > 0 && [diff, limit].every(Number.isFinite);
	return (
		<details className="td-fold">
			<summary>我还能承受多少波动</summary>
			<p>按券商人民币总净值填写，含现金和港股。剔除出入金，保持同一口径。输入只用于本次计算，离开页面后不保存。</p>
			<div className="td-fields">
				<label>
					起始净值（元）
					<input inputMode="decimal" type="number" min="0" value={base} onChange={e => setBase(e.target.value)} />
				</label>
				<label>
					当前净值（元）
					<input inputMode="decimal" type="number" min="0" value={now} onChange={e => setNow(e.target.value)} />
				</label>
				<label>
					亏损预警金额（元）
					<input inputMode="decimal" type="number" min="0" value={risk} onChange={e => setRisk(e.target.value)} />
				</label>
			</div>
			{valid && (
				<p aria-live="polite">
					净值变化
					{cash(-diff)}
					{" "}
					元 ·
					{diff >= limit ? "已达预警，优先检查仓位和流动性。" : `距预警还差 ${cash(limit - diff)} 元。`}
					预警无法保证损失上限。
				</p>
			)}
		</details>
	);
}

export default function Method({ spread = false }: { spread?: boolean }) {
	return (
		<section className="td-panel td-method">
			<h2>做 T 前，先和不动比较</h2>
			<p>先卖出可卖的旧仓，再用这笔回款买回。允许全卖的账户也要等价格确认，全卖会暂时没有这只股票。单边上涨可能卖飞，持续下跌接回后仍有亏损。</p>
			<details className="td-fold">
				<summary>晨报和页面的三种结论怎么看</summary>
				<p>标为「仅作提醒」的行业长期走势和估值不单独限制做 T。当天板块是否走弱、资金是否流出仍会影响卖出和买回。公司经营风险、重大事件和过期数据仍需先核实。补仓规则保持不变。</p>
				<p>禁止做T表示当前有明确限制，例如底仓保护、风险事件或回款不足。先处理具体原因。</p>
				<p>等待做T表示证据未齐或还没触发。盘前预案只供观察，盘中进入价区后仍须核对两次报价、盘口和风险。</p>
				<p>
					建议做T只在当日有效确认期间展示。卖出后的预计回补区间会按实际成交重新计算，须等待独立的回补确认。股数以券商可用数量为准。
					{spread ? "买回并登记后可以继续找下一轮机会，不限每天几只或每月几次。" : "当天最多操作两只。"}
				</p>
			</details>
			<RiskBudget />
			<details className="td-fold">
				<summary>哪些情况到了价格也要等</summary>
				<p>先看当天盘前报告、外盘和期指风险，再看沪深300或恒生指数。指数跌幅达到 1.5% 时暂停做 T。A 股核对所属行业的涨跌和资金方向，港股沿用个股研究里的行业结论。</p>
				{spread
					? <p>从高点回落 8% 或收盘跌破 16 日均线时暂停补仓。做 T 继续看盘中差价，涨回成本也会继续跟踪。两次报价都要在区间内，卖出等冲高回落，买回等回落后反弹。</p>
					: <p>短期看 3 日与 16 日均线。中期看 60 日均线近 5 日变化，长期看 120 日均线近 20 日变化。股价同时低于两条下行均线时先查风险。只要有一个周期逆着本次操作，平价就不能算转向。</p>}
				<p>个股资金净流入时，若股价上涨并跑赢大盘，或行业同步走强，就暂停卖出。净流出时，若个股落后大盘或行业同步转弱，就暂停买回。资金净占比只能辅助判断。以上参数用于风险过滤，尚无完整盘中收益验证。</p>
				{spread
					? <p>历史模拟和中长期走势只作提醒。没买回的模拟交易也会记入复盘。实际卖出后只跟踪这笔买回，不能重复卖出。</p>
					: <p>新一轮卖出还要通过历史回放，默认至少完成 8 轮。样本不足时继续显示观察区和到价记录。已有卖出回款的仓位单独核对买回条件。</p>}
			</details>
			<details className="td-fold">
				<summary>从开盘到收盘，分四步核对</summary>
				<ol>
					<li>
						<b>盘前</b>
						{" "}
						核对昨收、复权、公告、仓位和券商可卖数量。没有可卖底仓或当日预案就等待。
					</li>
					<li>
						<b>先卖后买</b>
						{" "}
						只有冲高后不再抬高、卖价区间有效、风险核验通过才复核。买一是能否卖出的参考。间隔 45 至 180 秒，两次有效报价确认。突破取消线就放弃。
					</li>
					<li>
						<b>已卖待接</b>
						{" "}
						只用实际净回款，卖一不得超过回补上限。回落后还要连续止跌。跌破暂停线、报价过期或净回款不足就不接。不要强行在收盘前买回。
					</li>
					<li>
						<b>收盘</b>
						{" "}
						记录成交价、股数和费用。未接回部分用净卖出款减去同股数收盘市值，单独看相对持有的得失。不能把卖出回款当作已赚的差价。
					</li>
				</ol>
				<p>先买后卖的正 T 需要额外现金和可卖旧仓。A 股当日买入部分不能当日卖出。港股的交易单位、费用和币种不同，分开核对。只要交易逻辑已破坏，先评估持有风险。</p>
			</details>
			<details className="td-fold">
				<summary>实测三种反 T 方法 · 未见稳定优势</summary>
				<p>2026 年 10 月 16 日至 12 月 11 日，四只 A 股的 41 个完整交易日。按新浪 5 分钟行情独立重演，每股每天至多一轮。以原仓不动为零，未接回也按收盘市值计入。</p>
				<div className="td-study">
					{[
						["涨 2% 即卖", "39 / 99", "−34.98"],
						["再等回落", "36 / 95", "−56.21"],
						["偏离日内均价", "20 / 51", "−172.33"],
					].map(([title, rate, bp]) => (
						<div key={title}>
							<b>{title}</b>
							<span>
								{rate}
								{" "}
								接回 / 卖出
							</span>
							<strong>
								平均
								{bp}
								{" "}
								基点
							</strong>
						</div>
					))}
				</div>
				<p>每笔相对收益按昨收参考价乘滚动股数计算本金，仅对模拟卖出日求平均。100 基点等于 1%。第一种在涨幅触及 2% 后下一根开盘模拟卖出，第二种再等另一根收盘跌破前一根低点。两者都等跌到卖价下方 2% 后再确认反弹。第三种用当日累计成交额除以成交量计算均价，偏离达到 1.5% 后等回落，并过滤强势走势。</p>
				<p>假设单边佣金万 2.5、最低 5 元，过户费万 0.1，卖出印花税万 5，单边滑点万 5。每次 100 股，科创板样本 200 股。未模拟挂单队列和部分成交。这是固定样本的研究，未用于触发交易。</p>
			</details>
			<details className="td-fold">
				<summary>交易规则与研究来源</summary>
				<div className="td-sources">
					<a target="_blank" rel="noopener noreferrer" href="https://www.sciencedirect.com/science/article/pii/S1544612318307414">中国股市的日内动量与反转</a>
					<a target="_blank" rel="noopener noreferrer" href="https://www.nber.org/papers/w30917">流动性、波动率与短期反转</a>
					<a target="_blank" rel="noopener noreferrer" href="https://data.eastmoney.com/bkzj/hy.html">东方财富 · 行业资金流向</a>
					<a target="_blank" rel="noopener noreferrer" href="https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/c_20260424_10816482.shtml">上交所 · 回转交易限制和申报数量</a>
					<a target="_blank" rel="noopener noreferrer" href="https://www.szse.cn/marketServices/deal/payFees/index.html">深交所 · 交易费用</a>
					<a target="_blank" rel="noopener noreferrer" href="https://www.hkex.com.hk/services/rules-and-forms-and-fees/fees/securities-%28hong-kong%29/trading/transaction?sc_lang=en">港交所 · 港股费用</a>
					<a target="_blank" rel="noopener noreferrer" href="https://www.szse.cn/aboutus/research/secuities/documents/P020180328493900861435.pdf">深交所研究 · T+1 下的典型日内账户</a>
					<a target="_blank" rel="noopener noreferrer" href="https://www.cambridge.org/core/journals/journal-of-financial-and-quantitative-analysis/article/abs/retail-trading-and-return-predictability-in-china/37449FE025B0DA87A92A9BF9D30ED0FF">JFQA · 中国个人交易者与交易成本</a>
				</div>
			</details>
		</section>
	);
}
