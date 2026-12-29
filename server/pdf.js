// Makes PDFs for the agent's create_pdf tool: HTML and Markdown are printed by the headless browser,
// LaTeX is compiled with the TeX installed on this computer. No libraries to install.
import { withParts } from "./parts.js";
import { pinData, withPlots } from "./plotdata.js";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { renderMarkdown } from "../public/markdown.js";
import { scratchTab } from "./docs.js";

// Charts and slide sizes, for sources that use them (public/charts.js).
/** In the page: what its charts and drawings have to say. */
export const REPORT = "[...(window.__givernyCharts?.errors || []), ...(window.__givernyCharts?.notes || []), ...(window.__givernyDrawing?.check() || [])]";
const CHARTS = () => `<script>${["charts", "drawing"].map((f) => fs.readFileSync(new URL(`../public/${f}.js`, import.meta.url), "utf8")).join("\n")}</script>`;
const MM = 1 / 25.4;
const SIZES = { a3: [297, 420], a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6], slides: [338.67, 190.5] };
export const PDF_SIZES = Object.keys(SIZES);
const FORMATS = { html: "html", htm: "html", md: "markdown", markdown: "markdown", tex: "latex" };
const TEX_DIRS = process.platform === "darwin" ? ["/Library/TeX/texbin", "/opt/homebrew/bin", "/usr/local/bin"] : [];
export const texEnv = () => ({ ...process.env, max_print_line: "1000", PATH: [process.env.PATH, ...TEX_DIRS].filter(Boolean).join(path.delimiter) });

// The look of a Markdown document in print. HTML sources bring their own styles.
const PRINT_CSS = `
body { font: 10.5pt/1.5 "Charter", "Georgia", "Cambria", serif; color: #1a1a1a; margin: 0; }
h1, h2, h3, h4 { font-family: "Helvetica Neue", "Segoe UI", Arial, sans-serif; line-height: 1.25; margin: 1.5em 0 .5em; break-after: avoid; }
h1 { font-size: 20pt; margin-top: 0; } h2 { font-size: 14pt; } h3 { font-size: 11.5pt; }
p { margin: 0 0 .7em; orphans: 3; widows: 3; } ul, ol { margin: 0 0 .7em; padding-left: 1.5em; } li.nested { margin-left: 1.5em; }
table { border-collapse: collapse; margin: 1em 0; font-size: 9.5pt; width: 100%; } tr { break-inside: avoid; } thead { display: table-header-group; }
th, td { text-align: left; vertical-align: top; padding: 4pt 7pt; border-bottom: .5pt solid #bbb; } thead th { border-bottom: 1pt solid #333; }
code { font: .88em "SF Mono", Menlo, Consolas, monospace; } .codebar { display: none; }
pre { background: #f5f5f3; padding: 8pt; border-radius: 3pt; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 9pt; }
blockquote { margin: 1em 0; padding-left: 1em; border-left: 2pt solid #bbb; color: #444; }
img { display: block; max-width: 100%; max-height: 220mm; margin: 1em auto; break-inside: avoid; } a { color: #1d4f91; text-decoration: none; }
`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The HTML page for a Markdown document. */
export function markdownPage(md, title = "") {
	const heading = /^#\s+(.+)$/m.exec(md)?.[1];
	return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title || heading || "Document")}</title><style>${PRINT_CSS}</style></head><body>${renderMarkdown(md, { print: true })}</body></html>`;
}

// Relative images and styles are looked up in the source's folder. Goes first in <head>, before anything that uses it.
export function withHead(html, dir, name, more = "") {
	html = withPlots(withParts(html), dir);
	const tag = more + (/<base\s/i.test(html) ? "" : `<base href="${esc(pathToFileURL(dir + path.sep).href)}">`) + (/<title[\s>]/i.test(html) ? "" : `<title>${esc(name)}</title>`);
	const charset = /<meta[^>]+charset/i.test(html) ? "" : '<meta charset="utf-8">';
	if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + charset + tag);
	return /<html[^>]*>/i.test(html) ? html.replace(/<html[^>]*>/i, (m) => `${m}<head>${charset}${tag}</head>`) : `<!doctype html>${charset}${tag}${html}`;
}

/** The source of a document tool: a file, or text given with the call. { text, format, dir, name, source, out } */
export function sourceOf(a, cwd, ext) {
	const base = cwd || process.cwd();
	const source = a.source ? path.resolve(base, String(a.source)) : null;
	const hasText = typeof a.content === "string" && a.content.trim();
	if (!source === !hasText) throw new Error("Give either source (a file) or content.");
	if (source && !(fs.existsSync(source) && fs.statSync(source).isFile())) throw new Error(`No file at ${source}`);
	const format = source ? FORMATS[path.extname(source).slice(1).toLowerCase()] : a.format || (/^\s*</.test(a.content) ? "html" : "markdown");
	if (!["html", "markdown", "latex"].includes(format)) throw new Error("The source must be a .html or .md file.");
	if (!source && !a.output) throw new Error(`Give output, the path for the ${ext} file.`);
	const out = path.resolve(base, String(a.output || source.replace(/\.[^.\\/]+$/, ext)));
	if (path.extname(out).toLowerCase() !== ext) throw new Error(`output must end in ${ext}`);
	return { text: source ? fs.readFileSync(source, "utf8") : pinData(a.content, base, path.dirname(out)), format, dir: source ? path.dirname(source) : base, name: path.basename(out, ext), source, out };
}

async function printHtml(browser, html, baseDir, file, o) {
	const [w, h] = SIZES[o.pageSize];
	const margin = (o.margin ?? (o.pageSize === "slides" ? 0 : 20)) * MM;
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-pdf-"));
	try {
		// Opened as a file, not from the app's own address: scripts in the document can't reach the app.
		const page = path.join(tmp, "document.html");
		fs.writeFileSync(page, withHead(html, baseDir, path.basename(o.out, path.extname(o.out)), /class\s*=\s*["'][^"']*\b(chart|slide|poster|figure|illustration)\b|#part-|data-link=/i.test(html) ? CHARTS() : ""));
		return await scratchTab(browser, async ({ send, evalJs, goto }) => {
			await send("Emulation.setEmulatedMedia", { media: "print" });
			await goto(pathToFileURL(page).href);
			const missing = await evalJs(`(async () => {
				await document.fonts?.ready;
				const imgs = [...document.images];
				imgs.forEach((i) => (i.loading = "eager"));
				await Promise.race([Promise.all(imgs.map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 10000))]);
				return imgs.filter((i) => !i.naturalWidth).map((i) => (i.getAttribute("src") || "").slice(0, 120));
			})()`);
			// Posters and figures bring their own paper size.
			const own = await evalJs("window.__givernyPaper?.() || null");
			if (own) {
				const r = await send("Page.printToPDF", { paperWidth: own.w * MM, paperHeight: (own.h + (own.kind === "figure" ? 0.4 : 0)) * MM, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, printBackground: true, preferCSSPageSize: false, generateTaggedPDF: true, pageRanges: "1" });
				fs.writeFileSync(file, Buffer.from(r.data, "base64"));
				return [`Size: ${Math.round(own.w)} x ${Math.round(own.h)} mm.`, ...(missing?.length ? [`Images that could not be loaded: ${missing.join(", ")}`] : []), ...(own.tips || []), ...(own.over > 1 ? [`The content is ${own.over} mm too large for the page and is cut off. Make it shorter or smaller.`] : []), ...(await evalJs(REPORT))];
			}
			const r = await send("Page.printToPDF", {
				paperWidth: w * MM,
				paperHeight: h * MM,
				landscape: !!o.landscape,
				marginTop: margin,
				marginBottom: margin,
				marginLeft: margin,
				marginRight: margin,
				printBackground: true,
				preferCSSPageSize: true,
				generateTaggedPDF: true,
				generateDocumentOutline: true,
				displayHeaderFooter: !!o.pageNumbers,
				headerTemplate: "<span></span>",
				footerTemplate: '<div style="width:100%;text-align:center;font:8pt Helvetica,Arial,sans-serif;color:#666"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
			});
			fs.writeFileSync(file, Buffer.from(r.data, "base64"));
			return [...(missing?.length ? [`Images that could not be loaded: ${missing.join(", ")}`] : []), ...(await evalJs(REPORT))];
		});
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}

/** Runs a TeX program: { code, log }. Rejects with ENOENT when it is not installed. */
export function exec(cmd, args, cwd) {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { cwd, env: texEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
		let log = "";
		const add = (d) => (log = (log + d).slice(-200000));
		child.stdout.on("data", add);
		child.stderr.on("data", add);
		const t = setTimeout(() => {
			try {
				if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
				else process.kill(-child.pid, "SIGKILL"); // latexmk and the TeX it started
			} catch {}
			reject(new Error("LaTeX took longer than 3 minutes and was stopped."));
		}, 180000);
		child.on("error", (e) => (clearTimeout(t), reject(e)));
		child.on("close", (code) => (clearTimeout(t), resolve({ code, log })));
	});
}

/** The lines of a TeX log that say what went wrong. */
export function texErrors(log) {
	const lines = String(log).split(/\r?\n/);
	const out = [];
	for (let i = 0; i < lines.length && out.length < 24; i++) if (/^! |^.+\.(tex|sty|cls|bib):\d+: /.test(lines[i])) out.push(...lines.slice(i, i + 4).filter((l) => l.trim()));
	return [...new Set(out)].join("\n") || lines.filter((l) => l.trim()).slice(-15).join("\n");
}

/** The TeX program a document needs: what a "% !TEX program" line says, else xelatex for documents that load fonts of the system. */
export function engineOf(tex) {
	const said = /^%\s*!TEX\s+(?:TS-)?program\s*=\s*(\w+)/im.exec(tex)?.[1]?.toLowerCase();
	if (["pdflatex", "xelatex", "lualatex"].includes(said)) return said;
	const code = tex.replace(/(^|[^\\])%.*$/gm, "$1");
	if (/\\directlua|\{luacode\}/.test(code)) return "lualatex";
	return /\\usepackage(\[[^\]]*\])?\{[^}]*\b(fontspec|unicode-math|polyglossia|xeCJK)\b/.test(code) ? "xelatex" : "pdflatex";
}

async function compileTex(source, out, engine) {
	const build = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-tex-"));
	const cwd = path.dirname(source);
	const name = path.basename(source);
	const flags = ["-interaction=nonstopmode", "-halt-on-error", "-file-line-error", "-no-shell-escape"];
	const mode = { pdflatex: "-pdf", xelatex: "-pdfxe", lualatex: "-pdflua" }[engine];
	try {
		let r;
		try {
			// -norc: a latexmkrc in the folder is a program, and is not run.
			r = await exec("latexmk", ["-norc", mode, ...flags, `-outdir=${build}`, name], cwd);
		} catch (e) {
			if (e.code !== "ENOENT") throw e;
			try {
				for (let i = 0; i < 2; i++) if ((r = await exec(engine, [...flags, `-output-directory=${build}`, name], cwd)).code !== 0) break;
			} catch (e2) {
				if (e2.code === "ENOENT") throw new Error("No LaTeX found on this computer (TeX Live, MacTeX or MiKTeX). Write the document as HTML or Markdown instead, or ask the user to install it.");
				throw e2;
			}
		}
		const pdf = path.join(build, `${path.basename(name, path.extname(name))}.pdf`);
		if (r.code !== 0 || !fs.existsSync(pdf)) throw new Error(`LaTeX failed:\n${texErrors(r.log)}`);
		fs.copyFileSync(pdf, out);
		const notes = [];
		// The log file is the last run's; the output has the earlier runs too, where references are still open.
		const last = pdf.replace(/pdf$/, "log");
		if (fs.existsSync(last) && /There were undefined references/.test(fs.readFileSync(last, "latin1"))) notes.push("LaTeX reports undefined references or citations.");
		return notes;
	} finally {
		fs.rmSync(build, { recursive: true, force: true });
	}
}

/** Makes a PDF from a source file, or from text. Returns { file, notes }. */
export async function createPdf(browser, a, cwd) {
	const base = cwd || process.cwd();
	const source = a.source ? path.resolve(base, String(a.source)) : null;
	const hasText = typeof a.content === "string" && a.content.trim();
	if (!source === !hasText) throw new Error("Give either source (a .html, .md or .tex file) or content.");
	if (source && !(fs.existsSync(source) && fs.statSync(source).isFile())) throw new Error(`No file at ${source}`);
	const format = source ? FORMATS[path.extname(source).slice(1).toLowerCase()] : a.format || (/^\s*</.test(a.content) ? "html" : "markdown");
	if (!["html", "markdown", "latex"].includes(format)) throw new Error("The source must be a .html, .md or .tex file.");
	if (!source && !a.output) throw new Error("Give output, the path for the PDF.");
	const out = path.resolve(base, String(a.output || source.replace(/\.[^.\\/]+$/, ".pdf")));
	if (path.extname(out).toLowerCase() !== ".pdf") throw new Error("output must end in .pdf");
	const pageSize = String(a.page_size || "a4").toLowerCase();
	if (!SIZES[pageSize]) throw new Error(`page_size must be one of ${PDF_SIZES.join(", ")}.`);
	const margin = a.margin_mm === undefined ? undefined : Number(a.margin_mm);
	if (margin !== undefined && !(margin >= 0 && margin <= 80)) throw new Error("margin_mm must be between 0 and 80.");
	const engine = a.engine || (format === "latex" ? engineOf(source ? fs.readFileSync(source, "utf8") : a.content) : "pdflatex");
	if (!["pdflatex", "xelatex", "lualatex"].includes(engine)) throw new Error("engine must be pdflatex, xelatex or lualatex.");
	fs.mkdirSync(path.dirname(out), { recursive: true });
	// Made next to the target and moved over it at the end: a failed run leaves the old PDF as it was.
	const tmp = `${out}.${process.pid}-${Date.now()}.tmp`;
	let scratch = null;
	try {
		let notes;
		if (format === "latex") {
			let tex = source;
			if (!tex) {
				scratch = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-src-"));
				tex = path.join(scratch, "document.tex");
				fs.writeFileSync(tex, a.content);
			}
			notes = await compileTex(tex, tmp, engine);
		} else {
			const raw = source ? fs.readFileSync(source, "utf8") : a.content;
			const html = format === "markdown" ? markdownPage(raw, a.title) : raw;
			notes = await printHtml(browser, html, source ? path.dirname(source) : base, tmp, { out, pageSize, margin, landscape: a.landscape, pageNumbers: a.page_numbers });
		}
		fs.renameSync(tmp, out);
		return { file: out, notes };
	} finally {
		fs.rmSync(tmp, { force: true });
		if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
	}
}
