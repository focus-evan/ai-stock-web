import type { AppRouteRecordRaw } from "#src/router/types";
import personalHome from "#src/router/routes/modules/personal-home";
import { addRouteIdByPath } from "#src/router/utils/add-route-id-by-path";
import { defaultHome, ensurePersonalHomeRoute } from "#src/router/utils/ensure-personal-home-route";
import { afterLogin, rememberRoute } from "#src/utils/remember-route";
import { flattenRoutes } from "#src/router/utils/flatten-routes";
import { generateMenuItemsFromRoutes } from "#src/router/utils/generate-menu-items-from-routes";
import { generateRoutesByFrontend } from "#src/router/utils/generate-routes-from-frontend";
import { matchRoutes } from "react-router";
import { describe, expect, it, vi } from "vitest";

vi.mock("#src/layout/container-layout", () => ({ default: () => null }));

const entry = "/personal-home";
const source = "/short-term-strategy/stock-analysis";
const home: AppRouteRecordRaw = { path: "/home", handle: { title: "首页" } };
const analysis: AppRouteRecordRaw = { path: source, handle: { title: "个股分析" } };
const resolve = (routes: AppRouteRecordRaw[], roles: string[] = []) => ensurePersonalHomeRoute(routes, personalHome, roles);

describe("个人首页访问与菜单", () => {
	it("selects a landing page only after filtering routes", () => {
		expect(defaultHome(flattenRoutes(resolve([home, analysis])))).toBe(entry);
		expect(defaultHome(flattenRoutes(resolve([home])))).toBe("/home");
		expect(defaultHome(flattenRoutes(resolve([home, { ...analysis, handle: { title: '分析', roles: ['staff'] } }])))).toBe("/home");
	});

	it("returns to the root by default and honors explicit local links after login", () => {
		for (const target of [null, "", "/", "/login", "/login?redirect=/home", "//example.com", "/\\example.com", "https://example.com"])
			expect(afterLogin(target)).toBe("/");
		for (const path of [entry, entry + "?tab=douyin", source + "?tab=t-daily&symbol=a%2Bb#plan"]) {
			const params = new URLSearchParams(rememberRoute(path));
			expect(afterLogin(params.get("redirect"))).toBe(path);
		}
		expect(rememberRoute("/")).toBe("");
	});

	it("treats saved system home URLs as default entry at login, without removing the system page", () => {
		for (const old of ["/home", "/home/", "/HOME", "/home?from=bookmark", "/home#top"]) {
			expect(rememberRoute(old)).toBe("");
			expect(afterLogin(new URLSearchParams("redirect=" + encodeURIComponent(old)).get("redirect"))).toBe("/");
		}
		const routes = resolve([home, analysis]);
		expect(defaultHome(flattenRoutes(routes))).toBe(entry);
		expect(matchRoutes(routes, "/home")?.at(-1)?.route).toBe(home);
	});

	it("keeps the original home and adds one uncached index page for an authorized backend menu", () => {
		const routes = resolve([home, {
			path: "/short-term-strategy",
			handle: { title: "短线战法" },
			children: [analysis],
		}]);
		expect(routes[0]).toBe(home);
		expect(resolve(routes)).toBe(routes);
		expect(matchRoutes(routes, entry)).toMatchObject([{ route: { id: entry } }, { route: { id: `${entry}/`, index: true } }]);
		const flat = flattenRoutes(routes);
		expect(flat[entry].handle.keepAlive).toBe(false);
		expect(flat[`${entry}/`].handle.keepAlive).toBe(false);
		expect(generateMenuItemsFromRoutes(routes).filter(m => m.key === entry)).toMatchObject([{ label: "个人首页" }]);
	});

	it("reuses an authorized local module and drops it when the stock route is filtered out", () => {
		const routes = addRouteIdByPath([home, { ...analysis, handle: { title: "个股分析", roles: ["reader"] } }, ...personalHome]);
		const allowed = generateRoutesByFrontend(routes, ["reader"]);
		expect(resolve(allowed, ["reader"])).toBe(allowed);
		expect(resolve(generateRoutesByFrontend(routes, []))).toEqual([routes[0]]);
	});

	it("does not grant access via wildcard, unrelated route, iframe or external link", () => {
		for (const route of [
			{ path: "*", handle: { title: "404" } },
			{ path: "/short-term-strategy/portfolio", handle: { title: "策略组合" } },
			{ path: source, handle: { title: "外链", externalLink: "https://example.com" } },
			{ path: source, handle: { title: "内嵌", iframeLink: "https://example.com" } },
		]) {
			expect(resolve([home, route])).toEqual([home, route]);
		}
	});

	it("rejects a menu folder that the guard would redirect to the not-found page", () => {
		const folder: AppRouteRecordRaw = {
			path: source,
			handle: { title: "目录" },
			children: [{ path: "other", handle: { title: "子页" } }],
		};
		expect(resolve([folder])).toEqual([folder]);
	});

	it("checks the full stock route hierarchy and stricter explicit backend permissions", () => {
		const restricted: AppRouteRecordRaw = {
			path: "/short-term-strategy",
			handle: { title: "策略", roles: ["research"] },
			children: [{
				path: "stock-analysis",
				handle: { title: "个股分析" },
				children: [{ index: true, handle: { title: "个股分析", roles: ["reader"] } }],
			}],
		};
		const custom: AppRouteRecordRaw = { path: entry, handle: { title: "专属主页", roles: ["vip"], hideInMenu: true } };
		const original = [home, restricted, custom];
		for (const roles of [["research", "vip"], ["reader", "vip"], ["reader", "research"]])
			expect(resolve(original, roles)).toEqual([home, restricted]);
		expect(resolve(original, ["research", "reader", "vip"])).toBe(original);
		expect(resolve([home, custom], ["vip"])).toEqual([home]);
		expect(original).toHaveLength(3);
	});
});
