// Calculates spreadsheet formulas, for the preview and for the values stored in the .xlsx (Excel calculates again when
// it opens the file). Covers the functions people use most; anything else is left to Excel: its cells are UNKNOWN here.
export class CellError {
	constructor(code) {
		this.code = code;
	}
	toString() {
		return this.code;
	}
}
export const UNKNOWN = Symbol("left to Excel");
const E = (code) => new CellError(code);
const DIV0 = E("#DIV/0!");
const NA = E("#N/A");
const NAME = E("#NAME?");
const NUM = E("#NUM!");
const REF = E("#REF!");
const VALUE = E("#VALUE!");
const CYCLE = E("#CIRCULAR!");
const isErr = (v) => v instanceof CellError || v === UNKNOWN;
class Stop {
	constructor(value) {
		this.value = value;
	}
}
const stop = (v) => {
	throw new Stop(v);
};

export const colName = (c) => {
	let s = "";
	for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
	return s;
};
export const colIndex = (s) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
export const cellName = (r, c) => colName(c) + (r + 1);
/** "B2", "$B$2:C9", "A:C" or "2:4" as { r1, c1, r2, c2 } from 0 (whole columns and rows end at Infinity), or null. */
export function parseRange(text) {
	const m = /^\s*\$?([A-Z]{1,3})?\$?(\d+)?(?::\$?([A-Z]{1,3})?\$?(\d+)?)?\s*$/i.exec(String(text));
	if (!m || (!m[1] && !m[2])) return null;
	const two = String(text).includes(":");
	if (two ? !m[1] !== !m[3] || !m[2] !== !m[4] : !m[1] || !m[2]) return null;
	const c1 = m[1] ? colIndex(m[1]) : 0;
	const r1 = m[2] ? Number(m[2]) - 1 : 0;
	const c2 = two ? (m[3] ? colIndex(m[3]) : Infinity) : c1;
	const r2 = two ? (m[4] ? Number(m[4]) - 1 : Infinity) : r1;
	if (r1 < 0 || r2 < 0) return null;
	return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

// ---------- dates: days since 1899-12-30, as Excel counts ----------
const DAY = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
export const toSerial = (y, m, d) => Math.round((Date.UTC(y, m, d) - EPOCH) / DAY);
const fromSerial = (n) => new Date(EPOCH + Math.floor(n) * DAY);
export function dateSerial(text) {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(text).trim());
	if (!m) return null;
	const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
	if (d.getUTCMonth() !== +m[2] - 1 || +m[1] < 1901) return null;
	return toSerial(+m[1], +m[2] - 1, +m[3]) + ((+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) / 86400;
}

// ---------- reading a formula ----------
const TOKEN = /\s*(?:("(?:[^"]|"")*")|(#(?:DIV\/0!|N\/A|NAME\?|NUM!|REF!|VALUE!|NULL!))|((?:'(?:[^']|'')+'|[A-Za-z_\u00c0-\uffff][\w.\u00c0-\uffff]*)!)|(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?(?![\w(.])|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(])|\$?\d+:\$?\d+(?![\w.]))|(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_\u00c0-\uffff][\w.\u00c0-\uffff]*)|(<=|>=|<>|[-+*/^&=<>%(),;{}]))/y;
function tokens(src) {
	const out = [];
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < src.length) {
		if (!src.slice(TOKEN.lastIndex).trim()) break;
		const at = TOKEN.lastIndex;
		const m = TOKEN.exec(src);
		if (!m) throw new Error(`cannot be read at “${src.slice(at, at + 12)}”`);
		const i = m.findIndex((x, j) => j && x !== undefined);
		out.push({ t: ["", "str", "err", "sheet", "ref", "num", "name", "op"][i], v: m[i] });
	}
	return out;
}
const POWER = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };
/** The formula as a tree. Throws when it cannot be read. */
export function parseFormula(text) {
	const list = tokens(String(text).replace(/^=/, ""));
	let i = 0;
	const is = (v) => list[i]?.t === "op" && list[i].v === v;
	const need = (v) => (is(v) ? i++ : bad(`“${v}” is missing`));
	const bad = (m) => {
		throw new Error(m);
	};
	const expr = (min = 0) => {
		let left = unary();
		for (;;) {
			const op = list[i]?.t === "op" ? list[i].v : "";
			const p = POWER[op];
			if (!p || p <= min) return left;
			i++;
			left = { k: "bin", op, a: left, b: expr(p) };
		}
	};
	const unary = () => {
		if (is("-") || is("+")) return { k: "un", op: list[i++].v, a: unary() };
		let a = atom();
		while (is("%")) i++, (a = { k: "pct", a });
		return a;
	};
	const atom = () => {
		const t = list[i++];
		if (!t) bad("it ends too early");
		if (t.t === "num") return { k: "val", v: Number(t.v) };
		if (t.t === "str") return { k: "val", v: t.v.slice(1, -1).replace(/""/g, '"') };
		if (t.t === "err") return { k: "val", v: E(t.v) };
		if (t.t === "sheet") {
			const sheet = t.v.slice(0, -1).replace(/^'|'$/g, "").replace(/''/g, "'");
			if (list[i]?.t !== "ref") bad("a cell is missing after the sheet name");
			return { k: "ref", sheet, ...parseRange(list[i++].v) };
		}
		if (t.t === "ref") return { k: "ref", ...(parseRange(t.v) || bad(`“${t.v}” is no range`)) };
		if (t.t === "name") {
			const name = t.v.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, "");
			if (!is("(")) return name === "TRUE" ? { k: "val", v: true } : name === "FALSE" ? { k: "val", v: false } : { k: "name", name };
			i++;
			const args = [];
			if (is(")")) i++;
			else
				for (;;) {
					if (is(",") || is(";")) args.push({ k: "val", v: null });
					else if (is(")")) args.push({ k: "val", v: null });
					else args.push(expr());
					if (is(",") || is(";")) i++;
					else {
						need(")");
						break;
					}
				}
			return { k: "fn", name, args };
		}
		if (t.v === "(") {
			const a = expr();
			need(")");
			return a;
		}
		if (t.v === "{") {
			const rows = [[]];
			while (!is("}")) {
				const neg = is("-") && ++i;
				const x = list[i++] || bad("“}” is missing");
				rows.at(-1).push(x.t === "num" ? Number(x.v) * (neg ? -1 : 1) : x.t === "str" ? x.v.slice(1, -1) : /^true$/i.test(x.v));
				if (is(",")) i++;
				else if (is(";")) i++, rows.push([]);
			}
			i++;
			return { k: "val", v: rows };
		}
		return bad(`“${t.v}” is not expected`);
	};
	const tree = expr();
	if (i < list.length) bad(`“${list[i].v}” is not expected`);
	return tree;
}

// ---------- values ----------
const one = (v) => (Array.isArray(v) ? v[0]?.[0] ?? null : v);
const num = (v) => {
	v = one(v);
	if (isErr(v)) stop(v);
	if (typeof v === "number") return v;
	if (v === null || v === undefined || v === "") return v === "" ? stop(VALUE) : 0;
	if (typeof v === "boolean") return v ? 1 : 0;
	const t = String(v).trim();
	const d = dateSerial(t);
	if (d !== null) return d;
	const n = /%$/.test(t) ? Number(t.slice(0, -1)) / 100 : Number(t.replace(/,(?=\d{3}\b)/g, ""));
	return t && Number.isFinite(n) ? n : stop(VALUE);
};
const str = (v) => {
	v = one(v);
	if (isErr(v)) stop(v);
	return v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? String(+v.toPrecision(15)) : String(v);
};
const bool = (v) => {
	v = one(v);
	if (isErr(v)) stop(v);
	if (typeof v === "string") return /^true$/i.test(v) ? true : /^false$/i.test(v) ? false : stop(VALUE);
	return !!v;
};
const finite = (n) => (Number.isFinite(n) ? n : NUM);
const kindOf = (v) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
/** Order as Excel sorts: numbers, texts (case does not matter), TRUE/FALSE. */
const compare = (a, b) => {
	if (a === null || a === undefined) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
	if (b === null || b === undefined) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
	if (kindOf(a) !== kindOf(b)) return kindOf(a) - kindOf(b);
	if (typeof a === "string") (a = a.toLowerCase()), (b = b.toLowerCase());
	return a < b ? -1 : a > b ? 1 : 0;
};
const OPS = {
	"+": (a, b) => num(a) + num(b),
	"-": (a, b) => num(a) - num(b),
	"*": (a, b) => num(a) * num(b),
	"/": (a, b) => ((b = num(b)), (a = num(a)), b === 0 ? DIV0 : a / b),
	"^": (a, b) => finite(num(a) ** num(b)),
	"&": (a, b) => str(a) + str(b),
	"=": (a, b) => compare(a, b) === 0,
	"<>": (a, b) => compare(a, b) !== 0,
	"<": (a, b) => compare(a, b) < 0,
	">": (a, b) => compare(a, b) > 0,
	"<=": (a, b) => compare(a, b) <= 0,
	">=": (a, b) => compare(a, b) >= 0,
};
const guard = (fn) => {
	try {
		return fn();
	} catch (e) {
		if (e instanceof Stop) return e.value;
		throw e;
	}
};
// Cell by cell over ranges, as SUMPRODUCT and array formulas need it.
const each = (fn, ...args) => {
	const arrays = args.filter(Array.isArray);
	const scalar = (list) => {
		const bad = list.find(isErr);
		return bad !== undefined ? bad : guard(() => fn(...list));
	};
	if (!arrays.length) return scalar(args);
	const rows = Math.max(...arrays.map((a) => a.length));
	const cols = Math.max(...arrays.map((a) => a[0]?.length || 0));
	const at = (a, r, c) => (Array.isArray(a) ? (a.length === 1 ? a[0] : a[r])?.[a[0]?.length === 1 ? 0 : c] ?? (r < a.length || a.length === 1 ? null : NA) : a);
	return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => scalar(args.map((a) => at(a, r, c)))));
};
/** The numbers of the arguments: in ranges only real numbers count, given directly also "3" and TRUE. */
const numbers = (args) => {
	const out = [];
	for (const a of args)
		if (Array.isArray(a)) {
			for (const row of a) for (const v of row) if (isErr(v)) stop(v);
			else if (typeof v === "number") out.push(v);
		} else if (a !== null) out.push(num(a));
	return out;
};
const cells = (args) => args.flatMap((a) => (Array.isArray(a) ? a.flat() : [a]));
const sum = (l) => l.reduce((a, b) => a + b, 0);
const mean = (l) => (l.length ? sum(l) / l.length : stop(DIV0));
const spread = (l, less) => {
	if (l.length - less <= 0) stop(DIV0);
	const m = mean(l);
	return sum(l.map((x) => (x - m) ** 2)) / (l.length - less);
};
const quantile = (l, p, exc) => {
	l = [...l].sort((a, b) => a - b);
	const at = exc ? p * (l.length + 1) - 1 : p * (l.length - 1);
	if (!l.length || p < 0 || p > 1 || at < 0 || at > l.length - 1) stop(NUM);
	const i = Math.floor(at);
	return l[i] + (at - i) * ((l[i + 1] ?? l[i]) - l[i]);
};
const wild = (p, whole = true) => new RegExp((whole ? "^" : "") + p.replace(/~([*?~])|([*?])|([.+^${}()|[\]\\])/g, (_, e, w, s) => (e ? `\\${e}` : w ? (w === "*" ? "[\\s\\S]*" : "[\\s\\S]") : `\\${s}`)) + (whole ? "$" : ""), "i");
/** A condition as in SUMIF: 5, ">3", "north*", "<>". */
export const matcher = (crit) => {
	crit = one(crit);
	if (isErr(crit)) stop(crit);
	if (crit === null) crit = 0;
	if (typeof crit !== "string") return (v) => v === crit;
	const m = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(crit);
	const op = m[1] || "=";
	const raw = m[2];
	const d = dateSerial(raw);
	const n = d ?? (raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : /^-?[\d.]+%$/.test(raw) ? parseFloat(raw) / 100 : null);
	if (op === "=" || op === "<>") {
		const re = n === null ? wild(raw) : null;
		const hit = (v) => (raw === "" ? v === null || v === "" : n !== null ? v === n || (typeof v === "string" && v.trim() === raw.trim()) : typeof v === "boolean" ? String(v).toLowerCase() === raw.toLowerCase() : typeof v === "string" && re.test(v));
		return op === "=" ? hit : (v) => !hit(v);
	}
	return (v) => (n !== null ? typeof v === "number" : typeof v === "string") && OPS[op](v, n ?? raw);
};
const grid = (v) => (Array.isArray(v) ? v : [[v]]);
const picked = (pairs, rows, cols) => {
	const tests = pairs.map(([range, crit]) => {
		range = grid(range);
		if (range.length !== rows || range[0].length !== cols) stop(VALUE);
		return [range, matcher(crit)];
	});
	return (r, c) => tests.every(([g, t]) => t(g[r][c] ?? null));
};
const pairsOf = (list) => Array.from({ length: list.length / 2 }, (_, i) => [list[2 * i], list[2 * i + 1]]);
const ifs = (values, pairs) => {
	values = grid(values);
	const ok = picked(pairs, values.length, values[0].length);
	const out = [];
	values.forEach((row, r) => row.forEach((v, c) => ok(r, c) && (isErr(v) ? stop(v) : typeof v === "number" && out.push(v))));
	return out;
};
const linear = (v) => (Array.isArray(v) ? (v.length === 1 ? v[0] : v.map((r) => r[0])) : [v]);
/** Position of a value in a list: exact (0), or the last one not larger (1) / not smaller (-1). */
const find = (what, list, mode, text = true) => {
	what = one(what);
	if (isErr(what)) stop(what);
	if (mode === 0) {
		const re = text && typeof what === "string" && /[*?~]/.test(what) ? wild(what) : null;
		return list.findIndex((v) => v !== null && !isErr(v) && (re ? typeof v === "string" && re.test(v) : kindOf(v) === kindOf(what ?? 0) && compare(v, what) === 0));
	}
	let at = -1;
	list.forEach((v, i) => {
		if (v === null || isErr(v) || kindOf(v) !== kindOf(what)) return;
		const c = compare(v, what) * mode;
		if (c <= 0 && (at < 0 || compare(v, list[at]) * mode >= 0)) at = i;
	});
	return at;
};
const digits = (n, d, how) => {
	const p = 10 ** Math.trunc(d);
	// 1.005 * 100 is 100.49999…: rounded as it is written.
	const x = +(Math.abs(n) * p).toPrecision(15);
	return (Math.sign(n) * how(x)) / p;
};
const lineOf = (ys, xs) => {
	const y = cells([ys]);
	const x = cells([xs]);
	if (x.length !== y.length) stop(NA);
	const p = x.map((v, i) => [v, y[i]]).filter(([a, b]) => typeof a === "number" && typeof b === "number");
	const mx = mean(p.map((q) => q[0]));
	const my = mean(p.map((q) => q[1]));
	return { sxy: sum(p.map(([a, b]) => (a - mx) * (b - my))), sxx: sum(p.map(([a]) => (a - mx) ** 2)), syy: sum(p.map(([, b]) => (b - my) ** 2)), mx, my };
};
const over = (a, b) => (b === 0 ? stop(DIV0) : a / b);
const months = (n, add, end) => {
	const d = fromSerial(num(n));
	const y = d.getUTCFullYear();
	const m = d.getUTCMonth() + Math.trunc(num(add));
	const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
	return toSerial(y, m, end ? last : Math.min(d.getUTCDate(), last));
};
const pay = (rate, n, pv, fv, due) => (rate === 0 ? -(pv + fv) / n : (-rate * (pv * (1 + rate) ** n + fv)) / ((1 + rate * due) * ((1 + rate) ** n - 1)));
const worked = (a, b, off) => {
	const free = new Set(cells([off ?? null]).filter((x) => typeof x === "number").map(Math.floor));
	const [from, to] = [Math.min(a, b), Math.max(a, b)].map(Math.floor);
	if (to - from > 200000) stop(NUM);
	let n = 0;
	for (let d = from; d <= to; d++) if ((d + 6) % 7 > 1 && !free.has(d)) n++;
	return a > b ? -n : n;
};
const m1 = (fn) => (x) => each((v) => finite(fn(num(v))), x);

const FN = {
	SUM: (...a) => sum(numbers(a)), PRODUCT: (...a) => numbers(a).reduce((x, y) => x * y, 1), SUMSQ: (...a) => sum(numbers(a).map((x) => x * x)),
	AVERAGE: (...a) => mean(numbers(a)), MIN: (...a) => numbers(a).reduce((x, y) => Math.min(x, y), Infinity) , MAX: (...a) => numbers(a).reduce((x, y) => Math.max(x, y), -Infinity),
	COUNT: (...a) => cells(a).filter((v) => typeof v === "number").length, COUNTA: (...a) => cells(a).filter((v) => v !== null).length, COUNTBLANK: (a) => cells([a]).filter((v) => v === null || v === "").length,
	MEDIAN: (...a) => quantile(numbers(a), 0.5),
	MODE: (...a) => {
		const l = numbers(a);
		const n = new Map();
		for (const x of l) n.set(x, (n.get(x) || 0) + 1);
		const top = Math.max(0, ...n.values());
		return top < 2 ? NA : [...n].find(([, c]) => c === top)[0];
	},
	STDEV: (...a) => Math.sqrt(spread(numbers(a), 1)), "STDEV.P": (...a) => Math.sqrt(spread(numbers(a), 0)), VAR: (...a) => spread(numbers(a), 1), "VAR.P": (...a) => spread(numbers(a), 0),
	GEOMEAN: (...a) => Math.exp(mean(numbers(a).map((x) => (x > 0 ? Math.log(x) : stop(NUM))))),
	LARGE: (a, k) => numbers([a]).sort((x, y) => y - x)[num(k) - 1] ?? NUM, SMALL: (a, k) => numbers([a]).sort((x, y) => x - y)[num(k) - 1] ?? NUM,
	PERCENTILE: (a, p) => quantile(numbers([a]), num(p)), "PERCENTILE.EXC": (a, p) => quantile(numbers([a]), num(p), true), QUARTILE: (a, q) => quantile(numbers([a]), num(q) / 4), "QUARTILE.EXC": (a, q) => quantile(numbers([a]), num(q) / 4, true),
	RANK: (x, a, up = 0) => {
		const l = numbers([a]);
		const v = num(x);
		return l.includes(v) ? 1 + l.filter((y) => (num(up) ? y < v : y > v)).length : NA;
	},
	CORREL: (a, b) => ((a = lineOf(a, b)), over(a.sxy, Math.sqrt(a.sxx * a.syy))), RSQ: (a, b) => ((a = lineOf(a, b)), over(a.sxy ** 2, a.sxx * a.syy)), SLOPE: (y, x) => ((y = lineOf(y, x)), over(y.sxy, y.sxx)), INTERCEPT: (y, x) => ((y = lineOf(y, x)), y.my - over(y.sxy, y.sxx) * y.mx),
	SUMIF: (r, c, v = r) => {
		r = grid(r);
		v = grid(v);
		const t = matcher(c);
		let s = 0;
		r.forEach((row, i) => row.forEach((x, j) => t(x) && typeof v[i]?.[j] === "number" && (s += v[i][j])));
		return s;
	},
	AVERAGEIF: (r, c, v = r) => mean(ifs(v, [[r, c]])), COUNTIF: (r, c) => cells([r]).filter(matcher(c)).length,
	SUMIFS: (v, ...p) => sum(ifs(v, pairsOf(p))), AVERAGEIFS: (v, ...p) => mean(ifs(v, pairsOf(p))),
	MAXIFS: (v, ...p) => Math.max(...ifs(v, pairsOf(p)), ...(ifs(v, pairsOf(p)).length ? [] : [0])), MINIFS: (v, ...p) => Math.min(...ifs(v, pairsOf(p)), ...(ifs(v, pairsOf(p)).length ? [] : [0])),
	COUNTIFS: (...p) => {
		const g = grid(p[0]);
		const ok = picked(pairsOf(p), g.length, g[0].length);
		let n = 0;
		g.forEach((row, r) => row.forEach((_, c) => ok(r, c) && n++));
		return n;
	},
	SUMPRODUCT: (...a) => {
		const g = a.map(grid);
		if (g.some((x) => x.length !== g[0].length || x[0].length !== g[0][0].length)) return VALUE;
		return sum(g[0].flatMap((row, r) => row.map((_, c) => g.reduce((p, x) => ((x = x[r][c]), isErr(x) ? stop(x) : p * (typeof x === "number" ? x : 0)), 1))));
	},
	ABS: m1(Math.abs), INT: m1(Math.floor), SQRT: m1(Math.sqrt), EXP: m1(Math.exp), LN: m1((x) => (x > 0 ? Math.log(x) : NaN)), LOG10: m1((x) => (x > 0 ? Math.log10(x) : NaN)), SIGN: m1(Math.sign), SIN: m1(Math.sin), COS: m1(Math.cos), TAN: m1(Math.tan), ASIN: m1(Math.asin), ACOS: m1(Math.acos), ATAN: m1(Math.atan), RADIANS: m1((x) => (x * Math.PI) / 180), DEGREES: m1((x) => (x * 180) / Math.PI),
	LOG: (x, b = 10) => finite(num(x) > 0 ? Math.log(num(x)) / Math.log(num(b)) : NaN), PI: () => Math.PI, POWER: (a, b) => each(OPS["^"], a, b),
	ROUND: (x, d = 0) => each((v, n) => digits(num(v), num(n), Math.round), x, d), ROUNDUP: (x, d = 0) => each((v, n) => digits(num(v), num(n), Math.ceil), x, d), ROUNDDOWN: (x, d = 0) => each((v, n) => digits(num(v), num(n), Math.floor), x, d), TRUNC: (x, d = 0) => each((v, n) => digits(num(v), num(n), Math.floor), x, d),
	MOD: (a, b) => each((x, y) => ((y = num(y)), y === 0 ? DIV0 : num(x) - y * Math.floor(num(x) / y)), a, b),
	CEILING: (x, s = 1) => (num(s) === 0 ? 0 : +(Math.ceil(+(num(x) / num(s)).toPrecision(14)) * num(s)).toPrecision(14)), FLOOR: (x, s = 1) => (num(s) === 0 ? DIV0 : +(Math.floor(+(num(x) / num(s)).toPrecision(14)) * num(s)).toPrecision(14)),
	NOT: (a) => each((x) => !bool(x), a), TRUE: () => true, FALSE: () => false,
	AND: (...a) => cells(a).filter((v) => v !== null && typeof v !== "string").every(bool), OR: (...a) => cells(a).filter((v) => v !== null && typeof v !== "string").some(bool), XOR: (...a) => cells(a).filter((v) => v !== null && typeof v !== "string").filter(bool).length % 2 === 1,
	ISNUMBER: (a) => each1((v) => typeof v === "number", a), ISTEXT: (a) => each1((v) => typeof v === "string", a), ISBLANK: (a) => each1((v) => v === null, a), ISLOGICAL: (a) => each1((v) => typeof v === "boolean", a), ISERROR: (a) => each1((v) => v instanceof CellError, a), ISERR: (a) => each1((v) => v instanceof CellError && v.code !== "#N/A", a), ISNA: (a) => each1((v) => v instanceof CellError && v.code === "#N/A", a),
	NA: () => NA, N: (v) => ((v = one(v)), typeof v === "number" ? v : v === true ? 1 : isErr(v) ? v : 0), T: (v) => ((v = one(v)), typeof v === "string" || isErr(v) ? v : ""),
	VLOOKUP: (v, t, c, near = true) => {
		t = grid(t);
		const i = find(v, t.map((r) => r[0]), bool(near) ? 1 : 0);
		return i < 0 ? NA : num(c) > t[0].length ? REF : num(c) < 1 ? VALUE : t[i][num(c) - 1];
	},
	HLOOKUP: (v, t, r, near = true) => {
		t = grid(t);
		const i = find(v, t[0], bool(near) ? 1 : 0);
		return i < 0 ? NA : num(r) > t.length ? REF : num(r) < 1 ? VALUE : t[num(r) - 1][i];
	},
	XLOOKUP: (v, l, r, none = NA, mode = 0, dir = 1) => {
		const list = linear(l);
		const m = num(mode);
		let i;
		if (num(dir) < 0) (i = find(v, [...list].reverse(), 0, m === 2)), (i = i < 0 ? i : list.length - 1 - i);
		else i = find(v, list, 0, m === 2);
		if (i < 0 && (m === 1 || m === -1)) i = find(v, list, -m);
		if (i < 0) return one(none);
		const g = grid(r);
		return Array.isArray(l) && l.length === 1 && l[0].length > 1 ? g.map((row) => [row[i]]) : [g[i]];
	},
	MATCH: (v, l, mode = 1) => ((v = find(v, linear(l), Math.sign(num(mode)))), v < 0 ? NA : v + 1),
	INDEX: (t, r = 0, c) => {
		t = grid(t);
		let i = Math.trunc(num(r));
		let j = c === undefined ? 0 : Math.trunc(num(c));
		if (c === undefined && t.length === 1 && t[0].length > 1) (j = i), (i = 1);
		if (i < 0 || j < 0) return VALUE;
		if (i > t.length || j > t[0].length) return REF;
		const rows = i ? [t[i - 1]] : t;
		if (!j && t[0].length > 1) return rows;
		return i ? rows[0][(j || 1) - 1] : rows.map((x) => [x[(j || 1) - 1]]);
	},
	CHOOSE: (i, ...l) => l[Math.trunc(num(i)) - 1] ?? VALUE, TRANSPOSE: (t) => ((t = grid(t)), t[0].map((_, c) => t.map((r) => r[c]))),
	CONCAT: (...a) => cells(a).map(str).join(""), CONCATENATE: (...a) => a.map(str).join(""), TEXTJOIN: (d, skip, ...a) => cells(a).map(str).filter((x) => x || !bool(skip)).join(str(d)),
	LEN: (a) => each((v) => str(v).length, a), UPPER: (a) => each((v) => str(v).toUpperCase(), a), LOWER: (a) => each((v) => str(v).toLowerCase(), a), TRIM: (a) => each((v) => str(v).replace(/ +/g, " ").trim(), a), CLEAN: (a) => str(a).replace(/[\x00-\x1f]/g, ""), PROPER: (a) => str(a).toLowerCase().replace(/\p{L}+/gu, (w) => w[0].toUpperCase() + w.slice(1)),
	LEFT: (a, n = 1) => each((v, k) => str(v).slice(0, Math.max(0, num(k))), a, n), RIGHT: (a, n = 1) => each((v, k) => (num(k) > 0 ? str(v).slice(-num(k)) : ""), a, n), MID: (a, s, n) => each((v, i, k) => (num(i) < 1 || num(k) < 0 ? VALUE : str(v).substr(num(i) - 1, num(k))), a, s, n),
	FIND: (a, b, s = 1) => ((a = str(b).indexOf(str(a), num(s) - 1)), a < 0 ? VALUE : a + 1), SEARCH: (a, b, s = 1) => ((a = str(b).slice(num(s) - 1).search(wild(str(a), false))), a < 0 ? VALUE : a + num(s)),
	SUBSTITUTE: (t, a, b, n) => {
		if (!str(a)) return str(t);
		if (n === undefined) return str(t).split(str(a)).join(str(b));
		let i = 0;
		return str(t).replaceAll(str(a), (m) => (++i === num(n) ? str(b) : m));
	},
	REPLACE: (t, s, n, b) => str(t).slice(0, num(s) - 1) + str(b) + str(t).slice(num(s) - 1 + num(n)), REPT: (t, n) => (str(t).length * num(n) > 32767 ? VALUE : str(t).repeat(Math.max(0, Math.trunc(num(n))))), EXACT: (a, b) => str(a) === str(b), CHAR: (n) => String.fromCharCode(num(n)), CODE: (t) => str(t).charCodeAt(0) || VALUE, VALUE: (t) => num(t),
	DATE: (y, m, d) => toSerial(num(y) < 1900 ? num(y) + 1900 : num(y), Math.trunc(num(m)) - 1, Math.trunc(num(d))), DATEVALUE: (t) => dateSerial(str(t)) ?? VALUE, TIME: (h, m, s) => ((num(h) * 3600 + num(m) * 60 + num(s)) / 86400) % 1,
	YEAR: (d) => each((v) => fromSerial(num(v)).getUTCFullYear(), d), MONTH: (d) => each((v) => fromSerial(num(v)).getUTCMonth() + 1, d), DAY: (d) => each((v) => fromSerial(num(v)).getUTCDate(), d), HOUR: (d) => Math.floor(+((num(d) % 1) * 24).toFixed(8)), MINUTE: (d) => Math.floor(+((num(d) % 1) * 1440).toFixed(6)) % 60, SECOND: (d) => Math.round((num(d) % 1) * 86400) % 60,
	WEEKDAY: (d, t = 1) => each((v) => ((v = fromSerial(num(v)).getUTCDay()), num(t) === 2 ? v || 7 : num(t) === 3 ? (v + 6) % 7 : v + 1), d),
	DAYS: (a, b) => Math.floor(num(a)) - Math.floor(num(b)), EDATE: (d, n) => months(d, n), EOMONTH: (d, n) => months(d, n, true), NETWORKDAYS: (a, b, off) => worked(num(a), num(b), off),
	ISOWEEKNUM: (d) => {
		const x = fromSerial(num(d));
		x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
		return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
	},
	DATEDIF: (a, b, u) => {
		const [x, y] = [fromSerial(num(a)), fromSerial(num(b))];
		if (x > y) return NUM;
		const m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth() - (y.getUTCDate() < x.getUTCDate() ? 1 : 0);
		return { D: Math.floor(num(b)) - Math.floor(num(a)), M: m, Y: Math.floor(m / 12), YM: m % 12 }[str(u).toUpperCase()] ?? NUM;
	},
	PMT: (r, n, pv, fv = 0, t = 0) => finite(pay(num(r), num(n), num(pv), num(fv), num(t))), FV: (r, n, p, pv = 0, t = 0) => ((r = num(r)), (n = num(n)), r === 0 ? -(num(pv) + num(p) * n) : -(num(pv) * (1 + r) ** n + (num(p) * (1 + r * num(t)) * ((1 + r) ** n - 1)) / r)),
	PV: (r, n, p, fv = 0, t = 0) => ((r = num(r)), (n = num(n)), r === 0 ? -(num(fv) + num(p) * n) : -(num(fv) + (num(p) * (1 + r * num(t)) * ((1 + r) ** n - 1)) / r) / (1 + r) ** n), NPER: (r, p, pv, fv = 0) => ((r = num(r)), r === 0 ? -(num(pv) + num(fv)) / num(p) : finite(Math.log((num(p) - num(fv) * r) / (num(p) + num(pv) * r)) / Math.log(1 + r))),
	NPV: (r, ...a) => sum(numbers(a).map((v, i) => v / (1 + num(r)) ** (i + 1))),
	IRR: (a) => {
		const l = numbers([a]);
		const f = (r) => sum(l.map((v, i) => v / (1 + r) ** i));
		let lo = -0.99;
		let hi = 10;
		if (f(lo) * f(hi) > 0) return NUM;
		for (let i = 0; i < 200; i++) {
			const m = (lo + hi) / 2;
			f(lo) * f(m) <= 0 ? (hi = m) : (lo = m);
		}
		return (lo + hi) / 2;
	},
};
// Tests that look at errors instead of passing them on.
const each1 = (fn, a) => (Array.isArray(a) ? a.map((r) => r.map((v) => (v === UNKNOWN ? v : fn(v)))) : a === UNKNOWN ? a : fn(a));
for (const [alias, name] of Object.entries({ "STDEV.S": "STDEV", STDEVP: "STDEV.P", "VAR.S": "VAR", VARP: "VAR.P", "MODE.SNGL": "MODE", "PERCENTILE.INC": "PERCENTILE", "QUARTILE.INC": "QUARTILE", "RANK.EQ": "RANK", "CEILING.MATH": "CEILING", "FLOOR.MATH": "FLOOR" })) FN[alias] = FN[name];
const SEES_ERRORS = new Set(["ISERROR", "ISERR", "ISNA", "ISNUMBER", "ISTEXT", "ISBLANK", "ISLOGICAL", "COUNT", "COUNTA", "COUNTIF", "COUNTIFS", "SUMIF", "SUMIFS", "INDEX", "MATCH", "VLOOKUP", "HLOOKUP", "XLOOKUP", "CHOOSE"]);
const LAZY = new Set(["IF", "IFS", "IFERROR", "IFNA", "SWITCH", "ROW", "COLUMN", "ROWS", "COLUMNS", "TEXT", "TODAY", "NOW"]);
export const known = (name) => name in FN || LAZY.has(name);

/**
 * A calculator over sheets: [{ name, rows: [[raw, …], …] }], raw being null, a number, text, true/false or "=formula".
 * value(sheetIndex, r, c) gives the calculated value.
 */
export class Calculator {
	constructor(sheets, { names = {}, format = (v) => String(v), now = new Date() } = {}) {
		Object.assign(this, { sheets, format, now });
		this.names = new Map(Object.entries(names).map(([k, v]) => [k.toUpperCase(), v]));
		this.done = sheets.map(() => new Map());
		this.unknown = new Set(); // functions left to Excel
		this.broken = new Map(); // formula text → why it cannot be read
	}
	#sheet(name, here) {
		if (name === undefined) return here;
		const i = this.sheets.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
		return i < 0 ? stop(REF) : i;
	}
	value(si, r, c) {
		const raw = this.sheets[si].rows[r]?.[c] ?? null;
		if (typeof raw !== "string" || raw[0] !== "=") return raw;
		const key = r * 16384 + c;
		const map = this.done[si];
		if (map.has(key)) return map.get(key);
		map.set(key, CYCLE);
		let v;
		try {
			v = one(this.#deref(this.#eval(parseFormula(raw), { si, r, c })));
			if (v === undefined || v === null) v = 0;
			if (typeof v === "number" && !Number.isFinite(v)) v = Math.abs(v) === Infinity ? 0 : NUM;
		} catch (e) {
			if (e instanceof Stop) v = e.value;
			else if (e instanceof RangeError) v = UNKNOWN; // a chain too long to follow here
			else (v = NAME), this.broken.set(raw, e.message);
		}
		map.set(key, v);
		return v;
	}
	#deref(v) {
		if (!v || typeof v !== "object" || v.k !== "ref") return v;
		const si = v.si;
		if (v.r1 === v.r2 && v.c1 === v.c2) return this.value(si, v.r1, v.c1);
		const rows = this.sheets[si].rows;
		const r2 = Math.min(v.r2, v.r2 === Infinity ? rows.length - 1 : v.r2);
		const c2 = v.c2 === Infinity ? Math.max(0, ...rows.map((r) => (r?.length || 0) - 1)) : v.c2;
		if ((r2 - v.r1 + 1) * (c2 - v.c1 + 1) > 2e6) stop(UNKNOWN);
		const out = [];
		for (let r = v.r1; r <= Math.max(r2, v.r1); r++) {
			const row = [];
			for (let c = v.c1; c <= Math.max(c2, v.c1); c++) row.push(this.value(si, r, c));
			out.push(row);
		}
		return out;
	}
	#eval(n, at) {
		if (n.k === "val") return n.v;
		if (n.k === "ref") return { ...n, si: this.#sheet(n.sheet, at.si) };
		if (n.k === "name") {
			const def = this.names.get(n.name);
			return def === undefined ? stop(NAME) : typeof def === "string" ? this.#eval(parseFormula(def), at) : def;
		}
		const val = (x) => this.#deref(this.#eval(x, at));
		if (n.k === "un") return each((v) => (n.op === "-" ? -num(v) : v), val(n.a));
		if (n.k === "pct") return each((v) => num(v) / 100, val(n.a));
		if (n.k === "bin") return each(OPS[n.op], val(n.a), val(n.b));
		const { name, args } = n;
		const soft = (x) => guard(() => val(x));
		switch (name) {
			case "IF": {
				const t = val(args[0]);
				if (Array.isArray(t)) return each((c, a, b) => (bool(c) ? a : b), t, args[1] ? soft(args[1]) : true, args[2] ? soft(args[2]) : false);
				return bool(t) ? (args[1] ? val(args[1]) : true) : args[2] ? val(args[2]) : false;
			}
			case "IFS":
				for (let i = 0; i + 1 < args.length; i += 2) if (bool(val(args[i]))) return val(args[i + 1]);
				return NA;
			case "IFERROR":
			case "IFNA": {
				const v = soft(args[0]);
				const bad = one(v) instanceof CellError && (name === "IFERROR" || one(v).code === "#N/A");
				return bad ? val(args[1] || { k: "val", v: "" }) : v;
			}
			case "SWITCH": {
				const v = one(val(args[0]));
				for (let i = 1; i + 1 < args.length; i += 2) if (compare(v, one(val(args[i]))) === 0) return val(args[i + 1]);
				return args.length % 2 === 0 ? val(args.at(-1)) : NA;
			}
			case "ROW":
			case "COLUMN": {
				const v = args[0] ? this.#eval(args[0], at) : { r1: at.r, r2: at.r, c1: at.c, c2: at.c };
				const row = name === "ROW";
				const from = row ? v.r1 : v.c1;
				const to = row ? v.r2 : v.c2;
				if (from === to || to === Infinity) return from + 1;
				const list = Array.from({ length: to - from + 1 }, (_, i) => from + 1 + i);
				return row ? list.map((x) => [x]) : [list];
			}
			case "ROWS":
				return grid(val(args[0])).length;
			case "COLUMNS":
				return grid(val(args[0]))[0].length;
			case "TEXT":
				return this.format(num(val(args[0])), str(val(args[1])));
			case "TODAY":
			case "NOW": {
				const d = this.now;
				const day = toSerial(d.getFullYear(), d.getMonth(), d.getDate());
				return name === "TODAY" ? day : day + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
			}
		}
		if (!Object.hasOwn(FN, name)) {
			this.unknown.add(name);
			stop(UNKNOWN);
		}
		const vals = args.map(SEES_ERRORS.has(name) ? soft : val);
		if (!SEES_ERRORS.has(name)) for (const v of vals) if (isErr(v)) stop(v);
		// SUM of nothing is 0, not infinite.
		const r = FN[name](...vals);
		return (name === "MIN" || name === "MAX") && !Number.isFinite(r) ? 0 : r;
	}
}

// Functions that came after Excel 2007 carry a prefix in the file, or Excel shows #NAME?.
const NEWER = new Set("XLOOKUP XMATCH IFS SWITCH MAXIFS MINIFS TEXTJOIN CONCAT IFNA DAYS XOR ISOWEEKNUM STDEV.S STDEV.P VAR.S VAR.P MODE.SNGL MODE.MULT PERCENTILE.INC PERCENTILE.EXC QUARTILE.INC QUARTILE.EXC RANK.EQ RANK.AVG CEILING.MATH FLOOR.MATH NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV T.TEST T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T CHISQ.TEST CHISQ.DIST CHISQ.DIST.RT F.TEST F.DIST F.DIST.RT Z.TEST CONFIDENCE.NORM CONFIDENCE.T COVARIANCE.P COVARIANCE.S BINOM.DIST POISSON.DIST EXPON.DIST LET LAMBDA NUMBERVALUE FORECAST.LINEAR SHEET SHEETS FORMULATEXT".split(" "));
export const SPILLING = new Set(["FILTER", "UNIQUE", "SORT", "SORTBY", "SEQUENCE", "RANDARRAY", "VSTACK", "HSTACK", "TEXTSPLIT", "TOCOL", "TOROW", "TAKE", "DROP", "LET", "LAMBDA"]);
/** The formula as it stands in the file: without "=", newer functions with their prefix, commas between arguments. */
export function fileFormula(text) {
	let out = "";
	const src = String(text).replace(/^=/, "");
	for (const part of src.split(/("(?:[^"]|"")*"|'(?:[^']|'')+'!)/)) out += /^["']/.test(part) ? part : part.replace(/([A-Za-z][\w.]*)(?=\s*\()/g, (m) => (NEWER.has(m.toUpperCase()) ? `_xlfn.${m.toUpperCase()}` : m)).replace(/(^|[^.\w])(?:_xlfn\.){2,}/g, "$1_xlfn.");
	return out;
}
/** Names of the functions a formula calls. */
export const functionsIn = (text) => [...String(text).replace(/"(?:[^"]|"")*"/g, "").matchAll(/([A-Za-z][\w.]*)\s*\(/g)].map((m) => m[1].toUpperCase().replace(/^_XLFN\./, ""));
