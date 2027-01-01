// Illustrations: ready-made parts, arrows, the check for mistakes, recolouring, SVG export.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Browser } from "../server/browser.js";
import { htmlKind, inject } from "../server/canvas.js";
import { setColor } from "../server/canvas-sessions.js";
import { createImage } from "../server/office.js";
import { PARTS, partsList, withParts } from "../server/parts.js";
import { removeDir } from "../test-helpers/remove-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-drawing-"));
const browser = new Browser({ profile: path.join(dir, "profile") });
const skip = browser.exe ? false : "no browser installed";
after(async () => {
	browser.stop();
	await removeDir(dir);
});

test("every part is sound and listed", () => {
	for (const [name, p] of Object.entries(PARTS)) {
		assert.match(name, /^[a-z][a-z\d-]*$/);
		assert.match(p.color, /^#[0-9a-f]{6}$/);
		assert.ok(p.svg.includes("currentColor"), `${name} can be recoloured`);
		assert.doesNotMatch(p.svg, /NaN|undefined|\bid=/, name);
		assert.ok(partsList().includes(`${name} ${p.w}x${p.h}`));
	}
});
test("a page gets only the parts it uses, and keeps its own", () => {
	const html = withParts('<body><svg><use href="#part-mouse"/><use href="#part-nope"/><use href="#part-constructor"/></svg></body>');
	assert.deepEqual([...html.matchAll(/<symbol id="part-([\w-]+)"/g)].map((m) => m[1]), ["mouse"]);
	assert.match(html, /<\/svg><\/body>$/);
	const own = '<body><svg><symbol id="part-mouse"/><use href="#part-mouse"/></svg></body>';
	assert.equal(withParts(own), own);
	assert.equal(withParts("<p>x</p>"), "<p>x</p>");
	assert.match(inject('<body class="illustration"><svg><use href="#part-dna"/></svg></body>'), /symbol id="part-dna"/);
	assert.equal(htmlKind('<body class="illustration" data-width="180">'), "illustration");
});
test("one element gets a new colour, the rest of the file stays", () => {
	const src = '<use id="a" color="#111111" x="1"/><rect id="b" style="fill: red; stroke:#000000" title="a > b"/><rect id="c"/><i id="c"></i>';
	assert.equal(setColor(src, "a", "color", "#ff0000"), src.replace('<use id="a" color="#111111" x="1"/>', '<use id="a" x="1" style="color:#ff0000"/>'));
	assert.match(setColor(src, "b", "fill", "#00ff00"), /<rect id="b" title="a > b" style="stroke:#000000;fill:#00ff00"\/>/);
	assert.equal(setColor(src, "c", "fill", "#00ff00"), null); // there twice
	assert.equal(setColor(src, "a", "color", "red;x:y"), null);
	assert.equal(setColor(src, "a", "onclick", "#ff0000"), null);
});

const page = (body) => `<body class="illustration" data-width="120"><svg viewBox="0 0 800 300">${body}</svg></body>`;
const GOOD = page('<use id="a" href="#part-dna" x="40" y="120" width="240" height="60"/><use id="b" href="#part-protein" x="520" y="95" width="120" height="110" color="#123456"/><path data-link="a b"/><text id="t" x="580" y="240" text-anchor="middle" font-size="22" data-width="120">A rather long label</text>');
const make = (content, output) => createImage(browser, { content, output }, dir);

test("an illustration becomes an SVG that stands on its own", { skip, timeout: 60000 }, async () => {
	const r = await make(GOOD, "good.svg");
	assert.deepEqual(r.notes, []);
	const svg = fs.readFileSync(path.join(dir, "good.svg"), "utf8");
	assert.match(svg, /width="120mm" height="45mm"/);
	assert.doesNotMatch(svg, /<use|<symbol|currentColor|data-|class=/);
	assert.match(svg, /<g id="b"[\s\S]*fill="#123456"/);
	assert.ok((svg.match(/<tspan/g) || []).length > 1, "the label is wrapped");
	const line = /d="M([\d.]+) 150L([\d.]+) 150"/.exec(svg); // level, and between the two
	assert.ok(line && +line[1] > 280 && +line[2] < 520, "the arrow ends at the parts");
});
test("mistakes in a drawing are reported", { skip, timeout: 60000 }, async () => {
	const bad = page('<use id="a" href="#part-dragon" width="10" height="10"/><rect id="box" x="100" y="100" width="60" height="30"/><text x="130" y="120" text-anchor="middle" font-size="24">Much too long</text><text x="150" y="122" font-size="24">Over it</text><circle id="c" cx="795" cy="50" r="30"/><path data-link="box c"/><path data-link="box gone"/>');
	const said = (await make(bad, "bad.png")).notes.join("\n");
	for (const re of [/no part called “dragon”/, /“Much too long” and “Over it” overlap/, /“Much too long” is larger than its box \(#box\)/, /#c is cut off/, /points to gone/]) assert.match(said, re);
});
