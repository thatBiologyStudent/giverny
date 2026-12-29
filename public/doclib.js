// Documents in the browser: text extraction for attachments, and renderers for the viewer.
// Libraries ship in /vendor and load on first use. Nothing leaves this machine.

const loaded = new Map();
function script(src) {
	if (!loaded.has(src))
		loaded.set(
			src,
			new Promise((resolve, reject) => {
				const s = document.createElement("script");
				s.src = src;
				s.onload = resolve;
				s.onerror = () => reject(new Error(`Could not load ${src}`));
				document.head.append(s);
			}),
		);
	return loaded.get(src);
}
let pdfjs = null;
async function pdfLib() {
	if (!pdfjs) {
		pdfjs = await import("/vendor/pdfjs/pdf.min.mjs");
		pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
	}
	return pdfjs;
}
const zipLib = () => script("/vendor/jszip.min.js").then(() => window.JSZip);
const sheetLib = () => script("/vendor/xlsx.full.min.js").then(() => window.XLSX);
const docxLib = async () => (await zipLib(), await script("/vendor/docx-preview.min.js"), window.docx);

export const extOf = (name) => (/\.([^./\\]+)$/.exec(String(name)) || [])[1]?.toLowerCase() || "";
const KINDS = {
	pdf: "pdf",
	docx: "word", docm: "word", doc: "word", odt: "word", rtf: "word",
	xlsx: "sheet", xlsm: "sheet", xls: "sheet", ods: "sheet", csv: "sheet",
	pptx: "slides", pptm: "slides", ppt: "slides", odp: "slides",
	png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", svg: "image",
};
export const kindOf = (name) => KINDS[extOf(name)] || null;
// Formats the app can read without Office (the others need a converter).
export const quickOk = (name) => ["pdf", "docx", "docm", "xlsx", "xlsm", "xls", "ods", "csv", "pptx", "pptm", "png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extOf(name));
const TEXT_EXT = new Set("txt md markdown json jsonl yaml yml toml ini cfg conf env xml html htm css scss less js mjs cjs ts tsx jsx py rb go rs java kt c h cpp hpp cs php sh bash zsh ps1 bat cmd sql csv tsv log tex rst lua r swift dart vue svelte gradle properties gitignore dockerfile makefile".split(" "));
export function isTextFile(name, bytes) {
	if (TEXT_EXT.has(extOf(name)) || !extOf(name)) return !bytes || !bytes.subarray(0, 8000).includes(0);
	return false;
}

// ---------- text extraction ----------
const xml = (s) => new DOMParser().parseFromString(s, "application/xml");
const byTag = (node, tag) => [...node.getElementsByTagName(tag)];
async function pptxSlides(zip) {
	const rels = xml(await zip.file("ppt/_rels/presentation.xml.rels").async("string"));
	const target = Object.fromEntries(byTag(rels, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
	const pres = xml(await zip.file("ppt/presentation.xml").async("string"));
	const size = byTag(pres, "p:sldSz")[0];
	const ids = byTag(pres, "p:sldId").map((s) => s.getAttribute("r:id"));
	const files = ids.map((id) => `ppt/${String(target[id] || "").replace(/^\/?ppt\//, "").replace(/^\.\.\//, "")}`).filter((f) => zip.file(f));
	return { files, cx: Number(size?.getAttribute("cx")) || 12192000, cy: Number(size?.getAttribute("cy")) || 6858000 };
}
const paraText = (p, run, tag) => byTag(p, run).map((r) => byTag(r, tag).map((t) => t.textContent).join("")).join("");

// Returns { pages: [text…], unit } for a document's bytes.
export async function extractText(buf, name) {
	const ext = extOf(name);
	const kind = kindOf(name);
	if (kind === "pdf") {
		const lib = await pdfLib();
		const doc = await lib.getDocument({ data: new Uint8Array(buf), cMapUrl: "/vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/" }).promise;
		const pages = [];
		for (let i = 1; i <= Math.min(doc.numPages, 500); i++) pages.push(pdfText(await (await doc.getPage(i)).getTextContent()));
		return { pages, unit: "page" };
	}
	if (kind === "sheet") {
		const XLSX = await sheetLib();
		const wb = XLSX.read(new Uint8Array(buf), { type: "array" });
		return { pages: wb.SheetNames.map((n) => `## Sheet: ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n])}`), unit: "sheet" };
	}
	if (ext === "docx" || ext === "docm") {
		const zip = await (await zipLib()).loadAsync(buf);
		const doc = xml(await zip.file("word/document.xml").async("string"));
		const body = byTag(doc, "w:body")[0] || doc;
		const out = [];
		const walk = (n) => {
			for (const c of n.children) {
				if (c.tagName === "w:p") out.push(paraText(c, "w:r", "w:t"));
				else if (c.tagName === "w:tbl") for (const tr of byTag(c, "w:tr")) out.push(byTag(tr, "w:tc").map((tc) => byTag(tc, "w:p").map((p) => paraText(p, "w:r", "w:t")).join(" ")).join(" | "));
				else walk(c);
			}
		};
		walk(body);
		return { pages: [out.join("\n").replace(/\n{3,}/g, "\n\n")], unit: "document" };
	}
	if (ext === "pptx" || ext === "pptm") {
		const zip = await (await zipLib()).loadAsync(buf);
		const { files } = await pptxSlides(zip);
		const pages = [];
		for (const f of files) {
			const s = xml(await zip.file(f).async("string"));
			pages.push(byTag(s, "a:p").map((p) => paraText(p, "a:r", "a:t")).filter(Boolean).join("\n"));
		}
		return { pages, unit: "slide" };
	}
	throw new Error(`Can't read text from .${ext} files without a converter.`);
}
function pdfText(tc) {
	let s = "";
	for (const it of tc.items) s += it.str + (it.hasEOL ? "\n" : "");
	return s.replace(/[ \t]+\n/g, "\n").trim();
}
// All pages as one text, with page markers when there are several.
export function joinPages({ pages, unit }) {
	if (pages.length < 2) return pages[0] || "";
	return pages.map((p, i) => `--- ${unit} ${i + 1} ---\n${p}`).join("\n\n");
}

// ---------- renderers (viewer) ----------
// Each returns { pages, unit, show(n) → element, text(n) }. show() may be async.
export async function renderPdf(box, bytes, { width = 900, only = null } = {}) {
	const lib = await pdfLib();
	const doc = await lib.getDocument({ data: bytes, cMapUrl: "/vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/" }).promise;
	const draw = async (n, el) => {
		const page = await doc.getPage(n);
		const base = page.getViewport({ scale: 1 });
		const scale = width / base.width;
		Object.assign(el.dataset, { w: base.width, h: base.height });
		const vp = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
		const c = document.createElement("canvas");
		c.width = vp.width;
		c.height = vp.height;
		c.style.width = `${base.width * scale}px`;
		c.style.height = `${base.height * scale}px`;
		await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
		el.replaceChildren(c);
		el.style.minHeight = "";
	};
	const els = [];
	const wanted = only && [only].flat();
	const first = (await doc.getPage(wanted?.[0] <= doc.numPages ? wanted[0] : 1)).getViewport({ scale: 1 });
	for (let n = 1; n <= doc.numPages; n++) {
		if (wanted && !wanted.includes(n)) continue;
		const el = document.createElement("div");
		el.className = "page";
		el.dataset.w = first.width; // in points
		el.dataset.h = first.height;
		el.dataset.n = n;
		el.style.minHeight = `${(width * first.height) / first.width}px`;
		box.append(el);
		els.push([n, el]);
	}
	if (only) for (const [n, el] of els) await draw(n, el);
	else {
		const io = new IntersectionObserver((entries) => {
			for (const e of entries) if (e.isIntersecting && !e.target.dataset.drawn) (e.target.dataset.drawn = 1), draw(Number(e.target.dataset.n), e.target);
		}, { rootMargin: "600px" });
		for (const [, el] of els) io.observe(el);
	}
	return { pages: doc.numPages, unit: "page", el: (n) => box.querySelector(`.page[data-n="${n}"]`), text: async (n) => pdfText(await (await doc.getPage(n)).getTextContent()) };
}

/** For find_figures and crop_figures (figures.js). q = { from, to } or { crops, dpi, trim }. */
export async function figures(bytes, q) {
	const lib = await pdfLib();
	const { cropFigure, findFigures } = await import("/figures.js");
	const doc = await lib.getDocument({ data: bytes, cMapUrl: "/vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/" }).promise;
	if (!q.crops) return findFigures(lib, doc, q.from, q.to ?? doc.numPages);
	const crops = [];
	for (const c of q.crops) crops.push(await cropFigure(lib, doc, c, { dpi: q.dpi, trim: q.trim, jpeg: c.jpeg }));
	return { crops };
}

// Where texts stand on the pages, for edit_pdf: for each query a list of { page, x, y, w, h, size, family } in
// points from the top left as the page is seen. A match over several lines gives one box a line; cont marks the later ones.
export async function findInPdf(bytes, queries) {
	const lib = await pdfLib();
	const doc = await lib.getDocument({ data: bytes, cMapUrl: "/vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/" }).promise;
	const found = queries.map(() => []);
	const measure = document.createElement("canvas").getContext("2d");
	for (let n = 1; n <= doc.numPages; n++) {
		const page = await doc.getPage(n);
		const vp = page.getViewport({ scale: 1 });
		const tc = await page.getTextContent();
		// One string for the page, white space squeezed, that knows which item each character came from.
		let str = "";
		const from = [];
		const push = (c, item, i) => {
			if (/\s/.test(c)) {
				if (!str || str.endsWith(" ")) return;
				c = " ";
			}
			for (const ch of c.toLowerCase()) (str += ch), from.push([item, i]);
		};
		for (const it of tc.items) {
			for (let i = 0; i < it.str.length; i++) push(it.str[i], it, i);
			if (it.hasEOL) push(" ", null, 0);
		}
		queries.forEach((q, k) => {
			const needle = q.toLowerCase().replace(/\s+/g, " ").trim();
			if (!needle) return;
			for (let at = str.indexOf(needle); at >= 0; at = str.indexOf(needle, at + needle.length)) {
				const parts = new Map();
				for (const [it, i] of from.slice(at, at + needle.length)) if (it) parts.set(it, [Math.min(i, parts.get(it)?.[0] ?? i), i + 1]);
				const boxes = [];
				for (const [it, [a, b]] of parts) {
					const [m0, m1, m2, m3, e, f] = it.transform;
					const size = Math.hypot(m2, m3) || Math.hypot(m0, m1);
					const len = Math.hypot(m0, m1) || 1;
					const st = tc.styles[it.fontName] || {};
					measure.font = `100px ${st.fontFamily || "sans-serif"}`;
					const full = measure.measureText(it.str).width || 1;
					const x0 = (measure.measureText(it.str.slice(0, a)).width / full) * it.width;
					const x1 = (measure.measureText(it.str.slice(0, b)).width / full) * it.width;
					const up = [m2 / (Math.hypot(m2, m3) || 1), m3 / (Math.hypot(m2, m3) || 1)];
					const corner = (d, h) => vp.convertToViewportPoint(e + (m0 / len) * d + up[0] * h, f + (m1 / len) * d + up[1] * h);
					const pts = [corner(x0, -0.24 * size), corner(x1, -0.24 * size), corner(x0, 0.86 * size), corner(x1, 0.86 * size)];
					const xs = pts.map((p) => p[0]);
					const ys = pts.map((p) => p[1]);
					const r = { page: n, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), size, family: { serif: "serif", monospace: "mono" }[st.fontFamily] || "sans" };
					// Pieces of one line join up: many PDFs store every word on its own.
					const last = boxes[boxes.length - 1];
					if (last && Math.abs(last.y - r.y) < r.h / 2) {
						const right = Math.max(last.x + last.w, r.x + r.w);
						last.x = Math.min(last.x, r.x);
						last.w = right - last.x;
					} else boxes.push(r);
				}
				boxes.forEach((r, i) => found[k].push(i ? { ...r, cont: true } : r));
			}
		});
	}
	return found;
}

export async function renderDocx(box, bytes) {
	const docx = await docxLib();
	await docx.renderAsync(bytes, box, null, { inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false, experimental: true, renderHeaders: true, renderFooters: true });
	const secs = [...box.querySelectorAll("section.docx")];
	secs.forEach((s, i) => s.setAttribute("data-n", String(i + 1)));
	return { pages: secs.length, unit: "page", el: (n) => secs[n - 1], text: async (n) => secs[n - 1]?.innerText || "" };
}

export async function renderSheet(box, bytes, { only = null } = {}) {
	const XLSX = await sheetLib();
	const wb = XLSX.read(bytes, { type: "array" });
	const tabs = document.createElement("div");
	tabs.className = "sheet-tabs";
	const views = wb.SheetNames.map((name, i) => {
		const v = document.createElement("div");
		v.className = "sheet page";
		v.dataset.n = i + 1;
		const range = XLSX.utils.decode_range(wb.Sheets[name]["!ref"] || "A1");
		const capped = range.e.r - range.s.r > 2000;
		if (capped) wb.Sheets[name]["!ref"] = XLSX.utils.encode_range({ s: range.s, e: { r: range.s.r + 2000, c: range.e.c } });
		v.innerHTML = XLSX.utils.sheet_to_html(wb.Sheets[name], { header: "", footer: "" });
		if (capped) v.insertAdjacentHTML("beforeend", `<p class="cap">Showing the first 2,000 rows.</p>`);
		const b = document.createElement("button");
		b.textContent = name;
		b.onclick = () => select(i);
		tabs.append(b);
		return v;
	});
	const select = (i) => views.forEach((v, j) => ((v.hidden = j !== i), tabs.children[j].classList.toggle("on", j === i)));
	if (!only) box.append(tabs);
	box.append(...views);
	select(only ? only - 1 : 0);
	return { pages: views.length, unit: "sheet", el: (n) => (select(n - 1), views[n - 1]), text: async (n) => `Sheet: ${wb.SheetNames[n - 1]}\n${XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[n - 1]])}` };
}

// PowerPoint without Office: text boxes, pictures and fills placed where the slide puts them.
// Layout and master inheritance, charts and SmartArt are left out, so this is an approximation.
export async function renderSlides(box, bytes, { width = 900, only = null } = {}) {
	const zip = await (await zipLib()).loadAsync(bytes);
	const { files, cx, cy } = await pptxSlides(zip);
	const k = width / cx;
	const texts = [];
	const els = [];
	const media = async (slideFile, rid) => {
		const relFile = slideFile.replace(/slides\/(slide\d+\.xml)$/, "slides/_rels/$1.rels");
		const rels = zip.file(relFile) ? xml(await zip.file(relFile).async("string")) : null;
		const t = rels && byTag(rels, "Relationship").find((r) => r.getAttribute("Id") === rid)?.getAttribute("Target");
		if (!t) return null;
		const p = `ppt/${t.replace(/^\.\.\//, "")}`;
		const f = zip.file(p);
		if (!f) return null;
		const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", emf: "", wmf: "" }[extOf(p)];
		return type ? URL.createObjectURL(new Blob([await f.async("uint8array")], { type })) : null;
	};
	const color = (node) => {
		const c = node && byTag(node, "a:srgbClr")[0];
		return c ? `#${c.getAttribute("val")}` : null;
	};
	for (let i = 0; i < files.length; i++) {
		const s = xml(await zip.file(files[i]).async("string"));
		texts.push(byTag(s, "a:p").map((p) => paraText(p, "a:r", "a:t")).filter(Boolean).join("\n"));
		if (only && i + 1 !== only) continue;
		const slide = document.createElement("div");
		slide.className = "slide page";
		slide.dataset.n = i + 1;
		slide.style.cssText = `width:${width}px;height:${cy * k}px`;
		const bg = byTag(s, "p:bg")[0];
		if (color(bg)) slide.style.background = color(bg);
		let order = 0;
		for (const sp of [...byTag(s, "p:sp"), ...byTag(s, "p:pic")]) {
			const off = byTag(sp, "a:off")[0];
			const ext = byTag(sp, "a:ext")[0];
			const ph = byTag(sp, "p:ph")[0]?.getAttribute("type") || (byTag(sp, "p:ph")[0] ? "body" : null);
			let [x, y, w, hgt] = off && ext ? [off.getAttribute("x"), off.getAttribute("y"), ext.getAttribute("cx"), ext.getAttribute("cy")].map(Number) : null || [];
			if (x === undefined) {
				// Placeholder without its own position: take a typical spot from the layout.
				if (ph === "title" || ph === "ctrTitle") [x, y, w, hgt] = [cx * 0.07, cy * (ph === "ctrTitle" ? 0.3 : 0.06), cx * 0.86, cy * 0.16];
				else if (ph === "subTitle") [x, y, w, hgt] = [cx * 0.15, cy * 0.52, cx * 0.7, cy * 0.2];
				else [x, y, w, hgt] = [cx * 0.07, cy * 0.26, cx * 0.86, cy * 0.66];
			}
			const el = document.createElement("div");
			el.className = "shape";
			el.style.cssText = `left:${x * k}px;top:${y * k}px;width:${w * k}px;height:${hgt * k}px;z-index:${++order}`;
			if (sp.tagName === "p:pic") {
				const rid = byTag(sp, "a:blip")[0]?.getAttribute("r:embed");
				const src = rid && (await media(files[i], rid));
				if (src) el.innerHTML = `<img src="${src}" alt="">`;
				else el.classList.add("missing");
			} else {
				const spPr = byTag(sp, "p:spPr")[0];
				const fill = spPr && [...spPr.children].find((c) => c.tagName === "a:solidFill");
				if (fill) el.style.background = color(fill);
				const ln = spPr && byTag(spPr, "a:ln")[0];
				if (ln && color(ln)) el.style.border = `1px solid ${color(ln)}`;
				const anchor = byTag(sp, "a:bodyPr")[0]?.getAttribute("anchor");
				el.style.justifyContent = anchor === "ctr" ? "center" : anchor === "b" ? "flex-end" : "flex-start";
				for (const p of byTag(sp, "a:p")) {
					const line = document.createElement("p");
					const algn = byTag(p, "a:pPr")[0]?.getAttribute("algn");
					line.style.textAlign = { ctr: "center", r: "right", just: "justify" }[algn] || (ph === "ctrTitle" || ph === "subTitle" ? "center" : "left");
					const lvl = Number(byTag(p, "a:pPr")[0]?.getAttribute("lvl") || 0);
					const bullet = ph === "body" && !byTag(p, "a:buNone").length && paraText(p, "a:r", "a:t");
					if (bullet) line.style.paddingLeft = `${1 + lvl * 1.2}em`, line.classList.add("bullet");
					for (const r of byTag(p, "a:r")) {
						const span = document.createElement("span");
						span.textContent = byTag(r, "a:t").map((t) => t.textContent).join("");
						const pr = byTag(r, "a:rPr")[0];
						const sz = Number(pr?.getAttribute("sz")) || (ph === "title" || ph === "ctrTitle" ? 4400 : ph === "subTitle" ? 2400 : ph === "body" ? Math.max(1400, 2800 - lvl * 400) : 1800);
						span.style.fontSize = `${(sz / 100) * 12700 * k}px`;
						if (pr?.getAttribute("b") === "1") span.style.fontWeight = "700";
						if (pr?.getAttribute("i") === "1") span.style.fontStyle = "italic";
						if (color(pr)) span.style.color = color(pr);
						line.append(span);
					}
					if (!line.textContent) line.innerHTML = "&nbsp;";
					el.append(line);
				}
			}
			slide.append(el);
		}
		box.append(slide);
		els.push(slide);
	}
	return { pages: files.length, unit: "slide", el: (n) => box.querySelector(`.slide[data-n="${n}"]`), text: async (n) => texts[n - 1] || "" };
}
