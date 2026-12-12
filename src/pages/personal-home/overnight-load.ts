import type { Feeds, Notices, RadarFeed } from "./overnight";
import { fetchInstitutionalPreview } from "#src/api/institutional-research";
import { request } from "#src/utils/request";

async function disclosures(signal: AbortSignal) {
	const result = await request.get("strategy/combined/watchlist/overnight-disclosures", {
		signal,
		retry: 0,
		timeout: 16000,
		ignoreLoading: true,
		cache: "no-store",
	}).json<{ status: string, data: Notices }>();
	return result.status === "success" ? result.data : undefined;
}
async function research(signal: AbortSignal) {
	const result = await fetchInstitutionalPreview({
		page: 1,
		page_size: 100,
		group: "all",
		institution: "",
		content_type: "",
	}, true, signal);
	return result.data;
}
async function technology(signal: AbortSignal): Promise<RadarFeed | undefined> {
	const response = await fetch("/research-library/content/global-tech-radar/latest.json", {
		credentials: "omit",
		cache: "no-store",
		redirect: "error",
		signal,
	});
	return response.ok ? response.json() : undefined;
}
export async function loadOvernight(parent: AbortSignal): Promise<Feeds> {
	const controller = new AbortController();
	const cancel = () => controller.abort();
	parent.addEventListener("abort", cancel, { once: true });
	const timer = window.setTimeout(cancel, 18000);
	const { signal } = controller;
	try {
		const [notices, articles, radar] = await Promise.allSettled([disclosures(signal), research(signal), technology(signal)]);
		return {
			notices: notices.status === "fulfilled" ? notices.value : undefined,
			research: articles.status === "fulfilled" ? articles.value : undefined,
			radar: radar.status === "fulfilled" ? radar.value : undefined,
		};
	}
	finally {
		window.clearTimeout(timer);
		parent.removeEventListener("abort", cancel);
	}
}
