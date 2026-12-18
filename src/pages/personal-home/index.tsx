import type { CSSProperties } from "react";
import type { Card, Checked, Radar, Totals } from "./model";
import { Detail } from "#src/components/DailyRotation";
import Method from "#src/components/DailyRotation/Method";
import { cash, positive, session, tierTitles } from "#src/components/DailyRotation/plan";
import { beijingTime } from "#src/components/UnwindTrackingPanel/strategy-time";
import { useUserStore } from "#src/store/user";
import { ArrowRightOutlined, EyeInvisibleOutlined, EyeOutlined, ReloadOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Skeleton, theme } from "antd";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { brokerSummary } from "./broker";
import { DouyinFeed } from "./DouyinFeed";
import { converted, market, prioritized, radarBase } from "./model";
import { Overnight } from "./OvernightPanel";
import { resFor, studyDisclaimer } from "./research";
import { useHome } from "./useHome";
import "./style.css";

const analysis = "/short-term-strategy/stock-analysis?tab=";
const signed = (n?: number | null) => (n != null && n > 0 ? "+" : "") + cash(n);
const tone = (n?: number | null) => !n ? "" : n > 0 ? "ph-profit" : "ph-loss";

function Balance({ group }: { group: Totals }) {
	const { amount, lifetime, floating, closed, reduction, dates } = group;
	const cn = group.unit === "CNY";
	return (
		<article className="ph-box ph-balance">
			<div className="ph-between">
				<h3>
					{cn ? "A 股" : "港股"}
					{" "}
					<span>
						·
						{cn ? "人民币" : "港元"}
					</span>
				</h3>
				<small>
					{group.total}
					{" "}
					只在持 ·
					{" "}
					{group.archived}
					{" "}
					只清仓
				</small>
			</div>
			<small>
				{group.stale ? "历史市值" : "持仓市值"}
				{" "}
				·
				{" "}
				{dates.length === 1 ? dates[0] : dates.length ? "日期不齐，暂停合计" : "暂无基准日"}
			</small>
			<strong className="ph-amount">{cash(amount)}</strong>
			<div className="ph-numbers">
				<div>
					<small>累计损益</small>
					<b className={tone(lifetime)}>{signed(lifetime)}</b>
				</div>
				<div>
					<small>持仓浮动</small>
					<b className={tone(floating)}>{signed(floating)}</b>
				</div>
				<div>
					<small>在持 T 降本</small>
					<b>{signed(reduction)}</b>
				</div>
			</div>
			<div className="ph-tail">
				<span>
					清仓损益
					{signed(closed)}
				</span>
				<span>{lifetime == null ? "累计待核" : lifetime >= 0 ? "登记累计已回本" : `回本还差 ${cash(-lifetime)}`}</span>
			</div>
		</article>
	);
}

function BrokerSnapshot({ book }: { book: Checked }) {
	const snap = brokerSummary(book);
	if (!snap)
		return null;
	return (
		<section className="ph-box ph-broker" aria-label="券商持仓快照">
			<div className="ph-between">
				<h3>
					券商持仓快照
					<span>· 人民币</span>
				</h3>
				<small>
					{snap.recorded}
					{" "}
					整理 ·
					{" "}
					{book.active.length}
					{" "}
					只在持
				</small>
			</div>
			<div className="ph-numbers">
				<div>
					<small>持仓盈亏</small>
					<b className={tone(snap.pnl)}>{signed(snap.pnl)}</b>
				</div>
				<div>
					<small>持仓收益率</small>
					<b className={tone(snap.pnl)}>
						{signed(snap.rate)}
						%
					</b>
				</div>
				<div>
					<small>持仓市值</small>
					<b>{cash(snap.market)}</b>
				</div>
				<div>
					<small>持仓成本 · 反推</small>
					<b>{cash(snap.cost)}</b>
				</div>
			</div>
			<details>
				<summary>查看分账户成本和盈亏</summary>
				{snap.accounts.map(group => (
					<article key={group.account}>
						<h3>
							账户
							{group.account}
							{" "}
							<span>
								·
								{group.count}
								{" "}
								只 · 盈亏
								{signed(group.pnlCny)}
								{" "}
								元
							</span>
						</h3>
						{group.rows.map(row => (
							<div key={row.code} className="ph-between">
								<div>
									<strong>{row.name}</strong>
									{" "}
									·
									{" "}
									{row.shares}
									{" "}
									股
									<small>
										成本
										{cash(row.cost, 3)}
										{" "}
										· 截图价
										{cash(row.price, 3)}
									</small>
								</div>
								<div className={tone(row.pnl)}>
									{signed(row.pnl)}
									{" "}
									{row.code.length === 5 ? "港元" : "元"}
									<small>
										{signed(row.rate)}
										%
									</small>
								</div>
							</div>
						))}
					</article>
				))}
				<p>按截图可见持仓和券商盈亏核算，港股采用账户人民币汇总。持仓成本为市值减持仓盈亏。未计现金或历史清仓，不与下方登记损益相加。</p>
			</details>
			<small>固定对账数据 · 下方为系统最新行情估值</small>
		</section>
	);
}

function Balances({ book }: { book: Checked }) {
	const a = market(book, "CNY");
	const h = market(book, "HKD");
	const [fx, setFx] = useState("");
	const combined = converted(a, h, Number(fx));
	const both = a.total > 0 && h.total > 0;
	const canCombine = converted(a, h, 1).amount != null;
	return (
		<>
			<BrokerSnapshot book={book} />
			<div className="ph-grid">
				{(a.total + a.archived > 0) && <Balance group={a} />}
				{(h.total + h.archived > 0) && <Balance group={h} />}
			</div>
			<details className="ph-account">
				<summary>{both ? "A/H 合并试算与核算口径" : "查看损益核算口径"}</summary>
				{both && (canCombine
					? (
						<div className="ph-fx">
							<label>
								1 港元折合人民币
								<input type="number" min="0" step="any" inputMode="decimal" placeholder="填写参考汇率" value={fx} onChange={e => setFx(e.target.value)} />
							</label>
							{combined.amount != null && (
								<div className="ph-numbers" aria-live="polite">
									<div>
										<small>折人民币市值</small>
										<b>{cash(combined.amount)}</b>
									</div>
									<div>
										<small>折人民币累计损益</small>
										<b>{signed(combined.lifetime)}</b>
									</div>
									<div>
										<small>仅靠这些持仓回本需涨</small>
										<b>{positive(combined.amount) && combined.lifetime != null ? `${cash(Math.max(0, -combined.lifetime / combined.amount * 100))}%` : "—"}</b>
									</div>
								</div>
							)}
						</div>
					)
					: <p>两地基准日期、持仓或报价未齐，暂不合并。</p>)}
				<p>市值按最新分析快照计算，不含现金。累计损益按登记的初始投入、成交净回款和剩余市值计算，已含减仓和已清仓损益，不能再加浮动盈亏或做 T 降本。未登记的交易、分红及费用可能造成偏差。手填汇率仅用于本页估算，不计持有期间汇兑差额。</p>
			</details>
		</>
	);
}

function MarketSignal({ data, today, loaded }: { data: Radar | null, today: string, loaded: boolean }) {
	const current = data?.date === today;
	const origin = data?.url || `${radarBase}latest.html`;
	return (
		<article className="ph-box ph-signal">
			<div className="ph-between">
				<h3>大盘情绪</h3>
				<a href={origin} target="_blank" rel="noopener noreferrer">原报告 ↗</a>
			</div>
			{!data
				? <p>{loaded ? "未取到预警，不能推断风险较低。" : "读取预警中…"}</p>
				: (
					<>
						<small>
							{data.date}
							{" "}
							·
							{" "}
							{current ? "当日盘前报告" : "历史报告，非今日信号"}
						</small>
						<div className="ph-warning">
							<span className={current ? "ph-active" : ""} />
							{data.warning}
						</div>
						<div className="ph-chips">
							{data.state && <span>{data.state}</span>}
							{data.score !== null && (
								<span>
									评分
									{cash(data.score, 1)}
								</span>
							)}
						</div>
						{data.outlook && <p>{data.outlook}</p>}
					</>
				)}
			<details>
				<summary>预警怎么用</summary>
				<p>
					原报颜色用于提示风险，不能直接换成卖点。集中跌停风险另在盘前简报核对。09:45 和 10:30 要区分低开与开盘后继续走弱，本页不将缺失的分时快照当作确认。
					{data?.missing && "原报资料有缺口或未标明完整性。"}
				</p>
			</details>
		</article>
	);
}

function ResearchView({ card }: { card: Card }) {
	const report = resFor(card.item.stock_code);
	const [picked, setPicked] = useState("");
	if (!report) {
		return (
			<div className="ph-box">
				<h2>{card.item.stock_name}</h2>
				<p>这只股票暂无独立回测，不能套用其他股票的结果。可返回今日计划查看现有预案。</p>
			</div>
		);
	}
	const row = report.rows.find(x => x.key === picked) || report.rows.find(x => x.key === report.trainSelected) || report.rows[0];
	return (
		<section className="ph-box ph-research">
			<div className="ph-between">
				<h2>
					{card.item.stock_name}
					{" "}
					· 卖飞风险
				</h2>
				<span className="ph-label">历史模拟</span>
			</div>
			<small>
				{report.period}
				{" "}
				· 每次
				{" "}
				{report.qty}
				{" "}
				股
			</small>
			<p>{report.note}</p>
			<div className="ph-switch">{report.rows.map(v => <button type="button" key={v.key} aria-pressed={row.key === v.key} onClick={() => setPicked(v.key)}>{v.label}</button>)}</div>
			<div className="ph-numbers">
				<div>
					<small>模拟卖出</small>
					<b>
						{row.sold}
						{" "}
						次
					</b>
				</div>
				<div>
					<small>当天接回</small>
					<b>
						{row.paired}
						{" "}
						次
					</b>
				</div>
				<div>
					<small>未接且收高</small>
					<b>
						{row.missed}
						{" "}
						次
					</b>
				</div>
			</div>
			<div className="ph-pairs">
				<div>
					<span>接回净额</span>
					<b>{signed(row.locked)}</b>
				</div>
				<div>
					<span>未接回相对差额</span>
					<b>{signed(row.open)}</b>
				</div>
				<div>
					<span>每天重置 · 相比持有</span>
					<b className={tone(row.net)}>{signed(row.net)}</b>
				</div>
				<div>
					<span>连续滚动 · 相比持有</span>
					<b className={tone(row.carry)}>{row.carry === null ? "未测试" : signed(row.carry)}</b>
				</div>
			</div>
			{row.trainingNet !== null && (
				<p>
					前 101 日按日重置差额
					{signed(row.trainingNet)}
					{" "}
					元。前段筛选入围：
					{report.trainSelected}
					。
				</p>
			)}
			<p>{studyDisclaimer}</p>
			<details>
				<summary>信号、成本与回补假设</summary>
				<p>{report.assumption}</p>
				<p>{report.friction}</p>
			</details>
		</section>
	);
}

function PositionView({ card, book }: { card: Card, book: Checked }) {
	const { item, px, gain, earnings, value, curr, gap, day, allowance, stale } = card;
	const total = market(book, curr).amount;
	const unit = card.hk ? "港元" : "元";
	const line = (label: string, txt: string) => (
		<div>
			<span>{label}</span>
			<b>{txt}</b>
		</div>
	);
	return (
		<section className="ph-box">
			<div className="ph-between">
				<h2>
					{item.stock_name}
					{" "}
					· 持仓核算
				</h2>
				<span className="ph-label">{unit}</span>
			</div>
			<small>
				{day || "日期待核"}
				{" "}
				·
				{" "}
				{stale ? "历史估值" : "最近分析快照"}
			</small>
			<div className="ph-pairs">
				{line("登记股数 / 基准股数", `${item.current_shares} / ${item.baseline_shares}`)}
				{line("快照价 / 有效成本", `${cash(px, 3)} / ${cash(item.effective_cost, 3)}`)}
				{line("市值", cash(value))}
				{line("同市场持仓占比", positive(total) && value !== null ? `${cash(value / total * 100)}%` : "—")}
				{line("在仓浮动盈亏", signed(gain))}
				{line("含登记成交累计损益", signed(earnings))}
				{line("剩余股份回本参考价", item.recovery?.available ? cash(item.recovery.remaining_breakeven_price, 3) : "待核")}
				{line("已卖待接", `${item.open_sold_shares} 股`)}
				{card.open && line("未接部分对比持有", signed(gap))}
				{!card.open && line("快照滚动额度（非指令）", `${allowance} 股`)}
			</div>
			<p>回本参考价按已登记净现金流和剩余股数估算，未扣未来卖出费用。未接部分按净卖出款与同股数快照市值比较，结果为负表示少赚或多亏。</p>
			{item.trades?.length > 0 && (
				<>
					<h3>近期登记</h3>
					{item.trades.slice(0, 6).map(t => (
						<div className="ph-trade" key={t.id}>
							<span>
								{t.trade_date}
								{" "}
								·
								{" "}
								{({ sell: "滚动卖", buy: "接回", reduce: "减仓", add: "补仓" })[t.side]}
							</span>
							<b>
								{t.shares}
								{" "}
								股 ×
								{" "}
								{cash(t.price, 3)}
							</b>
							<small>
								费用
								{cash(t.fees)}
							</small>
						</div>
					))}
				</>
			)}
		</section>
	);
}

function Workspace({ book, cards }: { book: Checked, cards: Card[] }) {
	const [pick, choose] = useState<number>();
	const [section, go] = useState("今日计划");
	const [filter, setFilter] = useState("全部");
	const navigate = useNavigate();
	const tiers: string[] = Object.values(tierTitles);
	const group = cards.filter(c => filter === "全部" || filter === tierTitles[c.tier] || (filter === "待接回" && c.open) || (filter === "有回测" && resFor(c.item.stock_code)) || (filter === "港股" && c.hk) || (filter === "A股" && !c.hk));
	const current = group.find(c => c.item.watchlist_id === pick) || group[0];
	const primary = cards.filter(c => c.open || c.confirmed);
	const focus = (id: number) => {
		choose(id);
		setFilter("全部");
		go("今日计划");
	};
	return (
		<>
			{primary.length > 0 && (
				<div className="ph-priority">
					{primary.map(c => (
						<button type="button" key={c.item.watchlist_id} onClick={() => focus(c.item.watchlist_id)}>
							{c.item.stock_name}
							{" "}
							·
							{c.confirmed
								? `${c.open ? "买回" : "卖出"} ${c.confirmed.shares} 股 · ${c.open ? "≤" : "≥"} ${c.hk ? "HK$" : "¥"}${cash(c.confirmed.price, c.hk ? 3 : 2)}`
								: `待接 ${c.item.open_sold_shares} 股 · 暂不买回`}
							{" "}
							<ArrowRightOutlined />
						</button>
					))}
				</div>
			)}
			<div className="ph-work">
				<section className="ph-box ph-list">
					<div className="ph-between">
						<h2>
							我的持仓
							<small>
								{cards.length}
								{" "}
								只
							</small>
						</h2>
						<Link to={`${analysis}watchlist`}>维护持仓</Link>
					</div>
					<div className="ph-switch">
						{["全部", ...tiers, "A股", "港股", "有回测", "待接回"].map(k => (
							<button
								type="button"
								key={k}
								aria-pressed={filter === k}
								onClick={() => {
									setFilter(k);
									choose(undefined);
								}}
							>
								{k}
								{tiers.includes(k) && ` ${cards.filter(c => tierTitles[c.tier] === k).length}`}
							</button>
						))}
					</div>
					{group.length === 0 && <p>此分类暂无记录。</p>}
					{group.length > 0 && (
						<label className="ph-picker">
							切换股票
							<select value={current.item.watchlist_id} onChange={e => choose(Number(e.target.value))}>
								{group.map(c => (
									<option key={c.item.watchlist_id} value={c.item.watchlist_id}>
										{c.item.stock_name}
										{" "}
										·
										{" "}
										{c.item.current_shares}
										{" "}
										股 ·
										{" "}
										{tierTitles[c.tier]}
									</option>
								))}
							</select>
						</label>
					)}
					<div className="ph-lines">
						{group.map(c => (
							<button type="button" key={c.item.watchlist_id} aria-pressed={current === c} onClick={() => choose(c.item.watchlist_id)}>
								<span>
									<b>{c.item.stock_name}</b>
									<small>
										{c.item.stock_code}
										{" "}
										·
										{" "}
										{c.item.current_shares}
										{" "}
										股
									</small>
								</span>
								<span>
									<b className={tone(c.earnings)}>{signed(c.earnings)}</b>
									<small>
										{tierTitles[c.tier]}
										{" "}
										·
										{" "}
										{c.hk ? "港元" : "元"}
									</small>
								</span>
							</button>
						))}
					</div>
				</section>
				{current && (
					<div className="ph-content t-desk">
						<div className="ph-switch ph-tabs">
							{["今日计划", "持仓盈亏", "卖飞研究"].map(k => <button type="button" key={k} aria-pressed={section === k} onClick={() => go(k)}>{k}</button>)}
						</div>
						{section === "今日计划" && <Detail key={current.item.watchlist_id} row={current} onLedger={() => navigate(`${analysis}unwind`)} />}
						{section === "持仓盈亏" && <PositionView card={current} book={book} />}
						{section === "卖飞研究" && <ResearchView card={current} key={current.item.watchlist_id} />}
					</div>
				)}
			</div>
		</>
	);
}

function Dashboard({ shared }: { shared: boolean }) {
	const [query] = useSearchParams();
	const feed = query.get("tab") === "douyin";
	const { book, now, error, read, loading, refresh, revision, radar, radarDone } = useHome(!feed);
	const [hidden, hide] = useState(false);
	const { token } = theme.useToken();
	const vars = {
		"--sa-bg": token.colorBgContainer,
		"--sa-border": token.colorBorderSecondary,
		"--sa-canvas": token.colorBgLayout,
		"--sa-soft": token.colorFillAlter,
		"--sa-muted": token.colorTextSecondary,
		"--sa-text": token.colorText,
		"--sa-accent": token.colorLink,
		"--sa-danger": token.colorError,
		"--sa-warning": token.colorWarning,
		"--ph-up": token.colorErrorText,
		"--ph-down": token.colorSuccessText,
	} as CSSProperties;
	const cards = book ? prioritized(book, now) : [];
	const pending = cards.filter(c => c.open).length;
	const ready = cards.filter(c => c.confirmed).length;
	const research = cards.filter(c => resFor(c.item.stock_code)).length;
	const day = beijingTime(now).slice(0, 10);
	const buys = cards.filter(c => c.confirmed && c.open).length;
	const mood = ready ? `买回 ${buys} 只 · 卖出 ${ready - buys} 只` : pending ? "已有卖出待接回，暂不操作" : session(now, false) === "周末" ? "周末休市，先复盘" : "暂无有效做 T 确认";
	return (
		<main className="ph-home" style={vars}>
			<header className="ph-top ph-between">
				<div>
					<h1>个人首页</h1>
					{!feed && (
						<small>
							{day}
							{" "}
							· 北京时间
							{read && ` · ${read.slice(11)} 读取`}
						</small>
					)}
				</div>
				{!feed && (
					<div className="ph-controls">
						<Button icon={hidden ? <EyeOutlined /> : <EyeInvisibleOutlined />} onClick={() => hide(!hidden)}>{hidden ? "显示" : "隐藏"}</Button>
						<Button icon={<ReloadOutlined />} loading={loading} onClick={refresh}>刷新</Button>
					</div>
				)}
			</header>
			<nav className="ph-navigation" aria-label="个人首页栏目">
				<Link to="/personal-home" replace aria-current={!feed ? "page" : undefined}>持仓与做 T</Link>
				<Link to="/personal-home?tab=douyin" replace aria-current={feed ? "page" : undefined}>抖音参考</Link>
			</nav>
			{feed
				? <DouyinFeed />
				: hidden
					? (
						<section className="ph-box ph-private">
							<SafetyCertificateOutlined />
							{" "}
							持仓与个人数据已隐藏
						</section>
					)
					: (
						<>
							<section className="ph-top-grid">
								<div className="ph-hero">
									<small>
										{shared ? "管理员共享组合" : "我的登记组合"}
										{" "}
										· 不连接券商下单
									</small>
									<h2>{error ? "持仓读取失败" : !book ? "正在核对持仓…" : book.issues.length ? "请先核对持仓账本" : !cards.length ? "尚无在持股票" : mood}</h2>
									{book && (
										<div className="ph-counts">
											<span>
												在持
												<b>{cards.length}</b>
											</span>
											<span>
												待接回
												<b>{pending}</b>
											</span>
											<span>
												有回测
												<b>{research}</b>
											</span>
										</div>
									)}
									<nav>
										<Link to={`${analysis}t-daily`}>
											每日做T
											<ArrowRightOutlined />
										</Link>
										<Link to={`${analysis}unwind`}>解套账本</Link>
										<Link to={`${analysis}portfolio`}>整体分析</Link>
									</nav>
								</div>
								<MarketSignal data={radar} loaded={radarDone} today={day} />
							</section>
							{error
								? <Alert showIcon type="error" message={error} action={<Button onClick={refresh}>重试</Button>} />
								: !book
									? <Skeleton active />
									: (
										<>
											{book.issues.length > 0 && <Alert showIcon type="warning" message="两份登记资料不一致，相关股票暂停展示，组合合计待核。" description={book.issues.join("、")} action={<Link to={`${analysis}watchlist`}>核对</Link>} />}
											<Overnight book={book} now={now} revision={revision} />
											<Balances book={book} />
											{cards.length === 0
												? <div className="ph-box"><Empty description="暂无已核对的在仓记录"><Link to={`${analysis}watchlist`}>打开自选盯盘</Link></Empty></div>
												: <Workspace book={book} cards={cards} />}
										</>
									)}
							<div className="t-desk"><Method /></div>
							<footer>
								持仓每分钟更新，隔夜消息每十分钟更新。登记持仓与券商可卖数量可能不同，交易前请核实。
								<Link to="/home">返回系统首页</Link>
							</footer>
						</>
					)}
		</main>
	);
}
export default function PersonalHome() {
	const id = useUserStore(s => s.id);
	const admin = useUserStore(s => s.username === "admin" || (s.roles || []).some(x => ["admin", "super", "super_admin"].includes(x)));
	return id ? <Dashboard key={String(id)} shared={admin} /> : <Skeleton active />;
}
