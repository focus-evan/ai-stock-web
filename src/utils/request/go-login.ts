import { useAuthStore } from "#src/store/auth";
import { loginPath } from "#src/router/extra-info";
import { rememberRoute } from "#src/utils/remember-route";

/**
 * 跳转到登录页面
 *
 * @returns 无返回值
 */
export function goLogin() {
	// 重置登录状态
	useAuthStore.getState().reset();
	// 跳转到登录页面，并带上需要记住的路由信息
	const hashMode = import.meta.env.VITE_ROUTER_MODE === "hash";
	const { pathname, search, hash } = window.location;
	const target = hashMode ? hash.slice(1) : pathname + search + hash;
	window.location.href = `${import.meta.env.BASE_URL}${hashMode ? "#" + loginPath : loginPath.slice(1)}${rememberRoute(target)}`;
}
