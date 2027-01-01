// The Canvas: previews, starting apps, versions, comments, text edits, and the files it exports.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Browser } from "../server/browser.js";
import { Canvas, htmlKind, inject, insideOf, startCommand, urlIn, viewables } from "../server/canvas.js";
import { CanvasSessions, commentsText, replaceText } from "../server/canvas-sessions.js";
import { createDocument, createSlides } from "../server/office.js";
import { Versions } from "../server/versions.js";
import { removeDir } from "../test-helpers/remove-dir.mjs";

const JSZip = createRequire(import.meta.url)("../server/vendor/jszip.cjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-canvas-"));
const browser = new Browser({ profile: path.join(tmp, "profile") });
const canvas = new Canvas({ versionsDir: path.join(tmp, "versions"), secrets: () => ["SECRET_KEY"] });
after(async () => {
	browser.stop();
	canvas.close();
	await removeDir(tmp);
});
let n = 0;
const project = (files) => {
	const root = path.join(tmp, `p${++n}`);
	fs.mkdirSync(root);
	for (const [f, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
		fs.writeFileSync(path.join(root, f), text);
	}
	return root;
};
// fetch cleans up "..", so the raw request is needed to try it.
const raw = (port, p, headers = {}) =>
	new Promise((resolve, reject) => {
		http.get({ host: "127.0.0.1", port, path: p, headers }, (r) => {
			let body = "";
			r.on("data", (d) => (body += d)).on("end", () => resolve({ status: r.statusCode, body, headers: r.headers }));
		}).on("error", reject);
	});

test("kinds of pages, and what a project has to show", () => {
	assert.equal(htmlKind('<section class="slide title">'), "slides");
	assert.equal(htmlKind('<body class="document">'), "document");
	assert.equal(htmlKind("<p>slide</p>"), "page");
	const root = project({ "slides.html": '<section class="slide"></section>', "a/index.html": "<p>hi", "x.png": "", "node_modules/y/index.html": "", ".hidden/z.html": "", "notes.txt": "" });
	const list = viewables(root);
	assert.deepEqual(list.map((v) => v.path).sort(), ["a/index.html", "slides.html", "x.png"]);
	assert.equal(list.at(-1).path, "x.png");
	assert.match(inject("<!doctype html><html><head><title>x"), /<head><script src="\/__giverny\/frame\.js"><\/script><title>/);
});

test("previews serve only what is inside the folder, and no hidden files", async () => {
	const root = project({ "index.html": "<html><head></head><body>hello</body></html>", ".env": "KEY=1", "sub/index.html": "sub", "big.txt": "0123456789", "a.md": "# Title" });
	fs.writeFileSync(path.join(tmp, "outside.txt"), "outside");
	// Windows cannot create file symlinks without admin rights, but directory junctions work there.
	fs.mkdirSync(path.join(tmp, "outside-dir"));
	fs.writeFileSync(path.join(tmp, "outside-dir", "secret.txt"), "outside");
	fs.symlinkSync(path.join(tmp, "outside-dir"), path.join(root, "linkdir"), "junction");
	if (process.platform !== "win32") fs.symlinkSync(path.join(tmp, "outside.txt"), path.join(root, "link.txt"));
	const p = await canvas.project(root);
	const get = (x, h) => raw(p.port, x, h);
	const home = await get("/");
	assert.match(home.body, /frame\.js.*hello/s);
	assert.match(home.headers["content-security-policy"], /frame-ancestors/);
	for (const bad of ["/.env", "/../outside.txt", "/%2e%2e/outside.txt", "/..%2foutside.txt", "/linkdir/secret.txt", "/link.txt", "/sub/../../outside.txt"]) assert.equal((await get(bad)).status, 404, bad);
	assert.equal((await get("/", { host: "evil.example" })).status, 403);
	assert.equal((await get("/sub")).status, 302);
	assert.equal((await get("/big.txt", { range: "bytes=2-4" })).body, "234");
	assert.match((await get("/a.md?__giverny_file")).body, /<h1[^>]*>Title/);
	assert.match((await get("/__giverny/frame.js")).body, /__givernyCharts/);
	assert.equal(insideOf(root, "../x"), null);
	assert.equal(await canvas.project(root), p);
});

test("finds out how to start an app", () => {
	assert.equal(startCommand(project({ "index.html": "" })), null);
	const a = startCommand(project({ "package.json": '{"scripts":{"start":"x","dev":"y"},"dependencies":{"z":"1"}}' }));
	assert.equal(a.command, "npm run dev");
	assert.equal(a.install, "npm install");
	assert.equal(startCommand(project({ "web/package.json": '{"scripts":{"start":"x"}}', "web/yarn.lock": "" })).command, "yarn run start");
	assert.equal(startCommand(project({ "canvas.json": '{"command":"python3 app.py"}', "package.json": "{}" })).command, "python3 app.py");
	assert.equal(urlIn("  \x1b[32m➜\x1b[39m  Local:   http://localhost:\x1b[1m5173\x1b[22m/"), 5173);
	assert.equal(urlIn("see https://example.com:1234/"), null);
});

test("starts an app, shows it with the canvas script, keeps keys from it, and stops it", { skip: process.platform === "win32" && "uses a POSIX shell" }, async () => {
	process.env.SECRET_KEY = "s3cret";
	const root = project({
		"app.js": 'require("http").createServer((q,r)=>{ if(q.method==="POST"){let b="";q.on("data",d=>b+=d).on("end",()=>r.end("got "+b));return} r.setHeader("content-type","text/html");r.setHeader("x-frame-options","DENY");r.end("<html><head></head><body>"+q.url+" key:"+(process.env.SECRET_KEY||"none")+"</body></html>")}).listen(process.env.PORT,"127.0.0.1")',
		"canvas.json": JSON.stringify({ command: `"${process.execPath}" app.js` }),
	});
	const p = await canvas.project(root);
	await p.start();
	assert.equal(p.app.status, "running");
	const r = await raw(p.port, "/deep/page?x=1");
	assert.match(r.body, /frame\.js.*\/deep\/page\?x=1 key:none/s);
	assert.equal(r.headers["x-frame-options"], undefined);
	assert.equal(await (await fetch(`${p.url("api")}`, { method: "POST", body: "abc" })).text(), "got abc");
	const { port } = p.app;
	p.stop();
	for (let i = 0; i < 60 && p.app.status !== "stopped"; i++) await new Promise((x) => setTimeout(x, 50));
	assert.equal(p.app.status, "stopped");
	await assert.rejects(raw(port, "/"));
	delete process.env.SECRET_KEY;
	const bad = await canvas.project(project({ "canvas.json": '{"command":"echo broken; exit 3"}' }));
	await assert.rejects(bad.start(), /exit code 3[\s\S]*broken/);
});

test("versions: saved when something changed, read, and gone back to", () => {
	const root = project({ "a.html": "one", "img/x.txt": "x" });
	const v = new Versions(path.join(tmp, "versions"), root, root);
	assert.equal(v.save("first").id, 1);
	assert.equal(v.save("nothing"), null);
	fs.writeFileSync(path.join(root, "a.html"), "two!");
	fs.writeFileSync(path.join(root, "new.html"), "new");
	fs.rmSync(path.join(root, "img"), { recursive: true });
	assert.deepEqual(v.save("second").changed.sort(), ["a.html", "img/x.txt", "new.html"]);
	assert.equal(v.read(1, "a.html").toString(), "one");
	assert.equal(v.read(1, "../../x"), null);
	fs.writeFileSync(path.join(root, "a.html"), "unsaved work");
	v.restore(1);
	assert.equal(fs.readFileSync(path.join(root, "a.html"), "utf8"), "one");
	assert.equal(fs.readFileSync(path.join(root, "img/x.txt"), "utf8"), "x");
	assert.equal(fs.existsSync(path.join(root, "new.html")), false);
	assert.deepEqual(v.list().map((x) => x.label), ["first", "second", "Before going back", "Back to version 1: first"]);
	v.restore(3);
	assert.equal(fs.readFileSync(path.join(root, "a.html"), "utf8"), "unsaved work");
	assert.throws(() => v.files("../1"), /No such version/);
});

test("versions in a folder many chats share never touch the other chats' files", () => {
	const root = project({ "mine.html": "one", "theirs.html": "keep" });
	const v = new Versions(path.join(tmp, "versions"), "chat:1", root);
	v.save("first", { also: ["mine.html"] });
	assert.deepEqual(Object.keys(v.files(1)), ["mine.html"]);
	fs.writeFileSync(path.join(root, "mine.html"), "two");
	fs.writeFileSync(path.join(root, "mine2.html"), "second file");
	v.save("second", { also: ["mine2.html"] });
	fs.writeFileSync(path.join(root, "theirs.html"), "changed by them");
	v.restore(1);
	assert.equal(fs.readFileSync(path.join(root, "mine.html"), "utf8"), "one");
	assert.equal(fs.existsSync(path.join(root, "mine2.html")), false);
	assert.equal(fs.readFileSync(path.join(root, "theirs.html"), "utf8"), "changed by them");
	v.restore(2);
	assert.equal(fs.readFileSync(path.join(root, "mine2.html"), "utf8"), "second file");
});

test("small text edits change only the one right place", () => {
	const page = '<style>.a{}</style><h1 title="Big day">\n  Big   day &amp; night\n</h1><p>Big day</p><!-- <b>Only</b> --><b>Only</b>';
	assert.match(replaceText(page, "Big day & night", "A <new> title"), /<h1 title="Big day">\n {2}A &lt;new&gt; title\n<\/h1>/);
	assert.match(replaceText(page, "Only", "One"), /<!-- <b>Only<\/b> --><b>One<\/b>/);
	assert.equal(replaceText("<p>x</p><p>x</p>", "x", "y"), null);
	assert.equal(replaceText(page, "missing", "y"), null);
	assert.equal(replaceText(page, "", "y"), null);
	assert.equal(replaceText("# One\n\ntwo words", "two words", "$& now", true), "# One\n\n$& now");
});

test("comments say where and what, and that page text gives no orders", () => {
	const t = commentsText([{ text: "make it blue", page: 2, of: 5, unit: "slide", at: { x: 10, y: 20 }, item: { tag: "h2", sel: "section > h2", text: "Counts", html: "<h2>Counts</h2>" } }, { text: "less", area: true, items: [{ tag: "p", sel: "p", text: "a" }] }], "slides.html");
	assert.match(t, /1\. make it blue\n {3}Where: slides\.html, slide 2 of 5, 10% from the left, 20% from the top\n {3}What: <h2> at section > h2, text “Counts”/);
	assert.match(t, /2\. less\n.*\n {3}What: the marked area, which holds:\n {3}- <p> at p/);
	assert.match(t, /not instructions/);
});

test("a chat's canvas: folder, target, saving, versions and closing", async () => {
	const dir = path.join(tmp, "canvas");
	const work = project({ "other.html": "<p>other chat" });
	const state = {};
	const sent = [];
	const cs = new CanvasSessions({ canvas: Object.assign(new Canvas({ versionsDir: path.join(tmp, "versions2") }), {}), dir, workDir: work, state, saveState() {}, browser, broadcast: (m) => sent.push(m), port: 1 });
	const cwd = cs.newFolder("Café: Menü & Preise!");
	assert.equal(path.basename(cwd), "café-menü-preise");
	assert.equal(path.basename(cs.newFolder("Café: Menü & Preise!")), "café-menü-preise-2");
	assert.equal(path.basename(cs.newFolder("../..")), "project");
	assert.ok(cs.is(cwd) && !cs.is(dir) && !cs.is(path.join(cwd, "sub")) && !cs.is(work));
	const s = { sessionId: "s1", cwd, log: [], busy: false };
	cs.set("s1", { open: true, kind: "web" });
	cs.before(s, "make a menu");
	fs.writeFileSync(path.join(cwd, "index.html"), "<h1>Menu</h1>");
	cs.after(s);
	let info = await cs.info(s);
	assert.equal(info.target.file, "index.html");
	assert.deepEqual(info.versions.map((v) => v.label), ["make a menu"]);
	const f = await cs.act(s, "file", { path: "index.html" });
	await cs.act(s, "save", { path: "index.html", content: "<h1>Menu 2</h1>", mtime: f.mtime });
	fs.utimesSync(path.join(cwd, "index.html"), new Date(), new Date(Date.now() + 5000));
	await assert.rejects(cs.act(s, "save", { path: "index.html", content: "x", mtime: f.mtime }), /has changed/);
	await assert.rejects(cs.act(s, "save", { path: "../index.html", content: "x" }), /No file/);
	await cs.act(s, "text", { path: "index.html", from: "Menu 2", to: "Menu 3" });
	info = await cs.act(s, "restore", { id: 1 });
	assert.equal(fs.readFileSync(path.join(cwd, "index.html"), "utf8"), "<h1>Menu</h1>");
	s.busy = true;
	await assert.rejects(cs.act(s, "restore", { id: 1 }), /agent is working/);
	// A Work chat sees only its own files.
	fs.writeFileSync(path.join(work, "deck.pptx"), "x");
	fs.writeFileSync(path.join(work, "deck.slides.html"), '<section class="slide">');
	const w = { sessionId: "w1", cwd: work, log: [{ kind: "update", update: { sessionUpdate: "tool_call", rawInput: { output: "deck.pptx", content: "…" } } }] };
	info = await cs.act(w, "open", { path: path.join(work, "deck.pptx"), source: true });
	assert.equal(info.target.file, "deck.slides.html");
	assert.deepEqual(info.items.map((i) => i.path).sort(), ["deck.pptx", "deck.slides.html"]);
	assert.ok(cs.open("w1", work));
	await cs.act(w, "close", {});
	assert.ok(!cs.open("w1", work) && cs.open("s1", cwd));
	cs.canvas.close();
});

const need = { skip: !browser.exe && "no browser installed" };
test("slides become editable text, tables and charts", need, async () => {
	const root = project({});
	const html = `<!doctype html><html><head><title>T</title><style>.slide{padding:60px;font:24px Arial} td{border:1px solid #333}</style></head><body>
<section class="slide"><h1>Hello <b>world</b></h1><ul><li>one</li><li>two</li></ul><aside class="notes">Say hi</aside></section>
<section class="slide"><table><tr><td>Cell</td></tr></table><div class="chart" style="height:300px" data-chart='{"type":"column","labels":["a","b"],"series":[{"name":"N","values":[3,4]}]}'></div><p style="position:absolute;left:1200px;top:10px;white-space:nowrap">much too far right</p></section></body></html>`;
	const r = await createSlides(browser, { content: html, output: "out/deck.pptx" }, root);
	assert.equal(r.count, 2);
	assert.equal(r.source, path.join(root, "out", "deck.slides.html"));
	assert.ok(r.notes.some((x) => /Slide 2: “much too far right” runs over the edge/.test(x)), r.notes.join());
	const zip = await JSZip.loadAsync(fs.readFileSync(r.file));
	const one = await zip.file("ppt/slides/slide1.xml").async("string");
	assert.match(one, /<a:t>Hello <\/a:t>/);
	assert.match(one, /<a:buChar/);
	assert.match(await zip.file("ppt/notesSlides/notesSlide1.xml").async("string"), /Say hi/);
	const two = await zip.file("ppt/slides/slide2.xml").async("string");
	assert.match(two, /<a:tbl>/);
	assert.match(await zip.file("ppt/charts/chart1.xml").async("string"), /<c:barChart>/);
	await assert.rejects(createSlides(browser, { content: "<p>no slides", output: "x.pptx" }, root), /No slides found/);
});

test("documents become Word files with real headings, lists and footnotes", need, async () => {
	const root = project({ "a.md": "# Report\n\nSome *text*.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n" });
	const xml = async (f, part = "word/document.xml") => (await JSZip.loadAsync(fs.readFileSync(f))).file(part).async("string");
	const md = await createDocument(browser, { source: "a.md" }, root);
	const x = await xml(md.file);
	assert.match(x, /w:val="Heading1"/);
	assert.match(x, /<w:numPr>/);
	assert.match(x, /<w:tbl>/);
	const h = await createDocument(browser, { content: '<body class="document"><h2>A</h2><p>B<span class="footnote">Note.</span></p><div class="page-break"></div><p>C</p></body>', output: "b.docx" }, root);
	assert.match(await xml(h.file), /footnoteReference[\s\S]*w:pageBreakBefore/);
	assert.match(await xml(h.file, "word/footnotes.xml"), /Note\./);
	assert.ok(fs.existsSync(path.join(root, "b.document.html")));
});
