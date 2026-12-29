// Runs inside the headless browser: reads a laid-out HTML page as slides or as a document, so that office.js can
// rebuild it as an editable file. Each function is sent to the page as text, so it can only use what is inside it.

/** What both readers need: colours, runs of text, pictures to take. */
export function pageTools() {
	const T = { shots: [], notes: new Set() };
	T.rgb = (v) => {
		const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+%?))?\)/.exec(v || "");
		let p = m && [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : +m[4]];
		if (!p && v && v !== "none" && v !== "transparent") {
			// color(srgb …), oklch(…) and friends: let a canvas work them out.
			const c = (T.canvas ||= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }));
			c.clearRect(0, 0, 1, 1);
			c.fillStyle = v;
			c.fillRect(0, 0, 1, 1);
			const d = c.getImageData(0, 0, 1, 1).data;
			p = [d[0], d[1], d[2], d[3] / 255];
		}
		if (!p || p[3] === 0) return null;
		return { hex: p.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, "0")).join("").toUpperCase(), a: p[3] };
	};
	T.shown = (el) => {
		const s = getComputedStyle(el);
		return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0;
	};
	T.isInline = (n) => n.nodeType === 3 || (n.nodeType === 1 && (n.tagName === "BR" || (/^inline/.test(getComputedStyle(n).display) && !/^(IMG|SVG|CANVAS|VIDEO|TABLE)$/i.test(n.tagName) && ![...n.querySelectorAll("*")].some((x) => /^(img|svg|canvas|table)$/i.test(x.tagName) || /^(block|flex|grid|table|list-item)$/.test(getComputedStyle(x).display)))));
	T.shot = (el, mode = "whole") => {
		const id = T.shots.length + 1;
		el.setAttribute(`data-gv-shot-${id}`, "");
		const b = el.getBoundingClientRect();
		T.shots.push({ id, mode, x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height });
		return id;
	};
	T.font = (f) => {
		const first = String(f).split(",").map((x) => x.trim().replace(/^["']|["']$/g, ""));
		const generic = { "system-ui": "Arial", "-apple-system": "Arial", BlinkMacSystemFont: "Arial", "sans-serif": "Arial", "ui-sans-serif": "Arial", serif: "Georgia", "ui-serif": "Georgia", monospace: "Courier New", "ui-monospace": "Courier New", "SF Mono": "Courier New", SFMono: "Courier New" };
		return generic[first[0]] || first[0] || "Arial";
	};
	/** The text of some inline nodes as runs of equal formatting. White space as CSS shows it. */
	T.runs = (nodes, base) => {
		const out = [];
		const one = (n, link, up, deco) => {
			if (n.nodeType === 3) {
				const el = n.parentElement;
				const s = getComputedStyle(el);
				if (s.display === "none" || s.visibility === "hidden") return;
				let t = n.data;
				if (/^pre/.test(s.whiteSpace)) t = t.replace(/\r/g, "");
				else t = t.replace(/[ \t\n\r\f]+/g, " ");
				if (s.textTransform === "uppercase") t = t.toUpperCase();
				else if (s.textTransform === "lowercase") t = t.toLowerCase();
				else if (s.textTransform === "capitalize") t = t.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
				if (!t) return;
				const c = T.rgb(s.webkitTextFillColor && s.webkitTextFillColor !== s.color ? s.webkitTextFillColor : s.color) || { hex: "000000", a: 0 };
				const hl = el !== base && T.rgb(s.backgroundColor);
				const r = { size: parseFloat(s.fontSize), color: c.hex, alpha: c.a, bold: Number(s.fontWeight) >= 600, italic: /italic|oblique/.test(s.fontStyle), under: /underline/.test(deco), strike: /line-through/.test(deco), font: T.font(s.fontFamily), code: !!el.closest("code, kbd, samp, pre"), space: parseFloat(s.letterSpacing) || 0, link, up, hl: hl ? hl.hex : null };
				for (const [i, part] of t.split("\n").entries()) {
					if (i) out.push({ br: true });
					if (part) out.push({ ...r, text: part });
				}
			} else if (n.nodeType === 1) {
				if (n.tagName === "BR") return void out.push({ br: true });
				if (n.classList.contains("footnote")) return void out.push({ note: n.textContent.replace(/\s+/g, " ").trim() });
				const s = getComputedStyle(n);
				if (s.display === "none") return;
				const to = n.tagName === "A" && /^(https?:|mailto:)/.test(n.href) ? n.href : link;
				const lift = n.tagName === "SUP" || s.verticalAlign === "super" ? "sup" : n.tagName === "SUB" || s.verticalAlign === "sub" ? "sub" : up;
				for (const k of n.childNodes) one(k, to, lift, `${deco} ${s.textDecorationLine}`);
			}
		};
		const host = nodes[0]?.parentElement;
		const deco = host ? getComputedStyle(host).textDecorationLine : "";
		const link = host?.closest("a[href]");
		for (const n of nodes) one(n, link && /^(https?:|mailto:)/.test(link.href) ? link.href : null, null, deco);
		// Spaces at the ends of lines, and doubled ones where two elements meet.
		const pre = host && /^pre/.test(getComputedStyle(host).whiteSpace);
		if (!pre) {
			let open = true;
			for (const r of out) {
				if (r.br) open = true;
				if (r.text === undefined) continue;
				if (open) r.text = r.text.replace(/^ +/, "");
				if (r.text) open = r.text.endsWith(" ");
			}
			for (let i = out.length - 1, end = true; i >= 0; i--) {
				if (out[i].br) end = true;
				if (out[i].text === undefined) continue;
				if (end) out[i].text = out[i].text.replace(/ +$/, "");
				if (out[i].text) end = false;
			}
		}
		const list = out.filter((r) => r.text !== "");
		while (list.length && list.at(-1).br) list.pop();
		return list;
	};
	/** A picture: its file when Office can show it as it is, otherwise a photo of how it looks here. */
	T.picture = (el) => {
		const s = getComputedStyle(el);
		const plain = el.tagName === "IMG" && el.naturalWidth && /^(file:|data:image\/(png|jpeg|gif)[;,])/.test(el.currentSrc || el.src) && (/^data:/.test(el.src) || /\.(png|jpe?g|gif)$/i.test((el.currentSrc || el.src).split(/[?#]/)[0]));
		const ratio = el.tagName === "IMG" && el.naturalWidth ? el.naturalWidth / el.naturalHeight : 0;
		const same = ratio && Math.abs(ratio / (el.clientWidth / el.clientHeight) - 1) < 0.02;
		if (plain && s.filter === "none" && s.borderRadius === "0px" && Number(s.opacity) === 1 && (same || s.objectFit === "fill")) return { src: el.currentSrc || el.src };
		return { shot: T.shot(el) };
	};
	return T;
}

/** The slides of a page: boxes, texts, pictures, tables and charts with their places in pixels. */
export function readSlides(pageTools) {
	const T = pageTools();
	const slides = [...document.querySelectorAll("section.slide")];
	const px = parseFloat;
	const out = slides.map((slide, index) => {
		const home = slide.getBoundingClientRect();
		const items = [];
		const at = (b) => ({ x: b.left - home.left, y: b.top - home.top, w: b.width, h: b.height });
		const where = `Slide ${index + 1}`;
		const texts = [];
		const name = (el) => `“${el.innerText.replace(/\s+/g, " ").trim().slice(0, 40)}”`;
		const para = (el) => {
			const s = getComputedStyle(el);
			return { align: { center: "center", right: "right", end: "right", justify: "justify", "-webkit-center": "center" }[s.textAlign] || "left", line: s.lineHeight === "normal" ? px(s.fontSize) * 1.2 : px(s.lineHeight) };
		};
		const box = (el, s, fade) => {
			const b = el.getBoundingClientRect();
			if (b.width < 1 || b.height < 1) return;
			const fill = T.rgb(s.backgroundColor);
			const sides = ["Top", "Right", "Bottom", "Left"].map((d) => ({ d, w: s[`border${d}Style`] === "none" ? 0 : px(s[`border${d}Width`]), c: T.rgb(s[`border${d}Color`]), dash: /dash|dot/.test(s[`border${d}Style`]) }));
			const even = sides.every((x) => x.w === sides[0].w && x.c?.hex === sides[0].c?.hex);
			const line = even && sides[0].w && sides[0].c ? { color: sides[0].c.hex, a: sides[0].c.a * fade, w: sides[0].w, dash: sides[0].dash } : null;
			const paint = s.backgroundImage !== "none" || s.maskImage !== "none" && s.maskImage;
			const turn = T.turn(s);
			const q = turn ? { x: (b.left + b.right) / 2 - home.left - el.offsetWidth / 2, y: (b.top + b.bottom) / 2 - home.top - el.offsetHeight / 2, w: el.offsetWidth, h: el.offsetHeight, turn } : at(b);
			if (paint) items.push({ type: "image", shot: T.shot(el, "self"), ...at(b) });
			else if (fill || line) {
				const r = px(s.borderTopLeftRadius) * (s.borderTopLeftRadius.endsWith("%") ? Math.min(q.w, q.h) / 100 : 1);
				const shadow = s.boxShadow !== "none" && !/inset/.test(s.boxShadow) ? /(rgba?\([^)]*\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px/.exec(s.boxShadow) : null;
				const sc = shadow && T.rgb(shadow[1]);
				// A line is drawn on the edge in PowerPoint, inside it in CSS.
				const d = line ? line.w / 2 : 0;
				items.push({ type: "box", ...q, x: q.x + d, y: q.y + d, w: q.w - 2 * d, h: q.h - 2 * d, fill: fill ? { ...fill, a: fill.a * fade } : null, line, round: Math.max(0, Math.min(r, Math.min(q.w, q.h) / 2)), shadow: sc ? { color: sc.hex, a: sc.a, x: +shadow[2], y: +shadow[3], blur: +shadow[4] } : null });
			}
			if (!line && !paint) for (const x of sides) {
				if (!x.w || !x.c) continue;
				const v = x.d === "Left" || x.d === "Right";
				const p = at(b);
				items.push({ type: "box", x: x.d === "Right" ? p.x + p.w - x.w : p.x, y: x.d === "Bottom" ? p.y + p.h - x.w : p.y, w: v ? x.w : p.w, h: v ? p.h : x.w, fill: { ...x.c, a: x.c.a * fade }, line: null, round: 0 });
			}
		};
		T.turn = (s) => {
			const m = /^matrix\(([^)]+)\)$/.exec(s.transform);
			if (!m) return 0;
			const [a, b, c, d] = m[1].split(",").map(Number);
			return Math.abs(Math.hypot(a, b) - 1) < 0.02 && Math.abs(Math.hypot(c, d) - 1) < 0.02 && a * d - b * c > 0 ? (Math.atan2(b, a) * 180) / Math.PI : 0;
		};
		const say = (el, b) => {
			if (b.left < home.left - 2 || b.top < home.top - 2 || b.right > home.right + 2 || b.bottom > home.bottom + 2) T.notes.add(`${where}: ${name(el)} runs over the edge of the slide.`);
			const size = px(getComputedStyle(el).fontSize);
			if (size < 15) T.notes.add(`${where}: ${name(el)} is small (${Math.round(size)} px); use 18 px or more so it can be read from a distance.`);
		};
		const textItem = (el, nodes, only, fade) => {
			const runs = T.runs(nodes, el);
			if (!runs.length) return;
			const range = document.createRange();
			range.setStartBefore(nodes[0]);
			range.setEndAfter(nodes.at(-1));
			const seen = range.getBoundingClientRect();
			const s = getComputedStyle(el);
			const p = para(el);
			const rects = [...range.getClientRects()].filter((r) => r.width > 0.5);
			const lines = new Set(rects.map((r) => Math.round((r.top + r.bottom) / 2 / (p.line * 0.6)))).size;
			const whole = el.getBoundingClientRect();
			const turn = T.turn(s);
			const flex = /flex|grid/.test(s.display);
			let b = { left: seen.left, top: seen.top, width: seen.width, height: seen.height };
			if (only && !flex) {
				const left = whole.left + px(s.paddingLeft) + px(s.borderLeftWidth);
				b = { left, width: whole.right - px(s.paddingRight) - px(s.borderRightWidth) - left, top: b.top, height: b.height };
			}
			if (turn) b = { left: (whole.left + whole.right) / 2 - el.offsetWidth / 2, top: (whole.top + whole.bottom) / 2 - el.offsetHeight / 2, width: el.offsetWidth, height: el.offsetHeight };
			// The lines' own height around the letters.
			const rows = Math.max(1, Math.round(b.height / p.line));
			const grow = turn ? 0 : Math.max(0, rows * p.line - b.height);
			items.push({ type: "text", ...at({ left: b.left, top: b.top - grow / 2, width: b.width, height: b.height + grow }), turn, single: lines <= 1 && !runs.some((r) => r.br), fade, paras: [{ ...p, align: flex && only && s.justifyContent === "center" ? "center" : p.align, runs }] });
			texts.push(el);
			say(el, seen);
		};
		const list = (el, fade) => {
			const paras = [];
			let left = Infinity;
			const go = (ul, level) => {
				const lis = [...ul.children].filter((x) => x.tagName === "LI" && T.shown(x));
				lis.forEach((li, i) => {
					const own = [...li.childNodes].filter((n) => !(n.nodeType === 1 && /^(UL|OL)$/.test(n.tagName)));
					const sub = [...li.children].filter((x) => /^(UL|OL)$/.test(x.tagName));
					const b = li.getBoundingClientRect();
					const next = lis[i + 1]?.getBoundingClientRect();
					if (!level) left = Math.min(left, b.left + px(getComputedStyle(li).paddingLeft));
					paras.push({ ...para(li), runs: T.runs(own, li), level, number: ul.tagName === "OL" ? (ul.start || 1) + i : 0, after: next && !sub.length ? Math.max(0, next.top - b.bottom) : 0, size: px(getComputedStyle(li).fontSize) });
					for (const u of sub) go(u, level + 1);
				});
			};
			go(el, 0);
			const b = el.getBoundingClientRect();
			const s = getComputedStyle(el);
			const indent = Math.min(left - home.left, Math.max(14, (paras[0]?.size || 20) * 1.15));
			items.push({ type: "text", list: true, indent, fade, ...at({ left: left - indent, top: b.top + px(s.paddingTop), width: b.right - left + indent, height: b.height - px(s.paddingTop) }), paras: paras.filter((p) => p.runs.length) });
			say(el, b);
		};
		const simpleList = (el) => /^(UL|OL)$/.test(el.tagName) && [...el.children].every((li) => li.tagName === "LI" && getComputedStyle(li).display === "list-item" && getComputedStyle(li).listStyleType !== "none" && !T.rgb(getComputedStyle(li).backgroundColor) && [...li.childNodes].every((n) => T.isInline(n) || (/^(UL|OL)$/.test(n.tagName) && simpleList(n))));
		const table = (el) => {
			const b = el.getBoundingClientRect();
			const rows = [...el.rows].filter(T.shown).map((tr) => ({
				h: tr.getBoundingClientRect().height,
				cells: [...tr.cells].map((td) => {
					const s = getComputedStyle(td);
					const trs = getComputedStyle(tr);
					const up = td.closest("thead, tbody, tfoot");
					const fill = T.rgb(s.backgroundColor) || T.rgb(trs.backgroundColor) || (up && T.rgb(getComputedStyle(up).backgroundColor));
					return { runs: T.runs([...td.childNodes], td), ...para(td), valign: { middle: "middle", bottom: "bottom" }[s.verticalAlign] || "top", fill: fill?.hex || null, cols: td.colSpan, rows: td.rowSpan, w: td.getBoundingClientRect().width, pad: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(px), borders: ["Top", "Right", "Bottom", "Left"].map((d) => {
						const w = s[`border${d}Style`] === "none" ? 0 : px(s[`border${d}Width`]);
						const rw = trs[`border${d}Style`] === "none" ? 0 : px(trs[`border${d}Width`]);
						const c = w ? T.rgb(s[`border${d}Color`]) : rw ? T.rgb(trs[`border${d}Color`]) : null;
						return c ? { w: w || rw, c: c.hex } : null;
					}) };
				}),
			}));
			const n = Math.max(...rows.map((r) => r.cells.reduce((a, c) => a + c.cols, 0)));
			const full = rows.find((r) => r.cells.length === n) || null;
			items.push({ type: "table", ...at(b), rows, widths: full ? full.cells.map((c) => c.w) : Array(n).fill(b.width / n) });
			say(el, b);
		};
		const walk = (el, fade) => {
			if (!T.shown(el) || el.classList.contains("notes") || /^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName)) return;
			const s = getComputedStyle(el);
			const f = fade * Number(s.opacity);
			const b = el.getBoundingClientRect();
			const tag = el.tagName.toLowerCase();
			if (el.classList.contains("chart") && window.__givernyCharts) {
				try {
					const data = window.__givernyCharts.read(el);
					if (data.picture) {
						T.notes.add(`${where}: PowerPoint can't draw ${data.picture}, so this one became a sharp picture.`);
						return void items.push({ type: "image", shot: T.shot(el), alt: data.title || data.yTitle || `${data.type} chart`, ...at(b) });
					}
					if (el !== slide) box(el, s, f);
					const t = T.rgb(s.color);
					return void items.push({ type: "chart", ...at(b), data, color: t?.hex || "333333", size: px(s.fontSize) * 0.85, font: T.font(s.fontFamily) });
				} catch {}
			}
			if (tag === "img" || tag === "svg" || /^(canvas|video|iframe|object|math)$/.test(tag)) {
				if (b.width < 1 || b.height < 1) return;
				if (tag === "img" && !el.naturalWidth) T.notes.add(`${where}: the picture ${(el.getAttribute("src") || "").slice(0, 80)} could not be loaded.`);
				else items.push({ type: "image", ...T.picture(el), alt: el.getAttribute("alt") || el.getAttribute("aria-label") || "", ...at(b) });
				if (b.right > home.right + 2 || b.bottom > home.bottom + 2 || b.left < home.left - 2 || b.top < home.top - 2) T.notes.add(`${where}: a picture runs over the edge of the slide.`);
				return;
			}
			if ((s.transform !== "none" && !T.turn(s) && !/^matrix\(1, 0, 0, 1,/.test(s.transform)) || (s.clipPath !== "none" && el !== slide)) return void items.push({ type: "image", shot: T.shot(el), ...at(b) });
			if (el !== slide) box(el, s, f);
			for (const p of ["::before", "::after"]) {
				const q = getComputedStyle(el, p);
				if (q.content !== "none" && q.content !== "normal" && q.display !== "none" && (q.content.replace(/"/g, "") || T.rgb(q.backgroundColor) || q.backgroundImage !== "none")) T.notes.add(`${where}: something is drawn with CSS ${p}, which PowerPoint does not get. Use a real element for it.`);
			}
			if (tag === "table") return table(el);
			if (simpleList(el)) return list(el, f);
			let group = [];
			const kids = [...el.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.data.trim()));
			const pills = kids.length && kids.every((n) => n.nodeType === 1 && getComputedStyle(n).display.startsWith("inline-") && n.tagName !== "BR");
			const inline = (n) => !pills && T.isInline(n);
			const alone = kids.length > 0 && kids.every(inline);
			const flush = () => {
				if (group.some((n) => n.textContent.trim())) textItem(el, group, alone, f);
				group = [];
			};
			for (const n of el.childNodes) {
				if (n.nodeType !== 1 && n.nodeType !== 3) continue;
				if (inline(n) && (n.nodeType === 3 || T.shown(n))) group.push(n);
				else {
					flush();
					if (n.nodeType === 1) walk(n, f);
				}
			}
			flush();
		};
		const s = getComputedStyle(slide);
		const paint = s.backgroundImage !== "none";
		const back = T.rgb(s.backgroundColor) || T.rgb(getComputedStyle(document.body).backgroundColor) || T.rgb(getComputedStyle(document.documentElement).backgroundColor);
		walk(slide, 1);
		if (slide.scrollHeight > slide.clientHeight + 3 || slide.scrollWidth > slide.clientWidth + 3) T.notes.add(`${where} holds more than fits: ${Math.max(0, slide.scrollHeight - slide.clientHeight)} px too tall, ${Math.max(0, slide.scrollWidth - slide.clientWidth)} px too wide.`);
		return { background: back?.hex || "FFFFFF", backShot: paint ? T.shot(slide, "self") : 0, items, notes: [...slide.querySelectorAll(".notes")].map((n) => n.textContent.replace(/[ \t]+/g, " ").trim()).join("\n") };
	});
	return { title: document.title, lang: document.documentElement.lang, slides: out, shots: T.shots, notes: [...T.notes, ...(window.__givernyCharts?.errors || []), ...(window.__givernyCharts?.notes || [])] };
}

/** A page as a flowing document: headings, paragraphs, lists, tables and pictures in reading order. */
export function readDocument(pageTools) {
	const T = pageTools();
	const px = parseFloat;
	const blocks = [];
	const para = (el) => {
		const s = getComputedStyle(el);
		const fill = T.rgb(s.backgroundColor);
		const left = s.borderLeftStyle !== "none" && px(s.borderLeftWidth) ? T.rgb(s.borderLeftColor) : null;
		const under = s.borderBottomStyle !== "none" && px(s.borderBottomWidth) ? T.rgb(s.borderBottomColor) : null;
		return { align: { center: "center", right: "right", end: "right", justify: "both", "-webkit-center": "center" }[s.textAlign] || "left", line: s.lineHeight === "normal" ? 1.2 : px(s.lineHeight) / px(s.fontSize), before: px(s.marginTop), after: px(s.marginBottom), fill: fill && el !== document.body && fill.hex !== "FFFFFF" ? fill.hex : null, bar: left ? { c: left.hex, w: px(s.borderLeftWidth) } : null, rule: under ? { c: under.hex, w: px(s.borderBottomWidth) } : null, first: px(s.textIndent) || 0, breakBefore: /page|always|left|right/.test(s.breakBefore), keep: /avoid/.test(s.breakAfter) };
	};
	const image = (el, box = el) => {
		const b = box.getBoundingClientRect();
		if (b.width < 1 || b.height < 1) return null;
		if (el.tagName === "IMG" && !el.naturalWidth) return T.notes.add(`The picture ${(el.getAttribute("src") || "").slice(0, 80)} could not be loaded.`), null;
		return { ...T.picture(el), w: b.width, h: b.height, alt: el.getAttribute("alt") || el.getAttribute("aria-label") || "" };
	};
	const isPic = (n) => n.nodeType === 1 && (/^(img|svg|canvas|math|video)$/i.test(n.tagName) || n.classList.contains("chart"));
	const walk = (el, into, ctx) => {
		let group = [];
		const flush = () => {
			const g = group;
			group = [];
			if (!g.some((n) => n.textContent.trim() || n.tagName === "BR")) return;
			const runs = T.runs(g, el);
			if (runs.length) into.push({ type: "p", ...para(el), ...ctx, runs });
		};
		for (const n of el.childNodes) {
			if (n.nodeType === 3 || (n.nodeType === 1 && T.shown(n) && !isPic(n) && T.isInline(n))) {
				if (n.nodeType === 1 || n.data.trim() || group.length) group.push(n);
				continue;
			}
			if (n.nodeType !== 1 || /^(SCRIPT|STYLE|TEMPLATE|LINK|META)$/.test(n.tagName)) continue;
			if (n.classList.contains("page-break")) {
				flush();
				into.push({ type: "break" });
				continue;
			}
			if (!T.shown(n)) continue;
			flush();
			const tag = n.tagName.toLowerCase();
			const p = para(n);
			if (/page|always/.test(getComputedStyle(n).breakBefore) && !/^h\d$/.test(tag) && into.length) into.push({ type: "break" });
			if (isPic(n)) {
				const im = image(n);
				if (im) into.push({ type: "image", ...im, align: p.align });
			} else if (/^h[1-6]$/.test(tag)) into.push({ type: "h", level: Number(tag[1]), ...p, runs: T.runs([...n.childNodes], n) });
			else if (tag === "hr") into.push({ type: "hr" });
			else if (tag === "nav" && n.classList.contains("toc")) into.push({ type: "toc", title: n.querySelector("h1,h2,h3,h4")?.textContent.trim() || "" });
			else if (tag === "table") into.push(table(n));
			else if (/^(ul|ol)$/.test(tag)) list(n, into, 0, ctx);
			else if (tag === "figcaption" || tag === "caption") into.push({ type: "p", ...p, runs: T.runs([...n.childNodes], n), caption: true });
			else if (tag === "blockquote") walk(n, into, { ...ctx, quote: true, bar: p.bar, fill: p.fill || ctx.fill });
			else if (/^(p|pre|dt|dd|address)$/.test(tag) && ![...n.childNodes].some((k) => k.nodeType === 1 && (isPic(k) || !T.isInline(k)))) {
				const runs = T.runs([...n.childNodes], n);
				if (runs.length) into.push({ type: "p", ...p, ...ctx, runs, code: tag === "pre", quote: ctx.quote || tag === "dd" });
			} else walk(n, into, { ...ctx, fill: p.fill || ctx.fill, bar: p.bar || ctx.bar });
		}
		flush();
	};
	let lists = 0;
	const list = (ul, into, level, ctx) => {
		const id = level ? lists : ++lists;
		for (const li of ul.children) {
			if (li.tagName !== "LI") continue;
			const own = [...li.childNodes].filter((n) => !(n.nodeType === 1 && /^(UL|OL|TABLE|PRE|FIGURE)$/.test(n.tagName)));
			const p = para(li);
			// "Loose" lists put their text in paragraphs.
			const runs = T.runs(own.flatMap((n) => (n.nodeType === 1 && n.tagName === "P" ? [...n.childNodes] : [n])), li);
			into.push({ type: "li", ...p, ...ctx, level, ordered: ul.tagName === "OL", list: id, runs });
			for (const k of li.children) {
				if (/^(UL|OL)$/.test(k.tagName)) list(k, into, level + 1, ctx);
				else if (/^(TABLE|PRE|FIGURE)$/.test(k.tagName)) {
					const w = document.createElement("div");
					k.before(w);
					w.append(k);
					walk(w, into, ctx);
				}
			}
		}
	};
	const table = (el) => {
		const rows = [...el.rows].filter(T.shown).map((tr) => ({
			head: !!tr.closest("thead") || [...tr.cells].every((c) => c.tagName === "TH"),
			cells: [...tr.cells].map((td) => {
				const s = getComputedStyle(td);
				const fill = T.rgb(s.backgroundColor) || T.rgb(getComputedStyle(tr).backgroundColor) || T.rgb(getComputedStyle(tr.parentElement).backgroundColor);
				const kids = [];
				walk(td, kids, {});
				// The cell's own lines and colour belong to the cell, not to the text in it.
				if (![...td.children].some((x) => !T.isInline(x))) for (const k of kids) k.before = k.after = 0, k.bar = k.rule = k.fill = null;
				return { blocks: kids, fill: fill && fill.hex !== "FFFFFF" ? fill.hex : null, cols: td.colSpan, rows: td.rowSpan, w: td.getBoundingClientRect().width, valign: { middle: "center", bottom: "bottom" }[s.verticalAlign] || "top", pad: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(px), borders: ["Top", "Right", "Bottom", "Left"].map((d) => {
					const from = [td, tr].map((x) => getComputedStyle(x)).find((x) => x[`border${d}Style`] !== "none" && px(x[`border${d}Width`]));
					const c = from && T.rgb(from[`border${d}Color`]);
					return c ? { w: px(from[`border${d}Width`]), c: c.hex } : null;
				}) };
			}),
		}));
		const n = Math.max(1, ...rows.map((r) => r.cells.reduce((a, c) => a + c.cols, 0)));
		const full = rows.find((r) => r.cells.length === n);
		const cap = el.caption;
		return { type: "table", rows, width: el.getBoundingClientRect().width, widths: full ? full.cells.map((c) => c.w) : Array(n).fill(el.getBoundingClientRect().width / n), caption: cap ? T.runs([...cap.childNodes], cap) : null };
	};
	walk(document.body, blocks, {});
	const style = (el) => {
		const s = getComputedStyle(el);
		return { size: px(s.fontSize), font: T.font(s.fontFamily), color: T.rgb(s.color)?.hex || "000000", bold: Number(s.fontWeight) >= 600, italic: s.fontStyle === "italic" };
	};
	const heads = {};
	for (let i = 1; i <= 6; i++) {
		const el = document.querySelector(`h${i}`);
		if (el) heads[i] = { ...style(el), ...para(el) };
	}
	const p = [...document.querySelectorAll("p, li")].find((x) => x.textContent.length > 60) || document.querySelector("p") || document.body;
	return { title: document.title, lang: document.documentElement.lang, width: document.body.clientWidth, body: style(p), heads, blocks, shots: T.shots, notes: [...T.notes, ...(window.__givernyCharts?.errors || []), ...(window.__givernyCharts?.notes || [])] };
}
