import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
if (!process.argv[2])
	throw new Error("Specify the output directory");
await build({
	entryPoints: [fileURLToPath(new URL("./cli.ts", import.meta.url))],
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "node20",
	outfile: resolve(process.argv[2], "brief.cjs"),
});
