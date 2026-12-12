/// <reference types="vitest/config" />

import path from "node:path";
import { cleanupSVG, isEmptyColor, parseColors, runSVGO, SVG } from "@iconify/tools";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { codeInspectorPlugin } from "code-inspector-plugin";
import dayjs from "dayjs";
import { FileSystemIconLoader } from "unplugin-icons/loaders";
import Icons from "unplugin-icons/vite";
import { defineConfig } from "vite";
import { checker } from "vite-plugin-checker";
import { vitePluginFakeServer } from "vite-plugin-fake-server";

import svgrPlugin from "vite-plugin-svgr";
import { author, dependencies, devDependencies, license, name, version } from "./package.json";
import { retiredPath } from "./public/research-library/_ui/catalog.js";
import { copyPublicSnapshot, filteredAsset } from "./scripts/public-research-snapshot.mjs";

const __APP_INFO__ = {
	pkg: { dependencies, devDependencies, name, version, license, author },
	lastBuildTime: dayjs(new Date()).format("YYYY-MM-DD HH:mm:ss"),
};

// https://vitejs.dev/config/
export default defineConfig({

	base: "/",
	plugins: [
		{
			name: "public-research-snapshot",
			// Release packaging supplies its own allowlist and disables publicDir.
			apply: config => config.publicDir !== false && config.build?.copyPublicDir !== false,
			config: () => ({ build: { copyPublicDir: false } }),
			configureServer(server) {
				const root = path.join(server.config.publicDir, "research-library");
				server.middlewares.use("/research-library", (req, res, next) => {
					let relative;
					try {
						relative = decodeURIComponent((req.url || "").split("?")[0]).replace(/^\/+/, "");
					}
					catch { return next(); }
					if (retiredPath(relative) || relative.includes("..") || relative.includes("\\")) {
						res.statusCode = 404;
						res.end();
						return;
					}
					const body = filteredAsset(root, relative);
					if (body == null)
						return next();
					res.setHeader("Content-Type", relative.endsWith(".json") ? "application/json" : "text/html; charset=utf-8");
					res.end(body);
				});
			},
			writeBundle(options) {
				if (options.dir)
					copyPublicSnapshot(path.resolve("public"), path.resolve(options.dir));
			},
		},
		tailwindcss(),
		react(),
		vitePluginFakeServer({
			basename: "/api",
			enableProd: false,
			timeout: 1000,
		}),
		// https://github.com/pd4d10/vite-plugin-svgr#options
		svgrPlugin({
			// https://react-svgr.com/docs/options/
			svgrOptions: {
				plugins: ["@svgr/plugin-svgo", "@svgr/plugin-jsx"],
				svgoConfig: {
					floatPrecision: 2,
				},
			},
		}),
		checker({
			typescript: true,
			terminal: false,
			enableBuild: false,
		}),
		/**
		 * 点击页面 DOM 打开 IDE 并将光标自动定位到源代码位置
		 *
		 * macOS 默认组合键 Option + Shift
		 * Windows 默认组合键 Alt + Shift
		 * 在 Web 页面上按住组合键时，移动鼠标即会在 DOM 上出现遮罩层并显示相关信息，鼠标点击一下，将自动打开 IDE 并将光标定位到元素对应的代码位置
		 * 更多用法看 https://inspector.fe-dev.cn/guide/start.html
		 */
		codeInspectorPlugin({
			bundler: "vite",
			// hideConsole: true,
		}),

		/**
		 * 按需加载图标
		 * https://github.com/antfu/unplugin-icons
		 */
		Icons({
			customCollections: {
				svg: FileSystemIconLoader("./src/icons/svg"),
			},
			/**
			 * @see https://iconify.design/docs/articles/cleaning-up-icons/#parsing-one-monotone-icon
			 * Cleaning up icons
			 * Set default color to currentColor
			 * Set default width and height to 1em
			 */
			transform: (svg, collection) => {
				if (collection === "svg") {
					const svgObject = new SVG(svg);
					cleanupSVG(svgObject);
					runSVGO(svgObject);
					parseColors(svgObject, {
						defaultColor: "currentColor",
						callback: (attr, colorStr, color) => {
							if (!color) {
								// Color cannot be parsed!
								throw new Error(`Invalid color: "${colorStr}" in attribute ${attr}`);
							}

							if (isEmptyColor(color)) {
								// Color is empty: 'none' or 'transparent'. Return as is
								return color;
							}

							// If color is not empty, return it
							return color;
						},
					});
					return svgObject.toString({ height: "1em", width: "1em" }); ;
				}
				return svg;
			},
			compiler: "jsx",
			jsx: "react",
			scale: 1,
		}),
	],
	test: {
		globals: true,
		environment: "happy-dom",
		setupFiles: ["./src/setupTests.ts"],
	},
	server: {
		port: 3666,
		// https://vitejs.dev/config/server-options#server-proxy
		proxy: {
			"/api/rag": {
				target: "https://agents.baozangshijie.cn",
				changeOrigin: true,
				secure: false, // 忽略 SSL 证书验证
				rewrite: path => path.replace(/^\/api/, ""),
			},
			"/api/agent/free": {
				target: "https://agents.baozangshijie.cn",
				changeOrigin: true,
				secure: false, // 忽略 SSL 证书验证
				rewrite: path => path.replace(/^\/api/, ""),
			},
			"/api": {
				target: "http://121.196.147.222:8000",
				changeOrigin: true,
			},
		},
	},
	define: {
		__APP_INFO__: JSON.stringify(__APP_INFO__),
	},
	build: {
		// Generate license file after build
		license: true,
		manifest: true,
		outDir: "build",
		sourcemap: false,
		rollupOptions: {
			input: {
				"index": "index.html",
				"research-theme": "src/research-theme.ts",
			},
			output: {
				manualChunks: {
					react: ["react", "react-dom", "react-router"],
					antd: ["antd", "@ant-design/icons"],
					faker: ["@faker-js/faker"],
				},
			},
		},
	},
});
