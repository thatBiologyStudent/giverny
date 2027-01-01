// The agent's document tools: what needs no browser is always tested, printing only where one is installed.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { renderMarkdown } from "../public/markdown.js";
import { Browser } from "../server/browser.js";
import { handleMcp, pagesText } from "../server/mcp.js";
import { createPdf, markdownPage, texErrors } from "../server/pdf.js";
import { removeDir } from "../test-helpers/remove-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-pdftest-"));
const browser = new Browser({ profile: path.join(dir, "profile") });
after(async () => {
	browser.stop();
	await removeDir(dir);
});

test("the documents server offers viewing, reading and making PDFs", async () => {
	const r = await handleMcp(browser, { id: 1, method: "tools/list" }, { docs: true });
	assert.deepEqual(r.result.tools.map((t) => t.name), ["view_document", "read_document", "data_info", "create_pdf", "make_slides", "make_document", "make_sheet", "make_image", "latex_template", "pdf_info", "edit_pdf", "find_figures", "crop_figures", "check_references", "search_pubmed", "read_pubmed"]);
});

test("read_document: ranges, search, and a cut that says where to go on", () => {
	const pages = ["alpha", "beta", "", "Alpha again"];
	assert.match(pagesText("a.pdf", pages, "page", { from: 2, to: 3 }), /^a\.pdf: 4 pages\.\n\n--- page 2 ---\nbeta\n\n--- page 3 ---\n\(no text\)$/);
	const found = pagesText("a.pdf", pages, "page", { find: "ALPHA" });
	assert.match(found, /page 1 ---/);
	assert.match(found, /page 4 ---/);
	assert.doesNotMatch(found, /page 2 ---/);
	assert.match(pagesText("a.pdf", ["x".repeat(50), "y".repeat(50)], "page", {}, 60), /go on with from: 2/);
	assert.match(pagesText("scan.pdf", ["", ""], "page"), /probably a scan/);
	assert.match(pagesText("a.pdf", pages, "page", { from: 9 }), /nothing from 9/);
});

test("markdown: images and joined lines only in print, never in the chat", () => {
	const md = "one\ntwo ![Fig](img/a.png)";
	assert.match(markdownPage(md), /<p>one\ntwo <img src="img\/a\.png" alt="Fig"><\/p>/);
	assert.doesNotMatch(renderMarkdown(md), /<img/);
	assert.match(renderMarkdown(md), /one<br>two/);
	assert.doesNotMatch(markdownPage("![x](javascript:alert(1))"), /<img/);
	assert.match(markdownPage("# My paper\n\ntext"), /<title>My paper<\/title>/);
});

test("create_pdf refuses bad input before touching anything", async () => {
	fs.writeFileSync(path.join(dir, "a.md"), "# A");
	await assert.rejects(createPdf(browser, {}, dir), /Give either source/);
	await assert.rejects(createPdf(browser, { source: "a.md", output: "a.md" }, dir), /must end in \.pdf/);
	await assert.rejects(createPdf(browser, { source: "none.md" }, dir), /No file at/);
	await assert.rejects(createPdf(browser, { source: "a.md", page_size: "b9" }, dir), /page_size/);
	assert.equal(fs.readFileSync(path.join(dir, "a.md"), "utf8"), "# A");
});

test("LaTeX errors are picked out of the log", () => {
	assert.match(texErrors("This is pdfTeX\n(./a.tex\n./a.tex:3: Undefined control sequence.\nl.3 \\bad\n\nmore"), /^\.\/a\.tex:3: Undefined control sequence\.\nl\.3 \\bad/);
});

test("prints HTML and Markdown to PDF", { skip: !browser.exe && "no browser installed" }, async () => {
	const r = await createPdf(browser, { source: "a.md", output: "out/a.pdf", page_numbers: true }, dir);
	assert.equal(fs.readFileSync(r.file).subarray(0, 5).toString(), "%PDF-");
	assert.deepEqual(r.notes, []);
	const h = await createPdf(browser, { content: "<h1>Hi</h1><img src='gone.png'>", format: "html", output: "h.pdf" }, dir);
	assert.match(h.notes[0], /gone\.png/);
	assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")), []);
});

// ---------- pdf_info and edit_pdf (page and form operations need no browser) ----------
const { PDFDocument, degrees } = await import("../server/vendor/pdf-lib.min.js");
const { editPdf, parsePages, pdfInfo } = await import("../server/pdf-edit.js");
async function sample(name) {
	const d = await PDFDocument.create();
	for (let i = 1; i <= 4; i++) d.addPage([300 + i, 500]).drawText(`Page ${i}`, { x: 40, y: 400 });
	d.getPage(3).setRotation(degrees(90));
	const form = d.getForm();
	form.createTextField("name").addToPage(d.getPage(0), { x: 40, y: 300 });
	form.createCheckBox("ok").addToPage(d.getPage(0), { x: 40, y: 250 });
	const gone = form.createTextField("gone");
	gone.setText("PRIVATE");
	gone.addToPage(d.getPage(1), { x: 40, y: 300 });
	fs.writeFileSync(path.join(dir, name), await d.save({ useObjectStreams: false }));
}
const edit = (operations, output) => editPdf(null, { path: "in.pdf", output, operations }, { cwd: dir });
const widths = async (f) => (await PDFDocument.load(fs.readFileSync(path.join(dir, f)))).getPages().map((p) => p.getWidth());

test("page lists", () => {
	assert.deepEqual(parsePages("1-3,last", 5), [1, 2, 3, 5]);
	assert.deepEqual(parsePages("3-1", 5), [3, 2, 1]);
	assert.deepEqual(parsePages("4-", 5), [4, 5]);
	assert.deepEqual(parsePages(undefined, 2), [1, 2]);
	assert.throws(() => parsePages("6", 5), /has 5 pages/);
	assert.throws(() => parsePages("x", 5), /does not exist/);
});

test("edit_pdf: reorders, repeats, deletes, merges and turns pages", async () => {
	await sample("in.pdf");
	const before = fs.readFileSync(path.join(dir, "in.pdf"));
	await edit([{ op: "keep", pages: "3,1,1" }, { op: "insert", file: "in.pdf", pages: "2", after: 1 }, { op: "rotate", pages: "last" }], "k.pdf");
	assert.deepEqual(await widths("k.pdf"), [303, 302, 301, 301]);
	assert.match((await pdfInfo(path.join(dir, "k.pdf"))).sizes.at(-1).label, /turned 90/);
	assert.deepEqual(fs.readFileSync(path.join(dir, "in.pdf")), before);
});

test("edit_pdf: a deleted page leaves nothing behind, and the form still works", async () => {
	await sample("in.pdf");
	await edit([{ op: "delete", pages: "2" }, { op: "fill", fields: { name: "Jörg", ok: true } }], "d.pdf");
	const doc = await PDFDocument.load(fs.readFileSync(path.join(dir, "d.pdf")));
	const all = doc.context.enumerateIndirectObjects().map(([, o]) => o.toString()).join("\n");
	assert.doesNotMatch(all, /PRIVATE|50524956415445/);
	const info = await pdfInfo(path.join(dir, "d.pdf"));
	assert.deepEqual(info.fields.map((f) => [f.name, f.value]), [["name", "Jörg"], ["ok", true]]);
});

test("edit_pdf: errors say what to do and write no file", async () => {
	await sample("in.pdf");
	await assert.rejects(edit([{ op: "nope" }], "x.pdf"), /Unknown operation/);
	await assert.rejects(edit([{ op: "delete", pages: "all" }], "x.pdf"), /every page/);
	await assert.rejects(edit([{ op: "fill", fields: { nme: "x" } }], "x.pdf"), /Fields: name, ok/);
	await assert.rejects(edit([{ op: "insert" }], "x.pdf"), /no file at/);
	await assert.rejects(edit([{ op: "highlight", find: "x" }], "x.txt"), /must end in \.pdf/);
	assert.ok(!fs.existsSync(path.join(dir, "x.pdf")));
});
