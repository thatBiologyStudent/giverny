// Runs in pages made with Giverny: in the canvas preview, and while PDFs, slides and Word files are made from them.
// 1. Slides (section.slide) get their size, speaker notes stay hidden.  2. Charts: <div class="chart" data-chart='{…}'>
// is drawn as SVG from its data; make_slides turns the same data into a chart you can edit in PowerPoint where it has such a type.
// Charts that name a data file get their numbers from server/plotdata.js.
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
body.poster { overflow: hidden; }
:where(.slide .chart) { font-size: 21px; }
:where(body.figure) { font-size: 8.2pt; }`; // chart text is 0.85 of this: 18 px on slides, 7 pt in figures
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
	const TYPES = ["column", "bar", "line", "area", "pie", "doughnut", "scatter", "box", "histogram", "heatmap", "volcano"];
	const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
	// Not Math.min(...list): lists of measurements can be too long for that.
	const lowest = (l) => l.reduce((m, v) => (v < m ? v : m), Infinity);
	const highest = (l) => l.reduce((m, v) => (v > m ? v : m), -Infinity);
	const quantile = (sorted, q) => {
		const at = (sorted.length - 1) * q;
		const i = Math.floor(at);
		return sorted[i] + (at - i) * ((sorted[i + 1] ?? sorted[i]) - sorted[i]);
	};
	const boxOf = (values) => {
		const v = [...values].sort((a, b) => a - b);
		const [q1, median, q3] = [0.25, 0.5, 0.75].map((q) => quantile(v, q));
		const reach = 1.5 * (q3 - q1);
		const inside = v.filter((x) => x >= q1 - reach && x <= q3 + reach);
		return { q1, median, q3, low: Math.min(q1, inside[0]), high: Math.max(q3, inside.at(-1)), out: v.filter((x) => x < q1 - reach || x > q3 + reach), all: v };
	};
	/** The chart's data in one shape, whatever small variations it was written in. */
	const read = (el) => {
		// Numbers from a file are put next to the chart by server/plotdata.js.
		const given = el.getAttribute("data-plot");
		const raw = given || el.getAttribute("data-chart") || el.querySelector('script[type="application/json"]')?.textContent || "";
		const c = JSON.parse(raw);
		if (c.error && given) throw new Error(c.error);
		if (typeof c.data === "string") throw new Error("the data file can only be named in a data-chart attribute written in the HTML itself");
		const type = c.type === "donut" ? "doughnut" : c.type || "column";
		if (!TYPES.includes(type)) throw new Error(`unknown chart type ${type}. There are: ${TYPES.join(", ")}`);
		const pair = (e) => (Array.isArray(e) ? [num(e[0]) || 0, num(e[1]) || 0] : [num(e) || 0, num(e) || 0]);
		const series = (c.series || (type === "heatmap" ? [] : [{ name: "", values: c.values || [], groups: c.groups }])).map((s) => ({
			name: String(s.name ?? ""), x: s.x?.map(num), values: (s.values || s.data || s.y || []).map(num),
			...(Array.isArray(s.errors) ? { errors: s.errors.map(pair) } : {}),
			...(Array.isArray(s.names) ? { names: s.names.map(String) } : {}),
			...(Array.isArray(s.dots) ? { dots: s.dots.map((d) => (d || []).map(num).filter((v) => v !== null)) } : {}),
		}));
		let labels = (c.labels || []).map(String);
		if (type === "box") {
			// Boxes: groups (a list of values each) in one or several series, or simply one series a box.
			const src = c.series || [{ groups: c.groups }];
			if (src.some((s) => s.groups)) src.forEach((s, i) => (series[i].groups = (s.groups || []).map((g) => (g || []).map(num).filter((v) => v !== null))));
			else {
				if (!labels.length) labels = series.map((s) => s.name);
				const groups = series.map((s) => s.values.filter((v) => v !== null));
				series.splice(0, series.length, { name: "", values: [], groups });
			}
		}
		const cells = type === "heatmap" ? (c.cells || c.values || []).map((r) => r.map(num)) : null;
		const n = type === "heatmap" ? Math.max(0, ...cells.map((r) => r.length)) : highest(series.map((s) => (s.groups || s.values).length).concat(0));
		if (!n || (type === "box" && !series.some((s) => s.groups.some((g) => g.length)))) throw new Error("no values");
		const root = getComputedStyle(el);
		const own = Array.from({ length: 8 }, (_, i) => root.getPropertyValue(`--chart-${i + 1}`).trim());
		if (type !== "scatter" && type !== "volcano" && type !== "histogram") labels = labels.concat(Array.from({ length: Math.max(0, n - labels.length) }, (_, i) => String(labels.length + i + 1)));
		const o = {
			type, series, labels, stacked: !!c.stacked, title: c.title || "", xTitle: c.xTitle || "", yTitle: c.yTitle || "", percent: c.format === "percent", showValues: !!c.showValues,
			legend: c.legend ?? (type === "pie" || type === "doughnut" || series.length > 1), min: num(c.min), max: num(c.max), xMin: num(c.xMin), xMax: num(c.xMax),
			yLog: !!c.yLog, xLog: !!c.xLog, lines: !!c.lines, trend: !!c.trend, points: c.points, marks: (Array.isArray(c.marks) ? c.marks : []).filter((m) => m && m.from !== undefined && m.to !== undefined),
			highlight: [].concat(c.highlight || []).map(String), notes: Array.isArray(c.notes) ? c.notes : [], colors: PALETTE.map((p, i) => c.colors?.[i] || own[i] || p),
		};
		if (cells) Object.assign(o, { cells, rows: (c.rows || []).map(String).concat(cells.map((_, i) => String(i + 1)).slice((c.rows || []).length)), legendTitle: c.legendTitle || "", legend: c.legend ?? true, ramp: Array.isArray(c.colors) && c.colors.length > 1 ? c.colors : null });
		if (type === "volcano") {
			o.cut = { x: Math.abs(num(c.cut?.x) ?? 1), p: num(c.cut?.p) ?? 0.05 };
			o.top = num(c.top) ?? 10;
			o.legend = c.legend ?? true;
			o.colors = [c.colors?.[0] || own[0] || "#c0453f", c.colors?.[1] || own[1] || "#3f6fb0", c.colors?.[2] || "#a9b1ae"];
		}
		if (type === "histogram") {
			const all = series.flatMap((s) => s.values).filter((v) => v !== null);
			const [lo, hi] = [lowest(all), highest(all)];
			// As many bins as the spread and the number of values ask for (Freedman-Diaconis), on round numbers.
			const sorted = [...all].sort((a, b) => a - b);
			const wish = num(c.bins) || Math.ceil((hi - lo) / ((2 * (quantile(sorted, 0.75) - quantile(sorted, 0.25))) / Math.cbrt(all.length)));
			const y = nice(lo, hi, Math.min(100, Math.max(4, Number.isFinite(wish) && wish > 0 ? wish : 10)));
			const step = y.ticks[1] - y.ticks[0];
			const k = Math.max(1, Math.round((y.b - y.a) / step) + (hi >= y.b ? 1 : 0));
			o.bins = { from: y.a, step, count: k };
			o.series = series.map((s) => {
				const counts = Array(k).fill(0);
				for (const v of s.values) if (v !== null) counts[Math.min(k - 1, Math.max(0, Math.floor((v - y.a) / step + 1e-9)))]++;
				return { name: s.name, values: counts, count: s.values.length };
			});
			o.labels = Array.from({ length: k }, (_, i) => `${+(y.a + i * step).toPrecision(8)}–${+(y.a + (i + 1) * step).toPrecision(8)}`);
			o.yTitle ||= "Count";
		}
		// Not every chart exists in PowerPoint; those become pictures there.
		const many = series.reduce((a, s) => a + s.values.length, 0) > 3000;
		o.picture = { box: "box plots", heatmap: "heat maps", volcano: "volcano plots" }[type] || (o.marks.length ? "charts with comparison brackets" : series.some((s) => s.dots) ? "charts that show the single values" : o.xLog ? "charts with a logarithmic x axis" : o.highlight.length ? "charts with named points" : many ? "charts with thousands of points" : "");
		return o;
	};
	const nice = (lo, hi, n = 5) => {
		if (lo === hi) hi = lo + (Math.abs(lo) || 1);
		const raw = (hi - lo) / n;
		const p = 10 ** Math.floor(Math.log10(raw));
		const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw * (1 - 1e-9));
		const a = Math.floor(lo / step + 1e-9) * step;
		const b = Math.ceil(hi / step - 1e-9) * step;
		return { a, b, ticks: Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => +(a + i * step).toPrecision(12)) };
	};
	/** An axis: ticks, and at(v) from 0 to 1. */
	const axis = (lo, hi, log, min, max, n) => {
		if (!log) {
			const y = nice(min ?? lo, max ?? hi, n);
			// Limits that were given are kept, also when they are no round numbers.
			if (min !== null && min !== undefined) y.a = min;
			if (max !== null && max !== undefined) y.b = max;
			y.ticks = y.ticks.filter((t) => t >= y.a - 1e-9 * Math.abs(y.b - y.a) && t <= y.b + 1e-9 * Math.abs(y.b - y.a));
			y.at = (v) => (v - y.a) / (y.b - y.a);
			return y;
		}
		const a = min > 0 ? min : 10 ** Math.floor(Math.log10(lo) + 1e-9);
		let b = max > 0 ? max : 10 ** Math.ceil(Math.log10(hi) - 1e-9);
		if (b <= a) b = a * 10;
		const span = Math.log10(b / a);
		const ticks = [];
		for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e += Math.max(1, Math.ceil(span / 8))) for (const m of span <= 1.5 ? [1, 2, 5] : [1]) ticks.push(+(m * 10 ** e).toPrecision(6));
		return { a, b, log: true, ticks: ticks.filter((t) => t >= a * 0.999 && t <= b * 1.001), at: (v) => Math.log10(v / a) / span };
	};
	const fmt = (v, c) => {
		if (c.percent) return `${+(v * 100).toFixed(1)}%`;
		const abs = Math.abs(v);
		if (abs >= 1e7 || (abs > 0 && abs < 0.001)) return v.toExponential(1).replace(".0e", "e").replace("e+", "e");
		return abs >= 10000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : abs < 0.1 ? String(+v.toPrecision(2)) : String(+v.toFixed(abs < 1 ? 3 : 2));
	};
	/** A straight line through points (least squares), with R². */
	const fitLine = (pts) => {
		const n = pts.length;
		if (n < 3) return null;
		const mx = pts.reduce((a, p) => a + p[0], 0) / n;
		const my = pts.reduce((a, p) => a + p[1], 0) / n;
		const [sxx, sxy, syy] = pts.reduce(([a, b, c], [x, y]) => [a + (x - mx) ** 2, b + (x - mx) * (y - my), c + (y - my) ** 2], [0, 0, 0]);
		if (!sxx) return null;
		const m = sxy / sxx;
		return { m, b: my - m * mx, r2: syy ? sxy ** 2 / (sxx * syy) : 1, n };
	};
	const mixed = (from, to, k) => {
		const rgb = (h) => (h.length === 4 ? [...h.slice(1)].map((x) => x + x) : h.slice(1).match(/../g)).map((x) => parseInt(x, 16));
		const [a, b] = [rgb(from), rgb(to)];
		return `#${a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, "0")).join("")}`;
	};
	const notes = [];
	function draw(el) {
		const c = read(el);
		const said = [...c.notes];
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
		const ruler = document.createElement("canvas").getContext("2d");
		ruler.font = `${fs}px ${box.fontFamily}`;
		const wide = (t) => ruler.measureText(t).width;
		const cut = (t, room) => {
			if (wide(t) <= room) return t;
			let k = t.length;
			while (k > 1 && wide(`${t.slice(0, k)}…`) > room) k--;
			return `${t.slice(0, k)}…`;
		};
		const finish = () => {
			el.append(svg);
			notes.push(...said.map((n) => (c.title || c.yTitle || c.xTitle ? `Chart “${c.title || (c.type === "bar" && c.xTitle) || c.yTitle || c.xTitle}” (${c.type === "scatter" && c.lines ? "line" : c.type}): ${n}` : `Chart (${c.type === "scatter" && c.lines ? "line" : c.type}): ${n}`)));
		};
		let top = 4;
		if (c.title) label(W / 2, (top += fs * 1.2), c.title, { "font-size": fs * 1.15, "font-weight": 600 }), (top += fs * 0.7);
		const round = c.type === "pie" || c.type === "doughnut";
		let bottom = H - 2;
		if (c.type === "heatmap") return heatmap(), finish();
		if (c.legend) {
			const names = round ? c.labels : c.type === "volcano" ? ["Up", "Down", "Not significant"] : c.series.map((s) => s.name || "Series");
			const size = names.map((n) => wide(n) + fs * 2.4);
			// As many lines as the names need.
			const lines = [[]];
			let used = 0;
			names.forEach((_, i) => {
				if (used && used + size[i] > W - 8) lines.push([]), (used = 0);
				lines.at(-1).push(i);
				used += size[i];
			});
			lines.reverse().forEach((line) => {
				let x = Math.max(4, (W - line.reduce((a, i) => a + size[i], 0)) / 2);
				for (const i of line) {
					add("rect", { x, y: bottom - fs * 0.9, width: fs * 0.8, height: fs * 0.8, rx: 2, fill: c.colors[i % 8] });
					label(x + fs * 1.15, bottom - fs * 0.15, names[i], { "text-anchor": "start" });
					x += size[i];
				}
				bottom -= fs * 1.4;
			});
			bottom -= fs * 0.6;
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
			return finish();
		}
		const flat = c.type === "bar";
		const hist = c.type === "histogram";
		const boxes = c.type === "box";
		const bars = flat || c.type === "column";
		const scatter = c.type === "scatter" || c.type === "volcano";
		const stack = c.stacked && (bars || c.type === "area");
		const cols = c.labels.length;
		const sums = stack ? c.labels.map((_, i) => c.series.reduce((s, x) => s + Math.max(0, x.values[i] || 0), 0)) : [];
		const low = stack ? c.labels.map((_, i) => c.series.reduce((s, x) => s + Math.min(0, x.values[i] || 0), 0)) : [];
		let all = c.series.flatMap((s) => (boxes ? s.groups.flat() : s.values)).filter((v) => v !== null).concat(sums, low, stack ? [] : c.series.flatMap((s) => [...(s.errors || []).flatMap(([a, b], i) => (s.values[i] === null || s.values[i] === undefined ? [] : [s.values[i] - a, s.values[i] + b])), ...(s.dots || []).flat()]));
		if (c.yLog) {
			const gone = c.series.flatMap((s) => (boxes ? s.groups.flat() : s.values)).filter((v) => v !== null && v <= 0).length;
			if (gone) said.push(`${gone} values of 0 or less cannot be shown on a logarithmic axis.`);
			all = all.filter((v) => v > 0);
			if (!all.length) throw new Error("a logarithmic axis needs values above 0");
		}
		const zero = !c.yLog && (hist || bars || c.type === "area" || c.type === "volcano" || (!boxes && lowest(all) < highest(all) * 0.4) || (boxes && lowest(all) >= 0 && lowest(all) < highest(all) * 0.4));
		const y = axis(zero ? Math.min(0, lowest(all)) : lowest(all), zero ? Math.max(0, highest(all)) : highest(all), c.yLog, c.min, c.max);
		// Error bars that reach a little below zero do not pull the whole axis down a step.
		if (!c.yLog && c.min === null && y.a < 0 && lowest(c.series.flatMap((s) => (boxes ? s.groups.flat() : s.values.filter((v) => v !== null)))) >= 0 && !low.length) {
			y.a = Math.max(y.a, lowest(all) * 1.05);
			y.ticks = y.ticks.filter((t) => t >= 0);
		}
		if (bars && c.min > 0 && !c.yLog) said.push("The axis does not start at 0, so the bars look more different than they are.");
		const xsOf = (s) => s.x || s.values.map((_, i) => i + 1);
		let xr = null;
		if (hist) {
			const { from, step, count } = c.bins;
			const t = nice(from, from + step * count, 6);
			xr = { a: from, b: from + step * count, ticks: t.ticks.filter((v) => v >= from - 1e-9 && v <= from + step * count + 1e-9), at: (v) => (v - from) / (step * count) };
		} else if (scatter) {
			let xs = c.series.flatMap(xsOf).filter((v) => v !== null);
			if (c.xLog) xs = xs.filter((v) => v > 0);
			if (!xs.length) throw new Error("no values for the x axis");
			// A volcano has its zero in the middle.
			const far = c.type === "volcano" ? highest(xs.map(Math.abs)) : 0;
			xr = axis(far ? -far : lowest(xs), far || highest(xs), c.xLog, c.xMin, c.xMax);
		}
		// Brackets for comparisons: from one group to another, in a band of their own above the plot.
		const brackets = [];
		if (c.marks.length && !flat && (bars || boxes)) {
			const spot = (t) => {
				const [cat, ser] = [].concat(t).map(String);
				const i = c.labels.findIndex((l) => l === cat);
				const j = ser === undefined ? -1 : c.series.findIndex((s) => s.name === ser);
				if (i < 0 || (ser !== undefined && j < 0)) throw new Error(`marks: there is no group “${[].concat(t).join(", ")}”`);
				return i + (j < 0 ? 0 : ((j + 0.5) / c.series.length - 0.5) * 0.7);
			};
			for (const m of c.marks) {
				const [a, b] = [spot(m.from), spot(m.to)].sort((p, q) => p - q);
				let level = 0;
				while (brackets.some((x) => x.level === level && a < x.b + 0.05 && b > x.a - 0.05)) level++;
				brackets.push({ a, b, level, text: String(m.text ?? "") });
			}
			top += (Math.max(...brackets.map((b) => b.level)) + 1) * fs * 1.75;
		}
		const tickW = Math.max(...y.ticks.map((t) => wide(fmt(t, c))));
		const nameW = flat ? Math.min(W * 0.35, Math.max(...c.labels.map(wide))) : 0;
		const left = (flat ? nameW : tickW) + fs + (c.yTitle ? fs * 1.6 : 0);
		const right = W - (flat ? tickW / 2 + 2 : xr?.ticks?.length ? Math.max(6, wide(fmt(xr.ticks.at(-1), { ...c, percent: false })) / 2 + 2) : 6);
		// Names that do not fit side by side are turned; figures and dates may skip some instead.
		const room = (right - left) / Math.max(1, cols);
		const longest = scatter || hist || flat ? 0 : Math.max(...c.labels.map(wide));
		const wordy = c.labels.some((t) => !/^[\d\s.,:/-]+$/.test(t));
		const turned = longest + fs * 0.6 > room && wordy && room > fs * 1.05;
		const slant = turned ? Math.min(longest, H * 0.42) : 0;
		const base = bottom - fs * 1.7 - (turned ? slant * 0.62 : 0) - (c.xTitle ? fs * 1.5 : 0);
		top += fs * 0.6;
		const clamp = (v) => Math.min(1.02, Math.max(-0.02, v));
		const vy = (v) => (flat ? left + y.at(v) * (right - left) : base - y.at(v) * (base - top));
		const vx = (v) => left + xr.at(v) * (right - left);
		for (const t of y.ticks) {
			const p = vy(t);
			const strong = t === 0 || (c.yLog && t === y.a);
			add("line", flat ? { x1: p, x2: p, y1: top, y2: base, stroke: "currentColor", "stroke-opacity": strong ? 0.55 : 0.14 } : { x1: left, x2: right, y1: p, y2: p, stroke: "currentColor", "stroke-opacity": strong ? 0.55 : 0.14 });
			flat ? label(p, base + fs * 1.3, fmt(t, c), { "fill-opacity": 0.75 }) : label(left - fs * 0.5, p + fs * 0.35, fmt(t, c), { "text-anchor": "end", "fill-opacity": 0.75 });
		}
		if (c.xTitle) label((left + right) / 2, bottom - fs * 0.3, c.xTitle);
		if (c.yTitle) label(fs, (top + base) / 2, cut(c.yTitle, (base - top) * 1.25), { transform: `rotate(-90 ${fs} ${(top + base) / 2})` });
		const band = (flat ? base - top : right - left) / cols;
		const mid = (i) => (flat ? top : left) + band * (i + 0.5);
		if (scatter || hist) {
			let last = -Infinity;
			for (const t of xr.ticks) {
				const text = fmt(t, { percent: false });
				if (vx(t) - wide(text) / 2 < last + fs * 0.4) continue;
				label(vx(t), base + fs * 1.3, text, { "fill-opacity": 0.75 });
				last = vx(t) + wide(text) / 2;
				if (c.type === "volcano" && t === 0) add("line", { x1: vx(t), x2: vx(t), y1: top, y2: base, stroke: "currentColor", "stroke-opacity": 0.14 });
			}
		} else if (turned) c.labels.forEach((t, i) => label(mid(i) + fs * 0.3, base + fs * 1.1, cut(t, slant), { "text-anchor": "end", transform: `rotate(-38 ${mid(i) + fs * 0.3} ${base + fs * 1.1})` }));
		else {
			const every = flat ? Math.max(1, Math.ceil((fs * 1.05) / band)) : Math.max(1, Math.ceil((longest + fs * 0.6) / band));
			if (every > 1 && wordy) said.push("Not every name on the axis fits. Make the chart larger, use type bar, or show fewer groups.");
			c.labels.forEach((t, i) => i % every === 0 && (flat ? label(left - fs * 0.5, mid(i) + fs * 0.35, cut(t, nameW), { "text-anchor": "end" }) : label(mid(i), base + fs * 1.3, t)));
		}
		// Error bars: "errors" of a series, one number or [below, above] for each value.
		const whisker = (at, v, e, size) => {
			if (!e || stack || (!e[0] && !e[1])) return;
			const [a, b] = [vy(c.yLog ? Math.max(y.a, v - e[0]) : v - e[0]), vy(v + e[1])];
			const t = Math.min(size, fs * 0.45);
			add("path", { d: flat ? `M${a} ${at}H${b}M${a} ${at - t}V${at + t}M${b} ${at - t}V${at + t}` : `M${at} ${a}V${b}M${at - t} ${a}H${at + t}M${at - t} ${b}H${at + t}`, fill: "none", stroke: "currentColor", "stroke-width": Math.max(1, fs / 11) });
		};
		// Single values over a bar or box, moved apart sideways where they lie close, the same way each time.
		const swarm = (at, values, half, color) => {
			const r = Math.max(1.4, Math.min(fs / 5, half / 3));
			const put = [];
			for (const v of [...values].sort((a, b) => a - b)) {
				if (c.yLog && v <= 0) continue;
				const p = vy(v);
				const slots = Math.max(1, Math.floor(half / (r * 2.1)));
				let k = 0;
				for (; k <= slots * 2; k++) if (!put.some((q) => Math.abs(q.p - p) < r * 1.9 && q.k === k)) break;
				put.push({ p, k });
				const side = (k > slots * 2 ? 0 : Math.ceil(k / 2) * (k % 2 ? 1 : -1)) * r * 2.1;
				add("circle", { ...(flat ? { cx: p, cy: at + side } : { cx: at + side, cy: p }), r, fill: color, "fill-opacity": 0.85, stroke: "#fff", "stroke-width": r / 3.5 });
			}
		};
		const dark = (color) => (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? mixed(color, "#101816", 0.45) : "currentColor");
		if (hist) {
			const w = ((right - left) / c.bins.count) * 0.96;
			c.series.forEach((s, j) => s.values.forEach((v, i) => v && add("rect", { x: vx(c.bins.from + i * c.bins.step) + w * 0.02, y: vy(v), width: w, height: Math.max(0.5, base - vy(v)), fill: c.colors[j % 8], "fill-opacity": c.series.length > 1 ? 0.6 : 1 })));
			said.push(`Bins of ${+c.bins.step.toPrecision(6)}.`);
		} else if (boxes) {
			const w = (band * 0.7) / c.series.length;
			const showAll = c.points ?? highest(c.series.flatMap((s) => s.groups.map((g) => g.length))) <= 30;
			c.series.forEach((s, j) => s.groups.forEach((g, i) => {
				if (c.yLog) g = g.filter((v) => v > 0);
				if (!g.length || i >= cols) return;
				const b = boxOf(g);
				const color = c.colors[(c.series.length === 1 ? 0 : j) % 8];
				const x = mid(i) - band * 0.35 + j * w + w * 0.5;
				const half = Math.min(w * 0.42, fs * 3.2);
				const line = { stroke: dark(color), "stroke-width": Math.max(1, fs / 10), fill: "none" };
				add("path", { d: `M${x} ${vy(b.low)}V${vy(b.q1)}M${x} ${vy(b.q3)}V${vy(b.high)}M${x - half / 2.2} ${vy(b.low)}H${x + half / 2.2}M${x - half / 2.2} ${vy(b.high)}H${x + half / 2.2}`, ...line });
				add("rect", { x: x - half, y: vy(b.q3), width: half * 2, height: Math.max(1, vy(b.q1) - vy(b.q3)), ...line, fill: color, "fill-opacity": 0.45 });
				add("path", { d: `M${x - half} ${vy(b.median)}H${x + half}`, ...line, "stroke-width": Math.max(1.6, fs / 5) });
				swarm(x, showAll ? b.all : b.out, half * 0.8, dark(color));
			}));
		} else if (bars) {
			const k = stack ? 1 : c.series.length;
			const w = (band * 0.7) / k;
			c.labels.forEach((_, i) => {
				let up = 0;
				let down = 0;
				c.series.forEach((s, j) => {
					const v = s.values[i];
					if (v === null || v === undefined || (c.yLog && v <= 0)) return;
					const from = c.yLog ? y.a : stack ? (v >= 0 ? up : down) : Math.max(y.a, Math.min(0, y.b));
					const to = stack ? from + v : v;
					if (v >= 0) up += v;
					else down += v;
					const p = mid(i) - band * 0.35 + (stack ? 0 : j * w);
					const [a, b] = [vy(from), vy(to)].sort((m, n) => m - n);
					const color = c.colors[(c.series.length === 1 ? 0 : j) % 8];
					add("rect", { ...(flat ? { x: a, y: p, width: Math.max(0.5, b - a), height: w * 0.94 } : { x: p, y: a, width: w * 0.94, height: Math.max(0.5, b - a) }), fill: color, ...(s.dots ? { "fill-opacity": 0.6 } : {}) });
					if (s.dots?.[i]) swarm(p + w * 0.47, s.dots[i], w * 0.36, dark(color));
					whisker(p + w * 0.47, v, s.errors?.[i], w * 0.3);
					const reach = Math.max(v + (s.errors?.[i]?.[1] || 0), ...(s.dots?.[i] || []));
					if (c.showValues) flat ? label(vy(Math.max(reach, from)) + fs * 0.4, p + w / 2 + fs * 0.3, fmt(v, c), { "text-anchor": "start" }) : label(p + w * 0.47, (stack ? a : vy(Math.max(reach, from))) - fs * 0.35, fmt(v, c));
				});
			});
		} else {
			const under = c.labels.map(() => 0);
			const names = [];
			c.series.forEach((s, j) => {
				const color = c.colors[j % 8];
				const pts = s.values.map((v, i) => {
					if (v === null || (c.yLog && v <= 0)) return null;
					const xv = scatter ? xsOf(s)[i] : i;
					if (xv === null || (c.xLog && xv <= 0)) return null;
					const val = stack ? (under[i] += v) : v;
					return [scatter ? left + clamp(xr.at(xv)) * (right - left) : mid(i), vy(val), stack ? vy(val - v) : c.yLog ? base : vy(Math.max(y.a, 0)), v, s.errors?.[i], xv, s.names?.[i]];
				}).filter(Boolean);
				if (!pts.length) return;
				if (c.type === "volcano") return volcano(pts);
				const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join("");
				if (c.type === "area") add("path", { d: `${line}${[...pts].reverse().map((p) => `L${p[0]} ${p[2]}`).join("")}Z`, fill: color, "fill-opacity": 0.55 });
				if (!scatter || c.lines) add("path", { d: line, fill: "none", stroke: color, "stroke-width": Math.max(1.5, fs / 6), "stroke-linejoin": "round" });
				for (const p of pts) whisker(p[0], p[3], p[4], fs);
				if (c.type !== "area") spots(pts, color, pts.length > 400 ? Math.max(1.3, fs / 8) : Math.max(2, fs / 4.5), pts.length > 60 && scatter ? 0.6 : 1);
				if (c.trend && scatter) {
					const f = fitLine(pts.map((p) => [c.xLog ? Math.log10(p[5]) : p[5], c.yLog ? Math.log10(p[3]) : p[3]]));
					if (f) {
						const ends = [lowest(pts.map((p) => p[5])), highest(pts.map((p) => p[5]))].map((x) => {
							const v = f.m * (c.xLog ? Math.log10(x) : x) + f.b;
							return [vx(x), vy(c.yLog ? 10 ** v : v)];
						});
						add("path", { d: `M${ends[0]}L${ends[1]}`, fill: "none", stroke: dark(color), "stroke-width": Math.max(1.2, fs / 8), "stroke-dasharray": c.series.length > 1 ? "none" : `${fs * 0.5} ${fs * 0.35}` });
						const g = (v) => String(+v.toPrecision(3)).replace("-", "−");
						const [xn, yn] = [c.xLog ? "log₁₀ x" : "x", c.yLog ? "log₁₀ y" : "y"];
						const text = `${yn} = ${g(f.m)} ${xn} ${f.b < 0 ? "−" : "+"} ${g(Math.abs(f.b))}, R² = ${f.r2.toFixed(3)}`;
						const row = names.length;
						names.push(1);
						// In the corner the line stays away from.
						f.m >= 0 ? label(left + fs * 0.6, top + fs * (1 + row * 1.3), text, { "text-anchor": "start", fill: c.series.length > 1 ? dark(color) : "currentColor" }) : label(right - fs * 0.4, top + fs * (1 + row * 1.3), text, { "text-anchor": "end", fill: c.series.length > 1 ? dark(color) : "currentColor" });
						said.push(`Straight line${c.series.length > 1 ? ` for ${s.name}` : ""}: ${text}, n = ${f.n}.`);
					}
				}
				if (s.names && c.highlight.length) nameSome(pts.filter((p) => c.highlight.includes(p[6])));
				if (c.showValues) for (const p of pts) label(p[0], p[1] - fs * 0.6, fmt(p[3], c));
			});
		}
		for (const b of brackets) {
			const at = top - fs * 0.6 - fs * 0.3 - b.level * fs * 1.75;
			const [x1, x2] = [left + band * (b.a + 0.5), left + band * (b.b + 0.5)];
			add("path", { d: `M${x1} ${at + fs * 0.4}V${at}H${x2}V${at + fs * 0.4}`, fill: "none", stroke: "currentColor", "stroke-width": Math.max(1, fs / 12) });
			label((x1 + x2) / 2, at - fs * (/^\*+$/.test(b.text) ? 0.05 : 0.3), b.text);
		}
		finish();

		// Thousands of points as one path: a page stays quick with them.
		function spots(pts, color, r, opacity) {
			if (pts.length > 400) add("path", { d: pts.map((p) => `M${p[0].toFixed(1)} ${p[1].toFixed(1)}h0`).join(""), stroke: color, "stroke-opacity": opacity, "stroke-width": r * 2, "stroke-linecap": "round", fill: "none" });
			else for (const p of pts) add("circle", { cx: p[0], cy: p[1], r, fill: color, ...(opacity < 1 ? { "fill-opacity": opacity } : {}) });
		}
		// Names beside points, only where there is room for them.
		function nameSome(some) {
			const taken = [];
			let missed = 0;
			for (const p of some) {
				const w = wide(p[6]) * 0.92;
				const g = fs * 0.45;
				const places = [[p[0] + g, p[1] - g], [p[0] - g - w, p[1] - g], [p[0] + g, p[1] + fs], [p[0] - g - w, p[1] + fs], [p[0] - w / 2, p[1] - fs * 0.8], [p[0] + g * 3, p[1] - fs * 1.6], [p[0] - g * 3 - w, p[1] - fs * 1.6]];
				const spot = places.find(([x, y2]) => x > left && x + w < W - 1 && y2 - fs * 0.8 > 0 && y2 < base && !taken.some((t) => x < t.x + t.w + 2 && x + w + 2 > t.x && y2 - fs * 0.85 < t.y && y2 > t.y - fs * 0.85) && !some.some((q) => q !== p && q[0] > x - 2 && q[0] < x + w + 2 && q[1] > y2 - fs * 0.85 && q[1] < y2 + 2));
				if (!spot) {
					missed++;
					continue;
				}
				taken.push({ x: spot[0], y: spot[1], w });
				if (Math.abs(spot[1] - p[1]) > fs * 1.2) add("line", { x1: p[0], y1: p[1], x2: spot[0] + (spot[0] > p[0] ? 0 : w), y2: spot[1] - fs * 0.2, stroke: "currentColor", "stroke-opacity": 0.4 });
				label(spot[0], spot[1], p[6], { "text-anchor": "start", "font-size": fs * 0.92 });
			}
			if (missed) said.push(`${missed} of ${some.length} names did not fit beside their points.`);
		}
		function volcano(pts) {
			const line = -Math.log10(c.cut.p);
			const dash = { stroke: "currentColor", "stroke-opacity": 0.45, "stroke-dasharray": `${fs * 0.35} ${fs * 0.3}` };
			if (line <= y.b) add("line", { x1: left, x2: right, y1: vy(line), y2: vy(line), ...dash });
			for (const x of c.cut.x ? [-c.cut.x, c.cut.x] : []) if (x >= xr.a && x <= xr.b) add("line", { x1: vx(x), x2: vx(x), y1: top, y2: base, ...dash });
			const sure = (p) => p[3] > line && Math.abs(p[5]) >= c.cut.x;
			const up = pts.filter((p) => sure(p) && p[5] > 0);
			const down = pts.filter((p) => sure(p) && p[5] < 0);
			const r = pts.length > 2000 ? Math.max(1.1, fs / 9) : Math.max(1.6, fs / 6);
			spots(pts.filter((p) => !sure(p)), c.colors[2], r, 0.55);
			spots(up, c.colors[0], r * 1.15, 0.85);
			spots(down, c.colors[1], r * 1.15, 0.85);
			const best = [...up, ...down].sort((a, b) => b[3] - a[3]).slice(0, Math.max(0, c.top));
			if (pts[0][6] !== undefined) nameSome([...new Set([...pts.filter((p) => c.highlight.includes(p[6])), ...best])]);
			said.push(`${up.length} up, ${down.length} down, at p < ${c.cut.p}${c.cut.x ? ` and a change of at least ${c.cut.x} on the x axis` : ""}.`);
		}
		function heatmap() {
			const flatCells = c.cells.flat().filter((v) => v !== null);
			if (!flatCells.length) throw new Error("no values");
			let [lo, hi] = [c.min ?? lowest(flatCells), c.max ?? highest(flatCells)];
			const two = lo < 0 && hi > 0;
			if (two && c.min === null && c.max === null) [lo, hi] = [-Math.max(-lo, hi), Math.max(-lo, hi)];
			if (lo === hi) hi = lo + 1;
			// Two directions: blue, white, red. One direction: light to dark, readable without colours as well.
			const ramp = c.ramp || (two ? ["#2f62a3", "#8fb3d6", "#f7f7f5", "#e79a86", "#b23a34"] : ["#f3f7f2", "#b9d8c9", "#6fae9f", "#2f7f79", "#12403f"]);
			const color = (v) => {
				const k = Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * (ramp.length - 1);
				const i = Math.min(ramp.length - 2, Math.floor(k));
				return mixed(ramp[i], ramp[i + 1], k - i);
			};
			const ticks = nice(lo, hi, 4).ticks.filter((t) => t >= lo - 1e-9 && t <= hi + 1e-9);
			const side = c.legend ? fs * 2 + Math.max(...ticks.map((t) => wide(fmt(t, c)))) + fs * 1.2 + (c.legendTitle ? fs * 1.4 : 0) : 4;
			const names = Math.min(W * 0.32, Math.max(...c.rows.map(wide)));
			const right = W - side;
			const n = c.cells.length;
			const tryH = (bottom - top) / n;
			const showNames = tryH * 0.9 >= fs * 0.8;
			const left = (showNames ? names + fs * 0.6 : 4) + (c.yTitle ? fs * 1.6 : 0);
			const cw = (right - left) / c.labels.length;
			const longest = Math.max(...c.labels.map(wide));
			const turned = longest + fs * 0.5 > cw;
			const slant = turned ? Math.min(longest, H * 0.3) : 0;
			const showCols = cw >= fs * 0.95 || !turned;
			const base = bottom - (showCols ? (turned ? slant * 0.95 + fs * 0.7 : fs * 1.6) : 2) - (c.xTitle ? fs * 1.5 : 0);
			const ch = (base - top) / n;
			const gap = Math.min(cw, ch) > 9 ? 1 : 0;
			c.cells.forEach((r, i) => c.labels.forEach((_, j) => {
				const v = r[j] ?? null;
				add("rect", { x: left + j * cw, y: top + i * ch, width: cw - gap + (gap ? 0 : 0.3), height: ch - gap + (gap ? 0 : 0.3), fill: v === null ? "#d9dcda" : color(v), ...(v === null ? { "fill-opacity": 0.5 } : {}) });
				if (c.showValues && v !== null && cw > wide(fmt(v, c)) && ch > fs * 1.05) label(left + (j + 0.5) * cw, top + (i + 0.5) * ch + fs * 0.33, fmt(v, c), { "font-size": fs * 0.9, fill: ((k) => (two ? Math.abs(k - 0.5) > 0.36 : k > 0.55))((v - lo) / (hi - lo)) ? "#fff" : "#1b2a27" });
			}));
			if (showNames) c.rows.forEach((t, i) => label(left - fs * 0.5, top + (i + 0.5) * ch + fs * 0.33, cut(t, names), { "text-anchor": "end" }));
			else said.push("There are too many rows to write their names. Make the chart taller or show fewer rows.");
			if (showCols) c.labels.forEach((t, j) => (turned ? label(left + (j + 0.5) * cw + fs * 0.3, base + fs * 0.5, cut(t, slant), { "text-anchor": "end", transform: `rotate(-90 ${left + (j + 0.5) * cw + fs * 0.3} ${base + fs * 0.5})` }) : label(left + (j + 0.5) * cw, base + fs * 1.2, t)));
			else said.push("There are too many columns to write their names.");
			if (c.xTitle) label((left + right) / 2, bottom - fs * 0.3, c.xTitle);
			if (c.yTitle) label(fs, (top + base) / 2, c.yTitle, { transform: `rotate(-90 ${fs} ${(top + base) / 2})` });
			if (c.cells.some((r) => c.labels.some((_, j) => (r[j] ?? null) === null))) said.push("Grey fields have no value.");
			if (!c.legend) return;
			const tall = Math.min(base - top, fs * 12);
			const x = right + fs * 1.2;
			for (let i = 0; i < 48; i++) add("rect", { x, y: top + (i * tall) / 48, width: fs * 0.9, height: tall / 48 + 0.4, fill: color(hi - ((i + 0.5) / 48) * (hi - lo)) });
			for (const t of ticks) label(x + fs * 1.3, top + (1 - (t - lo) / (hi - lo)) * tall + fs * 0.33, fmt(t, c), { "text-anchor": "start" });
			if (c.legendTitle) label(W - fs * 0.4, top + tall / 2, cut(c.legendTitle, tall * 1.3), { transform: `rotate(-90 ${W - fs * 0.4} ${top + tall / 2})` });
		}
	}
	const errors = [];
	window.__givernyCharts = {
		read,
		errors,
		notes, // how the numbers were worked out, what was left out
		drawAll() {
			errors.length = notes.length = 0;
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
