import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, migrateBrandPreferences } from "./index";

describe("existing preference migration", () => {
	it("updates the previous brand without resetting language or workspace", () => {
		const migrated = migrateBrandPreferences({ language: "en-US", theme: "dark", themeRadius: 6, themeColorPrimary: "#cf233e", sidebarCollapsed: true, tabbarEnable: false });
		expect(migrated).toMatchObject({ language: "en-US", theme: "dark", themeRadius: 12, themeColorPrimary: "#bf2036", builtinTheme: "red", sidebarCollapsed: true, tabbarEnable: false });
	});
	it("handles missing storage and preserves a custom radius", () => {
		expect(migrateBrandPreferences(null).themeColorPrimary).toBe("#bf2036");
		expect(migrateBrandPreferences({ themeRadius: 8 }).themeRadius).toBe(8);
	});
	it("uses red for new users and upgrades the previous default only", () => {
		expect(DEFAULT_PREFERENCES).toMatchObject({ builtinTheme: "red", themeColorPrimary: "#bf2036" });
		expect(migrateBrandPreferences({ builtinTheme: "blue", themeColorPrimary: "#2563eb", themeRadius: 6 }, 2))
			.toMatchObject({ builtinTheme: "red", themeColorPrimary: "#bf2036", themeRadius: 6 });
		for (const explicit of [{ builtinTheme: "custom", themeColorPrimary: "#2563eb" }, { builtinTheme: "blue", themeColorPrimary: "#1677ff" }])
			expect(migrateBrandPreferences(explicit, 2)).toMatchObject(explicit);
	});
	it("keeps a custom accent and light navigation", () => {
		expect(migrateBrandPreferences({ themeColorPrimary: "#722ed1", builtinTheme: "purple", sidebarTheme: "light" })).toMatchObject({ themeColorPrimary: "#722ed1", builtinTheme: "purple", sidebarTheme: "light" });
	});
});
