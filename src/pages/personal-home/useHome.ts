import type { Checked, Radar } from "./model";
import { fetchUnwindPlans } from "#src/api/strategy";
import { fetchWildmanHoldings } from "#src/api/wildman";
import { beijingTime, timestamp } from "#src/components/UnwindTrackingPanel/strategy-time";
import { useEffect, useRef, useState } from "react";
import { parseRadar, radarBase, reconcile } from "./model";

export function useHome(enabled = true) {
	const [refresh, trigger] = useState(0);
	const [clock, setClock] = useState(Date.now);
	const [book, setBook] = useState<Checked | null>(null);
	const [radar, setRadar] = useState<Radar | null>(null);
	const [radarDone, setRadarDone] = useState(false);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [read, setRead] = useState("");
	const offset = useRef(0);
	useEffect(() => {
		if (!enabled) {
			setBook(null);
			setRadar(null);
			setRadarDone(false);
			setRead("");
			setError("");
			setLoading(true);
			return;
		}
		let version = 0;
		let closed = false;
		let busy = false;
		let controller: AbortController | undefined;
		function reset() {
			version++;
			controller?.abort();
			busy = false;
			setBook(null);
			setRead("");
			setError("");
			setRadar(null);
			setRadarDone(false);
		}
		async function load() {
			if (busy || document.hidden || closed)
				return;
			const tag = ++version;
			const valid = () => !closed && version === tag;
			busy = true;
			setLoading(true);
			controller?.abort();
			controller = new AbortController();
			const { signal } = controller;
			// This is a public, same-origin ledger. Never send a token or render the report as markup.
			fetch(`${radarBase}forecast_log.jsonl`, { credentials: "omit", cache: "no-store", redirect: "error", signal })
				.then(res => res.ok ? res.text() : Promise.reject(new Error("情绪雷达读取失败")))
				.then((lines) => {
					if (valid())
						setRadar(parseRadar(lines, beijingTime(new Date(Date.now() + offset.current)).slice(0, 10)));
				})
				.catch(() => {
					if (valid())
						setRadar(null);
				})
				.finally(() => {
					if (valid())
						setRadarDone(true);
				});
			try {
				const [response, summary] = await Promise.all([fetchUnwindPlans(1, { ignoreLoading: true }), fetchWildmanHoldings(signal, true)]);
				if (!valid())
					return;
				const data = response.data;
				if (response.status !== "success" || !data || !("archived" in data) || !Array.isArray(data.archived))
					throw new Error("持仓与解套账本数据不完整");
				const checked = reconcile({ items: data.items, total: data.total, archived: data.archived }, summary);
				const server = timestamp(checked.active[0]?.execution?.server_time)?.getTime();
				offset.current = server ? server - Date.now() : 0;
				const when = Date.now() + offset.current;
				setClock(when);
				setBook(checked);
				setRead(beijingTime(new Date(when)));
				setError("");
			}
			catch {
				if (valid()) {
					setBook(null);
					setRead("");
					setError("暂时无法核对持仓与解套账本。已收起旧信号，请检查登录状态后重试。");
				}
			}
			finally {
				if (valid()) {
					setLoading(false);
					busy = false;
				}
			}
		}
		function onVisible() {
			reset();
			void load();
		}
		void load();
		const poll = window.setInterval(() => {
			void load();
		}, 60000);
		const ticker = window.setInterval(() => {
			if (!document.hidden)
				setClock(Date.now() + offset.current);
		}, 1000);
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			closed = true;
			controller?.abort();
			window.clearInterval(poll);
			window.clearInterval(ticker);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [enabled, refresh]);
	return { now: new Date(clock), book, read, loading, radar, radarDone, error, revision: refresh, refresh: () => trigger(n => n + 1) };
}
