import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { load } from "cheerio";
import { publicCatalog, retiredCollection, retiredPath } from "../public/research-library/_ui/catalog.js";
import { publicManifest, removeRetiredLinks } from "./sync-research-library.mjs";

const metadata = new Set(["catalog.json", "catalog-overview.json", ".sync-manifest.json"]);
const isMirror = name => name === "content/index.html" || /\/portal[-_]before\.html?$/i.test(name);

export function filteredAsset(root, relative) {
	if (!metadata.has(relative) && !isMirror(relative)) return null;
	const filename = path.join(root, relative);
	if (!fs.existsSync(filename)) return null;
	const raw = fs.readFileSync(filename, "utf8");
	if (isMirror(relative)) {
		if (!raw.includes(retiredCollection)) return raw;
		const $ = load(raw);
		removeRetiredLinks($);
		return $.html();
	}
	const data = JSON.parse(raw);
	if (relative === ".sync-manifest.json") return JSON.stringify(publicManifest(data));
	if (data.collections.some(group => group.id === retiredCollection)) {
		data.fingerprint = createHash("sha256").update("retire-holdings:" + data.fingerprint).digest("hex");
		if (relative === "catalog.json" && data.totalBytes !== undefined) {
			const manifest = JSON.parse(fs.readFileSync(path.join(root, ".sync-manifest.json"), "utf8"));
			data.totalBytes = publicManifest(manifest).files.reduce((sum, file) => sum + fs.statSync(path.join(root, "content", file)).size, 0);
		}
	}
	return JSON.stringify(publicCatalog(data));
}

// Vite normally copies public/ verbatim, including historical snapshots. Build
// an allowlisted copy without changing the checked-in files or local archives.
export function copyPublicSnapshot(source, output) {
	const root = path.join(source, "research-library");
	const target = path.join(output, "research-library");
	if (fs.existsSync(path.join(target, "content", retiredCollection))) throw new Error("Use an empty build output directory.");
	fs.cpSync(source, output, { recursive: true, filter(filename) {
		const relative = path.relative(root, filename).replaceAll("\\", "/");
		if (retiredPath(relative)) return false;
		const asset = filteredAsset(root, relative);
		if (asset === null) return true;
		const destination = path.join(target, relative);
		fs.mkdirSync(path.dirname(destination), { recursive: true });
		fs.writeFileSync(destination, asset);
		return false;
	} });
}
