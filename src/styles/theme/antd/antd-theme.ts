import type { ThemeConfig } from "antd";
import { BRAND_PRIMARY } from "../brand";

const sharedComponents: ThemeConfig["components"] = {
	Button: { fontWeight: 600, controlHeight: 36, controlHeightLG: 44, primaryShadow: "0 4px 12px rgba(191,32,54,.18)" },
	Card: { headerFontSize: 16, headerHeight: 54, paddingLG: 20 },
	Table: { cellPaddingBlock: 13, cellPaddingInline: 16, headerBorderRadius: 12, fontSize: 13 },
	Tabs: { titleFontSize: 14, titleFontSizeLG: 16, horizontalItemGutter: 28 },
	Statistic: { titleFontSize: 13, contentFontSize: 28 },
	Input: { controlHeight: 36, activeShadow: "0 0 0 3px rgba(191,32,54,.10)" },
	Select: { controlHeight: 36 },
	Modal: { borderRadiusLG: 16, titleFontSize: 18 },
	Menu: {
		itemHeight: 42,
		itemMarginBlock: 5,
		itemBorderRadius: 9,
		darkItemBg: "#0d1c31",
		darkSubMenuItemBg: "#0b1729",
		darkItemColor: "#b8c9df",
		darkItemSelectedBg: "#992237",
		darkItemHoverBg: "#162d49",
		darkItemSelectedColor: "#fff",
	},
};

export const customAntdLightTheme: ThemeConfig = {
	token: {
		colorPrimary: BRAND_PRIMARY,
		colorLink: "#ae1c33",
		colorLinkHover: BRAND_PRIMARY,
		colorText: "#172b45",
		colorTextSecondary: "#61738b",
		colorTextTertiary: "#72839a",
		colorBgLayout: "#f0f4f9",
		colorBgContainer: "#ffffff",
		colorBorder: "#d0dce9",
		colorBorderSecondary: "#dfe7f1",
		fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Microsoft YaHei\", sans-serif",
		fontSize: 14,
		lineHeight: 1.65,
		boxShadowSecondary: "0 8px 28px rgba(20,44,78,.08)",
	},
	components: {
		...sharedComponents,
		Table: { ...sharedComponents.Table, headerBg: "#f5f8fc", headerColor: "#526982", rowHoverBg: "#fff3f4" },
		Segmented: { trackBg: "#e8eef6", itemSelectedBg: "#fff", itemSelectedColor: "#ae1c33" },
	},
};

export const customAntdDarkTheme: ThemeConfig = {
	token: {
		colorPrimary: BRAND_PRIMARY,
		colorLink: "#ff8993",
		colorLinkHover: "#ffb2b8",
		colorPrimaryText: "#ff99a5",
		colorPrimaryTextHover: "#ffc4cc",
		colorPrimaryTextActive: "#ff8993",
		colorText: "#e6edf7",
		colorTextSecondary: "#9badc6",
		colorTextTertiary: "#8297b2",
		colorBgLayout: "#0a1322",
		colorBgContainer: "#101e32",
		colorBgElevated: "#16263d",
		colorBorder: "#334a67",
		colorBorderSecondary: "#25374f",
		fontSize: 14,
		lineHeight: 1.65,
		boxShadowSecondary: "0 8px 28px rgba(0,0,0,.25)",
	},
	components: {
		...sharedComponents,
		Table: { ...sharedComponents.Table, headerBg: "#16263d", headerColor: "#c0d1e7", rowHoverBg: "#3e2132" },
		Tabs: { ...sharedComponents.Tabs, itemSelectedColor: "#ff99a5", itemHoverColor: "#ffc4cc", itemActiveColor: "#ff8993" },
		Segmented: { trackBg: "#0c1728", itemSelectedBg: "#562433", itemSelectedColor: "#ffb2b8" },
	},
};
