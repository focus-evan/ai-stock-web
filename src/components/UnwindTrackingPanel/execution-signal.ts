import type { UnwindExecution, UnwindSignal } from "#src/api/strategy";
import { executionTime } from "./execution-presentation";

/** A stale or vetoed observation never becomes an instruction on another page. */
export function rotationClear(signal: UnwindSignal, now: number, version?: string) {
	const r = signal.rotation;
	if (!r)
		return version !== "unwind-execution-v3";
	const until = executionTime(r.valid_until || undefined);
	const at = executionTime(r.as_of);
	const fresh = Number.isFinite(at) && at <= now + 5000 && now - at < 120000 && until > now;
	const w = r.watch;
	const book = signal.action === "SELL" ? signal.quote?.bid : signal.quote?.ask;
	if (!w || !Number.isFinite(w.low) || !Number.isFinite(w.high) || w.low <= 0 || w.high < w.low || !book || book !== w.book)
		return false;
	const inZone = [book, signal.quote?.price, signal.limit_price].every(x => x != null && x >= w.low && x <= w.high);
	return inZone && !r.archived && r.blocks?.length === 0 && r.side === signal.action && fresh;
}

export function effectiveSignal(data: UnwindExecution | undefined, serverNow: number): UnwindSignal {
	const signal = data?.signal;
	const expiry = executionTime(signal?.valid_until);
	const live = signal?.phase === "intraday" && Number.isFinite(expiry) && serverNow < expiry;
	const action = signal && (signal.action === "BUY_BACK" || signal.action === "SELL");
	const age = serverNow - executionTime(signal?.quote?.as_of?.replaceAll("/", "-"));
	const veto = signal?.invalidated || signal?.risk_event || signal?.review_v2?.pending || signal?.risk_status === "blocked";
	const fresh = Number.isFinite(age) && age >= -5000 && age < 120000;
	const eligible = signal && !veto && !signal.suggested_action && signal.validation_status !== "shadow" && rotationClear(signal, serverNow, data?.plan?.version);
	if (!signal || !live || (action && (!eligible || !fresh))) {
		return { ...signal, action: "WAIT", label: "等待", shares: 0, limit_price: null, candidate: null, planned_shares: 0, next_check: null, target_price: undefined, buyback_target_price: undefined, reason: signal?.action === "WAIT" && signal.phase !== "intraday" ? signal.reason : "当前结果已过期或未通过核验，暂停操作" };
	}
	return signal;
}
