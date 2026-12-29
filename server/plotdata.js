// Charts that take their numbers from a file: data-chart='{"type":"column","data":"results.xlsx","x":"Strain","y":"OD600"}'.
// The file is read here and the numbers go into the page next to the chart (data-plot), so nobody types them again.
// Means, deviations and n are calculated here as well. What was left out or summarized is always said.
import fs from "node:fs";
import path from "node:path";
import { parseRange } from "./formulas.js";
import { csvRows, readSheets, xlsx } from "./sheets.js";

export const DATA_EXT = /\.(csv|tsv|xlsx|xlsm|xls|ods|sheet\.json)$/i;
const MAX_POINTS = 60000;
const fail = (m) => {
	throw new Error(m);
};
const list = (v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]);
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());

// ---------- files ----------
/** How charts are written that take their numbers from a file. data_info sends it along with what is in the file. */
export const PLOT_HOWTO = `Charts take their numbers straight from the file. Never type numbers over from a file and never work out means yourself:
<div class="chart" style="height:80mm" data-chart='{"type":"column","data":"data/results.xlsx","sheet":"Growth","x":"Strain","y":"OD600","by":"Day"}'></div>
It works in slides, documents, posters, figures and pages (make_slides, make_document, create_pdf, make_image, show_page). The path is relative to the HTML file. In PowerPoint most of them stay real charts.
- data (file), sheet (name), range ("A3:F40", first row = column names; only when the table is not found by itself), where ({"Day":[1,3]}) to choose rows.
- x = column for the axis, y = column with the values, by = column that splits them into series. A table with one column per series: "y":["WT","KO"]; with one column per replicate or sample: "y":["Sample 1","Sample 2","Sample 3"],"replicates":true joins them into mean and error bar (never one colour per replicate); with one column per group and no x: leave x out.
- Several rows for one place are joined: "stat":"mean" (default), median, sum, count, min, max; "error":"sd" (default with means), "sem", "ci95" or "none".
- Types: column, bar (lying; good for long names), line, area, scatter, box, histogram ("bins":20), heatmap (x = column with the row names, y = the value columns; or x, by and y from a long table; "zscore":true puts each row on its own scale; "legendTitle"), volcano (x = log2 fold change, y = plain p values, label = names, "cut":{"x":1,"p":0.05}, "top":10), pie, doughnut.
- More: "points":true shows the single values on columns; "trend":true a straight line with R² in a scatter; "xLog"/"yLog":true; label + "highlight":["TP53"] names points; order:["Control","Low"], sort:"down"; min, max, xMin, xMax; xTitle, yTitle (with units; default: column names), title, showValues, legend, stacked, colors, "format":"percent".
- "marks":[{"from":"WT","to":"KO","text":"p = 0.003"}] draws comparison brackets (["WT","Day 1"] for a series in a group). Giverny does no significance tests: write only results the user gave or that you calculated with a named test in a script, and say which test.
- Which one: few values a group (under about 5): column or box with points, not bars alone; time or dose: line; two measurements: scatter; more than about 8 groups with long names: bar.
- Say in the caption what is shown: mean ± SD, SEM or CI, and n. The tools report it for every chart, with what was left out: read that, and tell the user when values were left out.
- A table in a Word or PDF file: read_document, write it into a .csv, compare the .csv with the original, then draw from it.`;

const cache = new Map();
/** The sheets of a data file: [{ name, rows }]. A cell is a number, a text or null. */
export function readTables(file) {
	if (!DATA_EXT.test(file)) fail(`${path.basename(file)}: charts read .xlsx, .xls, .ods, .csv, .tsv and .sheet.json files. Write tables from other files into a .csv first.`);
	let st = null;
	try {
		st = fs.statSync(file);
	} catch {}
	if (!st?.isFile()) fail(`There is no data file ${path.basename(file)} at ${file}.`);
	if (st.size > 80e6) fail(`${path.basename(file)} is too large (${Math.round(st.size / 1e6)} MB).`);
	const key = `${st.mtimeMs}:${st.size}`;
	if (cache.get(file)?.key === key) return cache.get(file).sheets;
	const sheets = load(file).filter((s) => s.rows.some((r) => r.some((v) => !blank(v))));
	if (!sheets.length) fail(`${path.basename(file)} is empty.`);
	cache.delete(file);
	cache.set(file, { key, sheets });
	if (cache.size > 8) cache.delete(cache.keys().next().value);
	return sheets;
}
function load(file) {
	if (/\.sheet\.json$/i.test(file)) return readSheets(fs.readFileSync(file, "utf8"), path.dirname(file)).sheets.map((s) => ({ name: s.name, rows: s.cells.map((r) => r.map((c) => (typeof c?.v === "number" || typeof c?.v === "string" ? c.v : c?.v === true || c?.v === false ? String(c.v) : null))) }));
	if (/\.(csv|tsv)$/i.test(file)) {
		const raw = fs.readFileSync(file);
		// Excel on Windows writes umlauts in the old encoding.
		let text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString("utf16le") : raw.toString("utf8");
		if (text.includes("\ufffd")) text = new TextDecoder("windows-1252").decode(raw);
		return [{ name: path.basename(file), rows: csvRows(text).map((r) => r.map((v) => (typeof v === "string" ? v.replace(/^'(?=[='])/, "") : v))) }];
	}
	const X = xlsx();
	const wb = X.read(fs.readFileSync(file), { type: "buffer", cellDates: false, cellNF: true });
	return wb.SheetNames.map((name) => {
		const ws = wb.Sheets[name];
		if (!ws?.["!ref"]) return { name, rows: [] };
		const box = X.utils.decode_range(ws["!ref"]);
		const rows = [];
		// Cells outside the used range are kept away: the first row stays row 1, so ranges mean what Excel shows.
		for (let r = 0; r <= Math.min(box.e.r, 1048575); r++) {
			const row = [];
			for (let c = 0; c <= Math.min(box.e.c, 16383); c++) {
				const x = ws[X.utils.encode_cell({ r, c })];
				row.push(!x || x.t === "z" || x.t === "e" ? null : x.t === "n" ? (x.z && X.SSF.is_date(x.z) ? (x.w ?? String(x.v)).trim() : x.v) : String(x.w ?? x.v));
			}
			rows.push(row);
		}
		// A name written once over merged rows counts for all of them.
		for (const m of ws["!merges"] || []) if (m.e.r > m.s.r && m.s.c === m.e.c) for (let r = m.s.r + 1; r <= Math.min(m.e.r, rows.length - 1); r++) rows[r][m.s.c] = rows[m.s.r]?.[m.s.c] ?? null;
		return { name, rows };
	});
}

/** A number, also when it was typed as text: "12,5" or " 3.1 ". 1,234 could mean two things and stays text. */
export function numberIn(v) {
	if (typeof v === "number") return Number.isFinite(v) ? v : null;
	if (typeof v !== "string") return null;
	const t = v.trim().replace(/^\u2212/, "-");
	if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return Number(t);
	return /^[+-]?\d+,(\d{1,2}|\d{4,})$/.test(t) || /^[+-]?0,\d+$/.test(t) ? Number(t.replace(",", ".")) : null;
}

/** One table of a sheet: { columns: [names], rows, first, sheet }. The head is the first row that looks like one. */
export function tableOf(sheets, { sheet, range } = {}) {
	let s = sheets[0];
	if (!blank(sheet)) s = (typeof sheet === "number" ? sheets[sheet - 1] : sheets.find((x) => x.name.toLowerCase() === String(sheet).toLowerCase())) || fail(`There is no sheet “${sheet}”. There are: ${sheets.map((x) => x.name).join(", ")}.`);
	let rows = s.rows;
	let top = 0;
	let left = 0;
	if (!blank(range)) {
		const b = parseRange(String(range)) || fail(`“${range}” is no range such as A3:F40.`);
		rows = rows.slice(b.r1, b.r2 === Infinity ? undefined : b.r2 + 1).map((r) => r.slice(b.c1, b.c2 === Infinity ? undefined : b.c2 + 1));
		[top, left] = [b.r1, b.c1];
	} else {
		const full = (r) => (r || []).filter((v) => !blank(v)).length;
		const most = rows.slice(0, 200).reduce((m, r) => Math.max(m, full(r)), 0);
		// Titles and remarks above a table fill one or two cells; the head fills most of the columns with texts.
		const words = (r) => r.filter((v) => typeof v === "string" && v.trim() && numberIn(v) === null).length;
		const h = rows.findIndex((r, i) => full(r) >= Math.max(1, most * 0.6) && words(r) >= full(r) / 2 && (full(rows[i + 1]) || full(rows[i + 2])));
		top = h < 0 ? rows.findIndex((r) => full(r) >= Math.max(1, most * 0.6)) : h;
		rows = rows.slice(top);
	}
	const head = rows[0] || [];
	const wide = rows.slice(0, 5000).reduce((m, r) => Math.max(m, r.length), 0);
	const names = [];
	for (let c = 0; c < wide; c++) {
		const base = blank(head[c]) ? "" : String(head[c]).replace(/\s+/g, " ").trim();
		let name = base || `Column ${colLetter(c + left)}`;
		for (let n = 2; names.includes(name); n++) name = `${base || `Column ${colLetter(c + left)}`} (${n})`;
		names.push(name);
	}
	let body = rows.slice(1);
	// The table ends where two rows in a row are empty; what follows is another table or remarks.
	let end = body.findIndex((r, i) => r.every(blank) && (body[i + 1] || []).every(blank) && body.slice(i).some((x) => !x.every(blank)));
	const more = blank(range) && end >= 0;
	if (more) body = body.slice(0, end);
	body = body.map((r, i) => ({ at: top + 2 + i, r })).filter(({ r }) => !r.every(blank));
	const keep = names.map((_, c) => c).filter((c) => !blank(head[c]) || body.some(({ r }) => !blank(r[c])));
	return { sheet: s.name, columns: keep.map((c) => names[c]), rows: body.map(({ r }) => keep.map((c) => (blank(r[c]) ? null : typeof r[c] === "string" ? r[c].trim() : r[c]))), lines: body.map((x) => x.at), headRow: top + 1, more };
}
const colLetter = (c) => (c >= 26 ? colLetter(Math.floor(c / 26) - 1) : "") + String.fromCharCode(65 + (c % 26));

// ---------- statistics ----------
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
/** Student's t for a 95 % confidence interval. */
export const t95 = (df) => T95[df - 1] ?? 1.959964 + 2.3723 / df + 2.8225 / df ** 2 + 2.5556 / df ** 3;
export function summary(values) {
	const n = values.length;
	const mean = values.reduce((a, b) => a + b, 0) / n;
	const sd = n > 1 ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
	const sorted = [...values].sort((a, b) => a - b);
	return { n, mean, sd, sem: sd === null ? null : sd / Math.sqrt(n), ci95: sd === null ? null : (t95(n - 1) * sd) / Math.sqrt(n), median: n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2, sum: mean * n, min: sorted[0], max: sorted[n - 1] };
}
const STATS = ["mean", "median", "sum", "count", "min", "max", "none"];
const ERRORS = { sd: "SD", sem: "SEM", ci95: "95 % CI", none: "" };

// ---------- from the table to the chart ----------
const short = (v) => (typeof v === "number" ? +v.toPrecision(7) : v);
/** Fills in the numbers of a chart whose "data" names a table. Returns a chart as public/charts.js draws it, with notes. */
export function plotFrom(spec, table) {
	const type = spec.type === "donut" ? "doughnut" : spec.type || "column";
	const notes = [];
	const { columns } = table;
	const col = (name, what) => {
		const want = String(name).replace(/\s+/g, " ").trim();
		let i = columns.indexOf(want);
		if (i < 0) i = columns.findIndex((c) => c.toLowerCase() === want.toLowerCase());
		if (i < 0) fail(`${what}: the sheet “${table.sheet}” has no column “${name}”. It has: ${columns.slice(0, 40).join(", ")}${columns.length > 40 ? " …" : ""}.`);
		return i;
	};
	for (const k of ["stat", "error"]) if (spec[k] !== undefined && !(k === "stat" ? STATS.includes(spec[k]) : spec[k] === false || Object.hasOwn(ERRORS, spec[k]))) fail(`${k} is one of ${(k === "stat" ? STATS : Object.keys(ERRORS)).join(", ")}.`);
	let { rows } = table;
	for (const [name, want] of Object.entries(spec.where || {})) {
		const c = col(name, "where");
		const all = list(want).map((v) => String(v).trim().toLowerCase());
		rows = rows.filter((r) => all.includes(String(r[c] ?? "").toLowerCase()));
	}
	if (!rows.length) fail(spec.where ? "No row fits “where”." : "The table has no rows.");
	const bad = new Map();
	const value = (r, c) => {
		const n = numberIn(r[c]);
		if (n === null && !blank(r[c])) bad.set(c, [...(bad.get(c) || []), String(r[c])]);
		return n;
	};
	const name = (v) => String(v ?? "(empty)");
	const uniq = (all) => [...new Set(all)];
	const inOrder = (names) => {
		const want = list(spec.order).map(String);
		return want.length ? [...want.filter((x) => names.includes(x)), ...names.filter((x) => !want.includes(x))] : names;
	};
	const { data, sheet, range, x, y, by, where, order, sort, stat, error, replicates, label, ...rest } = spec;
	const out = { ...rest, type };
	const ys = list(y).map((n) => col(n, "y"));
	const xc = blank(x) ? -1 : col(x, "x");
	const bc = blank(by) ? -1 : col(by, "by");
	const lc = blank(label) ? -1 : col(label, "label");
	if (!ys.length && type !== "histogram" && !(type === "heatmap" && xc >= 0)) fail(`y is missing: name the column with the values. There are: ${columns.slice(0, 40).join(", ")}.`);
	const title = (k, t) => (out[k] ??= t);
	const tell = () => {
		for (const [c, v] of bad) notes.push(`${v.length} cell${v.length === 1 ? "" : "s"} in “${columns[c]}” hold${v.length === 1 ? "s" : ""} no number and ${v.length === 1 ? "was" : "were"} left out: ${uniq(v).slice(0, 5).join(", ")}${uniq(v).length > 5 ? " …" : ""}.`);
		return { ...out, notes };
	};

	if (type === "scatter" || type === "volcano") {
		if (xc < 0) fail("x is missing: name the column for the x axis.");
		const volcano = type === "volcano";
		const groups = !volcano && ys.length > 1 ? ys.map((c) => [columns[c], rows, c]) : bc >= 0 && !volcano ? inOrder(uniq(rows.map((r) => name(r[bc])))).map((g) => [g, rows.filter((r) => name(r[bc]) === g), ys[0]]) : [[columns[ys[0]], rows, ys[0]]];
		let zero = 0;
		let left = 0;
		out.series = groups.map(([n, rs, c]) => {
			const s = { name: n, x: [], values: [], ...(lc >= 0 ? { names: [] } : {}) };
			for (const r of rs) {
				const a = value(r, xc);
				let b = value(r, c);
				if (a === null || b === null) {
					left++;
					continue;
				}
				if (volcano) {
					if (b < 0 || b > 1) fail(`“${columns[c]}” holds ${b}, but a volcano plot wants p values between 0 and 1 (not their logarithm).`);
					if (b === 0) zero++;
					b = b === 0 ? null : -Math.log10(b);
				}
				s.x.push(short(a));
				s.values.push(short(b));
				if (lc >= 0) s.names.push(name(r[lc]));
			}
			if (volcano && zero) {
				const top = s.values.reduce((m, v) => Math.max(m, v ?? 0), 0);
				s.values = s.values.map((v) => v ?? top);
				notes.push(`${zero} p value${zero === 1 ? " is" : "s are"} exactly 0 and drawn at the height of the smallest other one.`);
			}
			return s;
		}).filter((s) => s.values.length);
		if (!out.series.length) fail("No row has numbers for both x and y.");
		if (out.series.reduce((a, s) => a + s.values.length, 0) > MAX_POINTS) fail(`More than ${MAX_POINTS.toLocaleString("en-US")} points: choose some with "where", or draw a histogram.`);
		notes.push(`${out.series.reduce((a, s) => a + s.values.length, 0)} points${left ? `; ${left} rows without both numbers left out` : ""}.`);
		title("xTitle", columns[xc]);
		title("yTitle", volcano ? `−log10 ${columns[ys[0]]}` : ys.length > 1 ? "" : columns[ys[0]]);
		return tell();
	}

	if (type === "histogram") {
		const cs = ys.length ? ys : xc >= 0 ? [xc] : fail("Name the column with the values as x.");
		const groups = cs.length > 1 ? cs.map((c) => [columns[c], rows, c]) : bc >= 0 ? inOrder(uniq(rows.map((r) => name(r[bc])))).map((g) => [g, rows.filter((r) => name(r[bc]) === g), cs[0]]) : [[columns[cs[0]], rows, cs[0]]];
		out.series = groups.map(([n, rs, c]) => ({ name: n, values: rs.map((r) => value(r, c)).filter((v) => v !== null).map(short) })).filter((s) => s.values.length);
		if (!out.series.length) fail("There are no numbers in this column.");
		notes.push(`n = ${out.series.map((s) => (out.series.length > 1 ? `${s.values.length} (${s.name})` : s.values.length)).join(", ")}.`);
		title("xTitle", cs.length > 1 ? "" : columns[cs[0]]);
		title("yTitle", "Count");
		return tell();
	}

	if (type === "heatmap") {
		if (xc < 0) fail(ys.length > 1 ? "x is missing: name the column with the row names." : "x and by are missing: x names the columns of the map, by its rows, y the values.");
		if (ys.length > 1 || bc < 0) {
			// A wide table: one row a gene or sample, one column a condition.
			const cs = ys.length ? ys : columns.map((_, i) => i).filter((i) => i !== xc && rows.some((r) => numberIn(r[i]) !== null));
			if (!cs.length) fail("There are no columns with numbers.");
			out.labels = cs.map((c) => columns[c]);
			out.rows = rows.map((r) => name(r[xc]));
			out.cells = rows.map((r) => cs.map((c) => short(value(r, c))));
		} else {
			out.labels = inOrder(uniq(rows.map((r) => name(r[xc]))));
			out.rows = uniq(rows.map((r) => name(r[bc])));
			const bag = new Map();
			for (const r of rows) {
				const v = value(r, ys[0]);
				const k = `${name(r[bc])}\u0000${name(r[xc])}`;
				if (v !== null) bag.set(k, [...(bag.get(k) || []), v]);
			}
			if ([...bag.values()].some((v) => v.length > 1)) notes.push("Several values for one field: their mean is shown.");
			out.cells = out.rows.map((a) => out.labels.map((b) => (bag.has(`${a}\u0000${b}`) ? short(summary(bag.get(`${a}\u0000${b}`)).mean) : null)));
			title("legendTitle", columns[ys[0]]);
			title("xTitle", columns[xc]);
			title("yTitle", columns[bc]);
		}
		if (out.rows.length * out.labels.length > 20000) fail(`${out.rows.length} rows by ${out.labels.length} columns are too many fields to read. Choose the interesting ones with "where" or a smaller table.`);
		if (spec.zscore) {
			// Every row on its own scale: which columns lie above or below the row's mean.
			out.cells = out.cells.map((r) => {
				const s = summary(r.filter((v) => v !== null).concat([]));
				return r.map((v) => (v === null || !s.sd ? null : short((v - s.mean) / s.sd)));
			});
			out.legendTitle = spec.legendTitle || "z-score";
			notes.push("Each row as z-scores (distance from the row's mean in SD).");
		}
		notes.push(`${out.rows.length} rows, ${out.labels.length} columns.`);
		return tell();
	}

	// Everything else shows groups of values: along the axis by x, in several series by "by" or several y columns.
	const box = type === "box";
	const pool = !!replicates && ys.length > 1;
	const loose = xc < 0 && ys.length > 1 && !pool; // a table with one column a group
	const cats = loose ? inOrder(ys.map((c) => columns[c])) : xc < 0 ? [ys.length ? columns[ys[0]] : ""] : inOrder(uniq(rows.filter((r) => !blank(r[xc])).map((r) => name(r[xc]))));
	const numeric = !loose && xc >= 0 && !list(order).length && cats.every((c) => numberIn(c) !== null);
	if (numeric) cats.sort((a, b) => numberIn(a) - numberIn(b));
	const names = bc >= 0 ? inOrder(uniq(rows.filter((r) => !blank(r[bc])).map((r) => name(r[bc])))) : null;
	if (names && ys.length > 1 && !pool && !loose) fail('Use either "by" or several columns as y, not both.');
	if (names && names.length > 24) fail(`“${columns[bc]}” holds ${names.length} different entries; as series that is unreadable. Choose some with "where".`);
	const empty = xc >= 0 ? rows.filter((r) => blank(r[xc]) && ys.some((c) => !blank(r[c]))).length : 0;
	if (empty) notes.push(`${empty} row${empty === 1 ? " has" : "s have"} no entry in “${columns[xc]}” and ${empty === 1 ? "was" : "were"} left out. If a name counts for the rows under it, it has to stand in each of them.`);
	const index = new Map(cats.map((c, i) => [c, i]));
	const make = (label2, from) => {
		const bags = cats.map(() => []);
		from((cat, v) => v !== null && index.has(cat) && bags[index.get(cat)].push(v));
		return { name: label2, bags };
	};
	let sets;
	const each = (rs, cs) => (put) => rs.forEach((r) => cs.forEach((c) => put(loose ? columns[c] : xc < 0 ? cats[0] : blank(r[xc]) ? null : name(r[xc]), value(r, c))));
	if (names) sets = names.map((g) => make(g, each(rows.filter((r) => name(r[bc]) === g), loose || pool ? ys : [ys[0]])));
	else if (loose || pool || ys.length === 1) sets = [make(ys.length === 1 ? columns[ys[0]] : "", each(rows, ys))];
	else sets = ys.map((c) => make(columns[c], each(rows, [c])));
	sets = sets.filter((s) => s.bags.some((b) => b.length));
	if (!sets.length) fail("There are no numbers to draw.");
	const sizes = sets.flatMap((s) => s.bags.map((b) => b.length)).filter(Boolean);
	const [few, many] = [Math.min(...sizes), Math.max(...sizes)];
	const n = few === many ? `n = ${few}` : `n = ${few} to ${many}`;
	// Lying bars have their values along the bottom.
	title(type === "bar" ? "yTitle" : "xTitle", loose || xc < 0 ? "" : columns[xc]);
	title(type === "bar" ? "xTitle" : "yTitle", ys.length === 1 ? columns[ys[0]] : "");
	if (box) {
		out.labels = cats;
		out.series = sets.map((s) => ({ name: s.name, groups: s.bags.map((b) => b.map(short)) }));
		notes.push(`Boxes: median and quartiles, whiskers to the last value within 1.5 box heights; ${n} a box.`);
		if (few < 5) notes.push(`Some boxes hold only ${few} value${few === 1 ? "" : "s"}: quartiles say little there. A column chart with "points": true shows such data better.`);
		return tell();
	}
	const how = stat || (many > 1 ? "mean" : "none");
	if (how === "none" && many > 1) fail(`Several rows share the same place on the axis (${n}). Say how to join them: "stat": "mean", "median" or "sum".`);
	const round = type === "pie" || type === "doughnut";
	const err = how === "mean" && !round && !out.stacked && many > 1 ? (error === undefined ? "sd" : error || "none") : "none";
	if (!["none", undefined, false].includes(error) && err === "none" && many === 1) notes.push("There is one value for each place, so there are no error bars.");
	const pick = (b) => (!b.length ? null : how === "none" ? b[0] : how === "count" ? b.length : summary(b)[how]);
	let places = cats.map((_, i) => i);
	if (sort && !numeric) places.sort((a, b) => (sort === "up" ? 1 : -1) * ((pick(sets[0].bags[a]) ?? -Infinity) - (pick(sets[0].bags[b]) ?? -Infinity)));
	if (round && sets.length > 1) fail("A pie shows one series only.");
	out.labels = places.map((i) => cats[i]);
	out.series = sets.map((s) => ({
		name: s.name,
		values: places.map((i) => short(pick(s.bags[i]))),
		...(err !== "none" ? { errors: places.map((i) => short(s.bags[i].length > 1 ? summary(s.bags[i])[err] : 0)) } : {}),
		...(out.points && many > 1 ? { dots: places.map((i) => s.bags[i].map(short)) } : {}),
	}));
	if (numeric && (type === "line" || type === "area")) {
		// Time points that are not evenly spaced must not look as if they were.
		const at = cats.map(numberIn);
		const step = at[1] - at[0];
		if (at.length > 2 && at.some((v, i) => i > 1 && Math.abs(v - at[i - 1] - step) > 1e-6 * Math.abs(step)) && type === "line") {
			out.type = "scatter";
			out.lines = true;
			out.series = out.series.map((s) => ({ ...s, x: at }));
			delete out.labels;
		}
	}
	if (how !== "none") notes.push(`${{ mean: "Mean", median: "Median", sum: "Sum", count: "Count", min: "Smallest value", max: "Largest value" }[how]}${err !== "none" ? ` ± ${ERRORS[err]}` : ""}, ${n}.`);
	if (how === "none") notes.push("One value for each place.");
	if (err !== "none" && few === 1) notes.push("Places with one single value have no error bar.");
	return tell();
}

/** Looks a chart's file up and fills the chart in. root: files outside of it are not read. */
export function resolvePlot(spec, dir, root = null) {
	const rel = String(spec.data);
	const file = path.resolve(dir, rel);
	if (root) {
		const real = (p) => {
			try {
				return fs.realpathSync(p);
			} catch {
				return path.resolve(p);
			}
		};
		const r = path.relative(real(root), real(file));
		if (r.startsWith("..") || path.isAbsolute(r) || r.split(path.sep).some((x) => x.startsWith("."))) fail(`${rel} is not in the project folder. Copy the file into it first.`);
	}
	const table = tableOf(readTables(file), spec);
	const made = plotFrom(spec, table);
	return { ...made, notes: [`${path.basename(file)}${table.sheet !== path.basename(file) ? `, ${table.sheet}` : ""}: ${made.notes.join(" ")}`] };
}

const decode = (t) => t.replace(/&(quot|apos|lt|gt|#39|#34|#x27|#x22|amp);/gi, (_, k) => ({ quot: '"', apos: "'", lt: "<", gt: ">", "#39": "'", "#34": '"', "#x27": "'", "#x22": '"', amp: "&" })[k.toLowerCase()]);
const encode = (t) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** HTML given as text is kept beside its output: data files are found from the project or from there, and named so that both work. */
export function pinData(html, base, outDir) {
	if (path.resolve(base) === path.resolve(outDir) || !/data-chart/i.test(html)) return html;
	return html.replace(/\bdata-chart\s*=\s*(?:'([^']*)'|"([^"]*)")/gi, (all, a, b) => {
		let spec;
		try {
			spec = JSON.parse(decode(a ?? b));
		} catch {
			return all;
		}
		if (typeof spec?.data !== "string" || path.isAbsolute(spec.data)) return all;
		const file = [base, outDir].map((d) => path.resolve(d, spec.data)).find((f) => fs.existsSync(f));
		return file ? `data-chart="${encode(JSON.stringify({ ...spec, data: file }))}"` : all;
	});
}
/** A page whose charts name a data file gets the numbers put next to them. The chart itself stays as it was written. */
export function withPlots(html, dir, root = null) {
	if (!dir || !/data-chart/i.test(html)) return html;
	return html.replace(/\bdata-chart\s*=\s*(?:'([^']*)'|"([^"]*)")/gi, (all, a, b) => {
		let spec;
		try {
			spec = JSON.parse(decode(a ?? b));
		} catch {
			return all; // charts.js says what is wrong with it
		}
		if (typeof spec?.data !== "string") return all;
		let made;
		try {
			made = resolvePlot(spec, dir, root);
		} catch (e) {
			made = { error: e.message };
		}
		return `${all} data-plot="${encode(JSON.stringify(made))}"`;
	});
}

// ---------- what is in a file ----------
/** data_info: sheets, columns and what fits them, as text for the agent. */
export function describeData(file, { sheet, range, as } = {}) {
	const sheets = readTables(file);
	const some = blank(sheet) ? sheets : [tableOf(sheets, { sheet }) && sheets.find((s) => s.name === tableOf(sheets, { sheet }).sheet)];
	const out = [`${path.basename(file)}: ${sheets.length} sheet${sheets.length === 1 ? "" : "s"}.${as ? ` In charts write "data":${JSON.stringify(as)}.` : ""}`];
	for (const s of some.slice(0, 12)) {
		const t = tableOf([s], { range });
		const cols = t.columns.map((name, c) => about(name, t.rows.map((r) => r[c])));
		out.push(`\n## ${s.name}: ${t.rows.length} rows, ${t.columns.length} columns; the column names are in row ${t.headRow}${t.more ? '. Below an empty stretch there is more: give "range" to read it' : ""}`);
		out.push(...cols.slice(0, 80).map((c) => `- ${JSON.stringify(c.name)}: ${c.text}`));
		if (cols.length > 80) out.push(`- … and ${cols.length - 80} more columns`);
		out.push("First rows:", ...t.rows.slice(0, 4).map((r) => `  ${r.slice(0, 14).map((v) => (v === null ? "" : typeof v === "number" ? +v.toPrecision(6) : v.slice(0, 40))).join(" | ")}${r.length > 14 ? " | …" : ""}`));
		const fits = ideas(cols, t.rows.length);
		if (fits.length) out.push("Could be drawn as:", ...fits.map((f) => `  ${f}`));
	}
	if (some.length > 12) out.push(`\n… and ${some.length - 12} more sheets: ${some.slice(12).map((s) => s.name).join(", ")}`);
	return `${out.join("\n").slice(0, 24000)}\n\n${PLOT_HOWTO}`;
}
function about(name, values) {
	const filled = values.filter((v) => v !== null);
	const nums = filled.map(numberIn).filter((v) => v !== null);
	const gap = values.length - filled.length;
	const kinds = [...new Set(filled.map(String))];
	const missing = gap ? `, ${gap} empty` : "";
	const seen = () => {
		const count = new Map();
		for (const v of filled) count.set(String(v), (count.get(String(v)) || 0) + 1);
		return [...count].slice(0, 8).map(([k, n]) => `${k.slice(0, 40)} (${n})`).join(", ") + (count.size > 8 ? ` … ${count.size} in all` : "");
	};
	if (nums.length && nums.length >= filled.length * 0.6) {
		const s = summary(nums);
		const f = (v) => String(+v.toPrecision(4));
		const odd = filled.filter((v) => numberIn(v) === null);
		const typed = filled.filter((v) => typeof v === "string" && numberIn(v) !== null).length;
		return { name, number: true, kinds: kinds.length, min: s.min, max: s.max, text: `numbers ${f(s.min)} to ${f(s.max)}, mean ${f(s.mean)}${kinds.length <= 12 && kinds.length < nums.length ? `, only ${kinds.length} different` : ""}${missing}${odd.length ? `, ${odd.length} no number: ${[...new Set(odd)].slice(0, 4).join(", ")}` : ""}${typed ? `, ${typed} stored as text (read as numbers)` : ""}` };
	}
	return { name, number: false, kinds: kinds.length, text: filled.length ? `text, ${seen()}${missing}` : "empty" };
}
function ideas(cols, n) {
	const q = (o) => JSON.stringify(o);
	const p = cols.find((c) => c.number && /^(adj\W?)?p(\W?(val|adj)\w*)?\b|padj|fdr|q\W?val/i.test(c.name) && c.min >= 0 && c.max <= 1);
	const count = (c) => /^(rep(licate)?s?|sample|no|nr|id|index|well|#)\b/i.test(c.name);
	const groups = cols.filter((c) => c.kinds > 1 && c.kinds <= 12 && c.kinds < n && !c.number && !count(c));
	const nums = cols.filter((c) => c.number && c !== p && c.kinds > 1 && !count(c));
	const fold = nums.find((c) => /log2|logfc|fold/i.test(c.name));
	const names = cols.find((c) => !c.number && c.kinds > n * 0.8);
	const by = (g) => (g ? { by: g.name } : {});
	if (p && fold) return [q({ type: "volcano", x: fold.name, y: p.name, ...(names ? { label: names.name } : {}) })];
	const out = [];
	// A column whose numbers come back again and again is a time, dose or year.
	const step = nums.length > 1 ? nums.find((c) => c.kinds > 2 && c.kinds <= n / 2) : null;
	const val = nums.find((c) => c !== step);
	if (step && val) out.push(q({ type: "line", x: step.name, y: val.name, ...by(groups[0]) }));
	else if (groups[0] && val) {
		const each = n / groups[0].kinds / (groups[1]?.kinds || 1);
		if (each >= 5) out.push(q({ type: "box", x: groups[0].name, y: val.name, ...by(groups[1]) }));
		out.push(q({ type: "column", x: groups[0].name, y: val.name, ...by(groups[1]), points: true }));
	}
	if (names && nums.length >= 3) out.push(q({ type: "heatmap", x: names.name, y: nums.slice(0, 30).map((c) => c.name) }), q({ type: "column", x: names.name, y: nums.slice(0, 3).map((c) => c.name) }));
	else if (names && val && !step) out.push(q({ type: "bar", x: names.name, y: val.name, sort: "down" }));
	if (step && val && !groups.length) out.push(q({ type: "scatter", x: step.name, y: val.name, trend: true }));
	if (nums.length === 2 && !step) out.push(q({ type: "scatter", x: nums[0].name, y: nums[1].name, ...by(groups[0]), trend: true }));
	if (nums.length >= 2 && nums.length === cols.length && !step) out.push(q({ type: "box", y: nums.map((c) => c.name).slice(0, 12) }));
	if (val && n >= 30 && !step) out.push(q({ type: "histogram", x: val.name, ...by(groups[0]) }));
	return out.slice(0, 4);
}
