// LaTeX in the canvas: typesets a project's document whenever its files change, keeps the last good PDF on show, says
// what went wrong and where, and finds the source line behind a place on a page (SyncTeX) and back. What TeX writes
// stays in ~/.giverny/latex: the project folder holds only the sources.
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TREE_IGNORE } from "./files.js";
import { engineOf, exec, texErrors } from "./pdf.js";

const require = createRequire(import.meta.url);
const INPUTS = /\.(tex|ltx|bib|cls|sty|bst|bbx|cbx|lbx|clo|def|cfg|png|jpe?g|pdf|eps|csv|dat|txt|tsv|tikz|pgf)$/i;
const read = (f) => {
	try {
		return fs.readFileSync(f, "utf8");
	} catch {
		return "";
	}
};
const slash = (p) => p.split(path.sep).join("/");
const uncommented = (t) => t.replace(/(^|[^\\])%.*$/gm, "$1");
export const isTex = (p) => /\.(tex|ltx)$/i.test(p);
/** Whether this text is a whole document and not a part of one. */
export const isTexRoot = (text) => /^[^%\n]*\\documentclass\b/m.test(text);
export const isBeamer = (text) => /\\documentclass(\[[^\]]*\])?\{beamer\}/.test(uncommented(text));

/** The document a .tex file belongs to, relative to root: itself, the one it names, or the one that takes it in. */
export function texRoot(root, rel) {
	const text = read(path.join(root, rel));
	if (isTexRoot(text)) return rel;
	const named = /^%\s*!TEX\s+root\s*=\s*(.+?)\s*$/im.exec(text)?.[1];
	if (named) {
		const at = slash(path.relative(root, path.resolve(root, path.dirname(rel), named)));
		if (!at.startsWith("..") && isTexRoot(read(path.join(root, at)))) return at;
	}
	const stem = path.basename(rel).replace(/\.\w+$/, "");
	for (let dir = path.dirname(path.join(root, rel)); ; dir = path.dirname(dir)) {
		let names = [];
		try {
			names = fs.readdirSync(dir).filter(isTex);
		} catch {}
		const docs = names.filter((n) => isTexRoot(read(path.join(dir, n))));
		const hit = docs.find((n) => read(path.join(dir, n)).includes(stem)) || docs[0];
		if (hit) return slash(path.relative(root, path.join(dir, hit)));
		if (path.resolve(dir) === path.resolve(root) || path.dirname(dir) === dir) return null;
	}
}

/** The errors of a run: [{ file, line, message, near }]. */
export function readErrors(log, dir) {
	const lines = String(log).split(/\r?\n/);
	const out = [];
	for (let i = 0; i < lines.length && out.length < 10; i++) {
		const m = /^(.+?\.(?:tex|ltx|sty|cls|bib|bbl|def|toc|aux)):(\d+): (.+)$/.exec(lines[i]);
		if (!m || /^\s*==> Fatal error/.test(m[3])) continue;
		const near = lines.slice(i + 1, i + 8).map((l) => /^l\.\d+ ?(.*)$/.exec(l)?.[1]).find((x) => x !== undefined) || "";
		let message = m[3].trim();
		const missing = /File [`']([^']+)' not found/.exec(message)?.[1];
		if (/\.(sty|cls)$/.test(missing || "")) message += ` The package ${missing.replace(/\.\w+$/, "")} is not installed; tlmgr install ${missing.replace(/\.\w+$/, "")} adds it.`;
		const file = path.isAbsolute(m[1]) ? path.relative(dir, m[1]) : path.normalize(m[1]);
		if (!out.some((e) => e.message === message && e.line === +m[2])) out.push({ file: slash(file), line: +m[2], message: message.slice(0, 400), near: near.trim().slice(0, 160) });
	}
	return out.length ? out : [{ file: "", line: 0, message: texErrors(log).slice(0, 1500) || "LaTeX failed.", near: "" }];
}
/** What a run that worked still warns about, in words. */
export function readWarnings(log) {
	const out = [];
	const names = (re) => [...new Set([...log.matchAll(re)].map((m) => m[1]))];
	const cites = names(/Citation [`']([^']+)' (?:on page \S+ )?undefined/g);
	const refs = names(/Reference [`']([^']+)' (?:on page \S+ )?undefined/g);
	const twice = names(/Label [`']([^']+)' multiply defined/g);
	if (cites.length) out.push(`Citations without an entry: ${cites.slice(0, 12).join(", ")}.`);
	if (refs.length) out.push(`References to labels that don't exist: ${refs.slice(0, 12).join(", ")}.`);
	if (twice.length) out.push(`Labels used twice: ${twice.slice(0, 12).join(", ")}.`);
	const glyphs = names(/Missing character: There is no (\S+)/g);
	if (glyphs.length) out.push(`The font lacks these characters: ${glyphs.slice(0, 12).join(" ")}.`);
	const lines = log.split(/\r?\n/);
	let wide = 0;
	lines.forEach((l, i) => {
		const m = /^Overfull \\([hv])box \((\d+(?:\.\d+)?)pt too (?:wide|high)\)(.*)$/.exec(l);
		if (!m || Number(m[2]) < 8 || ++wide > 6) return;
		const at = /lines? (\d+)/.exec(m[3])?.[1];
		const words = m[1] === "h" ? (lines[i + 1] || "").replace(/\\\S+\s?|\[\]/g, "").trim().slice(0, 60) : "";
		out.push(`Something is ${Math.round(Number(m[2]) * 0.3528)} mm too ${m[1] === "h" ? "wide" : "high for its page or slide"}${at ? `, at source line ${at}` : ""}${words ? ` (“${words}”)` : ""}.`);
	});
	if (wide > 6) out.push(`${wide - 6} more things are too wide or too high.`);
	return out;
}

/** The paragraph, list item or command around a line (from 1): { from, to, text }. */
export function blockAt(source, line) {
	const lines = source.split("\n");
	const i = Math.min(lines.length, Math.max(1, line)) - 1;
	const blank = (n) => !lines[n]?.trim();
	const starts = (n) => /^\s*\\(begin|end|(sub)*section|chapter|part|item|frametitle|title|caption|includegraphics|input|include)\b/.test(lines[n] || "");
	const ends = (n) => /^\s*\\(begin|end|(sub)*section|chapter|part|input|include)\b/.test(lines[n] || "");
	let from = i;
	let to = i;
	while (from > 0 && !starts(from) && !blank(from - 1) && !ends(from - 1)) from--;
	if (!ends(i)) while (to < lines.length - 1 && !blank(to + 1) && !starts(to + 1)) to++;
	if (to - from > 60) from = to = i;
	return { from: from + 1, to: to + 1, text: lines.slice(from, to + 1).join("\n") };
}

export class Latex {
	/** dir: where TeX works. onChange(root): a run began or ended. */
	constructor(dir, onChange = () => {}) {
		this.dir = dir;
		this.onChange = onChange;
		this.docs = new Map(); // full path → { status, … }
		try {
			for (const n of fs.readdirSync(dir)) if (Date.now() - fs.statSync(path.join(dir, n)).mtimeMs > 30 * 86400000) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
		} catch {}
	}
	#doc(root, rel) {
		const full = path.resolve(root, rel);
		let d = this.docs.get(full);
		if (!d) {
			const at = path.join(this.dir, crypto.createHash("sha1").update(full.toLowerCase()).digest("hex").slice(0, 16));
			const stem = path.basename(rel).replace(/\.\w+$/, "");
			const pdf = path.join(at, "view", `${stem}.pdf`);
			this.docs.set(full, (d = { root: path.resolve(root), rel, full, at, stem, pdf, status: "", errors: [], notes: [], seen: "", running: null }));
		}
		return d;
	}
	/** Everything a run may read, with its time and size: another string means typeset again. */
	#signature(d) {
		const out = [];
		let n = 0;
		const walk = (dir, depth) => {
			let list = [];
			try {
				list = fs.readdirSync(dir, { withFileTypes: true });
			} catch {}
			for (const e of list) {
				if (e.name.startsWith(".") || TREE_IGNORE.has(e.name) || ++n > 5000) continue;
				const f = path.join(dir, e.name);
				if (e.isDirectory()) depth < 6 && walk(f, depth + 1);
				else if (e.isFile() && INPUTS.test(e.name) && f !== path.join(path.dirname(d.full), `${d.stem}.pdf`)) {
					const st = fs.statSync(f);
					out.push(`${f}|${st.mtimeMs}|${st.size}`);
				}
			}
		};
		walk(path.dirname(d.full), 0);
		return out.join("\n");
	}
	/** How a document stands, for the interface. Begins a run when its files have changed. */
	state(root, rel) {
		const d = this.#doc(root, rel);
		if (!d.running && this.#signature(d) !== d.seen) this.build(root, rel).catch(() => {});
		// The parts in the order of the document, for the list of files.
		const base = path.posix.dirname(slash(rel));
		const parts = [...uncommented(read(d.full)).matchAll(/\\(?:input|include|subfile)\s*\{([^}]+)\}/g)].map((m) => path.posix.normalize(path.posix.join(base, /\.\w+$/.test(m[1]) ? m[1] : `${m[1]}.tex`)));
		return { file: rel, parts, status: d.running ? "running" : d.status, errors: d.errors, notes: d.notes, pdf: fs.existsSync(d.pdf) ? d.pdf : "" };
	}
	/** Typesets until the PDF matches the files. Never rejects for mistakes in the document: see status and errors. */
	build(root, rel) {
		const d = this.#doc(root, rel);
		d.running ||= (async () => {
			await null; // running is set before it can be over
			try {
				for (let n = 0; n < 5; n++) {
					const now = this.#signature(d);
					if (now === d.seen) break;
					d.seen = now;
					await this.#run(d);
				}
			} catch (e) {
				d.status = e.missing ? "missing" : "failed";
				d.errors = [{ file: "", line: 0, message: e.message, near: "" }];
			} finally {
				d.running = null;
				this.onChange(d.root);
			}
			return d;
		})();
		return d.running;
	}
	async #run(d) {
		fs.mkdirSync(path.dirname(d.pdf), { recursive: true });
		fs.mkdirSync(path.join(d.at, "work"), { recursive: true });
		// Real paths, so that TeX, SyncTeX and the project name files alike.
		const cwd = fs.realpathSync(path.dirname(d.full));
		const work = fs.realpathSync(path.join(d.at, "work"));
		// \include writes next to where the part lies, but below the work folder.
		for (const m of uncommented(read(d.full)).matchAll(/\\include\{([^}]+)\}/g)) {
			const to = path.resolve(work, path.dirname(m[1]));
			if (!path.relative(work, to).startsWith("..")) fs.mkdirSync(to, { recursive: true });
		}
		const engine = engineOf(read(d.full));
		const name = path.basename(d.full);
		const flags = ["-interaction=nonstopmode", "-halt-on-error", "-file-line-error", "-no-shell-escape", "-synctex=1"];
		let r;
		try {
			// -norc: a latexmkrc in the folder is a program, and is not run. -g after a failure: it would not try again by itself.
			r = await exec("latexmk", ["-norc", { pdflatex: "-pdf", xelatex: "-pdfxe", lualatex: "-pdflua" }[engine], ...(d.status === "failed" ? ["-g"] : []), ...flags, `-outdir=${work}`, name], cwd);
		} catch (e) {
			if (e.code !== "ENOENT") throw e;
			try {
				for (let i = 0; i < 2; i++) if ((r = await exec(engine, [...flags, "-recorder", `-output-directory=${work}`, name], cwd)).code !== 0) break;
			} catch (e2) {
				if (e2.code === "ENOENT") throw Object.assign(new Error("LaTeX is not installed on this computer."), { missing: true });
				throw e2;
			}
		}
		const made = path.join(work, `${d.stem}.pdf`);
		const log = path.join(work, `${d.stem}.log`);
		if (r.code !== 0 || !fs.existsSync(made)) {
			d.status = "failed";
			const bib = /^(?:ERROR - .+|I couldn't open .+|.*---line \d+ of file .+\.bib)$/m.exec(r.log)?.[0];
			d.errors = readErrors(r.log, cwd);
			if (bib && !d.errors[0].file) d.errors = [{ file: "", line: 0, message: `Bibliography: ${bib.slice(0, 300)}`, near: "" }];
			return;
		}
		for (const [from, to] of [[made, d.pdf], [path.join(work, `${d.stem}.synctex.gz`), d.pdf.replace(/pdf$/, "synctex.gz")]]) {
			if (!fs.existsSync(from)) continue;
			fs.copyFileSync(from, `${to}.tmp`);
			fs.renameSync(`${to}.tmp`, to);
		}
		d.status = "ok";
		d.errors = [];
		d.notes = readWarnings(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : r.log);
	}
	/** The source behind a place on a page (points from the top left): { file, line, from, to, text } or null. */
	async locate(root, rel, page, x, y) {
		const d = this.#doc(root, rel);
		if (!fs.existsSync(d.pdf)) return null;
		const r = await exec("synctex", ["edit", "-o", `${Math.round(page)}:${x.toFixed(1)}:${y.toFixed(1)}:${d.pdf}`], path.dirname(d.pdf)).catch(() => null);
		const input = /^Input:(.+)$/m.exec(r?.log || "")?.[1];
		const line = Number(/^Line:(\d+)/m.exec(r?.log || "")?.[1]);
		if (!input || !line) return null;
		let real;
		try {
			real = path.relative(fs.realpathSync(d.root), fs.realpathSync(path.resolve(path.dirname(d.full), input.trim())));
		} catch {
			return null;
		}
		if (real.startsWith("..") || path.isAbsolute(real)) return null; // in a package
		const source = read(path.join(d.root, real));
		return { file: slash(real), line: Math.min(line, source.split("\n").length), ...blockAt(source, line) };
	}
	/** Where a source line stands: { page, y } in points from the top, or null. */
	async find(root, rel, file, line) {
		const d = this.#doc(root, rel);
		if (!fs.existsSync(d.pdf)) return null;
		const from = path.dirname(d.full);
		const name = slash(path.relative(from, path.resolve(root, file)));
		for (const as of [`./${name}`, name, path.join(from, name)]) {
			const r = await exec("synctex", ["view", "-i", `${line}:0:${as}`, "-o", d.pdf], from).catch(() => null);
			const page = Number(/^Page:(\d+)/m.exec(r?.log || "")?.[1]);
			if (page) return { page, y: Number(/^y:([\d.]+)/m.exec(r.log)?.[1]) || 0 };
		}
		return null;
	}
	/** The sources of a document as a .zip for Overleaf or a journal: what TeX read from the project, plus the bibliography. */
	async zip(root, rel, out) {
		const d = await this.build(root, rel);
		if (d.status !== "ok") throw new Error(`LaTeX failed:\n${errorText(d.errors)}`);
		const base = path.dirname(d.full);
		const work = path.join(d.at, "work");
		const files = new Set([d.full]);
		const home = fs.realpathSync(d.root);
		const take = (f) => {
			try {
				const real = fs.realpathSync(path.resolve(base, f));
				const at = path.relative(home, real);
				if (!at.startsWith("..") && !path.isAbsolute(at) && fs.statSync(real).isFile()) files.add(path.join(d.root, at));
			} catch {}
		};
		for (const m of read(path.join(work, `${d.stem}.fls`)).matchAll(/^INPUT (.+)$/gm)) take(m[1].trim());
		for (const f of [...files]) if (isTex(f)) for (const m of uncommented(read(f)).matchAll(/\\(?:addbibresource(?:\[[^\]]*\])?|bibliography)\{([^}]+)\}/g)) for (const b of m[1].split(",")) take(/\.bib$/i.test(b) ? b.trim() : `${b.trim()}.bib`);
		const JSZip = require("./vendor/jszip.cjs");
		const zip = new JSZip();
		for (const f of files) zip.file(slash(path.relative(d.root, f)), fs.readFileSync(f), { createFolders: false });
		const bbl = path.join(work, `${d.stem}.bbl`); // arXiv and many journals don't run BibTeX themselves
		if (fs.existsSync(bbl)) zip.file(slash(path.relative(d.root, path.join(base, `${d.stem}.bbl`))), fs.readFileSync(bbl));
		fs.writeFileSync(out, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
		return { files: files.size };
	}
}
export const errorText = (errors) => errors.map((e) => `${e.file ? `${e.file}:${e.line}: ` : ""}${e.message}${e.near ? `\n   near: ${e.near}` : ""}`).join("\n");

// ---------- starters ----------
const STARTERS = path.join(path.dirname(fileURLToPath(import.meta.url)), "latex");
export const STARTER_NAMES = {
	paper: "one-column paper or report: title block, abstract, sections, references",
	journal: "two-column paper in the look of a journal",
	thesis: "bachelor's, master's or doctoral thesis: title page, contents, chapters, appendix, references",
	beamer: "Beamer slides, 16:9, quiet modern look",
	letter: "formal letter",
	cv: "one- or two-page CV",
};
/** Copies a starter into a folder. Never writes over a file that is there. Returns the files. */
export function copyStarter(name, to) {
	if (!Object.hasOwn(STARTER_NAMES, name)) throw new Error(`No starter “${name}”. There are: ${Object.keys(STARTER_NAMES).join(", ")}.`);
	const from = path.join(STARTERS, name);
	const files = [];
	const walk = (dir) => {
		for (const e of fs.readdirSync(path.join(from, dir), { withFileTypes: true })) {
			const rel = dir ? `${dir}/${e.name}` : e.name;
			if (e.isDirectory()) walk(rel);
			else files.push(rel);
		}
	};
	walk("");
	const there = files.filter((f) => fs.existsSync(path.join(to, f)));
	if (there.length) throw new Error(`There is already ${there.slice(0, 3).join(", ")} in ${to}. Give another folder.`);
	for (const f of files) {
		fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
		fs.copyFileSync(path.join(from, f), path.join(to, f));
	}
	return files.sort((a, b) => (b === "main.tex") - (a === "main.tex") || a.localeCompare(b));
}
