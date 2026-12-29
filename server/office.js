// Makes PowerPoint and Word files for the agent's make_slides and make_document tools. The source is an HTML page:
// the browser lays it out, office-extract.js reads what stands where, and this file writes it as real text boxes,
// shapes, tables and charts that stay editable. Nothing to install.
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scratchTab } from "./docs.js";
import { pageTools, readDocument, readSlides } from "./office-extract.js";
import { markdownPage, sourceOf, withHead } from "./pdf.js";

const require = createRequire(import.meta.url);
const chartsScript = () => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "charts.js"), "utf8");
export const chartsTag = () => `<script>${chartsScript()}</script>`;
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif" };

/** Opens the page in a tab of its own, reads it, and takes the pictures it asks for. */
async function readPage(browser, html, dir, name, { width, height, fn, media, more }) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-office-"));
	try {
		const page = path.join(tmp, "page.html");
		fs.writeFileSync(page, withHead(html, dir, name, chartsTag()));
		return await scratchTab(browser, async ({ send, evalJs, goto }) => {
			await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
			if (media) await send("Emulation.setEmulatedMedia", { media });
			await goto(pathToFileURL(page).href);
			await evalJs(`(async () => {
				await document.fonts?.ready;
				const st = document.createElement("style");
				st.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}";
				document.head.append(st);
				[...document.images].forEach((i) => (i.loading = "eager"));
				await Promise.race([Promise.all([...document.images].map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 10000))]);
				window.__givernyCharts?.drawAll();
				await new Promise((r) => setTimeout(r, 60));
			})()`);
			const views = more ? await more({ send, evalJs }) : [];
			const r = await send("Runtime.evaluate", { expression: `(${fn})(${pageTools})`, returnByValue: true });
			if (r.exceptionDetails) throw new Error(`The page could not be read: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
			const read = r.result.value;
			const pics = {};
			if (read.shots.length) {
				await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
				await evalJs(`(() => { const st = document.createElement("style"); st.id = "gv-shot"; document.head.append(st); })()`);
				for (const s of read.shots) {
					if (s.w < 1 || s.h < 1) continue;
					const on = `[data-gv-shot-${s.id}]`;
					const css = `html, body { background: none !important; } * { visibility: hidden !important; } ${on} { visibility: visible !important; ${s.mode === "self" ? "color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important;" : ""} } ${s.mode === "self" ? "" : `${on} * { visibility: visible !important; }`}`;
					await evalJs(`document.getElementById("gv-shot").textContent = ${JSON.stringify(css)}`);
					const scale = Math.min(3, 4000 / Math.max(s.w, s.h));
					pics[s.id] = `image/png;base64,${(await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: s.x, y: s.y, width: s.w, height: s.h, scale } })).data}`;
				}
			}
			return { ...read, pics, views };
		});
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}
/** "image/png;base64,…" for a picture the reader found, or null. */
function pictureData(item, pics) {
	if (item.shot) return pics[item.shot] || null;
	if (/^data:/.test(item.src)) {
		const m = /^data:(image\/\w+)[^,]*?(;base64)?,(.*)$/s.exec(item.src);
		return m ? `${m[1]};base64,${m[2] ? m[3] : Buffer.from(decodeURIComponent(m[3])).toString("base64")}` : null;
	}
	const file = fileURLToPath(item.src.split(/[?#]/)[0]);
	return `${MIME[path.extname(file).slice(1).toLowerCase()] || "image/png"};base64,${fs.readFileSync(file).toString("base64")}`;
}

// ---------- slides ----------
const IN = 1 / 96;
const PT = 0.75;
const inch = (v) => +(v * IN).toFixed(4);
const seeThrough = (a) => (a === undefined || a >= 0.995 ? undefined : Math.round((1 - a) * 100));

function addChart(pptx, slide, it) {
	const { data: c } = it;
	const T = pptx.ChartType;
	const kind = { column: T.bar, bar: T.bar, line: T.line, area: T.area, pie: T.pie, doughnut: T.doughnut, scatter: T.scatter }[c.type];
	const round = c.type === "pie" || c.type === "doughnut";
	const size = Math.max(8, Math.round(it.size * PT));
	const colors = c.colors.map((x) => (/^#[0-9a-f]{6}$/i.test(x) ? x.slice(1).toUpperCase() : /^#[0-9a-f]{3}$/i.test(x) ? x.slice(1).replace(/./g, "$&$&").toUpperCase() : null) || "2F7F79");
	let data = c.series.map((s, i) => ({ name: s.name || `Series ${i + 1}`, labels: c.labels, values: s.values.map((v) => v ?? 0) }));
	if (round) data = data.slice(0, 1);
	if (c.type === "scatter") {
		// PowerPoint wants one list of x values, with every series filled in where it has a point.
		const xs = [...new Set(c.series.flatMap((s) => s.x || s.values.map((_, i) => i + 1)))].sort((a, b) => a - b);
		data = [{ name: c.xTitle || "x", values: xs }, ...c.series.map((s, i) => ({ name: s.name || `Series ${i + 1}`, values: xs.map((x) => s.values[(s.x || s.values.map((_, j) => j + 1)).indexOf(x)] ?? null) }))];
	}
	const format = c.percent ? "0%" : "General";
	slide.addChart(kind, data, {
		x: inch(it.x), y: inch(it.y), w: inch(it.w), h: inch(it.h),
		altText: c.title || undefined,
		barDir: c.type === "bar" ? "bar" : "col", barGrouping: c.stacked ? "stacked" : "clustered", barGapWidthPct: 45,
		chartColors: round ? colors.slice(0, Math.max(1, c.labels.length)) : colors.slice(0, Math.max(1, c.series.length)),
		showTitle: !!c.title, title: c.title || undefined, titleColor: it.color, titleFontFace: it.font, titleFontSize: Math.round(size * 1.15),
		showLegend: c.legend, legendPos: "b", legendColor: it.color, legendFontFace: it.font, legendFontSize: size,
		catAxisLabelColor: it.color, catAxisLabelFontFace: it.font, catAxisLabelFontSize: size, valAxisLabelColor: it.color, valAxisLabelFontFace: it.font, valAxisLabelFontSize: size,
		...(c.type === "bar" ? { catAxisOrientation: "maxMin" } : {}),
		valAxisLabelFormatCode: format, valGridLine: { color: "D0D5D3", size: 0.5 }, catGridLine: { style: "none" },
		showCatAxisTitle: !!c.xTitle, catAxisTitle: c.xTitle, catAxisTitleColor: it.color, catAxisTitleFontFace: it.font, catAxisTitleFontSize: size,
		showValAxisTitle: !!c.yTitle, valAxisTitle: c.yTitle, valAxisTitleColor: it.color, valAxisTitleFontFace: it.font, valAxisTitleFontSize: size,
		...(c.min !== null ? { valAxisMinVal: c.min } : {}), ...(c.max !== null ? { valAxisMaxVal: c.max } : {}),
		...(round ? { showPercent: true, showValue: false, dataLabelColor: "FFFFFF", dataLabelFontSize: size, dataLabelFontFace: it.font, holeSize: 58, dataBorder: { pt: 1, color: "FFFFFF" } } : { showValue: c.showValues, dataLabelFormatCode: format, dataLabelColor: it.color, dataLabelFontSize: size, dataLabelFontFace: it.font }),
		...(c.type === "line" ? { lineSize: 2, lineDataSymbolSize: 7 } : {}), ...(c.type === "scatter" ? { lineSize: 0, lineDataSymbolSize: 8 } : {}), ...(c.type === "area" ? { chartColorsOpacity: 60 } : {}),
	});
}
function pptRuns(paras, it) {
	const out = [];
	paras.forEach((p, i) => {
		const lead = {
			align: p.align,
			lineSpacing: +(p.line * PT).toFixed(1),
			...(p.after ? { paraSpaceAfter: +(p.after * PT).toFixed(1) } : {}),
			...(it.list ? { indentLevel: p.level || 0, bullet: p.number ? { type: "number", indent: +(it.indent * PT).toFixed(1), numberStartAt: p.number } : { indent: +(it.indent * PT).toFixed(1) } } : {}),
		};
		const runs = p.runs.filter((r) => r.text !== undefined || r.br);
		runs.forEach((r, j) => {
			if (r.br) return;
			const o = { ...lead, fontFace: r.font, fontSize: +(r.size * PT * (r.up ? 1.2 : 1)).toFixed(1), color: r.color, bold: r.bold, italic: r.italic };
			const see = seeThrough(r.alpha * (it.fade ?? 1));
			if (see) o.transparency = see;
			if (r.under) o.underline = { style: "sng" };
			if (r.strike) o.strike = "sngStrike";
			if (r.up === "sup") o.superscript = true;
			if (r.up === "sub") o.subscript = true;
			if (r.link) o.hyperlink = { url: r.link };
			if (r.hl) o.highlight = r.hl;
			if (Math.abs(r.space) > 0.05) o.charSpacing = +(r.space * PT).toFixed(2);
			// A line break inside the paragraph, unless it starts with one.
			if (j && runs[j - 1].br) o.softBreakBefore = true;
			if (j === runs.length - 1 && i < paras.length - 1) o.breakLine = true;
			out.push({ text: r.text, options: o });
		});
	});
	return out;
}
function buildSlides(read) {
	const PptxGenJS = require("./vendor/pptxgen.cjs");
	const pptx = new PptxGenJS();
	pptx.defineLayout({ name: "GIVERNY", width: 1280 * IN, height: 720 * IN });
	pptx.layout = "GIVERNY";
	pptx.title = read.title || "Presentation";
	pptx.company = "";
	pptx.author = "";
	for (const s of read.slides) {
		const slide = pptx.addSlide();
		slide.background = { color: s.background };
		if (s.backShot && read.pics[s.backShot]) slide.addImage({ data: read.pics[s.backShot], x: 0, y: 0, w: 1280 * IN, h: 720 * IN });
		for (const it of s.items) {
			const pos = { x: inch(it.x), y: inch(it.y), w: inch(it.w), h: inch(it.h), ...(it.turn ? { rotate: (Math.round(it.turn) + 360) % 360 } : {}) };
			if (it.type === "box") {
				const short = Math.min(it.w, it.h);
				const oval = it.round >= short / 2 - 0.5 && Math.abs(it.w - it.h) < 2;
				slide.addShape(oval ? pptx.ShapeType.ellipse : it.round > 0.5 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
					...pos,
					...(it.fill ? { fill: { color: it.fill.hex, transparency: seeThrough(it.fill.a) } } : {}),
					...(it.line ? { line: { color: it.line.color, width: +(it.line.w * PT).toFixed(2), transparency: seeThrough(it.line.a), dashType: it.line.dash ? "dash" : "solid" } } : {}),
					...(it.round > 0.5 && !oval ? { rectRadius: inch(it.round) } : {}),
					...(it.shadow ? { shadow: { type: "outer", color: it.shadow.color, opacity: +it.shadow.a.toFixed(2), blur: Math.min(100, it.shadow.blur * PT), offset: Math.min(200, Math.hypot(it.shadow.x, it.shadow.y) * PT), angle: (Math.round((Math.atan2(it.shadow.y, it.shadow.x) * 180) / Math.PI) + 360) % 360 } } : {}),
				});
			} else if (it.type === "image") {
				const data = pictureData(it, read.pics);
				if (data) slide.addImage({ data, ...pos, altText: it.alt || undefined });
			} else if (it.type === "chart") addChart(pptx, slide, it);
			else if (it.type === "text") {
				// Fonts differ a little between computers: a line that just fits here gets room there.
				const p = it.paras[0];
				const spare = it.single ? Math.max(6, it.w * 0.04) : 3;
				const shift = p?.align === "center" ? spare / 2 : p?.align === "right" ? spare : 0;
				slide.addText(pptRuns(it.paras, it), { ...pos, x: inch(it.x - (it.turn ? 0 : shift)), w: inch(it.w + (it.turn ? 0 : spare)), margin: 0, valign: it.turn ? "middle" : "top", wrap: !it.single, fit: "none" });
			} else if (it.type === "table") {
				const rows = it.rows.map((r) =>
					r.cells.map((c) => ({
						text: pptRuns([{ align: c.align, line: c.line, runs: c.runs }], {}).map((x) => (delete x.options.align, x)),
						options: { align: c.align, valign: c.valign, colspan: c.cols > 1 ? c.cols : undefined, rowspan: c.rows > 1 ? c.rows : undefined, ...(c.fill ? { fill: { color: c.fill } } : {}), margin: c.pad.map((x) => +(x * PT).toFixed(1)), border: c.borders.map((b) => (b ? { type: "solid", pt: +(b.w * PT).toFixed(2), color: b.c } : { type: "none" })) },
					})),
				);
				slide.addTable(rows, { x: pos.x, y: pos.y, w: pos.w, colW: it.widths.map(inch), rowH: it.rows.map((r) => inch(r.h)) });
			}
		}
		if (s.notes) slide.addNotes(s.notes);
	}
	return pptx.write({ outputType: "nodebuffer" });
}

/** Makes a .pptx from an HTML page with section.slide elements. Returns { file, source, count, notes, views }. */
export async function createSlides(browser, a, cwd) {
	const src = sourceOf(a, cwd, ".pptx");
	if (src.format !== "html") throw new Error("Slides are made from HTML: a page with one <section class=\"slide\"> per slide.");
	if (!/<section[^>]*\bslide\b/i.test(src.text)) throw new Error('No slides found. Write one <section class="slide"> per slide, 1280 x 720 px each.');
	const read = await readPage(browser, src.text, src.dir, src.name, {
		width: 1280, height: 720, fn: readSlides,
		// Pictures for the agent: two slides each, under one another, as the design shows them.
		more: async ({ send, evalJs }) => {
			const n = await evalJs(`(() => {
				const st = document.createElement("style");
				st.textContent = "body{margin:0!important;padding:0!important;display:block!important;zoom:1!important;width:1280px!important}section.slide{margin:0 0 0 0!important}";
				document.head.append(st);
				window.__givernyCharts?.drawAll();
				return document.querySelectorAll("section.slide").length;
			})()`);
			const views = [];
			for (let i = 0; i < Math.min(n, 16); i += 2) {
				const b = await evalJs(`(() => { const s = document.querySelectorAll("section.slide"); const a = s[${i}].getBoundingClientRect(); const b = (s[${i + 1}] || s[${i}]).getBoundingClientRect(); return { x: a.left + scrollX, y: a.top + scrollY, width: a.width, height: b.bottom - a.top }; })()`);
				views.push({ from: i + 1, to: Math.min(n, i + 2), data: (await send("Page.captureScreenshot", { format: "jpeg", quality: 82, captureBeyondViewport: true, clip: { ...b, scale: 0.75 } })).data });
			}
			return views;
		},
	});
	writeOut(src.out, await buildSlides(read));
	return { file: src.out, source: src.source || keepSource(src, ".slides.html"), count: read.slides.length, notes: read.notes, views: read.views };
}
/** Text given with the call is kept next to the result, so that it can be changed later. */
function keepSource(src, ext) {
	const file = src.out.replace(/\.[^.]+$/, ext);
	writeOut(file, src.text);
	return file;
}
function writeOut(out, data) {
	fs.mkdirSync(path.dirname(out), { recursive: true });
	const tmp = `${out}.${process.pid}-${Date.now()}.tmp`;
	try {
		fs.writeFileSync(tmp, data);
		fs.renameSync(tmp, out);
	} finally {
		fs.rmSync(tmp, { force: true });
	}
}

/** Pictures of a page: slides two by two (or each: one by one), anything else from top to bottom. */
export async function capturePage(browser, url, { width = 1280, height = 800, from = 1, each = false, scale = 0.75, type = "jpeg" } = {}) {
	return scratchTab(browser, async ({ send, evalJs, goto }) => {
		await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
		await goto(url);
		const n = await evalJs(`(async () => {
			await document.fonts?.ready;
			await new Promise((r) => setTimeout(r, 500));
			const n = document.querySelectorAll("section.slide").length;
			if (n) {
				const st = document.createElement("style");
				st.textContent = "body{margin:0!important;padding:0!important;display:block!important;width:1280px!important}section.slide{margin:0!important}";
				document.head.append(st);
				window.__givernyCharts?.drawAll();
			}
			return n;
		})()`);
		const views = [];
		const shoot = async (clip, k) => (await send("Page.captureScreenshot", { format: type, ...(type === "jpeg" ? { quality: 82 } : {}), captureBeyondViewport: true, clip: { ...clip, scale: k } })).data;
		if (n) {
			const step = each ? 1 : 2;
			for (let i = from - 1; i < Math.min(n, each ? n : from + 15); i += step) {
				const b = await evalJs(`(() => { const s = document.querySelectorAll("section.slide"); const a = s[${i}].getBoundingClientRect(); const b = s[Math.min(s.length - 1, ${i + step - 1})].getBoundingClientRect(); return { x: a.left + scrollX, y: a.top + scrollY, width: a.width, height: b.bottom - a.top }; })()`);
				views.push({ from: i + 1, to: Math.min(n, i + step), data: await shoot(b, scale) });
			}
		} else {
			const h = await evalJs("Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0)");
			if (each) views.push({ data: await shoot({ x: 0, y: 0, width, height: Math.min(h, 8000) }, scale) });
			else for (let y = 0; y < Math.min(Math.max(h, 1), 6400); y += 1600) if (y === 0 || h - y > 40) views.push({ y, data: await shoot({ x: 0, y, width, height: Math.max(Math.min(1600, h - y), y ? 40 : height) }, width > 700 ? scale : 1) });
			views.height = h;
		}
		const errors = await evalJs("[...(window.__givernyErrors || []), ...(window.__givernyCharts?.errors || [])].slice(0, 12)");
		return { views, slides: n, height: views.height || 0, errors: errors || [] };
	});
}

// ---------- documents ----------
const PAGES = { a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6] };
export const DOC_SIZES = Object.keys(PAGES);
const TW = 15; // twips a CSS pixel
const twips = (px) => Math.max(0, Math.round(px * TW));

function buildDocument(read, { size, margin, pageNumbers, landscape }) {
	const D = require("./vendor/docx.cjs");
	const half = (px) => Math.max(2, Math.round(px * PT * 2));
	const align = { left: D.AlignmentType.LEFT, center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT, both: D.AlignmentType.JUSTIFIED };
	const footnotes = {};
	const base = read.body;
	const run = (r, plain) => {
		if (r.br) return new D.TextRun({ break: 1 });
		if (r.note) {
			const id = Object.keys(footnotes).length + 1;
			footnotes[id] = { children: [new D.Paragraph({ children: [new D.TextRun({ text: ` ${r.note}`, size: 18 })] })] };
			return new D.FootnoteReferenceRun(id);
		}
		const o = { text: r.text };
		// Only what differs from the style around it, so changing a style in Word changes the text.
		const st = plain || base;
		if (r.bold !== st.bold) o.bold = r.bold;
		if (r.italic !== st.italic) o.italics = r.italic;
		if (r.font !== st.font) o.font = r.font;
		if (Math.abs(r.size - st.size) > 0.6 && !r.up) o.size = half(r.size);
		if (r.color !== st.color && !r.link) o.color = r.color;
		if (r.under && !r.link) o.underline = {};
		if (r.strike) o.strike = true;
		if (r.up === "sup") o.superScript = true;
		if (r.up === "sub") o.subScript = true;
		if (r.hl) o.shading = { type: D.ShadingType.CLEAR, color: "auto", fill: r.hl };
		if (Math.abs(r.space) > 0.05) o.characterSpacing = Math.round(r.space * TW);
		if (r.link) return new D.ExternalHyperlink({ link: r.link, children: [new D.TextRun({ ...o, style: "Hyperlink" })] });
		return new D.TextRun(o);
	};
	const runs = (list, plain) => list.map((r) => run(r, plain));
	const textWidth = ((landscape ? PAGES[size][1] : PAGES[size][0]) - 2 * margin) * (96 / 25.4);
	const lookOf = (b) => ({
		alignment: align[b.align],
		spacing: { before: twips(b.before || 0), after: twips(b.after || 0), line: Math.round((b.line || 1.2) * 200), lineRule: D.LineRuleType.AUTO },
		...(b.fill ? { shading: { type: D.ShadingType.CLEAR, color: "auto", fill: b.fill } } : {}),
		...(b.bar || b.rule ? { border: { ...(b.bar ? { left: { style: D.BorderStyle.SINGLE, size: Math.round(b.bar.w * 6), color: b.bar.c, space: 8 } } : {}), ...(b.rule ? { bottom: { style: D.BorderStyle.SINGLE, size: Math.max(2, Math.round(b.rule.w * 6)), color: b.rule.c, space: 2 } } : {}) } } : {}),
		...(b.quote ? { indent: { left: 360 } } : b.first ? { indent: { firstLine: twips(b.first) } } : {}),
	});
	const orders = new Set();
	const make = (b, inTable) => {
		if (b.type === "h") return new D.Paragraph({ heading: D.HeadingLevel[`HEADING_${b.level}`], ...(b.breakBefore ? { pageBreakBefore: true } : {}), alignment: align[b.align], children: runs(b.runs, read.heads[b.level]) });
		if (b.type === "p") return new D.Paragraph({ ...lookOf(b), ...(b.breakBefore && !inTable ? { pageBreakBefore: true } : {}), ...(b.caption ? { style: "Caption" } : {}), children: runs(b.runs) });
		if (b.type === "li") {
			if (b.ordered) orders.add(b.list);
			return new D.Paragraph({ ...lookOf(b), indent: undefined, numbering: { reference: b.ordered ? `list-${b.list}` : "bullets", level: Math.min(8, b.level) }, children: runs(b.runs) });
		}
		if (b.type === "image") {
			const data = pictureData(b, read.pics);
			if (!data) return null;
			const [type, body] = [/^image\/(\w+)/.exec(data)[1], data.split(",")[1]];
			const k = Math.min(1, textWidth / b.w);
			return new D.Paragraph({ alignment: align[b.align === "left" && b.w < textWidth * 0.95 ? "center" : b.align], spacing: { before: 160, after: 80 }, keepNext: true, children: [new D.ImageRun({ type: type === "jpeg" ? "jpg" : type, data: Buffer.from(body, "base64"), transformation: { width: Math.round(b.w * k), height: Math.round(b.h * k) }, altText: { name: "Figure", title: b.alt.slice(0, 80), description: b.alt } })] });
		}
		if (b.type === "hr") return new D.Paragraph({ border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: "BBBBBB", space: 1 } }, spacing: { before: 120, after: 120 }, children: [] });
		if (b.type === "break") return new D.Paragraph({ children: [new D.PageBreak()] });
		if (b.type === "toc") return [b.title ? new D.Paragraph({ style: "TocTitle", children: [new D.TextRun({ text: b.title })] }) : null, new D.TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-3" })];
		if (b.type === "table") {
			const k = Math.min(1, textWidth / b.width);
			const edge = (x) => (x ? { style: D.BorderStyle.SINGLE, size: Math.max(2, Math.round(x.w * 6)), color: x.c } : { style: D.BorderStyle.NONE, size: 0, color: "auto" });
			const t = new D.Table({
				width: { size: twips(b.width * k), type: D.WidthType.DXA },
				columnWidths: b.widths.map((w) => twips(w * k)),
				layout: D.TableLayoutType.FIXED,
				rows: b.rows.map((r) => new D.TableRow({
					tableHeader: r.head, cantSplit: true,
					children: r.cells.map((c) => {
						const kids = c.blocks.flatMap((x) => make(x, true)).filter(Boolean);
						return new D.TableCell({ children: kids.length ? kids : [new D.Paragraph({})], columnSpan: c.cols > 1 ? c.cols : undefined, rowSpan: c.rows > 1 ? c.rows : undefined, verticalAlign: c.valign, width: { size: twips(c.w * k), type: D.WidthType.DXA }, margins: { top: twips(c.pad[0]), right: twips(c.pad[1]), bottom: twips(c.pad[2]), left: twips(c.pad[3]) }, ...(c.fill ? { shading: { type: D.ShadingType.CLEAR, color: "auto", fill: c.fill } } : {}), borders: { top: edge(c.borders[0]), right: edge(c.borders[1]), bottom: edge(c.borders[2]), left: edge(c.borders[3]) } });
					}),
				})),
			});
			return [b.caption?.length ? new D.Paragraph({ style: "Caption", keepNext: true, children: runs(b.caption) }) : null, t, inTable ? null : new D.Paragraph({ spacing: { before: 0, after: 120, line: 120 }, children: [] })];
		}
		return null;
	};
	// A page break goes on the paragraph after it: an empty paragraph with a break leaves a gap at the top of the page.
	read.blocks.forEach((b, i) => {
		const next = read.blocks[i + 1];
		if (b.type === "break" && next && (next.type === "p" || next.type === "h")) (next.breakBefore = true), (b.type = "none");
	});
	const children = read.blocks.flatMap((b) => make(b)).filter(Boolean);
	const headings = Object.fromEntries(Object.entries(read.heads).map(([n, s]) => [`heading${n}`, { run: { size: half(s.size), font: s.font, color: s.color, bold: s.bold, italics: s.italic }, paragraph: { spacing: { before: twips(s.before), after: twips(s.after), line: Math.round(s.line * 200) }, keepNext: true, ...(s.rule ? { border: { bottom: { style: D.BorderStyle.SINGLE, size: Math.max(2, Math.round(s.rule.w * 6)), color: s.rule.c, space: 2 } } } : {}) } }]));
	const levels = (format, text) => Array.from({ length: 9 }, (_, i) => ({ level: i, format: Array.isArray(format) ? format[i % 3] : format, text: typeof text === "function" ? text(i) : text, alignment: D.AlignmentType.LEFT, style: { paragraph: { indent: { left: 420 * (i + 1), hanging: 300 } } } }));
	const mm = (v) => Math.round(v * 56.7);
	const doc = new D.Document({
		title: read.title || undefined,
		creator: "",
		lastModifiedBy: "",
		styles: {
			default: { document: { run: { font: base.font, size: half(base.size), color: base.color, ...(read.lang ? { language: { value: read.lang } } : {}) } }, ...headings, hyperlink: { run: { color: "1D4F91", underline: { type: D.UnderlineType.SINGLE } } } },
			paragraphStyles: [
				{ id: "Caption", name: "caption", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: Math.round(half(base.size) * 0.9), color: "555555" }, paragraph: { spacing: { before: 60, after: 200 } } },
				{ id: "TocTitle", name: "Contents title", basedOn: "Normal", next: "Normal", run: { bold: true, size: Math.round(half(base.size) * 1.3) }, paragraph: { spacing: { after: 120 } } },
			],
		},
		numbering: { config: [{ reference: "bullets", levels: levels(D.LevelFormat.BULLET, (i) => ["•", "–", "▪"][i % 3]) }, ...[...orders].map((n) => ({ reference: `list-${n}`, levels: levels([D.LevelFormat.DECIMAL, D.LevelFormat.LOWER_LETTER, D.LevelFormat.LOWER_ROMAN], (i) => `%${i + 1}.`) }))] },
		footnotes,
		features: { updateFields: read.blocks.some((b) => b.type === "toc") },
		sections: [{
			properties: { page: { size: { width: mm(PAGES[size][0]), height: mm(PAGES[size][1]), orientation: landscape ? D.PageOrientation.LANDSCAPE : D.PageOrientation.PORTRAIT }, margin: { top: mm(margin), right: mm(margin), bottom: mm(margin), left: mm(margin) } } },
			...(pageNumbers ? { footers: { default: new D.Footer({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [new D.TextRun({ children: [D.PageNumber.CURRENT], size: 18, color: "666666" })] })] }) } } : {}),
			children,
		}],
	});
	return D.Packer.toBuffer(doc);
}

/** Makes a .docx from HTML or Markdown. Returns { file, source, notes }. */
export async function createDocument(browser, a, cwd) {
	const src = sourceOf(a, cwd, ".docx");
	if (src.format === "latex") throw new Error("Word files are made from HTML or Markdown.");
	const size = String(a.page_size || "a4").toLowerCase();
	if (!PAGES[size]) throw new Error(`page_size must be one of ${DOC_SIZES.join(", ")}.`);
	const margin = a.margin_mm === undefined ? 22 : Number(a.margin_mm);
	if (!(margin >= 5 && margin <= 80)) throw new Error("margin_mm must be between 5 and 80.");
	const html = src.format === "markdown" ? markdownPage(src.text, a.title) : src.text;
	const width = Math.round(((a.landscape ? PAGES[size][1] : PAGES[size][0]) - 2 * margin) * (96 / 25.4));
	const flat = "<style>body{margin:0!important;padding:0!important;width:auto!important;max-width:none!important}</style>";
	const read = await readPage(browser, html.replace(/<\/head>/i, (m) => flat + m), src.dir, src.name, { width, height: 1000, fn: readDocument, media: "print" });
	if (!read.blocks.length) throw new Error("The page holds no text.");
	writeOut(src.out, await buildDocument(read, { size, margin, landscape: !!a.landscape, pageNumbers: a.page_numbers !== false }));
	if (read.blocks.some((b) => b.type === "toc")) read.notes.push("Word fills in the table of contents when the file is opened (it asks to update fields).");
	return { file: src.out, source: src.source || keepSource(src, src.format === "markdown" ? ".document.md" : ".document.html"), notes: read.notes };
}
