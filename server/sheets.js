// Spreadsheets for the agent's make_sheet tool and the canvas. The source is a small JSON file (name.sheet.json) with
// rows, formulas, styles and charts. From it come the .xlsx, written part by part with nothing but a zip library, and a
// page that shows the calculated sheets. Formulas and charts stay live in Excel.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Calculator, CellError, SPILLING, UNKNOWN, cellName, colName, dateSerial, fileFormula, functionsIn, matcher, parseRange } from "./formulas.js";

const require = createRequire(import.meta.url);
let sheetJs = null;
/** SheetJS: reads Excel files (plotdata.js) and knows the number formats. */
export function xlsx() {
	if (!sheetJs) {
		const mod = { exports: {} };
		new Function("module", "exports", "require", fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "vendor", "xlsx.full.min.js"), "utf8"))(mod, mod.exports, () => ({}));
		sheetJs = mod.exports;
	}
	return sheetJs;
}
/** 1234.5 with "#,##0.00" is 1,234.50. */
function formatNumber(value, format) {
	const ssf = xlsx().SSF;
	// Excel rounds what it shows at 15 digits: 1898.645 becomes 1898.65 although the stored number is a hair smaller.
	if (format !== "General" && !Number.isInteger(value)) value = +value.toPrecision(15) * (1 + 5e-16);
	return ssf.format(format, value);
}

export const SHEET_HOWTO = `A spreadsheet is one JSON file, name.sheet.json:
{"sheets":[{"name":"Budget","rows":[["Item","Cost","Share"],["Seeds",120,"=B2/B$4"],["Tools",80,"=B3/B$4"],["Total","=SUM(B2:B3)",null]],
 "styles":[{"range":"A1:C1","bold":true,"fill":"#1f5f5b","color":"#ffffff"},{"range":"B2:B4","format":"#,##0.00"},{"range":"C2:C3","format":"0%"},{"range":"A4:C4","bold":true,"border":"top"}],
 "freeze":"A2","charts":[{"type":"column","title":"Cost by item","labels":"A2:A3","series":[{"name":"B1","values":"B2:B3"}],"at":"E2"}]}]}
- rows starts at A1; null is an empty cell. "=…" is a formula with English function names and commas. "2026-03-01" is a date. Put ' in front of text that looks like a formula or date.
- Calculate with formulas, never by hand, and keep assumptions (rates, prices) in cells of their own that formulas point to. Other sheets: =Inputs!B2 or ='My data'!B2.
- csv: "data.csv" fills a sheet from a file, starting at csvAt (default A1, or below rows); use it for long data instead of typing it.
- styles, later ones win: range, bold, italic, underline, size, font, color, fill, align, valign, wrap, indent, format (an Excel number format), border ("all", "outline", "top", "bottom"), borderColor.
- More for a sheet: widths {"A":28,"B:D":12} (fitted by themselves otherwise), heights {"1":30}, merge ["A1:C1"], filter "A1:C20", highlight [{"range":"B2:B9","if":">100","fill":"#fde2cf"} or {"range":"B2:B9","scale":["#ffffff","#2f7f79"]}], choices [{"range":"D2:D50","values":["open","done"]}], landscape true, gridlines false.
- Charts: column, bar, line, area, pie, doughnut, scatter (labels are the x values). More keys: stacked, xTitle, yTitle, showValues, legend, colors, width, height. Place them beside or below the data, never over it.
- names {"Rate":"Inputs!$B$2"} next to sheets gives cells a name for formulas.`;

const FORMATS = { percent: "0%", integer: "#,##0", number: "#,##0.00", decimal: "#,##0.00", date: "yyyy-mm-dd", datetime: "yyyy-mm-dd hh:mm", text: "@", dollar: "$#,##0.00", euro: '#,##0.00 "€"' };
const CHARTS = ["column", "bar", "line", "area", "pie", "doughnut", "scatter"];
const PALETTE = ["#2f7f79", "#e08e45", "#5470b8", "#c0566b", "#8aa83b", "#7c5ba6", "#3f9fc4", "#a37b4c"];
const MAX_ROWS = 100000;
const bad = (m) => {
	throw new Error(m);
};
const hex = (c, what) => {
	const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(c).trim());
	return m ? (m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1]).toUpperCase() : bad(`${what}: “${c}” is no colour. Write it as #1f5f5b.`);
};
const range = (t, what) => parseRange(t) || bad(`${what}: “${t}” is no range such as A1:C5.`);
const list = (v, what) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : bad(`${what} must be a list.`));

/** CSV text as rows. Numbers become numbers; ids with leading zeros stay text. */
export function csvRows(text) {
	text = text.replace(/^\uFEFF/, "");
	const line = text.slice(0, text.search(/\r?\n|$/));
	const sep = [",", ";", "\t"].map((s) => [line.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1];
	const rows = [];
	let row = [];
	const re = new RegExp(`(?:"((?:[^"]|"")*)"|([^${sep}\\r\\n]*))(${sep}|\\r?\\n|$)`, "g");
	for (let m; (m = re.exec(text)); ) {
		const v = m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2];
		const n = v.trim();
		const plain = sep === ";" && /^-?\d+,\d+$/.test(n) ? n.replace(",", ".") : n; // 12,5 in files with semicolons
		row.push(m[1] === undefined && n === "" ? null : m[1] === undefined && /^-?(0|[1-9]\d{0,14})(\.\d+)?([eE][+-]?\d+)?$/.test(plain) ? Number(plain) : /^[=']/.test(v) ? `'${v}` : v);
		if (m[3] !== sep) {
			if (row.length > 1 || row[0] !== null) rows.push(row);
			row = [];
			if (m[3] === "" || re.lastIndex >= text.length) break;
		}
		if (rows.length > MAX_ROWS) bad(`More than ${MAX_ROWS.toLocaleString("en-US")} rows.`);
	}
	return rows;
}

/** The source text as a workbook with every value calculated, plus notes on what looks wrong. */
export function readSheets(text, dir, load = null) {
	let src;
	try {
		src = JSON.parse(text);
	} catch (e) {
		bad(`The spreadsheet source is not valid JSON: ${e.message}`);
	}
	if (Array.isArray(src)) src = { sheets: src };
	if (!src.sheets && src.rows) src = { sheets: [src] };
	const notes = [];
	const taken = new Set();
	const sheets = list(src.sheets, "sheets").map((s, i) => {
		const name = String(s.name || `Sheet${i + 1}`);
		if (name.length > 31 || /[[\]:*?/\\]|^'|'$/.test(name)) bad(`Sheet name “${name}”: at most 31 characters, without [ ] : * ? / \\.`);
		if (taken.has(name.toLowerCase())) bad(`Two sheets are called “${name}”.`);
		taken.add(name.toLowerCase());
		const at = `Sheet “${name}”`;
		const rows = list(s.rows, `${at}: rows`).map((r, j) => (Array.isArray(r) ? [...r] : bad(`${at}: row ${j + 1} must be a list of cells.`)));
		if (s.csv) {
			const file = path.resolve(dir, String(s.csv));
			const rel = path.relative(dir, file);
			if (rel.startsWith("..") || path.isAbsolute(rel)) bad(`${at}: the CSV file must be in the same folder as the spreadsheet source, or below it.`);
			const csv = load ? load(rel.split(path.sep).join("/")) : fs.existsSync(file) ? fs.readFileSync(file) : null;
			if (!csv) bad(`${at}: no file ${s.csv}.`);
			const start = s.csvAt ? range(s.csvAt, `${at}: csvAt`) : { r1: rows.length, c1: 0 };
			csvRows(csv.toString("utf8")).forEach((r, j) => r.forEach((v, c) => ((rows[start.r1 + j] ||= [])[start.c1 + c] = v)));
		}
		if (rows.length > MAX_ROWS) bad(`${at} has more than ${MAX_ROWS} rows.`);
		for (let r = 0; r < rows.length; r++) {
			rows[r] ||= [];
			for (let c = 0; c < rows[r].length; c++) {
				const v = rows[r][c];
				if (v === undefined || v === "") rows[r][c] = null;
				else if (v !== null && !["string", "number", "boolean"].includes(typeof v)) bad(`${at}, ${cellName(r, c)}: a cell holds a number, a text, true, false or null.`);
			}
		}
		return { ...s, name, rows, at };
	});
	if (!sheets.length) bad('Nothing to make: the source needs "sheets" with at least one sheet.');
	// Dates are numbers with a date format; the source keeps them readable.
	const dates = sheets.map(() => new Map());
	const typed = sheets.map((s, i) => ({
		name: s.name,
		rows: s.rows.map((row, r) =>
			row.map((v, c) => {
				if (typeof v !== "string") return v;
				if (v[0] === "'") return v.slice(1) === "" ? null : { text: v.slice(1) };
				const d = v[0] === "=" ? null : dateSerial(v);
				if (d !== null) dates[i].set(`${r},${c}`, d % 1 ? "yyyy-mm-dd hh:mm" : "yyyy-mm-dd");
				return d ?? v;
			}),
		),
	}));
	// The calculator sees plain values; text that only looks like a formula is marked with a leading zero-width space there.
	const calc = new Calculator(typed.map((s) => ({ name: s.name, rows: s.rows.map((r) => r.map((v) => (v && typeof v === "object" ? (v.text[0] === "=" ? `\u200b${v.text}` : v.text) : v))) })), { names: src.names || {}, format: formatNumber });
	const problems = new Map();
	const say = (what, where) => problems.set(what, [...(problems.get(what) || []), where]);
	const book = sheets.map((s, i) => {
		const { at, rows } = s;
		const styles = list(s.styles, `${at}: styles`).map((st) => {
			const o = { box: range(st.range, `${at}: styles`) };
			for (const k of ["bold", "italic", "underline", "wrap"]) if (st[k] !== undefined) o[k] = !!st[k];
			for (const k of ["color", "fill", "borderColor"]) if (st[k]) o[k] = hex(st[k], `${at}: ${k} of ${st.range}`);
			if (st.size) o.size = Number(st.size) || bad(`${at}: size of ${st.range} must be a number.`);
			if (st.font) o.font = String(st.font);
			if (st.align) o.align = ["left", "center", "right"].includes(st.align) ? st.align : bad(`${at}: align is left, center or right.`);
			if (st.valign) o.valign = { top: "top", middle: "center", center: "center", bottom: "bottom" }[st.valign] || bad(`${at}: valign is top, middle or bottom.`);
			if (st.indent) o.indent = Math.max(0, Math.min(15, Math.round(Number(st.indent) || 0)));
			if (st.format) o.format = FORMATS[st.format] || String(st.format);
			if (st.border) o.border = ["all", "outline", "top", "bottom"].includes(st.border) ? st.border : bad(`${at}: border is all, outline, top or bottom.`);
			return o;
		});
		const charts = list(s.charts, `${at}: charts`).map((c, n) => {
			const what = `${at}, chart ${n + 1}`;
			if (!CHARTS.includes(c.type || "column")) bad(`${what}: type is one of ${CHARTS.join(", ")}.`);
			const ref = (t, k) => {
				const m = /^(?:'((?:[^']|'')+)'|([^!']+))!(.+)$/.exec(String(t));
				const si = m ? sheets.findIndex((x) => x.name.toLowerCase() === (m[1]?.replace(/''/g, "'") ?? m[2]).toLowerCase()) : i;
				if (si < 0) bad(`${what}: there is no sheet “${m[1] || m[2]}”.`);
				const box = range(m ? m[3] : t, `${what}, ${k}`);
				if (box.r2 === Infinity || box.c2 === Infinity) bad(`${what}, ${k}: name the exact cells, such as B2:B13.`);
				return { si, ...box };
			};
			const series = list(c.series, `${what}: series`).map((x) => ({ name: parseRange(x.name || "") || /![$A-Z0-9]+$/i.test(x.name || "") ? { ref: ref(x.name, "name") } : { text: String(x.name || "") }, values: ref(x.values, "values") }));
			if (!series.length) bad(`${what} has no series.`);
			const pos = c.at ? range(c.at, `${what}: at`) : { r1: 1, c1: Math.max(0, ...rows.map((r) => r.length)) + 1 };
			return { type: c.type || "column", title: String(c.title || ""), labels: c.labels ? ref(c.labels, "labels") : null, series, stacked: !!c.stacked, xTitle: String(c.xTitle || ""), yTitle: String(c.yTitle || ""), showValues: !!c.showValues, legend: c.legend ?? (series.length > 1 || c.type === "pie" || c.type === "doughnut"), colors: PALETTE.map((p, j) => `#${hex(c.colors?.[j] || p, what)}`), r: pos.r1, c: pos.c1, width: Math.min(2000, Math.max(160, Number(c.width) || 480)), height: Math.min(1500, Math.max(120, Number(c.height) || 288)) };
		});
		const highlight = list(s.highlight, `${at}: highlight`).map((x) => ({ box: range(x.range, `${at}: highlight`), ...(x.scale ? { scale: list(x.scale, "scale").slice(0, 3).map((c) => hex(c, `${at}: scale`)) } : { if: String(x.if ?? bad(`${at}: a highlight needs “if” or “scale”.`)), fill: x.fill ? hex(x.fill, at) : "", color: x.color ? hex(x.color, at) : "", bold: !!x.bold }) }));
		const merge = list(s.merge, `${at}: merge`).map((m) => range(m, `${at}: merge`));
		const finite = [...styles.map((x) => x.box), ...merge].map((b) => [b.r2, b.c2]);
		const height = Math.max(rows.length, ...finite.map(([r]) => (r < 5000 ? r + 1 : 0)));
		const wide = Math.min(16384, Math.max(1, rows.reduce((m, r) => Math.max(m, r.length), 0), ...finite.map(([, c]) => (c < 400 ? c + 1 : 0))));
		const boxAt = (b, r, c) => r >= b.r1 && r <= b.r2 && c >= b.c1 && c <= b.c2;
		const cells = Array.from({ length: height }, (_, r) =>
			Array.from({ length: wide }, (_, c) => {
				const raw = typed[i].rows[r]?.[c] ?? null;
				const st = {};
				for (const x of styles)
					if (boxAt(x.box, r, c)) {
						const { box, border, borderColor, ...rest } = x;
						Object.assign(st, rest);
						if (border) {
							const line = borderColor || "8A9692";
							st.lines = { ...st.lines };
							if (border === "all") Object.assign(st.lines, { left: line, right: line, top: line, bottom: line });
							if ((border === "outline" || border === "top") && r === box.r1) st.lines.top = line;
							if ((border === "outline" || border === "bottom") && r === Math.min(box.r2, height - 1)) st.lines.bottom = line;
							if (border === "outline" && c === box.c1) st.lines.left = line;
							if (border === "outline" && c === Math.min(box.c2, wide - 1)) st.lines.right = line;
						}
					}
				if (!st.format && dates[i].has(`${r},${c}`)) st.format = dates[i].get(`${r},${c}`);
				if (raw === null) return Object.keys(st).length ? { v: null, st } : null;
				if (typeof raw === "object") return { v: raw.text, st, text: true };
				if (typeof raw === "string" && raw[0] === "=") {
					const v = calc.value(i, r, c);
					const where = `${sheets.length > 1 ? `${s.name}!` : ""}${cellName(r, c)}`;
					if (v instanceof CellError) say(calc.broken.has(raw) ? `${raw} cannot be read: ${calc.broken.get(raw)}` : v.code === "#CIRCULAR!" ? "Formulas that refer to themselves" : `Formulas that give ${v.code}`, where);
					for (const f of functionsIn(raw)) if (SPILLING.has(f)) say(`${f} fills several cells in newer Excel versions only and may show just one value here; use plain formulas instead`, where);
					return { f: raw, v: v instanceof CellError ? v : typeof v === "string" ? v.replace(/^\u200b/, "") : v, st };
				}
				if (typeof raw === "string" && /^-?\d[\d.,]*%?$/.test(raw.trim()) && st.format !== "@") say("Numbers written as text, which formulas ignore (write them without quotes)", cellName(r, c));
				return { v: raw, st };
			}),
		);
		for (const [n, c] of charts.entries()) {
			const width = Math.ceil(c.width / 80);
			const tall = Math.ceil(c.height / 20);
			if (cells.slice(c.r, c.r + tall).some((row) => row.slice(c.c, c.c + width).some((x) => x && x.v !== null))) notes.push(`${at}: chart ${n + 1} may cover cells with content. Move it with "at".`);
			if (c.series.every((x) => !valuesOf(x.values).some((v) => typeof v === "number"))) notes.push(`${at}: chart ${n + 1} has no numbers in its values.`);
		}
		const show = (cell) => shown(cell);
		const inMerge = new Set(merge.flatMap((m) => (m.c2 > m.c1 ? [`${m.r1},${m.c1}`] : [])));
		const widths = Array.from({ length: Math.max(wide, ...charts.map((c) => c.c + 1)) }, (_, c) => {
			let w = 0;
			for (let r = 0; r < Math.min(height, 3000); r++) {
				const x = cells[r][c];
				if (!x || x.v === null || inMerge.has(`${r},${c}`)) continue;
				w = Math.max(w, Math.min(x.st.wrap ? 30 : 60, ...show(x).split("\n").map((t) => t.length)) * ((x.st.size || 11) / 11) * (x.st.bold ? 1.08 : 1));
			}
			return Math.max(w ? 6 : 9, Math.round(w * 10) / 10 + 2);
		});
		const set = Array.isArray(s.widths) ? Object.fromEntries(s.widths.map((w, c) => [colName(c), w])) : s.widths || {};
		for (const [k, w] of Object.entries(set)) {
			const b = range(k.includes(":") ? k : `${k}:${k}`, `${at}: widths`);
			for (let c = b.c1; c <= Math.min(b.c2, widths.length - 1); c++) if (Number(w) > 0) widths[c] = Math.min(255, Number(w));
		}
		const freeze = s.freeze ? range(s.freeze, `${at}: freeze`) : null;
		return { name: s.name, cells, widths, heights: Object.fromEntries(Object.entries(s.heights || {}).map(([r, h]) => [Number(r) - 1, Number(h)]).filter(([r, h]) => r >= 0 && h > 0)), merge, charts, highlight, freeze: freeze && (freeze.r1 || freeze.c1) ? freeze : null, filter: s.filter ? range(s.filter, `${at}: filter`) : null, choices: list(s.choices, `${at}: choices`).map((x) => ({ box: range(x.range, `${at}: choices`), values: list(x.values, "values").map(String) })), landscape: !!s.landscape, gridlines: s.gridlines !== false, rows: s.rows };
		function valuesOf(b) {
			const out = [];
			for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) out.push(calc.sheets[b.si].rows[r]?.[c] === undefined ? null : calc.value(b.si, r, c));
			return out;
		}
	});
	for (const [what, where] of problems) notes.push(`${what}: ${where.slice(0, 8).join(", ")}${where.length > 8 ? ` and ${where.length - 8} more` : ""}.`);
	if (calc.unknown.size) notes.push(`Not calculated in the preview, only in Excel: ${[...calc.unknown].join(", ")}. If one of these is misspelled, Excel shows #NAME?.`);
	const at = (b) => {
		const out = [];
		for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) out.push(book[b.si].cells[r]?.[c] || null);
		return out;
	};
	return { title: String(src.title || ""), font: String(src.font || "Calibri"), size: Number(src.size) || 11, names: src.names || {}, sheets: book, at, notes };
}
/** What a cell shows. */
function shown(cell) {
	if (!cell || cell.v === null || cell.v === undefined) return "";
	const { v } = cell;
	if (v === UNKNOWN) return "ƒ";
	if (v instanceof CellError) return v.code === "#CIRCULAR!" ? "0" : v.code;
	if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
	if (typeof v === "string") return v;
	try {
		return formatNumber(v, cell.st.format || "General");
	} catch {
		return String(v);
	}
}
const numberOf = (cell) => (typeof cell?.v === "number" ? cell.v : null);

// ---------- the .xlsx ----------
const esc = (t) => String(t).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const boxName = (b, abs) => {
	const n = (r, c) => (abs ? `$${colName(c)}$${r + 1}` : cellName(r, c));
	if (b.r2 === Infinity) return `${colName(b.c1)}${b.r1 + 1}:${colName(b.c2)}1048576`;
	if (b.c2 === Infinity) return `A${b.r1 + 1}:XFD${b.r2 + 1}`;
	return b.r1 === b.r2 && b.c1 === b.c2 ? n(b.r1, b.c1) : `${n(b.r1, b.c1)}:${n(b.r2, b.c2)}`;
};
const quoted = (name) => `'${name.replace(/'/g, "''")}'`;

class Styles {
	constructor(book) {
		this.base = { font: book.font, size: book.size };
		this.fonts = [];
		this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
		this.borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
		this.formats = [];
		this.xfs = [];
		this.dxfs = [];
		this.known = new Map();
		this.id({});
	}
	#put(l, xml) {
		const i = l.indexOf(xml);
		return i < 0 ? l.push(xml) - 1 : i;
	}
	id(st) {
		const key = JSON.stringify(st);
		if (this.known.has(key)) return this.known.get(key);
		const font = this.#put(this.fonts, `<font>${st.bold ? "<b/>" : ""}${st.italic ? "<i/>" : ""}${st.underline ? "<u/>" : ""}<sz val="${st.size || this.base.size}"/><color rgb="FF${st.color || "000000"}"/><name val="${esc(st.font || this.base.font)}"/><family val="2"/></font>`);
		const fill = st.fill ? this.#put(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${st.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
		const side = (n) => (st.lines?.[n] ? `<${n} style="thin"><color rgb="FF${st.lines[n]}"/></${n}>` : `<${n}/>`);
		const border = st.lines ? this.#put(this.borders, `<border>${["left", "right", "top", "bottom"].map(side).join("")}<diagonal/></border>`) : 0;
		const num = !st.format || st.format === "General" ? 0 : 164 + this.#put(this.formats, st.format);
		const align = st.align || st.valign || st.wrap || st.indent ? `<alignment${st.align || st.indent ? ` horizontal="${st.align || "left"}"` : ""}${st.valign ? ` vertical="${st.valign}"` : ""}${st.wrap ? ' wrapText="1"' : ""}${st.indent ? ` indent="${st.indent}"` : ""}/>` : "";
		const xf = `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${num ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}${align ? ` applyAlignment="1">${align}</xf>` : "/>"}`;
		const id = this.#put(this.xfs, xf);
		this.known.set(key, id);
		return id;
	}
	rule(x) {
		return this.dxfs.push(`<dxf>${x.color || x.bold ? `<font>${x.bold ? "<b/>" : ""}${x.color ? `<color rgb="FF${x.color}"/>` : ""}</font>` : ""}${x.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${x.fill}"/><bgColor rgb="FF${x.fill}"/></patternFill></fill>` : ""}</dxf>`) - 1;
	}
	xml() {
		const part = (tag, l) => `<${tag} count="${l.length}">${l.join("")}</${tag}>`;
		return `${HEAD}<styleSheet xmlns="${NS}">${this.formats.length ? part("numFmts", this.formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`)) : ""}${part("fonts", this.fonts)}${part("fills", this.fills)}${part("borders", this.borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${part("cellXfs", this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${part("dxfs", this.dxfs)}</styleSheet>`;
	}
}

function sheetXml(s, i, styles, text) {
	const rows = s.cells.map((row, r) => {
		const cells = row.map((x, c) => {
			if (!x) return "";
			const id = styles.id(x.st);
			const at = `r="${cellName(r, c)}"${id ? ` s="${id}"` : ""}`;
			const f = x.f ? `<f>${esc(fileFormula(x.f))}</f>` : "";
			if (x.v === null || x.v === UNKNOWN) return `<c ${at}${f ? `>${f}</c>` : "/>"}`;
			if (x.v instanceof CellError) return `<c ${at}${x.v.code === "#CIRCULAR!" ? `>${f}</c>` : ` t="e">${f}<v>${x.v.code}</v></c>`}`;
			if (typeof x.v === "number") return `<c ${at}>${f}<v>${x.v}</v></c>`;
			if (typeof x.v === "boolean") return `<c ${at} t="b">${f}<v>${x.v ? 1 : 0}</v></c>`;
			return f ? `<c ${at} t="str">${f}<v>${esc(x.v)}</v></c>` : `<c ${at} t="s"><v>${text(x.v)}</v></c>`;
		}).join("");
		const h = s.heights[r];
		return cells || h ? `<row r="${r + 1}"${h ? ` ht="${h}" customHeight="1"` : ""}>${cells}</row>` : "";
	}).join("");
	const pane = s.freeze ? `<pane${s.freeze.c1 ? ` xSplit="${s.freeze.c1}"` : ""}${s.freeze.r1 ? ` ySplit="${s.freeze.r1}"` : ""} topLeftCell="${cellName(s.freeze.r1, s.freeze.c1)}" activePane="${s.freeze.r1 && s.freeze.c1 ? "bottomRight" : s.freeze.r1 ? "bottomLeft" : "topRight"}" state="frozen"/>` : "";
	let n = 1;
	const rules = s.highlight.map((x) => {
		const ref = boxName(x.box);
		if (x.scale) {
			const three = x.scale.length === 3;
			return `<conditionalFormatting sqref="${ref}"><cfRule type="colorScale" priority="${n++}"><colorScale><cfvo type="min"/>${three ? '<cfvo type="percentile" val="50"/>' : ""}<cfvo type="max"/>${x.scale.map((c) => `<color rgb="FF${c}"/>`).join("")}</colorScale></cfRule></conditionalFormatting>`;
		}
		const m = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(x.if);
		const op = { "<=": "lessThanOrEqual", ">=": "greaterThanOrEqual", "<>": "notEqual", "=": "equal", "<": "lessThan", ">": "greaterThan" }[m[1] || "="];
		const val = m[2].trim();
		return `<conditionalFormatting sqref="${ref}"><cfRule type="cellIs" dxfId="${styles.rule(x)}" priority="${n++}" operator="${op}"><formula>${esc(val !== "" && Number.isFinite(Number(val)) ? val : dateSerial(val) ?? `"${val.replace(/"/g, '""')}"`)}</formula></cfRule></conditionalFormatting>`;
	}).join("");
	const lists = s.choices.map((x) => {
		const all = x.values.join(",");
		if (all.length > 255 || x.values.some((v) => v.includes(","))) return "";
		return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${boxName(x.box)}"><formula1>"${esc(all.replace(/"/g, '""'))}"</formula1></dataValidation>`;
	}).filter(Boolean);
	return `${HEAD}<worksheet xmlns="${NS}" xmlns:r="${RNS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView${i ? "" : ' tabSelected="1"'}${s.gridlines ? "" : ' showGridLines="0"'} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${s.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows}</sheetData>${s.filter ? `<autoFilter ref="${boxName(s.filter)}"/>` : ""}${s.merge.length ? `<mergeCells count="${s.merge.length}">${s.merge.map((m) => `<mergeCell ref="${boxName(m)}"/>`).join("")}</mergeCells>` : ""}${rules}${lists.length ? `<dataValidations count="${lists.length}">${lists.join("")}</dataValidations>` : ""}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="${s.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/>${s.charts.length ? '<drawing r:id="rId1"/>' : ""}</worksheet>`;
}

function chartXml(book, c) {
	const ref = (b) => `${quoted(book.sheets[b.si].name)}!${boxName(b, true)}`;
	const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
	const txt = (size, bold) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="404A47"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
	const title = (t, size, turn) => `<c:title><c:tx><c:rich><a:bodyPr${turn ? ' rot="-5400000" vert="horz"' : ""}/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${size > 1000 ? 1 : 0}"/></a:pPr><a:r><a:rPr lang="en-US" sz="${size}" b="${size > 1000 ? 1 : 0}"><a:solidFill><a:srgbClr val="24302D"/></a:solidFill></a:rPr><a:t>${esc(t)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
	const fill = (color) => `<a:solidFill><a:srgbClr val="${color.slice(1)}"/></a:solidFill>`;
	const nums = (b) => {
		const list = book.at(b);
		return `<c:numRef><c:f>${esc(ref(b))}</c:f><c:numCache><c:formatCode>${esc(list.find((x) => x?.st.format)?.st.format || "General")}</c:formatCode><c:ptCount val="${list.length}"/>${list.map((x, i) => (numberOf(x) === null ? "" : `<c:pt idx="${i}"><c:v>${x.v}</c:v></c:pt>`)).join("")}</c:numCache></c:numRef>`;
	};
	const strs = (b) => {
		const list = book.at(b);
		return `<c:strRef><c:f>${esc(ref(b))}</c:f><c:strCache><c:ptCount val="${list.length}"/>${list.map((x, i) => `<c:pt idx="${i}"><c:v>${esc(shown(x))}</c:v></c:pt>`).join("")}</c:strCache></c:strRef>`;
	};
	const round = c.type === "pie" || c.type === "doughnut";
	const dots = c.type === "line" || c.type === "scatter";
	const series = (round ? c.series.slice(0, 1) : c.series).map((s, i) => {
		const color = c.colors[i % 8];
		const name = s.name.ref ? `<c:tx>${strs(s.name.ref)}</c:tx>` : s.name.text ? `<c:tx><c:v>${esc(s.name.text)}</c:v></c:tx>` : "";
		const look = c.type === "scatter" ? '<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>' : c.type === "line" ? `<c:spPr><a:ln w="28575" cap="rnd">${fill(color)}<a:round/></a:ln></c:spPr>` : round ? "" : `<c:spPr>${fill(color)}</c:spPr>`;
		const marker = dots ? `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(color)}<a:ln w="9525">${fill(color)}</a:ln></c:spPr></c:marker>` : "";
		const points = round ? book.at(s.values).map((_, j) => `<c:dPt><c:idx val="${j}"/><c:bubble3D val="0"/><c:spPr>${fill(c.colors[j % 8])}<a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join("") : "";
		const labels = c.showValues || round ? `<c:dLbls>${round ? txt(900, true).replace("404A47", "FFFFFF") : txt(900)}<c:showLegendKey val="0"/><c:showVal val="${round ? 0 : 1}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="${round ? 1 : 0}"/><c:showBubbleSize val="0"/></c:dLbls>` : "";
		const data = c.type === "scatter" ? `${c.labels ? `<c:xVal>${nums(c.labels)}</c:xVal>` : ""}<c:yVal>${nums(s.values)}</c:yVal><c:smooth val="0"/>` : `${c.labels ? `<c:cat>${strs(c.labels)}</c:cat>` : ""}<c:val>${nums(s.values)}</c:val>${c.type === "line" ? '<c:smooth val="0"/>' : ""}`;
		return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${name}${look}${c.type === "column" || c.type === "bar" ? '<c:invertIfNegative val="0"/>' : ""}${marker}${points}${labels}${data}</c:ser>`;
	}).join("");
	const group = `<c:grouping val="${c.stacked ? "stacked" : c.type === "column" || c.type === "bar" ? "clustered" : "standard"}"/><c:varyColors val="0"/>`;
	const ids = '<c:axId val="111111111"/><c:axId val="222222222"/>';
	const plot = {
		column: `<c:barChart><c:barDir val="col"/>${group}${series}<c:gapWidth val="60"/>${c.stacked ? '<c:overlap val="100"/>' : ""}${ids}</c:barChart>`,
		bar: `<c:barChart><c:barDir val="bar"/>${group}${series}<c:gapWidth val="60"/>${c.stacked ? '<c:overlap val="100"/>' : ""}${ids}</c:barChart>`,
		line: `<c:lineChart>${group}${series}<c:marker val="1"/>${ids}</c:lineChart>`,
		area: `<c:areaChart>${group}${series}${ids}</c:areaChart>`,
		pie: `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`,
		doughnut: `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="58"/></c:doughnutChart>`,
		scatter: `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series}${ids}</c:scatterChart>`,
	}[c.type];
	const flat = c.type === "bar";
	const line = '<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="9AA6A2"/></a:solidFill></a:ln></c:spPr>';
	const grid = '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="DDE3E1"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>';
	const format = esc(book.at(c.series[0].values).find((x) => x?.st.format)?.st.format || "General");
	const val = (id, other, pos, t, cross, turn, lines) => `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${lines ? grid : ""}${t ? title(t, 1000, turn) : ""}<c:numFmt formatCode="${cross === "x" ? "General" : format}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="${flat ? "nextTo" : "low"}"/>${line}${txt(900)}<c:crossAx val="${other}"/><c:crosses val="${flat ? "max" : "autoZero"}"/></c:valAx>`;
	const axes = round ? "" : `${c.type === "scatter" ? val("111111111", "222222222", "b", c.xTitle, "x", false, false) : `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="${flat ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? "l" : "b"}"/>${c.xTitle ? title(c.xTitle, 1000, flat) : ""}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${line}${txt(900)}<c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`}${val("222222222", "111111111", flat ? "b" : "l", c.yTitle, "y", !flat, true)}`;
	return `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="${A}" xmlns:r="${RNS}"><c:roundedCorners val="0"/><c:chart>${c.title ? title(c.title, 1300) : ""}<c:autoTitleDeleted val="${c.title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}${axes}</c:plotArea>${c.legend ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${txt(900)}</c:legend>` : ""}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="DDE3E1"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}

/** The workbook as the bytes of an .xlsx. */
export async function writeXlsx(book) {
	const JSZip = require("./vendor/jszip.cjs");
	const zip = new JSZip();
	const styles = new Styles(book);
	const strings = new Map();
	const text = (t) => (strings.has(t) || strings.set(t, strings.size), strings.get(t));
	const rel = (l) => `${HEAD}<Relationships xmlns="${PKG}">${l.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${RNS}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
	const types = [];
	let charts = 0;
	let drawings = 0;
	book.sheets.forEach((s, i) => {
		zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, i, styles, text));
		types.push([`/xl/worksheets/sheet${i + 1}.xml`, "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"]);
		if (!s.charts.length) return;
		const d = ++drawings;
		const first = charts;
		for (const c of s.charts) {
			zip.file(`xl/charts/chart${++charts}.xml`, chartXml(book, c));
			types.push([`/xl/charts/chart${charts}.xml`, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"]);
		}
		zip.file(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rel([["drawing", `../drawings/drawing${d}.xml`]]));
		zip.file(`xl/drawings/_rels/drawing${d}.xml.rels`, rel(s.charts.map((_, j) => ["chart", `../charts/chart${first + j + 1}.xml`])));
		zip.file(`xl/drawings/drawing${d}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${s.charts.map((c, j) => `<xdr:oneCellAnchor><xdr:from><xdr:col>${c.c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round(c.width * 9525)}" cy="${Math.round(c.height * 9525)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${j + 2}" name="Chart ${j + 1}"${c.title ? ` descr="${esc(c.title)}"` : ""}/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${RNS}" r:id="rId${j + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`).join("")}</xdr:wsDr>`);
		types.push([`/xl/drawings/drawing${d}.xml`, "application/vnd.openxmlformats-officedocument.drawing+xml"]);
	});
	const names = [...Object.entries(book.names).map(([n, f]) => `<definedName name="${esc(n)}">${esc(String(f).replace(/^=/, ""))}</definedName>`), ...book.sheets.flatMap((s, i) => (s.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(`${quoted(s.name)}!${boxName(s.filter, true)}`)}</definedName>`] : []))];
	zip.file("xl/workbook.xml", `${HEAD}<workbook xmlns="${NS}" xmlns:r="${RNS}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews><sheets>${book.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${names.length ? `<definedNames>${names.join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
	zip.file("xl/_rels/workbook.xml.rels", rel([...book.sheets.map((_, i) => ["worksheet", `worksheets/sheet${i + 1}.xml`]), ["styles", "styles.xml"], ["sharedStrings", "sharedStrings.xml"]]));
	zip.file("xl/styles.xml", styles.xml());
	zip.file("xl/sharedStrings.xml", `${HEAD}<sst xmlns="${NS}" uniqueCount="${strings.size}">${[...strings.keys()].map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join("")}</sst>`);
	zip.file("_rels/.rels", rel([["officeDocument", "xl/workbook.xml"]]));
	types.push(["/xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"], ["/xl/styles.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"], ["/xl/sharedStrings.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"]);
	zip.file("[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join("")}</Types>`);
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

// ---------- the page ----------
const mix = (a, b, k) => `#${[0, 2, 4].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("")}`;
const CSS = `
html{background:#fff}body.sheet{margin:0;font:11pt Calibri,Carlito,"Segoe UI",Arial,sans-serif;color:#000;background:#fff}
.tabs{position:sticky;bottom:0;left:0;z-index:6;display:flex;gap:2px;padding:6px 8px;background:#eef2f1;border-top:1px solid #cfd8d5;font:13px system-ui,sans-serif;width:max-content;min-width:100vw;box-sizing:border-box}
.tabs button{border:0;border-radius:6px;padding:5px 12px;background:none;color:#44524e;font:inherit;cursor:pointer}.tabs button.on{background:#fff;color:#0f6a5c;font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.18)}
.ws{position:relative;min-height:calc(100vh - 42px);width:max-content}.ws[hidden]{display:none}
.ws table{border-collapse:separate;border-spacing:0;table-layout:fixed}
.ws td{border-right:1px solid #e1e6e4;border-bottom:1px solid #e1e6e4;padding:1px 4px;height:18px;white-space:pre;overflow:hidden;vertical-align:bottom;box-sizing:border-box}
.ws.plain td{border-color:transparent}
.ws th{position:sticky;background:#eef2f1;color:#66736f;font:11px system-ui,sans-serif;border-right:1px solid #cfd8d5;border-bottom:1px solid #cfd8d5;box-sizing:border-box;z-index:2;user-select:none;height:20px;padding:0}
.ws thead th{top:0;z-index:4}.ws tbody th{left:0;width:42px}.ws thead th:first-child{left:0;z-index:5}
.ws .chart{position:absolute;background:#fff;border:1px solid #dde3e1;box-sizing:border-box;padding:10px;font-size:12px;color:#404a47;z-index:1}
.ws .cap{padding:8px 50px;color:#66736f;font:13px system-ui,sans-serif}`;
const PRINT = `
@page{margin:12mm}body.sheet{background:none}.tabs,.ws th,.ws col.n{display:none}.ws{min-height:0;break-after:page}.ws:last-child{break-after:auto}.ws tr{break-inside:avoid}
h1.name{font:600 13pt Calibri,Arial,sans-serif;margin:0 0 6px}`;
/** The sheets as a page. print: every sheet under the other, without column letters, for PDFs and pictures. */
export function sheetPage(book, { print = false } = {}) {
	const html = (t) => esc(t);
	const max = print ? 3000 : 1000;
	const parts = book.sheets.map((s, i) => {
		const covered = new Set();
		const spans = new Map();
		for (const m of s.merge) {
			spans.set(`${m.r1},${m.c1}`, m);
			for (let r = m.r1; r <= Math.min(m.r2, s.cells.length); r++) for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) covered.add(`${r},${c}`);
		}
		const scales = s.highlight.map((x) => {
			if (!x.scale) return { ...x, test: matcher(x.if) };
			const l = s.cells.slice(x.box.r1, x.box.r2 + 1).flatMap((r) => r.slice(x.box.c1, x.box.c2 + 1)).map(numberOf).filter((v) => v !== null).sort((a, b) => a - b);
			return { ...x, lo: l[0], mid: l[Math.floor(l.length / 2)], hi: l.at(-1) };
		});
		const wide = s.widths.length;
		const tall = Math.max(s.cells.length, print ? 0 : 30);
		const more = print ? 0 : Math.max(0, 14 - wide);
		const rows = Array.from({ length: Math.min(tall, max) }, (_, r) => {
			const tds = Array.from({ length: wide + more }, (_, c) => {
				if (covered.has(`${r},${c}`)) return "";
				const x = s.cells[r]?.[c];
				const m = spans.get(`${r},${c}`);
				const st = { ...x?.st };
				for (const h of scales) {
					if (r < h.box.r1 || r > h.box.r2 || c < h.box.c1 || c > h.box.c2 || !x || x.v === null) continue;
					if (h.scale) {
						const v = numberOf(x);
						if (v === null || h.lo === h.hi) continue;
						const three = h.scale.length === 3;
						const up = three && v > h.mid;
						st.fill = mix(h.scale[up ? 1 : 0], h.scale[three && !up ? 1 : h.scale.length - 1], three ? (up ? (v - h.mid) / (h.hi - h.mid || 1) : (v - h.lo) / (h.mid - h.lo || 1)) : (v - h.lo) / (h.hi - h.lo)).slice(1);
					} else if (h.test(x.v)) Object.assign(st, h.fill ? { fill: h.fill } : {}, h.color ? { color: h.color } : {}, h.bold ? { bold: true } : {});
				}
				const css = [
					st.bold && "font-weight:700", st.italic && "font-style:italic", st.underline && "text-decoration:underline", st.size && `font-size:${st.size}pt`, st.font && `font-family:'${st.font.replace(/['";<>]/g, "")}',sans-serif`,
					st.color && `color:#${st.color}`, st.fill && `background:#${st.fill}${s.gridlines ? "" : `;border-color:#${st.fill}`}`, st.wrap && "white-space:pre-wrap", st.valign && `vertical-align:${st.valign === "center" ? "middle" : st.valign}`, st.indent && `padding-left:${4 + st.indent * 9}px`,
					`text-align:${st.align || (typeof x?.v === "number" ? "right" : typeof x?.v === "boolean" || x?.v instanceof CellError ? "center" : "left")}`,
					// Text runs on into empty cells to the right, as in Excel.
					typeof x?.v === "string" && !st.wrap && !st.align && !m && !s.cells[r][c + 1] ? "overflow:visible" : "",
					st.lines && Object.entries(st.lines).map(([side, color]) => `border-${side}:1px solid #${color}`).join(";"),
				].filter(Boolean).join(";");
				const span = m ? `${m.c2 > m.c1 ? ` colspan="${Math.min(m.c2, wide - 1) - m.c1 + 1}"` : ""}${m.r2 > m.r1 ? ` rowspan="${m.r2 - m.r1 + 1}"` : ""}` : "";
				const raw = x?.f ?? s.rows[r]?.[c];
				return `<td data-cell="${cellName(r, c)}"${x?.f ? ` title="${html(x.f)}"` : ""}${raw === undefined || raw === null || print ? "" : ` data-raw="${html(raw)}"`}${span}${x ? ` style="${html(css)}"` : ""}>${html(shown(x))}</td>`;
			}).join("");
			return `<tr${s.heights[r] ? ` style="height:${Math.round((s.heights[r] * 4) / 3)}px"` : ""}><th>${r + 1}</th>${tds}</tr>`;
		}).join("");
		const px = [...s.widths, ...Array(more).fill(9)].map((w) => Math.round(w * 7 + 5));
		const total = px.reduce((a, b) => a + b, 42);
		const charts = s.charts.map((c) => {
			const labels = c.labels ? book.at(c.labels) : [];
			const data = { type: c.type, title: c.title, labels: labels.map(shown), series: c.series.map((x) => ({ name: x.name.ref ? shown(book.at(x.name.ref)[0]) : x.name.text, values: book.at(x.values).map(numberOf), ...(c.type === "scatter" && c.labels ? { x: labels.map(numberOf) } : {}) })), stacked: c.stacked, xTitle: c.xTitle, yTitle: c.yTitle, showValues: c.showValues, legend: c.legend, colors: c.colors, ...(/%/.test(book.at(c.series[0].values).find((x) => x?.st.format)?.st.format || "") ? { format: "percent" } : {}) };
			return `<div class="chart" data-at="${c.r},${c.c}" style="width:${c.width}px;height:${c.height}px" data-chart="${html(JSON.stringify(data))}"></div>`;
		}).join("");
		const right = Math.max(total, ...s.charts.map((c) => px.slice(0, c.c).reduce((a, b) => a + b, 0) + c.width));
		const zoom = print ? Math.min(1, (book.landscape ? 1000 : 690) / right) : 1;
		return `<div class="ws${s.gridlines && !print ? "" : " plain"}" data-sheet="${html(s.name)}"${i && !print ? " hidden" : ""}${zoom < 1 ? ` style="zoom:${zoom.toFixed(3)}"` : ""}>${print && book.sheets.length > 1 ? `<h1 class="name">${html(s.name)}</h1>` : ""}<table style="width:${total - (print ? 42 : 0)}px"><colgroup><col class="n" style="width:42px">${px.map((w) => `<col style="width:${w}px">`).join("")}</colgroup>${print ? "" : `<thead><tr><th></th>${px.map((_, c) => `<th>${colName(c)}</th>`).join("")}</tr></thead>`}<tbody>${rows}</tbody></table>${tall > max ? `<p class="cap">Showing the first ${max.toLocaleString("en-US")} of ${s.cells.length.toLocaleString("en-US")} rows.</p>` : ""}${charts}</div>`;
	});
	const tabs = print ? "" : `<div class="tabs">${book.sheets.map((s, i) => `<button${i ? "" : ' class="on"'}>${html(s.name)}</button>`).join("")}</div>`;
	const script = `(()=>{const ws=[...document.querySelectorAll(".ws")],bs=[...document.querySelectorAll(".tabs button")];
const place=()=>{for(const w of ws){if(w.hidden)continue;const t=w.querySelector("table"),z=w.currentCSSZoom||1;let low=0;for(const c of w.querySelectorAll(".chart")){const[r,k]=c.dataset.at.split(",").map(Number);const tr=t.tBodies[0].rows[r],cols=[...t.querySelectorAll("col")].slice(${print ? 1 : 0},k+1);
c.style.left=cols.reduce((s,x)=>s+parseFloat(x.style.width),0)+"px";const last=t.tBodies[0].rows[t.tBodies[0].rows.length-1];const top=tr?tr.offsetTop:(last?last.offsetTop+last.offsetHeight:0)+20*(r-t.tBodies[0].rows.length);c.style.top=t.offsetTop+top+"px";low=Math.max(low,t.offsetTop+top+c.offsetHeight+12)}if(low)w.style.minHeight="max("+low+"px, ${print ? "0px" : "calc(100vh - 42px)"})"}window.__givernyCharts&&window.__givernyCharts.drawAll()};
const show=i=>{ws.forEach((w,j)=>w.hidden=j!==i);bs.forEach((b,j)=>b.classList.toggle("on",j===i));place();try{sessionStorage.setItem("sheet"+location.pathname,i)}catch{}};
bs.forEach((b,i)=>b.onclick=()=>show(i));let at=0;try{at=Number(sessionStorage.getItem("sheet"+location.pathname))||0}catch{}
addEventListener("DOMContentLoaded",()=>${print ? "place()" : "show(at<ws.length?at:0)"})})()`;
	return `<!doctype html><html><head><meta charset="utf-8"><title>${html(book.title || book.sheets[0].name)}</title><style>${CSS}${print ? PRINT : ""}</style></head><body class="sheet">${parts.join("")}${tabs}<script>${script}</script></body></html>`;
}

/** Changes one cell in the source text; returns the new text, or null when the cell comes from a CSV file. */
export function setCell(text, sheet, cell, value) {
	const src = JSON.parse(text);
	const sheets = Array.isArray(src) ? src : src.sheets || [src];
	const s = sheets.find((x, i) => String(x.name || `Sheet${i + 1}`) === sheet) || bad(`No sheet “${sheet}”.`);
	const b = parseRange(cell) || bad(`No cell ${cell}.`);
	if (s.csv && b.r1 >= (s.csvAt ? parseRange(s.csvAt)?.r1 ?? 0 : s.rows?.length || 0)) return null;
	const v = String(value).trim();
	s.rows ||= [];
	while (s.rows.length <= b.r1) s.rows.push([]);
	const row = s.rows[b.r1];
	while (row.length <= b.c1) row.push(null);
	row[b.c1] = v === "" ? null : /^-?(\d+|\d*\.\d+|\d+\.)(e[+-]?\d+)?$/i.test(v) && !/^-?0\d/.test(v) ? Number(v) : /^-?\d+(\.\d+)?%$/.test(v) ? +(parseFloat(v) / 100).toPrecision(12) : /^(true|false)$/i.test(v) ? /^true$/i.test(v) : v;
	return writeSource(src);
}
/** The source as text a person can read: one row, style or chart per line. */
export function writeSource(src) {
	const val = (v, depth) => {
		const pad = "  ".repeat(depth);
		if (Array.isArray(v) && v.length && depth < 5 && v.every((x) => x && typeof x === "object")) return `[\n${v.map((x) => `${pad}  ${depth < 2 ? val(x, depth + 1) : JSON.stringify(x)}`).join(",\n")}\n${pad}]`;
		if (v && typeof v === "object" && !Array.isArray(v) && depth < 3) return `{\n${Object.entries(v).map(([k, x]) => `${pad}  ${JSON.stringify(k)}: ${val(x, depth + 1)}`).join(",\n")}\n${pad}}`;
		return JSON.stringify(v);
	};
	return `${val(src, 0)}\n`;
}
