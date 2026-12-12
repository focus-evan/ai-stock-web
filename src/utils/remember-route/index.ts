import { loginPath } from "#src/router/extra-info";

/** Empty or invalid destinations go through the authenticated root to resolve the user's home. */
export function afterLogin(target: string | null) {
	if (!target?.startsWith("/") || target.startsWith("//") || target.includes("\\"))
		return "/";
	const path = target.split(/[?#]/, 1)[0].replace(/\/+$/, "");
	return path && path.toLowerCase() !== loginPath ? target : "/";
}

export function rememberRoute(target: string) {
	const path = afterLogin(target);
	return path === "/" ? "" : `?redirect=${encodeURIComponent(path)}`;
}
