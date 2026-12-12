import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Window } from "happy-dom";
import { startLibrary } from "../public/research-library/_ui/catalog.js";

const full = {
	fingerprint: "one", syncedAt: "2026-12-03T07:00:00Z",
	categories: [{ id: "research", title: "研究" }],
	collections: [{ id: "example", title: "专题标题", description: "", category: "research", pageCount: 1, attachmentCount: 1 }],
	entries: [{ id: "example/report.html", href: "content/example/report.html", title: "报告标题", category: "research", collection: "example" }],
	attachments: [{ id: "example/data.csv", href: "content/example/data.csv", title: "附件标题", category: "research", collection: "example", bytes: 10 }],
};
const { entries, attachments, ...metadata } = full;
const overview = { ...metadata, reportCount: entries.length, attachmentCount: attachments.length };
const ok = (data, etag = '"one"') => Response.json(data, { headers: { etag } });
const template = fs.readFileSync(new URL("../public/research-library/index.html", import.meta.url), "utf8")
	.replace(/<link[^>]+>|<script[^>]*>[\s\S]*?<\/script>/gi, "");

function page(t, search, reply) {
	const w = new Window({ url: "http://localhost/research-library/index.html" + search });
	w.document.write(template);
	const calls = [];
	let poll;
	const values = {
		document: w.document, window: w, location: w.location, history: w.history,
		async fetch(url, options) {
			calls.push({ url, options });
			return reply(url, options);
		},
		setInterval(callback, time) { assert.equal(time, 60000); poll = callback; return 1; },
	};
	for (const [key, value] of Object.entries(values)) {
		const old = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
		t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
	}
	t.after(() => w.happyDOM.close());
	return { calls, select: rule => w.document.querySelector(rule), poll: () => poll() };
}

test("collection landing requests only overview, shares one details request and honors the current tab", async (t) => {
	let deliver;
	const { calls, select } = page(t, "", file => file === "catalog-overview.json" ? ok(overview) : new Promise(resolve => { deliver = resolve; }));
	await startLibrary();
	assert.deepEqual(calls.map(c => c.url), ["catalog-overview.json"]);
	assert.match(select("#results").textContent, /专题标题/);
	select('[data-view="reports"]').click();
	select('[data-view="attachments"]').click();
	select('[data-view="collections"]').click();
	assert.match(select("#results").textContent, /专题标题/);
	select('[data-view="attachments"]').click();
	assert.deepEqual(calls.map(c => c.url), ["catalog-overview.json", "catalog.json"]);
	deliver(ok({ ...full, fingerprint: "two", collections: [{ ...full.collections[0], title: "新版专题" }] }));
	await wait(0);
	assert.match(select("#results").textContent, /附件标题/);
	select('[data-view="collections"]').click();
	assert.match(select("#results").textContent, /新版专题/);
	assert.equal(calls.length, 2);
});

test("search and report deep links go straight to the full catalog", async (t) => {
	const { calls, select } = page(t, "?q=报告", () => ok(full));
	await startLibrary();
	assert.deepEqual(calls.map(c => c.url), ["catalog.json"]);
	assert.match(select("#results").textContent, /报告标题/);
	assert.equal(select('[data-view="reports"]').getAttribute("aria-selected"), "true");
});

test("retired holdings cannot surface through stale overview, search or attachments", async (t) => {
	const id = "automation-2-holdings";
	const collections = [...full.collections, { id, title: "持仓晨报", pageCount: 1, attachmentCount: 1 }];
	const legacy = { ...full, collections, entries: [...full.entries, { id: id + "/latest.html", title: "持仓晨报", collection: id }],
		attachments: [...full.attachments, { id: id + "/latest.json", title: "持仓晨报", collection: id }] };
	const { select } = page(t, "", file => ok(file === "catalog-overview.json"
		? { ...overview, reportCount: 2, attachmentCount: 2, collections } : legacy));
	await startLibrary();
	assert.doesNotMatch(select("#results").textContent, /持仓晨报/);
	assert.doesNotMatch(select("#library-stats").textContent, /2/);
	select('[data-view="reports"]').click();
	await wait(0);
	assert.match(select("#results").textContent, /报告标题/);
	assert.doesNotMatch(select("#results").textContent, /持仓晨报/);
	select('[data-view="attachments"]').click();
	assert.match(select("#results").textContent, /附件标题/);
	assert.doesNotMatch(select("#results").textContent, /持仓晨报/);
});

test("a legacy release without an overview loads the full catalog and revalidates it conditionally", async (t) => {
	const { calls, select, poll } = page(t, "", (file, options) => {
		if (file === "catalog-overview.json") return new Response(null, { status: 404 });
		if (options.headers["If-None-Match"]) return new Response(null, { status: 304 });
		return ok(full);
	});
	await startLibrary();
	assert.match(select("#results").textContent, /专题标题/);
	await poll();
	assert.deepEqual(calls.map(c => c.url), ["catalog-overview.json", "catalog.json", "catalog.json"]);
	assert.equal(calls.at(-1).options.headers["If-None-Match"], '"one"');
});

test("details failure can be retried without reloading the page", async (t) => {
	let attempt = 0;
	const { calls, select } = page(t, "", file => {
		if (file === "catalog-overview.json") return ok(overview);
		return ++attempt === 1 ? new Response(null, { status: 503 }) : ok(full);
	});
	await startLibrary();
	select('[data-view="reports"]').click();
	await wait(0);
	select("[data-retry-list]").click();
	await wait(0);
	assert.match(select("#results").textContent, /报告标题/);
	assert.equal(calls.length, 3);
});

test("background checks skip hidden pages and only announce a changed fingerprint", async (t) => {
	let next = () => ok(overview);
	const { calls, poll, select } = page(t, "", () => next());
	await startLibrary();
	Object.defineProperty(document, "hidden", { value: true, configurable: true });
	await poll();
	assert.equal(calls.length, 1);
	Object.defineProperty(document, "hidden", { value: false, configurable: true });
	next = () => new Response(null, { status: 304 });
	await poll();
	assert.equal(calls.at(-1).options.headers["If-None-Match"], '"one"');
	assert.equal(select("#sync-date").getAttribute("role"), null);
	next = () => ok(overview, '"regenerated"');
	await poll();
	assert.equal(select("#sync-date").getAttribute("role"), null);
	next = () => ok({ ...overview, fingerprint: "two" }, '"two"');
	await poll();
	assert.equal(select("#sync-date").getAttribute("role"), "button");
	assert.ok(calls.every(c => c.url === "catalog-overview.json"));
});
