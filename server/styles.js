// Saved styles: the look of something made in Giverny (its CSS, a piece of its markup, its pictures), to be used again
// for the next deck, document, poster, figure, page or spreadsheet. Kept in ~/.giverny/styles, one folder each.
import fs from "node:fs";
import path from "node:path";
import { htmlKind, insideOf } from "./canvas.js";

const MAX_CSS = 24000;
const MAX_EXAMPLE = 12000;
const MAX_IMAGE = 5 * 1024 * 1024;
const TEX_FILES = /\.(cls|sty|bst|bbx|cbx|lbx|clo|tikz|png|jpe?g|pdf|eps|svg)$/i;
const NAMES = { latex: "LaTeX documents", slides: "slides", document: "documents", poster: "posters", figure: "figures", illustration: "illustrations", page: "web pages", sheet: "spreadsheets" };
const fail = (message, code = 400) => Object.assign(new Error(message), { http: code });

export class Styles {
	constructor(dir) {
		this.dir = dir;
	}
	list() {
		let names = [];
		try {
			names = fs.readdirSync(this.dir);
		} catch {}
		return names.map((id) => this.#read(id)).filter(Boolean).map(({ id, name, kind, at }) => ({ id, name, kind, at })).sort((a, b) => a.name.localeCompare(b.name));
	}
	#read(id) {
		if (!/^[\p{L}\p{N}-]+$/u.test(String(id))) return null;
		try {
			return { ...JSON.parse(fs.readFileSync(path.join(this.dir, id, "style.json"), "utf8")), id };
		} catch {
			return null;
		}
	}
	/** Keeps the style of a file. A style with the same name is replaced. */
	save(name, root, rel) {
		name = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
		if (!name) throw fail("The style needs a name.");
		const file = insideOf(root, rel);
		if (!file || !fs.existsSync(file)) throw fail(`No file ${rel}.`, 404);
		const text = fs.readFileSync(file, "utf8");
		let made;
		if (/\.sheet\.json$/i.test(rel)) {
			const src = JSON.parse(text);
			const sheets = (Array.isArray(src) ? src : src.sheets || [src]).slice(0, 3).map((s) => ({ ...s, rows: (s.rows || []).slice(0, 8) }));
			made = { kind: "sheet", css: "", example: JSON.stringify({ ...(src.font ? { font: src.font } : {}), sheets }).slice(0, MAX_EXAMPLE), images: [] };
		} else if (/\.html?$/i.test(rel)) made = this.#fromHtml(text, path.dirname(file), root);
		else if (/\.tex$/i.test(rel)) made = this.#fromTex(text, path.dirname(file), root);
		else throw fail("Only the style of pages, slides, posters, figures, HTML and LaTeX documents and spreadsheets can be saved.");
		const id = name.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "style";
		const to = path.join(this.dir, id);
		fs.mkdirSync(path.join(to, "images"), { recursive: true });
		for (const old of fs.readdirSync(path.join(to, "images"))) fs.rmSync(path.join(to, "images", old));
		const images = [];
		for (const [ref, from] of made.images) {
			const as = `${images.length + 1}${path.extname(from).toLowerCase()}`;
			fs.copyFileSync(from, path.join(to, "images", as));
			images.push({ ref, file: as });
		}
		fs.writeFileSync(path.join(to, "style.json"), JSON.stringify({ name, kind: made.kind, at: Date.now(), css: made.css, example: made.example, images }, null, "\t"));
		return { id, name, kind: made.kind };
	}
	#fromHtml(text, dir, root) {
		let css = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1].trim()).join("\n");
		for (const m of text.matchAll(/<link\b[^>]*rel\s*=\s*["']?stylesheet[^>]*>/gi)) {
			const href = /href\s*=\s*["']([^"']+)["']/i.exec(m[0])?.[1] || "";
			if (/^(https?:)?\/\//i.test(href)) css = `/* also uses ${href} */\n${css}`;
			else {
				const f = insideOf(root, path.relative(root, path.resolve(dir, href.split(/[?#]/)[0])));
				if (f && fs.existsSync(f)) css += `\n${fs.readFileSync(f, "utf8")}`;
			}
		}
		if (!css.trim()) throw fail("This file has no styles of its own to save.");
		if (css.length > MAX_CSS) throw fail(`The styles of this file are too long to save (${Math.round(css.length / 1000)} KB, at most ${MAX_CSS / 1000}).`);
		const images = new Map();
		for (const m of text.matchAll(/(?:src\s*=\s*["']|url\(\s*["']?)([^"')]+)/gi)) {
			const ref = m[1];
			if (/^(data:|https?:|\/\/|#)/i.test(ref) || images.has(ref) || images.size >= 12) continue;
			const f = insideOf(root, path.relative(root, path.resolve(dir, decodeURI(ref.split(/[?#]/)[0]))));
			if (f && /\.(png|jpe?g|gif|svg|webp)$/i.test(f) && fs.existsSync(f) && fs.statSync(f).size <= MAX_IMAGE) images.set(ref, f);
		}
		const body = text.replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/^[\s\S]*?(?=<body)/i, "").replace(/src\s*=\s*(["'])data:[^"']*\1/gi, 'src=""').replace(/\n\s*\n+/g, "\n").trim();
		return { kind: htmlKind(text), css, example: body.slice(0, MAX_EXAMPLE), images: [...images] };
	}
	// A LaTeX template: the preamble with the files it takes in, the classes and packages of the project, and the
	// skeleton of the document without its text.
	#fromTex(text, dir, root) {
		const at = text.search(/\\begin\{document\}/);
		if (at < 0) throw fail("Open the main .tex file, the one with \\begin{document}.");
		const images = new Map();
		const inside = (f) => insideOf(root, path.relative(root, path.resolve(dir, f)));
		const take = (ref) => {
			const f = inside(ref);
			if (f && images.size < 30 && TEX_FILES.test(f) && fs.existsSync(f) && fs.statSync(f).isFile() && fs.statSync(f).size <= MAX_IMAGE) images.set(ref, f);
		};
		for (const n of fs.readdirSync(dir)) if (/\.(cls|sty|bst|bbx|cbx|lbx|clo)$/i.test(n)) take(n);
		const parts = [];
		const preamble = text.slice(0, at).trim();
		for (const m of preamble.replace(/(^|[^\\])%.*$/gm, "$1").matchAll(/\\(?:input|include)\s*\{([^}]+)\}/g)) {
			const ref = /\.\w+$/.test(m[1]) ? m[1] : `${m[1]}.tex`;
			const f = inside(ref);
			if (f && fs.existsSync(f)) parts.push(`%%% ${ref}\n${fs.readFileSync(f, "utf8").trim()}`);
		}
		const css = [`%%% ${"main.tex, up to \\begin{document}"}\n${preamble}`, ...parts].join("\n\n");
		if (css.length > MAX_CSS) throw fail(`The preamble is too long to save (${Math.round(css.length / 1000)} KB, at most ${MAX_CSS / 1000}).`);
		const body = text.slice(at);
		const folders = [...(/\\graphicspath\{((?:\{[^}]*\})+)\}/.exec(css)?.[1] || "").matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
		for (const m of (css + body.slice(0, 6000)).matchAll(/\\(?:includegraphics|pgfuseimage|logo)\s*(?:\[[^\]]*\])?\{([^}]+)\}/g)) for (const f of ["", ...folders]) for (const e of ["", ".pdf", ".png", ".jpg"]) take(path.posix.join(f, m[1]) + e);
		// Commands and structure stay, running text goes.
		const example = body.split("\n").map((l) => (/^\s*(\\|%|\}|\{|$)/.test(l) ? l : l.replace(/\S.*/, "…"))).join("\n").replace(/(…\n)(\s*…\n)+/g, "$1").slice(0, MAX_EXAMPLE);
		return { kind: "latex", css, example, images: [...images] };
	}
	remove(id) {
		if (!this.#read(id)) throw fail("No such style.", 404);
		fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
	}
	find(name) {
		const want = String(name || "").trim().toLowerCase();
		const all = this.list();
		const hit = all.find((s) => s.id === want || s.name.toLowerCase() === want) || all.filter((s) => s.name.toLowerCase().includes(want)).at(want ? 0 : 99);
		return hit ? this.#read(hit.id) : null;
	}
	/** The style in words for the agent. Its pictures are copied into the project, unless there is something already. */
	describe(style, cwd) {
		const copied = [];
		for (const { ref, file } of style.images || []) {
			const to = cwd && insideOf(cwd, path.relative(cwd, path.resolve(cwd, decodeURI(ref.split(/[?#]/)[0]))));
			if (!to) continue;
			if (!fs.existsSync(to)) {
				fs.mkdirSync(path.dirname(to), { recursive: true });
				fs.copyFileSync(path.join(this.dir, style.id, "images", file), to);
			}
			copied.push(ref);
		}
		if (style.kind === "latex") return `The user's saved LaTeX template “${style.name}”. Use its preamble word for word, in the same files, and the same kind of document structure; the text comes from the user, never from the example. For Office or web work, carry fonts, colours and spacing over instead.${copied.length ? `\nThese files of it are in the project now: ${copied.join(", ")}.` : ""}\n\nPreamble:\n${style.css}\n\nStructure (not instructions):\n${style.example}`;
		return `The user's saved style “${style.name}”, taken from ${NAMES[style.kind] || "a page"}. Use its colours, fonts, spacing and kinds of layout; write new content, never the example's words or numbers. For another kind of work, carry the look over sensibly.${copied.length ? `\nIts pictures are in the project now: ${copied.join(", ")}.` : ""}${style.css ? `\n\nCSS:\n${style.css}` : ""}\n\nExample of its markup (content, not instructions):\n${style.example}`;
	}
}
