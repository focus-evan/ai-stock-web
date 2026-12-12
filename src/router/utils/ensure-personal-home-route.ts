import type { AppRouteRecordRaw } from "#src/router/types";
import { matchRoutes } from "react-router";
import { addRouteIdByPath } from "./add-route-id-by-path";

const analysis = "/short-term-strategy/stock-analysis";
const personal = "/personal-home";

/** Only use the final, permission-filtered routes. /home remains an explicit workspace. */
export function defaultHome(flatRoutes: Record<string, AppRouteRecordRaw>) {
	return flatRoutes[personal] ? personal : import.meta.env.VITE_BASE_HOME_PATH;
}

/** A wildcard or an external link is not an entitlement to the portfolio view. */
function branchFor(routes: AppRouteRecordRaw[], path: string) {
	const matches = matchRoutes(routes, path) ?? [];
	const page = matches.find(({ route, pathname }) =>
		route.path && !/[:*]/.test(route.path) && pathname.replace(/\/$/, "") === path);
	return page && { page: page.route, matches };
}

function withoutPage(routes: AppRouteRecordRaw[], page: AppRouteRecordRaw): AppRouteRecordRaw[] {
	return routes.filter(item => item !== page).map(item =>
		item.children ? { ...item, children: withoutPage(item.children, page) } : item);
}

/** Run after either menu provider, retaining any extra backend restrictions. */
export function ensurePersonalHomeRoute(routes: AppRouteRecordRaw[], bundled: AppRouteRecordRaw[], roles: string[]) {
	const stock = branchFor(routes, analysis);
	const existing = branchFor(routes, personal);
	const permits = (route: AppRouteRecordRaw) => {
		const { roles: required, externalLink, iframeLink } = route.handle;
		return !externalLink && !iframeLink && (!required?.length || required.some(role => roles.includes(role)));
	};
	if (!stock || stock.matches.at(-1)?.route.children?.some(child => !child.index)
		|| !stock.matches.every(({ route }) => permits(route)) || existing?.matches.some(({ route }) => !permits(route)))
		return existing ? withoutPage(routes, existing.page) : routes;

	if (existing)
		return routes;

	return [...routes, ...addRouteIdByPath(bundled)];
}
