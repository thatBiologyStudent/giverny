// Runs in pages made with Giverny: in the canvas preview, and while PDFs, slides and Word files are made from them.
// 1. Slides (section.slide) get their size, speaker notes stay hidden.  2. Charts: <div class="chart" data-chart='{…}'>
// is drawn as SVG from its data; make_slides turns the same data into a chart you can edit in PowerPoint.
(() => {
	if (window.__givernyCharts) return;
	const css = document.createElement("style");
	css.textContent = `
section.slide { position: relative; width: 1280px; height: 720px; box-sizing: border-box; overflow: hidden; break-after: page; break-inside: avoid; }
section.slide:last-of-type { break-after: auto; }
.slide .notes, .footnote-text { display: none !important; }
.chart { min-height: 40px; }
.chart > svg { display: block; width: 100%; height: 100%; overflow: visible; }
@media print { :root:has(section.slide) body { margin: 0; } }
body.poster, body.figure, body.illustration { box-sizing: border-box; position: relative; margin: 0; background-color: #fff; }
body.poster { overflow: hidden; }`;
	(document.head || document.documentElement).prepend(css);

	// Posters and figures have a real size on paper: <body class="poster" data-size="a0 landscape">, <body class="figure" data-width="180">.
	const PAPER = { a0: [841, 1189], a1: [594, 841], a2: [420, 594], a3: [297, 420], a4: [210, 297] };
	const paper = () => {
		const b = document.body;
		if (b?.classList.contains("poster")) {
			const t = (b.dataset.size || "a0").toLowerCase();
			const m = /([\d.]+)\s*(mm|cm|in)?\s*[x×]\s*([\d.]+)\s*(mm|cm|in)?/.exec(t);
			const k = { mm: 1, cm: 10, in: 25.4 }[m?.[4] || m?.[2] || "mm"];
			let [w, h] = m ? [m[1] * k, m[3] * k] : PAPER[/a[0-4]/.exec(t)?.[0]] || PAPER.a0;
			if (!m && /landscape/.test(t)) [w, h] = [h, w];
			return { kind: "poster", w: Math.min(3000, Math.max(50, w)), h: Math.min(3000, Math.max(50, h)) };
		}
		if (b?.matches(".figure, .illustration")) return { kind: "figure", w: Math.min(1000, Math.max(20, parseFloat(b.dataset.width) || 180)), h: null };
		return null;
	};
	const sized = () => {
		const p = paper();
		if (!p) return;
		const st = document.createElement("style");
		st.textContent = `body.poster, body.figure, body.illustration { width: ${p.w}mm !important; ${p.h ? `height: ${p.h}mm !important;` : ""} }`;
		document.head.append(st);
		// Text and charts nobody gave a size are readable on paper of this size, not on a screen. Any font-size in the page wins.
		if (p.h) css.textContent += `\n:where(body.poster) { font-size: ${(28 * (Math.min(p.w, p.h) / 841) ** 0.75).toFixed(1)}pt; }`;
	};
	// How close the text comes to the edge of a poster, in mm.
	const margin = (b) => {
		const page = b.getBoundingClientRect();
		const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, (t) => (t.data.trim() && !t.parentElement.closest("style, script, template") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT));
		const range = document.createRange();
		let near = Infinity;
		while (walk.nextNode()) {
			range.selectNodeContents(walk.currentNode);
			for (const r of range.getClientRects()) if (r.width && r.height) near = Math.min(near, r.left - page.left, page.right - r.right, r.top - page.top, page.bottom - r.bottom);
		}
		return (near * 25.4) / 96;
	};
	document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", sized) : sized();
	/** The page's size on paper in mm, or null: { kind, w, h, over } (over: what sticks out at the bottom or right, in mm). */
	window.__givernyPaper = () => {
		const p = paper();
		if (!p) return null;
		const b = document.body;
		const mm = 25.4 / 96;
		if (!p.h) return { ...p, h: Math.ceil(b.offsetHeight * mm * 10) / 10, over: Math.max(0, Math.round((b.scrollWidth - b.clientWidth) * mm)) };
		const free = margin(b);
		const want = Math.round(Math.min(p.w, p.h) * 0.03);
		return { ...p, tips: free < want / 2 ? [`Text comes within ${Math.max(0, Math.round(free))} mm of the edge of the page; leave a margin of about ${want} mm on all sides.`] : [], over: Math.max(0, Math.round(Math.max(b.scrollHeight - b.clientHeight, b.scrollWidth - b.clientWidth) * mm)) };
	};

	const NS = "http://www.w3.org/2000/svg";
	const PALETTE = ["#2f7f79", "#e08e45", "#5470b8", "#c0566b", "#8aa83b", "#7c5ba6", "#3f9fc4", "#a37b4c"];
	const TYPES = ["column", "bar", "line", "area", "pie", "doughnut", "scatter"];
	const num = (v) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
	/** The chart's data in one shape, whatever small variations it was written in. */
	const read = (el) => {
		const raw = el.getAttribute("data-chart") || el.querySelector('script[type="application/json"]')?.textContent || "";
		const c = JSON.parse(raw);
		const type = c.type === "donut" ? "doughnut" : c.type || "column";
		if (!TYPES.includes(type)) throw new Error(`unknown chart type ${type}`);
		const series = (c.series || [{ name: "", values: c.values || [] }]).map((s) => ({ name: String(s.name ?? ""), x: s.x?.map(num), values: (s.values || s.data || s.y || []).map(num), ...(Array.isArray(s.errors) ? { errors: s.errors.map((e) => (Array.isArray(e) ? [num(e[0]) || 0, num(e[1]) || 0] : [num(e) || 0, num(e) || 0])) } : {}) }));
		const n = Math.max(0, ...series.map((s) => s.values.length));
		if (!n) throw new Error("no values");
		const root = getComputedStyle(el);
		const own = Array.from({ length: 8 }, (_, i) => root.getPropertyValue(`--chart-${i + 1}`).trim());
		return { type, series, labels: (c.labels || []).map(String).concat(Array.from({ length: Math.max(0, n - (c.labels || []).length) }, (_, i) => String((c.labels || []).length + i + 1))), stacked: !!c.stacked, title: c.title || "", xTitle: c.xTitle || "", yTitle: c.yTitle || "", percent: c.format === "percent", showValues: !!c.showValues, legend: c.legend ?? (type === "pie" || type === "doughnut" || series.length > 1), min: num(c.min ?? null), max: num(c.max ?? null), colors: PALETTE.map((p, i) => c.colors?.[i] || own[i] || p) };
	};
	const nice = (lo, hi, n = 5) => {
		if (lo === hi) hi = lo + 1;
		const raw = (hi - lo) / n;
		const p = 10 ** Math.floor(Math.log10(raw));
		const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw - 1e-12);
		const a = Math.floor(lo / step + 1e-9) * step;
		const b = Math.ceil(hi / step - 1e-9) * step;
		return { a, b, ticks: Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => +(a + i * step).toPrecision(12)) };
	};
	const fmt = (v, c) => (c.percent ? `${+(v * 100).toFixed(1)}%` : Math.abs(v) >= 10000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : String(+v.toFixed(3)));
	function draw(el) {
		const c = read(el);
		el.querySelector(":scope > svg")?.remove();
		const box = getComputedStyle(el);
		// Layout pixels: a preview that is zoomed or a tab that is scaled draws the same picture.
		const W = Math.max(120, el.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight));
		const H = Math.max(90, (el.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom) > 60 ? el.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom) : 0) || W * 0.56);
		const fs = parseFloat(box.fontSize) * 0.85;
		const svg = document.createElementNS(NS, "svg");
		svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
		svg.setAttribute("role", "img");
		svg.setAttribute("aria-label", c.title || `${c.type} chart`);
		const add = (tag, at, text) => {
			const e = document.createElementNS(NS, tag);
			for (const [k, v] of Object.entries(at)) e.setAttribute(k, v);
			if (text !== undefined) e.textContent = text;
			svg.append(e);
			return e;
		};
		const label = (x, y, t, at = {}) => add("text", { x, y, fill: "currentColor", "font-size": fs, "font-family": box.fontFamily, "text-anchor": "middle", ...at }, t);
		const wide = (t) => t.length * fs * 0.55;
		let top = 4;
		if (c.title) label(W / 2, (top += fs * 1.2), c.title, { "font-size": fs * 1.15, "font-weight": 600 }), (top += fs * 0.7);
		const round = c.type === "pie" || c.type === "doughnut";
		let bottom = H - 2;
		if (c.legend) {
			const names = round ? c.labels : c.series.map((s) => s.name || "Series");
			const total = names.reduce((s, n) => s + wide(n) + fs * 2.4, 0);
			let x = Math.max(4, (W - total) / 2);
			names.forEach((n, i) => {
				add("rect", { x, y: bottom - fs * 0.9, width: fs * 0.8, height: fs * 0.8, rx: 2, fill: c.colors[i % 8] });
				label(x + fs * 1.15, bottom - fs * 0.15, n, { "text-anchor": "start" });
				x += wide(n) + fs * 2.4;
			});
			bottom -= fs * 2;
		}
		if (round) {
			const v = c.series[0].values.map((x) => Math.max(0, x || 0));
			const sum = v.reduce((a, b) => a + b, 0) || 1;
			const r = Math.min(W, bottom - top) / 2 - 2;
			const cx = W / 2;
			const cy = (top + bottom) / 2;
			const inner = c.type === "doughnut" ? r * 0.58 : 0;
			let a = -Math.PI / 2;
			v.forEach((x, i) => {
				if (!x) return;
				const b = a + Math.min(0.99999, x / sum) * 2 * Math.PI;
				const pt = (q, d) => `${cx + d * Math.cos(q)} ${cy + d * Math.sin(q)}`;
				const big = b - a > Math.PI ? 1 : 0;
				add("path", { d: inner ? `M${pt(a, r)}A${r} ${r} 0 ${big} 1 ${pt(b, r)}L${pt(b, inner)}A${inner} ${inner} 0 ${big} 0 ${pt(a, inner)}Z` : `M${cx} ${cy}L${pt(a, r)}A${r} ${r} 0 ${big} 1 ${pt(b, r)}Z`, fill: c.colors[i % 8], stroke: "#fff", "stroke-width": 1.5 });
				if (x / sum > 0.05) {
					const m = (a + b) / 2;
					const d = inner ? (r + inner) / 2 : r * 0.65;
					label(cx + d * Math.cos(m), cy + d * Math.sin(m) + fs * 0.35, `${Math.round((x / sum) * 100)}%`, { fill: "#fff", "font-weight": 600 });
				}
				a = b;
			});
			el.append(svg);
			return;
		}
		const flat = c.type === "bar";
		const bars = flat || c.type === "column";
		const stack = c.stacked && (bars || c.type === "area");
		const cols = c.labels.length;
		const sums = stack ? c.labels.map((_, i) => c.series.reduce((s, x) => s + Math.max(0, x.values[i] || 0), 0)) : [];
		const low = stack ? c.labels.map((_, i) => c.series.reduce((s, x) => s + Math.min(0, x.values[i] || 0), 0)) : [];
		const all = c.series.flatMap((s) => s.values).filter((v) => v !== null).concat(sums, low, stack ? [] : c.series.flatMap((s) => (s.errors || []).flatMap(([a, b], i) => (s.values[i] === null || s.values[i] === undefined ? [] : [s.values[i] - a, s.values[i] + b]))));
		const zero = bars || c.type === "area" || Math.min(...all) < Math.max(...all) * 0.4;
		const y = nice(c.min ?? Math.min(...all, zero ? 0 : Infinity), c.max ?? Math.max(...all, zero ? 0 : -Infinity));
		const scatter = c.type === "scatter";
		const xs = scatter ? c.series.flatMap((s) => s.x || s.values.map((_, i) => i + 1)).filter((v) => v !== null) : [];
		const xr = scatter ? nice(Math.min(...xs), Math.max(...xs)) : null;
		const tickW = Math.max(...y.ticks.map((t) => wide(fmt(t, c))));
		const nameW = Math.min(W * 0.35, Math.max(...c.labels.map(wide)));
		const left = (flat ? nameW : tickW) + fs + (c.yTitle ? fs * 1.6 : 0);
		const right = W - (flat ? tickW / 2 + 2 : 6);
		const base = bottom - fs * 1.7 - (c.xTitle ? fs * 1.5 : 0);
		top += fs * 0.6;
		const vy = (v) => (flat ? left + ((v - y.a) / (y.b - y.a)) * (right - left) : base - ((v - y.a) / (y.b - y.a)) * (base - top));
		for (const t of y.ticks) {
			const p = vy(t);
			add("line", flat ? { x1: p, x2: p, y1: top, y2: base, stroke: "currentColor", "stroke-opacity": t === 0 ? 0.55 : 0.14 } : { x1: left, x2: right, y1: p, y2: p, stroke: "currentColor", "stroke-opacity": t === 0 ? 0.55 : 0.14 });
			flat ? label(p, base + fs * 1.3, fmt(t, c), { "fill-opacity": 0.75 }) : label(left - fs * 0.5, p + fs * 0.35, fmt(t, c), { "text-anchor": "end", "fill-opacity": 0.75 });
		}
		if (c.xTitle) label((left + right) / 2, base + fs * 2.9, c.xTitle);
		if (c.yTitle) label(fs, (top + base) / 2, c.yTitle, { transform: `rotate(-90 ${fs} ${(top + base) / 2})` });
		const band = (flat ? base - top : right - left) / cols;
		const mid = (i) => (flat ? top : left) + band * (i + 0.5);
		if (scatter) for (const t of xr.ticks) label(left + ((t - xr.a) / (xr.b - xr.a)) * (right - left), base + fs * 1.3, fmt(t, { percent: false }), { "fill-opacity": 0.75 });
		else {
			const every = flat ? 1 : Math.max(1, Math.ceil((Math.max(...c.labels.map(wide)) + fs) / band));
			c.labels.forEach((t, i) => i % every === 0 && (flat ? label(left - fs * 0.5, mid(i) + fs * 0.35, t, { "text-anchor": "end" }) : label(mid(i), base + fs * 1.3, t)));
		}
		// Error bars: "errors" of a series, one number or [below, above] for each value.
		const whisker = (at, v, e, size) => {
			if (!e || stack || (!e[0] && !e[1])) return;
			const [a, b] = [vy(v - e[0]), vy(v + e[1])];
			const t = Math.min(size, fs * 0.45);
			add("path", { d: flat ? `M${a} ${at}H${b}M${a} ${at - t}V${at + t}M${b} ${at - t}V${at + t}` : `M${at} ${a}V${b}M${at - t} ${a}H${at + t}M${at - t} ${b}H${at + t}`, fill: "none", stroke: "currentColor", "stroke-width": Math.max(1, fs / 11) });
		};
		if (bars) {
			const k = stack ? 1 : c.series.length;
			const w = (band * 0.7) / k;
			c.labels.forEach((_, i) => {
				let up = 0;
				let down = 0;
				c.series.forEach((s, j) => {
					const v = s.values[i];
					if (v === null || v === undefined) return;
					const from = stack ? (v >= 0 ? up : down) : Math.max(y.a, Math.min(0, y.b));
					const to = stack ? from + v : v;
					if (v >= 0) up += v;
					else down += v;
					const p = mid(i) - band * 0.35 + (stack ? 0 : j * w);
					const [a, b] = [vy(from), vy(to)].sort((m, n) => m - n);
					add("rect", flat ? { x: a, y: p, width: Math.max(0.5, b - a), height: w * 0.94 } : { x: p, y: a, width: w * 0.94, height: Math.max(0.5, b - a) }).setAttribute("fill", c.colors[(c.series.length === 1 ? 0 : j) % 8]);
					whisker(p + w * 0.47, v, s.errors?.[i], w * 0.3);
					if (c.showValues) flat ? label(b + fs * 0.4 + (s.errors?.[i] ? vy(v + s.errors[i][1]) - vy(v) : 0), p + w / 2 + fs * 0.3, fmt(v, c), { "text-anchor": "start" }) : label(p + w * 0.47, a - fs * 0.35 - (s.errors?.[i] ? vy(v) - vy(v + s.errors[i][1]) : 0), fmt(v, c));
				});
			});
		} else {
			const under = c.labels.map(() => 0);
			c.series.forEach((s, j) => {
				const color = c.colors[j % 8];
				const pts = s.values.map((v, i) => {
					if (v === null) return null;
					const val = stack ? (under[i] += v) : v;
					return [scatter ? left + (((s.x?.[i] ?? i + 1) - xr.a) / (xr.b - xr.a)) * (right - left) : mid(i), vy(val), stack ? vy(val - v) : vy(Math.max(y.a, 0)), v, s.errors?.[i]];
				}).filter(Boolean);
				if (!pts.length) return;
				const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join("");
				if (c.type === "area") add("path", { d: `${line}${[...pts].reverse().map((p) => `L${p[0]} ${p[2]}`).join("")}Z`, fill: color, "fill-opacity": 0.55 });
				if (!scatter) add("path", { d: line, fill: "none", stroke: color, "stroke-width": Math.max(1.5, fs / 6), "stroke-linejoin": "round" });
				for (const p of pts) whisker(p[0], p[3], p[4], fs);
				if (c.type !== "area") for (const p of pts) add("circle", { cx: p[0], cy: p[1], r: Math.max(2, fs / 4.5), fill: color });
				if (c.showValues) for (const p of pts) label(p[0], p[1] - fs * 0.6, fmt(p[3], c));
			});
		}
		el.append(svg);
	}
	const errors = [];
	window.__givernyCharts = {
		read,
		errors,
		drawAll() {
			errors.length = 0;
			for (const el of document.querySelectorAll(".chart")) {
				if (!el.hasAttribute("data-chart") && !el.querySelector('script[type="application/json"]')) continue;
				try {
					draw(el);
				} catch (e) {
					errors.push(`A chart could not be drawn: ${e.message}`);
					el.textContent = `Chart: ${e.message}`;
				}
			}
		},
	};
	const go = () => window.__givernyCharts.drawAll();
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
	else go();
})();
