import logo from "#src/assets/svg/logo.svg?url";
import { defaultHome } from "#src/router/utils/ensure-personal-home-route";
import { useAccessStore } from "#src/store/access";
import { clsx } from "clsx";
import { useNavigate } from "react-router";
import { headerHeight } from "../../constants";

export interface LogoProps {
	sidebarCollapsed: boolean
	className?: string
}

export function Logo({ sidebarCollapsed, className }: LogoProps) {
	const navigate = useNavigate();
	const home = useAccessStore(state => defaultHome(state.flatRouteList));
	return (
		<button
			type="button"
			aria-label="AI STOCK 首页"
			style={{ height: headerHeight }}
			className={clsx("app-brand", className)}
			onClick={() => navigate(home)}
		>
			<img src={logo} alt="" width={32} height={32} />
			{!sidebarCollapsed && (
				<span className="app-brand-wordmark">
					AI STOCK
					<span>智能投研工作台</span>
				</span>
			)}
		</button>
	);
}
