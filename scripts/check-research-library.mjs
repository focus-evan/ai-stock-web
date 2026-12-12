import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findReportDate, publishedPath, resolveLocalLink, shouldInclude, syncLibrary } from "./sync-research-library.mjs";
import { filterItems, matches, safeHref } from "../public/research-library/_ui/catalog.js";
import { copyPublicSnapshot } from "./public-research-snapshot.mjs";

test("local report URLs keep subdirectories, Unicode, queries and fragments", () => {
	const files = new Set(["index.html", "skill-list/中文/index.html", "radar/data.json"]);
	assert.deepEqual(resolveLocalLink("file:///D:/Evan/html/skill-list/中文/index.html?q=1#part", "radar/latest.html", files), { href: "../skill-list/%E4%B8%AD%E6%96%87/index.html?q=1#part", target: "skill-list/中文/index.html" });
	assert.equal(resolveLocalLink("file:///D:/Evan/Codes/reports/index.html", "radar/latest.html", files).href, "../index.html");
	assert.equal(resolveLocalLink("data.json", "radar/latest.html", files).href, "data.json");
	assert.equal(resolveLocalLink("../../outside.py", "radar/latest.html", files).href, undefined);
	assert.equal(resolveLocalLink("https://example.com/research?q=1#part", "index.html", files), null);
	assert.equal(resolveLocalLink("missing.html", "index.html", files).unavailable.length > 0, true);
	const repaired = resolveLocalLink("data.json", "radar/archive/old.html", files);
	assert.equal(repaired.href, "../data.json");
	assert.equal(repaired.repairedFrom, "radar/archive/data.json");
	const manual = "server-cleanup-example/files/restore.sh";
	assert.equal(resolveLocalLink("files/restore.sh", "server-cleanup-example/index.html", new Set([manual])).href, "files/restore.sh.txt");
});

test("publish documents and assets without browser profiles, credentials or generators", () => {
	for (const file of ["theme/archive/report.html", "data/rows.csv", "资料/说明.pdf", "data/sample.json", "assets/site.js"]) assert.equal(shouldInclude(file), true);
	for (const file of [".edge-headless/Default/Preferences", "folder/.env", "_tools/generate.py", "report.py", "server.log", "__pycache__/x.pyc", "_tmp_source.pdf"]) assert.equal(shouldInclude(file), false);
});

test("retired holdings stay private through a build, fresh sync and cross-source merge", async (t) => {
	const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "research-visibility-"));
	t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
	const source = path.join(temporary, "source");
	const assets = path.join(temporary, "public");
	const destination = path.join(assets, "research-library");
	const build = path.join(temporary, "build");
	const id = "automation-2-holdings";
	for (const file of [id + "/latest.html", id + "/archive/old.html", id + "/latest.json", id + "/evidence.csv"]) {
		assert.equal(shouldInclude(file), false);
	}
	const portal = '<a href="automation-2-holdings/latest.html"><h3>当前持仓利多利空晨报</h3></a><a href="other.html">保留</a>';
	const output = (base, file, body) => {
		fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
		fs.writeFileSync(path.join(base, file), body);
	};
	output(source, "index.html", portal);
	output(source, id + "/latest.html", "private");
	output(source, "other.html", "<title>公开</title>");
	const reportFile = path.join(temporary, "report.json");
	await syncLibrary({ source, destination, reportFile });
	assert.equal(fs.existsSync(path.join(destination, "content", id)), false);
	const catalog = JSON.parse(fs.readFileSync(path.join(destination, "catalog.json")));
	const manifest = JSON.parse(fs.readFileSync(path.join(destination, ".sync-manifest.json")));
	catalog.collections.push({ id, pageCount: 1, attachmentCount: 1 });
	for (const [list, name] of [["entries", "latest.html"], ["attachments", "latest.json"]]) {
		const file = id + "/" + name;
		catalog[list].push({ id: file, collection: id, href: "content/" + file, title: "私密" });
		manifest.files.push(file);
		manifest.sourceHashes[file] = "private";
		output(destination, "content/" + file, "private");
	}
	output(destination, "catalog.json", JSON.stringify(catalog));
	output(destination, ".sync-manifest.json", JSON.stringify(manifest));
	output(destination, "content/index.html", portal);
	output(assets, "icon.svg", "<svg/>");
	copyPublicSnapshot(assets, build);
	const snapshot = path.join(build, "research-library");
	assert.ok(fs.existsSync(path.join(build, "icon.svg")));
	assert.equal(fs.existsSync(path.join(snapshot, "content", id)), false);
	fs.unlinkSync(path.join(source, "other.html"));
	await syncLibrary({ source, destination, reportFile, merge: true });
	for (const dir of [snapshot, destination]) {
		for (const file of ["catalog.json", ".sync-manifest.json", "content/index.html"])
			assert.doesNotMatch(fs.readFileSync(path.join(dir, file), "utf8"), /automation-2-holdings|当前持仓利多利空晨报/);
		assert.match(fs.readFileSync(path.join(dir, "content/index.html"), "utf8"), /保留/);
		assert.ok(fs.existsSync(path.join(dir, "content/other.html")));
	}
	assert.equal(fs.readFileSync(path.join(destination, "content", id, "latest.json"), "utf8"), "private");
	assert.equal(fs.readFileSync(path.join(source, id, "latest.html"), "utf8"), "private");
});

test("report dates prefer report titles over filenames or import times", () => {
	assert.equal(findReportDate("archive/run_202608311200.html", "报告 2026-09-01", ""), "2026-09-01");
	assert.equal(findReportDate("archive/run_202608311200.html", "报告", ""), "2026-08-31");
	assert.equal(findReportDate("latest.html", "每日雷达", "报告时间：2026-09-07 07:00"), "2026-09-07");
	assert.equal(findReportDate("guide.html", "投研方法", ""), null);
});

test("search combines category, collection, archive and multiple keywords", () => {
	const rows = [
		{ id: "a/1.html", title: "半导体设备", searchText: "国产替代 先进封装", category: "research", collection: "a", date: "2026-09-01" },
		{ id: "a/2.html", title: "半导体设备", searchText: "先进封装", category: "research", collection: "a", date: "2026-09-02", isArchive: true },
		{ id: "b/3.html", title: "策略复盘", searchText: "半导体 先进封装", category: "strategy", collection: "b" },
	];
	assert.equal(matches(rows[0], "半导体 先进封装"), true);
	const state = { query: "半导体 先进封装", category: "research", collection: "a", archives: false, sort: "recent" };
	assert.deepEqual(filterItems(rows, state).map(row => row.id), ["a/1.html"]);
	assert.deepEqual(filterItems(rows, { ...state, archives: true }).map(row => row.id), ["a/2.html", "a/1.html"]);
	for (const url of ["javascript:alert(1)", "//example.com", "content/../../.env", "content/%2e%2e/private"]) assert.equal(safeHref(url), "#");
	assert.equal(safeHref("content/中文/index.html"), "content/中文/index.html");
});

test("sync preserves source files, disables broken local links and remains repeatable", async () => {
	const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ai-stock-research-test-"));
	try {
		const source = path.join(temporaryRoot, "source");
		const destination = path.join(temporaryRoot, "output");
		fs.mkdirSync(path.join(source, "radar"), { recursive: true });
		const original = '<!doctype html><html><head><title>总入口</title></head><body><h1>研究</h1><a href="radar/latest.html">雷达</a><a href="missing.html">原始缺失链接</a><script>throw new Error("Must not execute during import")</script></body></html>';
		fs.writeFileSync(path.join(source, "index.html"), original);
		fs.writeFileSync(path.join(source, "radar/latest.html"), '<html><head><title>日报 2026-09-07</title></head><body><p>原始结论</p><a href="../index.html">返回</a><table><tr><td>证据</td></tr></table></body></html>');
		fs.writeFileSync(path.join(source, "radar/data.json"), '{"valid":true}');
		fs.writeFileSync(path.join(source, "radar/.env"), "PRIVATE=not-published");
		const options = { source, destination, reportFile: path.join(temporaryRoot, "report.json") };
		const first = await syncLibrary(options);
		assert.equal(first.htmlPages, 2);
		assert.equal(first.attachments, 1);
		assert.equal(first.unavailableLinks.length, 1);
		assert.equal(fs.readFileSync(path.join(source, "index.html"), "utf8"), original);
		const exported = fs.readFileSync(path.join(destination, "content/radar/latest.html"), "utf8");
		assert.match(exported, /原始结论/);
		assert.match(exported, /viewport/);
		assert.match(exported, /\.\.\/\.\.\/_ui\/reader\.css/);
		assert.equal(fs.existsSync(path.join(destination, "content/radar/.env")), false);
		assert.match(fs.readFileSync(path.join(destination, "content/index.html"), "utf8"), /data-library-unavailable/);
		const second = await syncLibrary(options);
		assert.equal(second.changedFiles, 0);
		assert.equal(second.fingerprint, first.fingerprint);
		assert.equal(second.syncedAt, first.syncedAt);
		fs.writeFileSync(path.join(source, "radar/new.html"), '<html><title>新增报告</title><body>new</body></html>');
		assert.equal((await syncLibrary(options)).htmlPages, 3);
		fs.unlinkSync(path.join(source, "radar/new.html"));
		const fourth = await syncLibrary(options);
		assert.deepEqual(fourth.removedFiles, ["radar/new.html"]);
		assert.equal(fs.existsSync(path.join(destination, "content/radar/new.html")), false);
		await assert.rejects(syncLibrary({ ...options, destination: path.join(source, "nested") }), /overlap/);
	} finally {
		const target = path.resolve(temporaryRoot);
		assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
		assert.ok(path.basename(target).startsWith("ai-stock-research-test-"));
		fs.rmSync(target, { recursive: true, force: true });
	}
});

 test("Mac absolute URLs resolve and merge keeps other source collections", async () => {
 const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "research-merge-"));
 try {
 const source = path.join(temporaryRoot, "mac");
 const destination = path.join(temporaryRoot, "output");
 fs.mkdirSync(source);
 const options = { source, destination, reportFile: path.join(temporaryRoot, "report.json") };
 fs.writeFileSync(path.join(source, "index.html"), "<html><title>入口</title></html>");
 fs.writeFileSync(path.join(source, "old.html"), "<html><title>旧资料</title></html>");
 await syncLibrary(options);
 fs.unlinkSync(path.join(source, "old.html"));
 fs.writeFileSync(path.join(source, "new.html"), "<html><title>新资料</title></html>");
 const result = await syncLibrary({ ...options, merge: true });
 assert.equal(result.htmlPages, 3);
 assert.deepEqual(result.removedFiles, []);
 assert.ok(fs.existsSync(path.join(destination, "content/old.html")));
 assert.equal((await syncLibrary({ ...options, merge: true })).changedFiles, 0);
 const files = new Set(["中文/index.html"]);
 for (const url of ["file:///Users/evan/html/中文/index.html", "/Users/evan/html/中文/index.html"]) {
 assert.equal(resolveLocalLink(url, "index.html", files, "/Users/evan/html").href, "%E4%B8%AD%E6%96%87/index.html");
 }
 } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test("published Unicode filenames fit Linux byte limits and preserve links", () => {
 const relative = `transcripts/${"中文标题".repeat(30)}.txt`;
 const published = publishedPath(relative);
 assert.ok(Buffer.byteLength(path.basename(published), "utf8") < 255);
 assert.equal(publishedPath(relative), published);
 assert.equal(resolveLocalLink(relative, "index.html", new Set([relative])).href, published.split("/").map(encodeURIComponent).join("/"));
});
