// Helps with drawings (inline SVG) in pages the agent makes: arrows that find their own ends, labels that wrap,
// default colours of the ready-made parts (server/parts.js), a check for common mistakes, and a clean SVG for export.
(() => {
	if (window.__givernyDrawing) return;
	const NS = "http://www.w3.org/2000/svg";
	const add = (parent, tag, attrs, text) => {
		const el = document.createElementNS(NS, tag);
		for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
		if (text !== undefined) el.textContent = text;
		parent.append(el);
		return el;
	};
	const css = document.createElement("style");
	css.textContent = "body.illustration, body.figure { font-family: Arial, Helvetica, sans-serif; } body.illustration > svg { display: block; width: 100%; height: auto; }";
	document.head?.prepend(css);
	const drawings = () => [...document.querySelectorAll("svg")].filter((s) => !s.parentElement?.closest("svg") && !s.closest(".chart") && s.style.display !== "none" && s.getBoundingClientRect().width > 0);
	const n = (v) => Math.round(v * 100) / 100;

	/** An element's box in the units of the drawing it is in. */
	function box(el, svg = el.ownerSVGElement) {
		const b = el.getBBox();
		const m = svg.getScreenCTM().inverse().multiply(el.getScreenCTM());
		// getBBox leaves out where svg itself puts its viewBox: both matrices include it, so it cancels out.
		const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m));
		const xs = pts.map((p) => p.x);
		const ys = pts.map((p) => p.y);
		const [x, y] = [Math.min(...xs), Math.min(...ys)];
		return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, round: /^(circle|ellipse)$/.test(el.tagName) };
	}
	const mid = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
	/** Where a line from the middle of b towards p leaves b, and a bit further. */
	function edge(b, p, gap) {
		const c = mid(b);
		const [dx, dy] = [p.x - c.x, p.y - c.y];
		const len = Math.hypot(dx, dy) || 1;
		const t = b.round ? 1 / Math.hypot(dx / (b.w / 2 || 1), dy / (b.h / 2 || 1)) : Math.min(Math.abs(b.w / 2 / (dx || 1e-9)), Math.abs(b.h / 2 / (dy || 1e-9)));
		const k = Math.min(t, 1) + gap / len;
		return { x: c.x + dx * k, y: c.y + dy * k };
	}
	const end = (svg, name) => {
		const at = /^(-?[\d.]+),(-?[\d.]+)$/.exec(name);
		if (at) return { x: +at[1], y: +at[2], w: 0, h: 0 };
		const el = document.getElementById(name);
		if (!el || !svg.contains(el)) return null;
		const b = box(el, svg);
		return b.w || b.h ? b : null; // nothing drawn there, such as a part that does not exist
	};
	function link(path) {
		const svg = path.ownerSVGElement;
		const [a, b] = path.dataset.link.trim().split(/\s+/).map((x) => end(svg, x));
		if (!a || !b) return;
		const st = getComputedStyle(path);
		if (st.stroke === "none") path.style.stroke = "#37474f";
		if (!path.hasAttribute("stroke-width") && st.strokeWidth === "1px") path.style.strokeWidth = String(n((svg.viewBox.baseVal.width || 800) / 330));
		path.style.fill = "none";
		const w = parseFloat(getComputedStyle(path).strokeWidth) || 2;
		const gap = path.dataset.gap !== undefined ? +path.dataset.gap : w * 2.5;
		const parent = path.parentElement;
		const [ca, cb] = [mid(a), mid(b)];
		// Things next to or above each other get a level or upright line, not a slightly slanted one.
		const over = (p, q, s, t) => [Math.max(p[s], q[s]), Math.min(p[s] + p[t], q[s] + q[t])];
		const curve = +path.dataset.curve || 0;
		let elbow = path.dataset.route === "elbow";
		if (!curve) {
			const [y0, y1] = over(a, b, "y", "h");
			const [x0, x1] = over(a, b, "x", "w");
			const level = y1 >= y0 && x1 < x0;
			const upright = x1 >= x0 && y1 < y0;
			// An elbow stays one unless its step would be a mere kink.
			if (elbow && ((level && Math.abs(ca.y - cb.y) < w * 5) || (upright && Math.abs(ca.x - cb.x) < w * 5))) elbow = false;
			if (!elbow && level) ca.y = cb.y = (y0 + y1) / 2;
			else if (!elbow && upright) ca.x = cb.x = (x0 + x1) / 2;
		}
		const from = (bx, c, p) => edge({ ...bx, x: c.x - bx.w / 2, y: c.y - bx.h / 2, ...(bx.round ? {} : trim(bx, c)) }, p, gap);
		// The box as seen from a line that does not start in its middle.
		function trim(bx, c) {
			const m = mid(bx);
			return Math.abs(c.y - m.y) > 0.01 ? { x: bx.x, w: bx.w, y: c.y - 0.5, h: 1 } : Math.abs(c.x - m.x) > 0.01 ? { y: bx.y, h: bx.h, x: c.x - 0.5, w: 1 } : {};
		}
		let pts;
		if (elbow) {
			const flat = Math.abs(cb.x - ca.x) >= Math.abs(cb.y - ca.y);
			const s = flat ? Math.sign(cb.x - ca.x) : Math.sign(cb.y - ca.y);
			const p = flat ? { x: ca.x + s * (a.w / 2 + gap), y: ca.y } : { x: ca.x, y: ca.y + s * (a.h / 2 + gap) };
			const q = flat ? { x: cb.x - s * (b.w / 2 + gap), y: cb.y } : { x: cb.x, y: cb.y - s * (b.h / 2 + gap) };
			pts = flat ? [p, { x: (p.x + q.x) / 2, y: p.y }, { x: (p.x + q.x) / 2, y: q.y }, q] : [p, { x: p.x, y: (p.y + q.y) / 2 }, { x: q.x, y: (p.y + q.y) / 2 }, q];
		} else if (curve) {
			const len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
			const h = { x: (ca.x + cb.x) / 2 + ((cb.y - ca.y) / len) * curve * 2, y: (ca.y + cb.y) / 2 - ((cb.x - ca.x) / len) * curve * 2 };
			pts = [edge(a, h, gap), h, edge(b, h, gap)];
		} else pts = [from(a, ca, cb), from(b, cb, ca)];
		// Heads are drawn, not markers: Office, Illustrator and PDF all show them the same.
		const head = path.dataset.head || "arrow";
		const size = w * 4.2;
		const made = [];
		const color = getComputedStyle(path).stroke;
		const cap = (tip, before, kind) => {
			const len = Math.hypot(tip.x - before.x, tip.y - before.y) || 1;
			const [ux, uy] = [(tip.x - before.x) / len, (tip.y - before.y) / len];
			const at = (back, side) => `${n(tip.x - ux * back - uy * side)} ${n(tip.y - uy * back + ux * side)}`;
			if (kind === "arrow") {
				made.push(add(parent, "path", { d: `M${at(0, 0)}L${at(size, size * 0.46)}L${at(size * 0.78, 0)}L${at(size, -size * 0.46)}Z`, fill: color, stroke: "none" }));
				return { x: tip.x - ux * size * 0.8, y: tip.y - uy * size * 0.8 };
			}
			if (kind === "bar") made.push(add(parent, "path", { d: `M${at(0, size * 0.6)}L${at(0, -size * 0.6)}`, fill: "none", stroke: color, "stroke-width": w * 1.3, "stroke-linecap": "round" }));
			if (kind === "dot") made.push(add(parent, "circle", { cx: n(tip.x), cy: n(tip.y), r: n(w * 1.7), fill: color, stroke: "none" }));
			return tip;
		};
		const last = pts.length - 1;
		if (head !== "none") pts[last] = cap(pts[last], pts[last - 1], head === "both" ? "arrow" : head);
		if (head === "both") pts[0] = cap(pts[0], pts[1], "arrow");
		const s = (p) => `${n(p.x)} ${n(p.y)}`;
		// Points are in the drawing's units; the path may sit in a moved group.
		const local = svg.getScreenCTM().inverse().multiply(parent.getScreenCTM()).inverse();
		const place = `matrix(${["a", "b", "c", "d", "e", "f"].map((k) => +local[k].toFixed(5)).join(" ")})`;
		const moved = place !== "matrix(1 0 0 1 0 0)";
		path.setAttribute("d", curve ? `M${s(pts[0])}Q${s(pts[1])} ${s(pts[2])}` : `M${pts.map(s).join("L")}`);
		if (path.dataset.label) {
			const c = curve ? { x: (pts[0].x + 2 * pts[1].x + pts[2].x) / 4, y: (pts[0].y + 2 * pts[1].y + pts[2].y) / 4 } : pts.length > 2 ? { x: (pts[1].x + pts[2].x) / 2, y: (pts[1].y + pts[2].y) / 2 } : { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
			const fs = +path.dataset.labelSize || (svg.viewBox.baseVal.width || 800) / 50;
			const steep = Math.abs(pts[last].y - pts[0].y) > Math.abs(pts[last].x - pts[0].x);
			const o = steep ? { x: n(c.x + fs * 0.6), y: n(c.y + fs * 0.35), "text-anchor": "start" } : { x: n(c.x), y: n(c.y - fs * 0.55), "text-anchor": "middle" };
			made.push(add(parent, "text", { ...o, "font-size": fs, fill: "none", stroke: "#fff", "stroke-width": n(fs * 0.3), "stroke-linejoin": "round", "aria-hidden": "true" }, path.dataset.label));
			made.push(add(parent, "text", { ...o, "font-size": fs, fill: "#263431" }, path.dataset.label));
		}
		for (const m of moved ? [path, ...made] : []) m.setAttribute("transform", place);
		for (const m of made) (m.__link = path), m.setAttribute("data-made", "");
	}
	/** <text data-width="160">: breaks the text into lines. data-valign="middle" centres them around y. */
	function wrap(t) {
		if (t.__text !== undefined || t.children.length) return;
		const text = t.textContent.replace(/\s+/g, " ").trim();
		const max = +t.dataset.width;
		if (!text || !(max > 0)) return;
		t.__text = text;
		const lines = [""];
		for (const word of text.split(" ")) {
			t.textContent = `${lines.at(-1)} ${word}`.trim();
			if (lines.at(-1) && t.getComputedTextLength() > max) lines.push(word);
			else lines[lines.length - 1] = t.textContent;
		}
		t.textContent = "";
		const middle = t.dataset.valign === "middle";
		lines.forEach((l, i) => add(t, "tspan", { x: t.getAttribute("x") || 0, dy: `${i ? 1.2 : middle ? n(0.35 - (lines.length - 1) * 0.6) : 0}em` }, l + (i < lines.length - 1 ? " " : "")));
	}
	function draw() {
		for (const u of document.querySelectorAll('use[href^="#part-"]')) {
			const color = document.querySelector(u.getAttribute("href"))?.dataset.color;
			if (color && !u.hasAttribute("color") && !u.style.color) u.setAttribute("color", color);
		}
		for (const m of document.querySelectorAll("[data-made]")) m.remove();
		for (const svg of drawings()) {
			for (const t of svg.querySelectorAll("text[data-width]")) wrap(t);
			for (const l of svg.querySelectorAll("path[data-link]")) {
				try {
					link(l);
				} catch {}
			}
		}
	}

	/** What looks wrong in the drawings, in words for the agent. */
	function check() {
		const out = [];
		const say = (m) => out.length < 14 && !out.includes(m) && out.push(m);
		const name = (t) => `“${(t.__text || t.textContent).replace(/\s+/g, " ").trim().slice(0, 40)}”`;
		const who = (el) => (el.id ? `#${el.id}` : el.getAttribute("href")?.replace("#part-", "the ") || `<${el.tagName}>`);
		const cut = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
		const area = (r) => r.width * r.height;
		for (const u of document.querySelectorAll("use")) {
			const to = u.getAttribute("href") || u.getAttribute("xlink:href") || "";
			if (to.startsWith("#") && !document.getElementById(to.slice(1))) say(to.startsWith("#part-") ? `There is no part called “${to.slice(6)}”.` : `<use> refers to ${to}, which is not there.`);
		}
		for (const svg of drawings()) {
			const frame = svg.getBoundingClientRect();
			const texts = [...svg.querySelectorAll("text:not([aria-hidden])")].filter((t) => t.textContent.trim()).map((el) => ({ el, r: el.getBoundingClientRect() }));
			const shapes = [...svg.querySelectorAll("rect, circle, ellipse")].map((el) => ({ el, r: el.getBoundingClientRect() }));
			const parts = [...svg.querySelectorAll("use")].map((el) => ({ el, r: el.getBoundingClientRect() })).filter((p) => area(p.r));
			const slack = frame.width * 0.004;
			for (const { el, r } of [...texts, ...parts, ...shapes]) if (r.left < frame.left - slack || r.right > frame.right + slack || r.top < frame.top - slack || r.bottom > frame.bottom + slack) say(`${el.tagName === "text" ? `The text ${name(el)}` : who(el)} is cut off at the edge of the drawing.`);
			texts.forEach((t, i) => {
				for (const u of texts.slice(i + 1)) if (cut(t.r, u.r) > Math.min(area(t.r), area(u.r)) * 0.1) say(`The texts ${name(t.el)} and ${name(u.el)} overlap.`);
				const c = { x: (t.r.left + t.r.right) / 2, y: (t.r.top + t.r.bottom) / 2 };
				const holds = shapes.filter((s) => s.r.left <= c.x && s.r.right >= c.x && s.r.top <= c.y && s.r.bottom >= c.y && s.r.height > t.r.height * 0.4 && s.r.width > t.r.width * 0.25).sort((a, b) => area(a.r) - area(b.r))[0];
				if (holds && (t.r.width > holds.r.width * 0.98 || t.r.height > holds.r.height * 1.02)) say(`The text ${name(t.el)} is larger than its box (${who(holds.el)}). Give it a data-width, a smaller size or a larger box.`);
				const pt = (parseFloat(getComputedStyle(t.el).fontSize) * (el => { const m = el.getScreenCTM(); return Math.hypot(m.a, m.b); })(t.el)) * 0.75;
				if (pt < 4.9 && document.body.matches(".figure, .illustration, .poster")) say(`The text ${name(t.el)} is only ${n(pt)} pt at its real size.`);
			});
			parts.forEach((p, i) => {
				for (const q of parts.slice(i + 1)) {
					const share = cut(p.r, q.r) / Math.min(area(p.r), area(q.r));
					if (share > 0.2 && share < 0.8) say(`${who(p.el)} and ${who(q.el)} partly cover each other. Fine if that is meant.`);
				}
			});
			for (const l of svg.querySelectorAll("path[data-link]")) {
				const ends = l.dataset.link.trim().split(/\s+/);
				const lost = ends.filter((x) => !end(svg, x));
				if (ends.length !== 2 || lost.length) {
					say(`The arrow data-link="${l.dataset.link}" ${lost.length ? `points to ${lost.join(" and ")}, which is not in this drawing or is empty` : "needs two ids"}.`);
					continue;
				}
				const m = l.getScreenCTM();
				const len = l.getTotalLength();
				const pts = Array.from({ length: 41 }, (_, i) => l.getPointAtLength((len * i) / 40).matrixTransform(m));
				const inside = (r) => pts.filter((p) => p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom).length;
				const touch = new Set(ends.map((x) => document.getElementById(x)).filter(Boolean));
				for (const t of texts) if (t.el.__link !== l && !touch.has(t.el) && inside(t.r) > 1) say(`The arrow ${l.dataset.link.trim().replace(/\s+/, " → ")} runs through the text ${name(t.el)}.`);
				for (const p of parts) if (!touch.has(p.el) && ![...touch].some((x) => x.contains(p.el) || cut(x.getBoundingClientRect(), p.r) > area(p.r) * 0.6) && inside(p.r) > 3) say(`The arrow ${l.dataset.link.trim().replace(/\s+/, " → ")} runs across ${who(p.el)}.`);
			}
		}
		return out;
	}

	/** The page's one drawing as a file of its own: parts taken apart into plain shapes, styles written into them. */
	function toSvg() {
		const all = [...document.querySelectorAll("svg")].filter((s) => !s.parentElement?.closest("svg") && s.style.display !== "none" && s.getBoundingClientRect().width > 0);
		if (all.length !== 1) throw new Error(all.length ? "SVG export needs a page with one drawing; this one has several. Use PDF or PNG, or put everything into one <svg>." : "There is no drawing (<svg>) on this page.");
		const svg = all[0];
		const copy = svg.cloneNode(true);
		const from = [svg, ...svg.querySelectorAll("*")];
		const to = [copy, ...copy.querySelectorAll("*")];
		const LEAF = /^(path|rect|circle|ellipse|line|polyline|polygon|text|tspan|use)$/;
		const PROPS = [["fill", ""], ["fill-opacity", "1"], ["stroke", "none"], ["stroke-width", ""], ["stroke-opacity", "1"], ["stroke-dasharray", "none"], ["stroke-linecap", "butt"], ["stroke-linejoin", "miter"]];
		const TEXT = [["font-family", ""], ["font-size", ""], ["font-weight", "400"], ["font-style", "normal"], ["text-anchor", "start"], ["dominant-baseline", "auto"], ["letter-spacing", "normal"]];
		const hex = (v) => {
			const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(v);
			return m ? (m[4] === "0" ? "none" : `#${[m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, "0")).join("")}`) : v;
		};
		from.forEach((el, i) => {
			const out = to[i];
			const st = getComputedStyle(el);
			if (LEAF.test(el.tagName)) {
				for (const [k, plain] of [...PROPS, ...(/^(text|tspan)$/.test(el.tagName) ? TEXT : [])]) {
					if (el.tagName === "use" || el.closest("symbol")) break;
					let v = hex(st.getPropertyValue(k)).replace(/^([\d.]+)px$/, "$1");
					if (k === "stroke-dasharray") v = v.replace(/px/g, "");
					if (k === "stroke-width" && st.stroke === "none") v = "";
					if (v && v !== plain) out.setAttribute(k, v);
					else out.removeAttribute(k);
				}
			}
			if (st.opacity !== "1") out.setAttribute("opacity", st.opacity);
			if (st.display === "none" && !el.closest("defs, symbol")) out.setAttribute("display", "none");
			const part = el.tagName === "use" && /^#part-/.test(el.getAttribute("href") || "") && document.querySelector(el.getAttribute("href"));
			if (part) {
				const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => el[k].baseVal.value);
				const v = part.viewBox.baseVal;
				const k = Math.min((w || v.width) / v.width, (h || v.height) / v.height);
				const g = document.createElementNS(NS, "g");
				g.setAttribute("id", el.id || el.getAttribute("href").slice(6));
				g.setAttribute("transform", `${el.getAttribute("transform") || ""} translate(${n(x + ((w || v.width) - v.width * k) / 2)} ${n(y + ((h || v.height) - v.height * k) / 2)}) scale(${+k.toFixed(4)})`.trim());
				if (st.opacity !== "1") g.setAttribute("opacity", st.opacity);
				g.innerHTML = part.innerHTML.replaceAll("currentColor", hex(st.color));
				out.replaceWith(g);
			}
			for (const a of [...out.attributes]) if (/^data-/.test(a.name) || a.name === "class" || a.name === "style") out.removeAttribute(a.name);
		});
		const r = svg.getBoundingClientRect();
		if (!copy.getAttribute("viewBox")) copy.setAttribute("viewBox", `0 0 ${n(r.width)} ${n(r.height)}`);
		copy.setAttribute("width", `${n((r.width * 25.4) / 96)}mm`);
		copy.setAttribute("height", `${n((r.height * 25.4) / 96)}mm`);
		const back = hex(getComputedStyle(document.body).backgroundColor);
		if (back !== "none" && back !== "#ffffff") {
			const v = svg.viewBox.baseVal;
			const bg = document.createElementNS(NS, "rect");
			for (const [k, x] of [["x", v.x], ["y", v.y], ["width", v.width || r.width], ["height", v.height || r.height], ["fill", back]]) bg.setAttribute(k, x);
			copy.prepend(bg);
		}
		return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(copy)}\n`;
	}
	window.__givernyDrawing = { draw, check, toSvg };
	const go = () => {
		draw();
		// Text is measured again once its font is there.
		document.fonts?.ready.then(() => document.fonts.size && draw());
	};
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
	else go();
})();
