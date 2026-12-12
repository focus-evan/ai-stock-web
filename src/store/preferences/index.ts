import type { LanguageType } from "#src/locales";
import type { PreferencesState, ThemeType } from "./types";

import { SIDE_NAVIGATION } from "#src/layout/widgets/preferences/blocks/layout/constants";
import { BRAND_PRIMARY, BRAND_RADIUS } from "#src/styles/theme/brand";
import { getAppNamespace } from "#src/utils/get-app-namespace";

import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * 默认偏好设置
 */
export const DEFAULT_PREFERENCES = {
	/* ================== General ================== */
	watermark: false,
	watermarkContent: "react-antd-admin",
	enableBackTopButton: true,
	pageLayout: "layout-right",
	enableBackendAccess: true,
	enableFrontendAceess: true,
	language: "zh-CN",
	enableDynamicTitle: true,
	enableCheckUpdates: true,
	checkUpdatesInterval: 1,

	/* ================== Theme ================== */
	theme: "auto",
	colorBlindMode: false,
	colorGrayMode: false,
	themeRadius: BRAND_RADIUS,
	builtinTheme: "red",
	themeColorPrimary: BRAND_PRIMARY,

	/* ================== Animation ================== */
	transitionProgress: true,
	transitionLoading: true,
	transitionEnable: true,
	transitionName: "fade-slide",

	/* ================== Layout ================== */
	navigationStyle: SIDE_NAVIGATION,

	/* ================== Tabbar ================== */
	tabbarEnable: true,
	tabbarShowIcon: true,
	tabbarPersist: true,
	tabbarDraggable: true,
	tabbarStyleType: "chrome",
	tabbarShowMore: true,
	tabbarShowMaximize: true,

	/* ================== Sidebar ================== */
	sidebarEnable: true,
	sidebarWidth: 210,
	sideCollapsedWidth: 56,
	sidebarCollapsed: false,
	sidebarCollapseShowTitle: true,
	sidebarExtraCollapsedWidth: 48,
	firstColumnWidthInTwoColumnNavigation: 80,
	sidebarTheme: "dark",
	accordion: true,

	/* ================== Footer ================== */
	enableFooter: true,
	fixedFooter: true,
	companyName: "Condor Hero",
	companyWebsite: "http://github.com/condorheroblog/",
	copyrightDate: "2023",
	ICPNumber: "",
	ICPLink: "",
} satisfies PreferencesState;

/** Upgrade the visual defaults once without losing language, tabs or layout choices. */
export function migrateBrandPreferences(persisted: unknown, version = 0) {
	const previous = persisted && typeof persisted === "object" ? persisted as Partial<PreferencesState> : {};
	const accent = previous.themeColorPrimary?.toLowerCase();
	// Version 2 used #2563eb by default. #1677ff is an explicit Blue preset in that version.
	const legacyDefault = !accent || accent === "#2563eb" || (version < 2 && ["#cf233e", "#1677ff"].includes(accent));
	const hasCustomAccent = (previous.builtinTheme === "custom" && !!accent) || !legacyDefault;
	return {
		...previous,
		builtinTheme: hasCustomAccent ? previous.builtinTheme ?? "custom" : "red" as const,
		themeColorPrimary: hasCustomAccent ? previous.themeColorPrimary! : BRAND_PRIMARY,
		themeRadius: (version < 2 && previous.themeRadius === 6) || previous.themeRadius == null ? BRAND_RADIUS : previous.themeRadius,
		sidebarTheme: previous.sidebarTheme ?? "dark" as const,
	};
}

/**
 * 偏好设置操作接口
 */
interface PreferencesAction {
	reset: () => void
	changeSiteTheme: (theme: ThemeType) => void
	changeLanguage: (language: LanguageType) => void
	setPreferences: {
		// 单个 key-value 更新
		<T>(key: string, value: T): void
		// 对象形式批量更新
		<T extends Partial<PreferencesState>>(preferences: T): void
	}
}

/**
 * 偏好设置状态管理
 */
export const usePreferencesStore = create<
	PreferencesState & PreferencesAction
>()(
	persist(
		set => ({
			...DEFAULT_PREFERENCES,

			/**
			 * 更新偏好设置
			 */
			setPreferences: (...args: any[]) => {
				if (args.length === 1) {
					const preferences = args[0];
					set(() => {
						return { ...preferences };
					});
				}
				else if (args.length === 2) {
					const [key, value] = args;
					set(() => {
						return { [key]: value };
					});
				}
			},

			/**
			 * 更新主题
			 */
			changeSiteTheme: (theme) => {
				set(() => {
					return { theme };
				});
			},

			/**
			 * 更新语言
			 */
			changeLanguage: (language) => {
				set(() => {
					return { language };
				});
			},

			/**
			 * 重置状态
			 */
			reset: () => {
				set(() => {
					return { ...DEFAULT_PREFERENCES };
				});
			},
		}),
		{
			name: getAppNamespace("preferences"),
			version: 3,
			migrate: migrateBrandPreferences,
		},
	),
);
