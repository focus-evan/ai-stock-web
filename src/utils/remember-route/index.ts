import { loginPath } from "#src/router/extra-info";

/** Empty or invalid destinations go through the authenticated root to resolve the user's home. */
export function afterLogin(target: string | null) {
	if (!target?.startsWith("/") || target.startsWith("//") || target.includes("\\"))
		return "/";
	const path = target.split(/[?#]/, 1)[0].replace(/\/+$/, "").toLowerCase();
	// Old home bookmarks and saved login URLs should resolve after permissions load.
	// An authenticated user can still deliberately visit the system workspace.
	if (!path || path === loginPath || path === import.meta.env.VITE_BASE_HOME_PATH)
		return "/";
	return target;
}

export function rememberRoute(target: string) {
	const path = afterLogin(target);
	return path === "/" ? "" : `?redirect=${encodeURIComponent(path)}`;
}
