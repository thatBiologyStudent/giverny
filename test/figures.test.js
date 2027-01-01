// find_figures and crop_figures, through the real viewer page of a mock server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { groupBoxes } from "../public/figures.js";
import { Browser } from "../server/browser.js";
import { cropFigures, figuresText, findFigures } from "../server/figures.js";
import { createPdf } from "../server/pdf.js";
import { PDFDocument, degrees, rgb } from "../server/vendor/pdf-lib.min.js";
import { removeDir } from "../test-helpers/remove-dir.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-figtest-"));
const browser = new Browser({ profile: path.join(dir, "profile") });
const skip = !browser.exe && "no browser installed";
const PORT = 4571;
let child;
before(async () => {
	if (skip) return;
	child = spawn(process.execPath, [path.join(root, "server/index.js"), "--mock", "--port", String(PORT)], { env: { ...process.env, HOME: dir, USERPROFILE: dir }, stdio: "ignore" });
	for (let i = 0; i < 100; i++) {
		if (await fetch(`http://127.0.0.1:${PORT}/viewer.html`).then((r) => r.ok, () => false)) return;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error("The server did not start");
});
after(async () => {
	child?.kill();
	browser.stop();
	await removeDir(dir);
});

// Six pages of 400 x 600 with a logo on each but the turned one. Page 1: an image; page 2: a drawing; page 3: text only; page 4: turned.
async function deck() {
	const d = await PDFDocument.create();
	const png = await d.embedPng(fs.readFileSync(path.join(root, "public/logo.png"))); // 512 pixels
	for (let i = 0; i < 6; i++) {
		const p = d.addPage([400, 600]);
		if (i !== 3) p.drawRectangle({ x: 340, y: 550, width: 40, height: 40, color: rgb(0.8, 0.1, 0.1) });
		p.drawText("Some running text on the page", { x: 40, y: 560, size: 11 });
	}
	const [a, b, , r] = d.getPages();
	a.drawImage(png, { x: 100, y: 300, width: 128, height: 128 });
	a.drawText("Figure 1. A water lily", { x: 100, y: 280, size: 10 });
	b.drawLine({ start: { x: 60, y: 200 }, end: { x: 260, y: 200 } });
	b.drawLine({ start: { x: 60, y: 200 }, end: { x: 60, y: 350 } });
	for (let i = 0; i < 10; i++) b.drawRectangle({ x: 70 + i * 18, y: 200, width: 12, height: 20 + i * 12, color: rgb(0, 0, 0.8) });
	r.drawRectangle({ x: 50, y: 100, width: 100, height: 50, color: rgb(0, 0.6, 0) });
	r.setRotation(degrees(90));
	fs.writeFileSync(path.join(dir, "deck.pdf"), await d.save());
	return path.join(dir, "deck.pdf");
}
const close = (f, want, by = 3) => ["x", "y", "width", "height"].forEach((k, i) => assert.ok(Math.abs(f[k] - want[i]) <= by, `${k} is ${f[k]}, not ${want[i]}`));

test("things close together make one figure, others stay apart", () => {
	const g = groupBoxes([{ box: [10, 10, 50, 50] }, { box: [54, 10, 90, 50], image: true, dpi: 90 }, { box: [200, 10, 240, 50] }], 300, 300);
	assert.equal(g.length, 2);
	assert.deepEqual(g[0], { box: [10, 10, 90, 50], image: true, dpi: 90, parts: 2 });
});

test("finds images and drawings with captions, and leaves the logo out", { skip }, async () => {
	const file = await deck();
	const r = await findFigures(browser, file, {}, PORT);
	assert.deepEqual(r.figures.map((f) => [f.page, f.kind]), [[1, "image"], [2, "drawing"], [4, "drawing"]]);
	close(r.figures[0], [100, 172, 128, 128]);
	assert.equal(r.figures[0].dpi, 288);
	assert.equal(r.figures[0].caption, "Figure 1. A water lily");
	close(r.figures[1], [60, 250, 200, 150]);
	close(r.figures[2], [100, 50, 50, 100]); // as seen, after the turn
	assert.equal(r.skipped, 1);
	assert.match(figuresText("deck.pdf", r), /3 figures found/);
});

test("the axis titles of a plot belong to it, the text around it does not", { skip }, async () => {
	const svg = '<svg width="400" height="250" style="display:block"><path d="M50 10V200H370" stroke="#000" fill="none"/><rect x="80" y="60" width="200" height="140"/><text x="100" y="216" font-size="11">d1</text><text x="180" y="232" font-size="12">Time (days)</text><text x="16" y="130" font-size="12" transform="rotate(-90 16 130)">Density</text></svg>';
	const { file } = await createPdf(browser, { content: `<p>${"Text about the experiment and its results. ".repeat(12)}</p><figure>${svg}<figcaption>Figure 2. Growth</figcaption></figure><p>${"More text below. ".repeat(30)}</p>`, format: "html", output: "plot.pdf" }, dir);
	const { figures } = await findFigures(browser, file, {}, PORT);
	assert.equal(figures.length, 1);
	assert.equal(figures[0].caption, "Figure 2. Growth");
	// 0.75 points per pixel: from the upright title (x 5) to the end of the axis (370), from the axis (10) to below the lower title (235).
	assert.ok(figures[0].width > 268 && figures[0].width < 285, `width ${figures[0].width}`);
	assert.ok(figures[0].height > 168 && figures[0].height < 180, `height ${figures[0].height}`);
});

test("crops to image files at the sharpness of the picture", { skip }, async () => {
	const file = await deck();
	const { figures } = await findFigures(browser, file, {}, PORT);
	const made = await cropFigures(browser, file, { crops: [...figures.map(({ page, x, y, width, height }) => ({ page, x, y, width, height })), { page: 3, output: "slide.jpg" }], trim: true }, { cwd: dir, port: PORT });
	assert.deepEqual(made.map((m) => path.relative(dir, m.output)), ["figures/deck-p1-1.png", "figures/deck-p2-1.png", "figures/deck-p4-1.png", "slide.jpg"].map(path.normalize));
	assert.equal(made[0].dpi, 288);
	const png = fs.readFileSync(made[0].output);
	assert.equal(png.subarray(1, 4).toString(), "PNG");
	assert.equal(png.readUInt32BE(16), made[0].width);
	assert.ok(made[2].height > made[2].width, "the turned page is cropped as seen");
	assert.equal(fs.readFileSync(made[3].output).readUInt16BE(0), 0xffd8);
	const flat = await cropFigures(browser, file, { crops: [{ page: 2, x: 0, y: 200, width: 400, height: 250, output: "w.png" }], dpi: 144 }, { cwd: dir, port: PORT });
	assert.ok(flat[0].width < 440 && flat[0].width > 395, `trimmed to ${flat[0].width}`);
});

test("bad crops are refused and write nothing", { skip }, async () => {
	const file = await deck();
	const crop = (crops, more) => cropFigures(browser, file, { crops, ...more }, { cwd: dir, port: PORT });
	await assert.rejects(crop([]), /Give crops/);
	await assert.rejects(crop([{ page: 1, x: 5 }]), /x, y, width and height/);
	await assert.rejects(crop([{ page: 1, output: "a.pdf" }]), /\.png or \.jpg/);
	await assert.rejects(crop([{ page: 1, output: "a.png" }, { page: 2, output: "a.png" }]), /same output/);
	await assert.rejects(crop([{ page: 1, output: "a.png" }, { page: 99, output: "b.png" }]), /no page 99/);
	await assert.rejects(crop([{ page: 3, x: 50, y: 200, width: 100, height: 100, output: "a.png" }]), /empty/);
	await assert.rejects(crop([{ page: 1 }], { dpi: 9000 }), /dpi/);
	assert.ok(!fs.existsSync(path.join(dir, "a.png")));
	await assert.rejects(cropFigures(browser, "x.xlsx", { crops: [{ page: 1 }] }, { cwd: dir, port: PORT }), /PDF, PowerPoint and Word/);
});
