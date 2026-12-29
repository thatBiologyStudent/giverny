// LaTeX in the canvas. What needs TeX is skipped where none is installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { viewables } from "../server/canvas.js";
import { commentsText, replaceLines } from "../server/canvas-sessions.js";
import { blockAt, copyStarter, Latex, readErrors, readWarnings, STARTER_NAMES, texRoot } from "../server/latex.js";
import { engineOf, texEnv } from "../server/pdf.js";
import { Styles } from "../server/styles.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-latex-"));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const has = (cmd) => !spawnSync(cmd, ["--version"], { env: texEnv() }).error;
const skip = has("latexmk") && has("synctex") ? false : "no TeX installed";
const project = (files) => {
	const at = fs.mkdtempSync(path.join(dir, "p-"));
	for (const [f, text] of Object.entries(files)) fs.mkdirSync(path.dirname(path.join(at, f)), { recursive: true }), fs.writeFileSync(path.join(at, f), text);
	return at;
};
const DOC = "\\documentclass{article}\n\\begin{document}\n\\input{parts/one}\n\\end{document}\n";

test("only whole documents are shown, and a part leads to its document", () => {
	const at = project({ "main.tex": DOC, "parts/one.tex": "Hello", "other.tex": "% \\documentclass{x}\nno", "b/talk.tex": "\\documentclass{beamer}", "b/x.tex": "% !TEX root = ../main.tex\ny" });
	assert.deepEqual(viewables(at).map((v) => [v.path, v.kind, v.source]).sort(), [["b/talk.tex", "latex", true], ["main.tex", "latex", true]]);
	assert.equal(texRoot(at, "parts/one.tex"), "main.tex");
	assert.equal(texRoot(at, "b/x.tex"), "main.tex");
	assert.equal(texRoot(at, "b/talk.tex"), "b/talk.tex");
	assert.equal(texRoot(project({ "a.tex": "x" }), "a.tex"), null);
});
test("the engine follows the document", () => {
	assert.equal(engineOf("\\usepackage[T1]{fontenc}"), "pdflatex");
	assert.equal(engineOf("\\usepackage{amsmath, fontspec}"), "xelatex");
	assert.equal(engineOf("% \\usepackage{fontspec}"), "pdflatex");
	assert.equal(engineOf("% !TEX program = lualatex\n\\usepackage{fontspec}"), "lualatex");
});
test("errors and warnings are picked out of the log", () => {
	assert.deepEqual(readErrors("x\n./parts/one.tex:3: Undefined control sequence.\nl.3 Hi \\bad\n      now\n./parts/one.tex:3:  ==> Fatal error occurred", "/p"), [{ file: "parts/one.tex", line: 3, message: "Undefined control sequence.", near: "Hi \\bad" }]);
	assert.match(readErrors("./a.tex:2: LaTeX Error: File `foo.sty' not found.", "/p")[0].message, /tlmgr install foo/);
	const w = readWarnings("LaTeX Warning: Citation `lost' on page 1 undefined on input line 3.\nOverfull \\hbox (30.1pt too wide) in paragraph at lines 5--6\n\\OT1/cmr/m/n/10 A very long word\nOverfull \\hbox (2pt too wide) in paragraph at lines 9--9");
	assert.deepEqual(w, ["Citations without an entry: lost.", "Something is 11 mm too wide, at source line 5 (“A very long word”)."]);
});
test("the block around a line, and putting a new one in its place", () => {
	const src = "\\section{A}\nOne\ntwo.\n\nThree\n\\begin{itemize}\n\\item a\nmore\n\\item b\n\\end{itemize}";
	assert.deepEqual(blockAt(src, 3), { from: 2, to: 3, text: "One\ntwo." });
	assert.equal(blockAt(src, 8).text, "\\item a\nmore");
	assert.equal(blockAt(src, 1).text, "\\section{A}");
	assert.match(replaceLines(src, 2, "One\ntwo.", "New"), /^\\section\{A\}\nNew\n\nThree/);
	assert.match(replaceLines(`x\n${src}`, 2, "One\ntwo.", "New"), /\}\nNew\n/); // moved meanwhile
	assert.equal(replaceLines(src, 2, "gone", "New"), null);
});
test("a starter is copied, never over your files", () => {
	const at = project({});
	assert.equal(copyStarter("thesis", at)[0], "main.tex");
	assert.throws(() => copyStarter("thesis", at), /already/);
	assert.throws(() => copyStarter("constructor", at), /No starter/);
});
test("a saved template keeps preamble and class, not your text", () => {
	const at = project({ "main.tex": "\\documentclass{lab}\n\\input{look}\n\\begin{document}\n\\section{S}\nMy secret finding.\n\\end{document}", "look.tex": "\\usepackage{xcolor}", "lab.cls": "%cls" });
	const styles = new Styles(path.join(dir, "styles"));
	assert.equal(styles.save("Lab", at, "main.tex").kind, "latex");
	const to = project({});
	const said = styles.describe(styles.find("lab"), to);
	assert.match(said, /usepackage\{xcolor\}[\s\S]*\\section\{S\}/);
	assert.doesNotMatch(said, /secret/);
	assert.ok(fs.existsSync(path.join(to, "lab.cls")));
});
test("a comment names the source line", () => {
	assert.match(commentsText([{ text: "shorter", file: "main.tex", page: 2, of: 3, unit: "page", source: { file: "parts/one.tex", line: 4, text: "Hello" } }]), /Source: parts\/one\.tex, line 4:\n {5}Hello/);
});

test("typesets, keeps the last good PDF, finds the source, packs a ZIP", { skip, timeout: 120000 }, async () => {
	const at = project({ "main.tex": DOC, "parts/one.tex": "First paragraph.\n\nSecond paragraph.", "notes.txt": "private" });
	const l = new Latex(path.join(dir, "cache"));
	const d = await l.build(at, "main.tex");
	assert.equal(d.status, "ok", JSON.stringify(d.errors));
	assert.deepEqual(fs.readdirSync(at).sort(), ["main.tex", "notes.txt", "parts"]); // nothing of TeX in the project
	const spot = await l.find(at, "main.tex", "parts/one.tex", 3);
	assert.equal(spot.page, 1);
	const src = await l.locate(at, "main.tex", 1, 170, spot.y - 2);
	assert.deepEqual([src.file, src.text], ["parts/one.tex", "Second paragraph."]);
	const { files } = await l.zip(at, "main.tex", path.join(dir, "out.zip"));
	const zip = await createRequire(import.meta.url)("../server/vendor/jszip.cjs").loadAsync(fs.readFileSync(path.join(dir, "out.zip")));
	assert.deepEqual([files, Object.keys(zip.files).sort()], [2, ["main.tex", "parts/one.tex"]]);
	const good = fs.readFileSync(d.pdf);
	fs.writeFileSync(path.join(at, "parts/one.tex"), "Now \\broken");
	const bad = await l.build(at, "main.tex");
	assert.deepEqual([bad.status, bad.errors.length, bad.errors[0].file, bad.errors[0].line], ["failed", 1, "parts/one.tex", 1]);
	assert.ok(good.equals(fs.readFileSync(d.pdf)));
	fs.writeFileSync(path.join(at, "parts/one.tex"), "Fine again");
	assert.equal((await l.build(at, "main.tex")).status, "ok");
});
test("every starter typesets without a complaint", { skip, timeout: 120000 }, async () => {
	const l = new Latex(path.join(dir, "cache"));
	const all = await Promise.all(Object.keys(STARTER_NAMES).map(async (n) => {
		const at = project({});
		copyStarter(n, at);
		const d = await l.build(at, "main.tex");
		return [n, d.status, d.notes, d.errors];
	}));
	assert.deepEqual(all, Object.keys(STARTER_NAMES).map((n) => [n, "ok", [], []]));
});
