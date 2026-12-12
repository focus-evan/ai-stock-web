import type { AppRouteRecordRaw } from "#src/router/types";
import ContainerLayout from "#src/layout/container-layout";
import { lazy } from "react";

const PersonalHome = lazy(() => import("#src/pages/personal-home"));
const handle = { title: "个人首页", icon: "UserOutlined", keepAlive: false };

const routes: AppRouteRecordRaw[] = [{
	path: "/personal-home",
	Component: ContainerLayout,
	handle: { ...handle, order: 1.1 },
	children: [{ index: true, Component: PersonalHome, handle }],
}];

export default routes;
