// The agent's edit_pdf and pdf_info tools: pages, forms and things drawn on top of an existing PDF.
// pdf-lib (server/vendor) changes the file. Everything drawn is laid out as HTML, printed by the headless
// browser on a clear page and laid over the original, so any font, script or image format works.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { scratchTab, viewerResult } from "./docs.js";
import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFNull, PDFNumber, PDFOptionList, PDFRadioGroup, PDFRef, PDFSignature, PDFStream, PDFTextField, degrees } from "./vendor/pdf-lib.min.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const PAGE_OPS = ["keep", "delete", "rotate", "insert"];
const DRAW_OPS = ["text", "image", "highlight", "cover", "replace", "html"];
const FORM_OPS = ["fill", "flatten"];
export const EDIT_OPS = [...PAGE_OPS, ...DRAW_OPS, ...FORM_OPS, "title"];
export const ANCHORS = ["top-left", "top-center", "top-right", "center", "bottom-left", "bottom-center", "bottom-right"];

/** "1-3,5,last" → [1, 2, 3, 5, n]. Ranges may run backwards; "all" and nothing mean every page. */
export function parsePages(spec, count) {
	const all = Array.from({ length: count }, (_, i) => i + 1);
	if (spec === undefined || spec === null || spec === "" || spec === "all") return all;
	const num = (t) => {
		const n = t === "last" ? count : /^\d+$/.test(t) ? Number(t) : NaN;
		if (!(n >= 1 && n <= count)) throw new Error(`Page "${t}" does not exist: the document has ${count} page${count === 1 ? "" : "s"} at this point. Write pages like "1-3,5,last".`);
		return n;
	};
	return String(spec)
		.split(",")
		.map((t) => t.trim().toLowerCase())
		.filter(Boolean)
		.flatMap((t) => {
			const r = /^(\w+)\s*-\s*(\w*)$/.exec(t);
			if (!r) return [num(t)];
			const a = num(r[1]);
			const b = r[2] ? num(r[2]) : count;
			return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => (a <= b ? a + i : a - i));
		});
}

async function load(file) {
	const bytes = fs.readFileSync(file);
	try {
		return await PDFDocument.load(bytes, { updateMetadata: false });
	} catch (e) {
		if (/encrypted/i.test(e.message)) throw new Error(`${path.basename(file)} is password-protected or locked against changes, so it can't be edited here.`);
		throw new Error(`${path.basename(file)} could not be read as a PDF: ${e.message}`);
	}
}

// A page's size as the reader sees it, in points.
function seen(page) {
	const { x, y, width, height } = page.getCropBox();
	const rot = ((page.getRotation().angle % 360) + 360) % 360;
	return { x, y, width, height, rot, w: rot % 180 ? height : width, h: rot % 180 ? width : height };
}

// ---------- pages ----------
const N = (s) => PDFName.of(s);
const isDict = (o) => o instanceof PDFDict;
// Takes pages out for good. pdf-lib only unlinks them and would still write their contents to the file, so
// the pages, their form fields and whatever nothing else uses are dropped from the document as well.
function dropPages(doc, numbers) {
	const ctx = doc.context;
	const gone = new Set();
	for (const n of [...new Set(numbers)].sort((a, b) => b - a)) {
		const page = doc.getPage(n - 1);
		const annots = page.node.Annots();
		if (annots) for (let i = 0; i < annots.size(); i++) if (annots.get(i) instanceof PDFRef) gone.add(annots.get(i));
		gone.add(page.ref);
		doc.removePage(n - 1);
	}
	doc.pageCache.invalidate(); // pdf-lib goes on listing removed pages otherwise
	doc.catalog.delete(N("StructTreeRoot")); // the tags repeat the text of the pages
	doc.catalog.delete(N("MarkInfo"));
	const prune = (dict, k) => {
		const arr = dict.lookup(N(k));
		if (!(arr instanceof PDFArray)) return false;
		for (let i = arr.size() - 1; i >= 0; i--) {
			const ref = arr.get(i);
			const kid = ctx.lookup(ref);
			if (gone.has(ref) || (isDict(kid) && kid.has(N("Kids")) && prune(kid, "Kids"))) arr.remove(i);
		}
		return arr.size() === 0;
	};
	const form = doc.catalog.lookup(N("AcroForm"));
	if (isDict(form)) prune(form, "Fields");
	const outlines = doc.catalog.lookup(N("Outlines"));
	if (isDict(outlines)) pruneOutline(ctx, doc.catalog.get(N("Outlines")), gone);
	for (const ref of gone) ctx.delete(ref);
	// What still points at a dropped object points at nothing instead.
	const scrub = (o) => {
		if (o instanceof PDFStream) scrub(o.dict);
		else if (isDict(o))
			for (const [k, v] of o.entries()) {
				if (gone.has(v) || k === N("SE")) o.delete(k); // SE: from a bookmark into the tags
				else if (!(v instanceof PDFRef)) scrub(v);
			}
		else if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) gone.has(o.get(i)) ? o.set(i, PDFNull) : o.get(i) instanceof PDFRef || scrub(o.get(i));
	};
	for (const [, o] of ctx.enumerateIndirectObjects()) scrub(o);
	sweep(doc);
}
// Takes out the bookmarks of dropped pages (they repeat the headings), unless a bookmark under them stays.
function pruneOutline(ctx, ref, gone, seenRefs = new Set()) {
	const node = ctx.lookup(ref);
	const kept = [];
	for (let at = node.get(N("First")); at && !seenRefs.has(at); at = ctx.lookup(at)?.get(N("Next"))) {
		seenRefs.add(at);
		const item = ctx.lookup(at);
		if (!isDict(item)) break;
		const below = item.has(N("First")) ? pruneOutline(ctx, at, gone, seenRefs) : 0;
		const action = item.lookup(N("A"));
		const dest = item.lookup(N("Dest")) || (isDict(action) ? action.lookup(N("D")) : null);
		if (below || !(dest instanceof PDFArray && gone.has(dest.get(0)))) kept.push(at);
	}
	const link = (dict, k, to) => (to ? dict.set(N(k), to) : dict.delete(N(k)));
	kept.forEach((r, i) => (link(ctx.lookup(r), "Prev", kept[i - 1]), link(ctx.lookup(r), "Next", kept[i + 1])));
	link(node, "First", kept[0]);
	link(node, "Last", kept[kept.length - 1]);
	const open = !(node.lookup(N("Count")) instanceof PDFNumber) || node.lookup(N("Count")).asNumber() >= 0;
	if (kept.length) node.set(N("Count"), PDFNumber.of(open ? kept.length : -kept.length));
	else node.delete(N("Count"));
	return kept.length;
}
// Deletes every object nothing refers to any more.
function sweep(doc) {
	const ctx = doc.context;
	const live = new Set();
	const todo = Object.values(ctx.trailerInfo).filter(Boolean);
	while (todo.length) {
		const o = todo.pop();
		if (o instanceof PDFRef) {
			if (live.has(o)) continue;
			live.add(o);
			const v = ctx.lookup(o);
			if (v) todo.push(v);
		} else if (o instanceof PDFArray) todo.push(...o.asArray());
		else if (o instanceof PDFStream) todo.push(o.dict);
		else if (isDict(o)) todo.push(...o.values());
	}
	for (const [ref] of ctx.enumerateIndirectObjects()) if (!live.has(ref)) ctx.delete(ref);
}

async function keepPages(doc, order) {
	if (!order.length) throw new Error("keep needs at least one page.");
	const pages = doc.getPages();
	// Pages may take their size, turn and fonts from the page tree, which they are about to leave.
	for (const p of pages)
		for (const k of ["Resources", "MediaBox", "CropBox", "Rotate"]) {
			const v = p.node.getInheritableAttribute(N(k));
			if (v && !p.node.has(N(k))) p.node.set(N(k), v);
		}
	const first = new Set();
	const copies = await doc.copyPages(doc, order.filter((n) => first.has(n) || !first.add(n)).map((n) => n - 1));
	for (const c of copies) doc.addPage(c); // in the document before dropPages sweeps out what is unused
	const used = new Set();
	const list = order.map((n) => (used.has(n) ? copies.shift() : (used.add(n), pages[n - 1])));
	const drop = pages.map((_, i) => i + 1).filter((n) => !used.has(n));
	if (drop.length) dropPages(doc, drop);
	for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
	for (const p of list) (doc.pageCache.invalidate(), doc.addPage(p));
	doc.pageCache.invalidate();
}

// ---------- drawing ----------
const css = (v) => String(v).replace(/[;{}<>"]/g, "");
const num = (v, d) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));
const FONTS = { sans: "Helvetica, Arial, sans-serif", serif: "'Times New Roman', Times, serif", mono: "Courier New, Courier, monospace" };
const box = (r, style, inner = "") => `<div style="position:absolute;left:${r.x}pt;top:${r.y}pt;${r.w !== undefined ? `width:${r.w}pt;` : ""}${r.h !== undefined ? `height:${r.h}pt;` : ""}${style}">${inner}</div>`;

// Where text and images go: x/y from the top left corner, or a named place on the page.
function place(o, size, inner, style) {
	const turn = num(o.rotate, 0) ? `rotate(${num(o.rotate, 0)}deg)` : "";
	if (o.x !== undefined || o.y !== undefined) return `<div style="position:absolute;left:${num(o.x, 0)}pt;top:${num(o.y, 0)}pt;${turn ? `transform:${turn};` : ""}${style}">${inner}</div>`;
	const at = o.at || "top-left";
	if (!ANCHORS.includes(at)) throw new Error(`at must be one of ${ANCHORS.join(", ")}.`);
	const m = num(o.margin, 28);
	const v = at === "center" ? "center" : at.startsWith("top") ? "flex-start" : "flex-end";
	const hz = at.endsWith("left") ? "flex-start" : at.endsWith("right") ? "flex-end" : "center";
	const align = hz === "center" ? "center" : hz === "flex-end" ? "right" : "left";
	return `<div style="position:absolute;inset:0;padding:${m}pt;box-sizing:border-box;display:flex;align-items:${v};justify-content:${hz};text-align:${align}"><div style="${turn ? `transform:${turn};` : ""}${style}">${inner}</div></div>`;
}

function drawOp(o, n, count, size, rects, base) {
	const fill = (t) => esc(t).replace(/\{page\}/g, n).replace(/\{pages\}/g, count);
	const opacity = num(o.opacity, null);
	const fade = opacity === null ? "" : `opacity:${opacity};`;
	switch (o.op) {
		case "text":
			return place(o, size, fill(o.text), `font:${o.bold ? "bold " : ""}${num(o.size, 11)}pt/1.25 ${FONTS[o.font] || FONTS.sans};color:${css(o.color || "#000")};white-space:pre-wrap;${o.width ? `width:${num(o.width)}pt;` : ""}${fade}`);
		case "image":
			return place(o, size, `<img src="${esc(pathToFileURL(path.resolve(base, o.file)).href)}" style="display:block;${o.width ? `width:${num(o.width)}pt;` : ""}${o.height ? `height:${num(o.height)}pt;` : ""}${o.width || o.height ? "" : "max-width:100%;"}">`, fade);
		case "html":
			return `<div style="position:absolute;inset:0;${fade}">${String(o.html).replace(/\{page\}/g, n).replace(/\{pages\}/g, count)}</div>`;
		case "highlight":
			return rects.map((r) => box(r, `background:${css(o.color || "#ffe100")};opacity:${opacity ?? 0.4};`)).join("");
		case "cover":
			return rects.map((r) => box(r, `background:${css(o.color || "#fff")};${fade}`)).join("");
		case "replace":
			return rects
				.map((r) => {
					if (r.cont) return box(r, `background:${css(o.background || "#fff")};`);
					const style = `font:${o.bold ? "bold " : ""}${num(o.size, r.size)}pt/1 ${FONTS[o.font] || FONTS[r.family] || FONTS.sans};color:${css(o.color || "#000")};white-space:pre;`;
					return box(r, `background:${css(o.background || "#fff")};`) + `<div style="position:absolute;left:${r.x}pt;top:${r.y}pt;height:${r.h}pt;display:flex;align-items:center;${style}">${fill(o.text ?? "")}</div>`;
				})
				.join("");
	}
}

// Draws a run of operations over the pages. Returns the pages it touched.
async function draw(doc, ops, { browser, port, base, notes }) {
	const count = doc.getPageCount();
	const wanted = ops.map((o) => parsePages(o.pages, count));
	const searches = ops.map((o) => (typeof o.find === "string" && o.find.trim() ? o.find : null));
	let found = [];
	if (searches.some(Boolean)) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-find-"));
		try {
			const tmp = path.join(dir, "search.pdf");
			fs.writeFileSync(tmp, await doc.save());
			const url = `http://127.0.0.1:${port}/viewer.html?file=${encodeURIComponent(tmp)}&find=${encodeURIComponent(JSON.stringify(searches.map((s) => s || "")))}`;
			found = await scratchTab(browser, async ({ send, evalJs }) => (await send("Page.navigate", { url }), (await viewerResult(evalJs)).found));
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}
	const layers = new Map(); // page number → html
	ops.forEach((o, i) => {
		let hits = 0;
		for (const n of new Set(wanted[i])) {
			const size = seen(doc.getPage(n - 1));
			let rects = [];
			if (searches[i]) rects = found[i].filter((r) => r.page === n);
			else if (o.op === "highlight" || o.op === "cover") {
				if (![o.x, o.y, o.width, o.height].every((v) => Number.isFinite(Number(v ?? NaN)))) throw new Error(`${o.op} needs find, or x, y, width and height.`);
				rects = [{ x: Number(o.x), y: Number(o.y), w: Number(o.width), h: Number(o.height) }];
			}
			if (searches[i] && !rects.length) continue;
			hits += rects.filter((r) => !r.cont).length;
			layers.set(n, (layers.get(n) || "") + drawOp(o, n, count, size, rects, base));
		}
		if (searches[i]) {
			if (!hits) throw new Error(`${o.op}: ${JSON.stringify(o.find)} was not found on ${o.pages ? `pages ${o.pages}` : "any page"}. The text may be written differently in the file (read_document shows it), or be part of an image. Nothing was changed.`);
			notes.push(`${o.op} ${JSON.stringify(o.find)}: ${hits} place${hits === 1 ? "" : "s"}.`);
		}
	});
	// Pages of the same size are printed together.
	const groups = new Map();
	for (const [n, html] of layers) {
		const { w, h } = seen(doc.getPage(n - 1));
		const key = `${w.toFixed(2)}x${h.toFixed(2)}`;
		if (!groups.has(key)) groups.set(key, { w, h, items: [] });
		groups.get(key).items.push([n, html]);
	}
	for (const g of groups.values()) {
		const html = `<!doctype html><meta charset="utf-8"><base href="${esc(pathToFileURL(base + path.sep).href)}"><style>@page{size:${g.w}pt ${g.h}pt;margin:0}html,body{margin:0;background:transparent}.layer{position:relative;width:${g.w}pt;height:${g.h - 1}pt;overflow:hidden;break-after:page}.layer:last-child{break-after:auto}</style>${g.items.map(([, x]) => `<div class="layer">${x}</div>`).join("")}`;
		const { data, missing } = await printLayer(browser, html);
		if (missing.length) throw new Error(`Images that could not be loaded: ${missing.join(", ")}`);
		const sheets = await doc.embedPdf(data, g.items.map((_, i) => i));
		g.items.forEach(([n], i) => {
			const page = doc.getPage(n - 1);
			const s = seen(page);
			// Lined up at the top left as seen, whichever way the page is turned.
			const gap = s.h - sheets[i].height;
			const at = { 0: [0, gap], 90: [s.width - gap, 0], 180: [s.width, s.height - gap], 270: [gap, s.height] }[s.rot] || [0, gap];
			page.drawPage(sheets[i], { x: s.x + at[0], y: s.y + at[1], rotate: degrees(s.rot) });
		});
	}
	return [...layers.keys()];
}
function printLayer(browser, html) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-layer-"));
	const file = path.join(dir, "layer.html");
	fs.writeFileSync(file, html);
	return scratchTab(browser, async ({ send, evalJs, goto }) => {
		await goto(pathToFileURL(file).href);
		const missing = await evalJs(`(async () => { await document.fonts?.ready; const im = [...document.images]; await Promise.all(im.map((i) => i.decode().catch(() => {}))); return im.filter((i) => !i.naturalWidth).map((i) => i.getAttribute("src").slice(0, 200)); })()`);
		const r = await send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, generateTaggedPDF: false });
		return { data: Buffer.from(r.data, "base64"), missing: missing || [] };
	}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

// ---------- forms ----------
function fieldInfo(f) {
	const name = f.getName();
	const flags = f.isReadOnly() ? { readOnly: true } : {};
	if (f instanceof PDFTextField) return { name, type: "text", value: f.getText() || "", ...(f.getMaxLength() ? { maxLength: f.getMaxLength() } : {}), ...flags };
	if (f instanceof PDFCheckBox) return { name, type: "checkbox", value: f.isChecked(), ...flags };
	if (f instanceof PDFRadioGroup) return { name, type: "radio", value: f.getSelected() || "", options: f.getOptions(), ...flags };
	if (f instanceof PDFDropdown || f instanceof PDFOptionList) return { name, type: f instanceof PDFDropdown ? "dropdown" : "list", value: f.getSelected(), options: f.getOptions(), ...flags };
	return { name, type: f instanceof PDFSignature ? "signature" : "button", ...flags };
}
const formFields = (doc) => (doc.catalog.has(N("AcroForm")) ? doc.getForm().getFields() : []);
const isSigned = (doc) => formFields(doc).some((f) => f instanceof PDFSignature && f.acroField.dict.has(N("V")));

function fillForm(doc, values) {
	const fields = new Map(formFields(doc).map((f) => [f.getName(), f]));
	if (!fields.size) throw new Error("This PDF has no form fields. Write on it with text operations instead.");
	for (const [name, v] of Object.entries(values || {})) {
		const f = fields.get(name);
		if (!f) throw new Error(`No form field named ${JSON.stringify(name)}. Fields: ${[...fields.keys()].slice(0, 60).join(", ")}`);
		try {
			if (f instanceof PDFTextField) f.setText(v === null ? "" : String(v));
			else if (f instanceof PDFCheckBox) v === true || /^(true|yes|on|x|1)$/i.test(String(v)) ? f.check() : f.uncheck();
			else if (f instanceof PDFRadioGroup) f.select(String(v));
			else if (f instanceof PDFDropdown || f instanceof PDFOptionList) f.select(Array.isArray(v) ? v.map(String) : String(v));
			else throw new Error("only text, checkbox, radio, dropdown and list fields can be filled");
		} catch (e) {
			throw new Error(`Field ${JSON.stringify(name)}: ${e.message}`);
		}
	}
	try {
		doc.getForm().updateFieldAppearances();
	} catch (e) {
		if (/WinAnsi/.test(e.message)) throw new Error(`Form fields can only hold Western European characters here (${e.message}). Draw the text over the field with a text operation instead.`);
		throw e;
	}
}

// ---------- the tools ----------
/** What pdf_info reports. */
export async function pdfInfo(file) {
	const doc = await load(file);
	const sizes = [];
	doc.getPages().forEach((p, i) => {
		const s = seen(p);
		const label = `${Math.round(s.w)}×${Math.round(s.h)} pt${s.rot ? `, turned ${s.rot}°` : ""}`;
		const last = sizes[sizes.length - 1];
		if (last?.label === label) last.to = i + 1;
		else sizes.push({ from: i + 1, to: i + 1, label });
	});
	return { pages: doc.getPageCount(), title: doc.getTitle() || "", author: doc.getAuthor() || "", sizes, fields: formFields(doc).map(fieldInfo), signed: isSigned(doc) };
}

/** Applies operations in order and writes the result. Returns { file, notes, touched }. */
export async function editPdf(browser, a, { cwd, port }) {
	const base = cwd || process.cwd();
	const src = path.resolve(base, String(a.path || ""));
	if (!a.path || !fs.existsSync(src) || !fs.statSync(src).isFile()) throw new Error(`No file at ${src}`);
	const ops = a.operations;
	if (!Array.isArray(ops) || !ops.length) throw new Error("operations must be a list with at least one operation.");
	for (const o of ops) {
		if (!EDIT_OPS.includes(o?.op)) throw new Error(`Unknown operation ${JSON.stringify(o?.op)}. Use one of ${EDIT_OPS.join(", ")}.`);
		if (o.op === "text" && !o.text) throw new Error("text needs text.");
		if (o.op === "replace" && !(o.find && o.text !== undefined)) throw new Error("replace needs find and text.");
		if (o.op === "html" && !o.html) throw new Error("html needs html.");
		if ((o.op === "image" || o.op === "insert") && !fs.existsSync(path.resolve(base, String(o.file || "\0").replace("\0", "missing")))) throw new Error(`${o.op}: no file at ${path.resolve(base, String(o.file || ""))}`);
	}
	const out = path.resolve(base, String(a.output || src.replace(/\.pdf$/i, "-edited.pdf")));
	if (path.extname(out).toLowerCase() !== ".pdf") throw new Error("output must end in .pdf");
	const doc = await load(src);
	const notes = [];
	if (isSigned(doc)) notes.push("The original was digitally signed; the changed copy no longer has a valid signature.");
	let touched = new Set();
	let run = [];
	const flush = async () => {
		if (!run.length) return;
		for (const n of await draw(doc, run, { browser, port, base, notes })) touched.add(n);
		run = [];
	};
	for (const o of ops) {
		if (DRAW_OPS.includes(o.op)) {
			run.push(o);
			continue;
		}
		await flush();
		const count = doc.getPageCount();
		if (PAGE_OPS.includes(o.op) && o.op !== "rotate") touched = new Set(); // the numbers move
		if (o.op === "keep") await keepPages(doc, parsePages(o.pages, count));
		else if (o.op === "delete") {
			if (!o.pages) throw new Error("delete needs pages.");
			const list = new Set(parsePages(o.pages, count));
			if (list.size === count) throw new Error("delete would remove every page.");
			dropPages(doc, [...list]);
		} else if (o.op === "rotate") {
			const by = num(o.degrees, 90);
			if (by % 90) throw new Error("degrees must be a multiple of 90.");
			for (const n of new Set(parsePages(o.pages, count))) {
				const p = doc.getPage(n - 1);
				p.setRotation(degrees((((p.getRotation().angle + by) % 360) + 360) % 360));
				touched.add(n);
			}
		} else if (o.op === "insert") {
			const other = await load(path.resolve(base, o.file));
			if (formFields(other).length) notes.push(`Form fields in ${path.basename(o.file)} are kept as they look, but can no longer be filled in.`), other.getForm().flatten();
			const after = o.after === undefined || o.after === "last" ? count : Number(o.after);
			if (!(Number.isInteger(after) && after >= 0 && after <= count)) throw new Error(`after must be between 0 (the front) and ${count}.`);
			const pages = await doc.copyPages(other, parsePages(o.pages, other.getPageCount()).map((n) => n - 1));
			pages.forEach((p, i) => (doc.insertPage(after + i, p), touched.add(after + i + 1)));
			doc.pageCache.invalidate();
		} else if (o.op === "fill") fillForm(doc, o.fields);
		else if (o.op === "flatten") {
			if (formFields(doc).length) doc.getForm().flatten();
		} else if (o.op === "title") doc.setTitle(String(o.text || ""));
	}
	await flush();
	if (ops.some((o) => o.op === "cover" || o.op === "replace")) notes.push("Covered text is hidden, not removed: it can still be selected, copied and searched. This is not a way to redact private data.");
	const bytes = await doc.save();
	fs.mkdirSync(path.dirname(out), { recursive: true });
	const tmp = `${out}.${process.pid}-${Date.now()}.tmp`;
	try {
		fs.writeFileSync(tmp, bytes);
		fs.renameSync(tmp, out);
	} finally {
		fs.rmSync(tmp, { force: true });
	}
	return { file: out, notes, touched: [...touched].sort((x, y) => x - y) };
}
