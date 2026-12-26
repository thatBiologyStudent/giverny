// The agent's find_figures and crop_figures: pictures out of papers and slide decks, as image files.
import fs from "node:fs";
import path from "node:path";
import { OFFICE_EXT, canConvert, extOf, scratchTab, viewerResult } from "./docs.js";

const MAX_CROPS = 40;
const MAX_PAGES = 60; // looked through per call
async function pdfOnly(file) {
	const ext = extOf(file);
	if (ext === "pdf") return;
	if (!OFFICE_EXT[ext] || OFFICE_EXT[ext] === "excel") throw new Error("Figures can be taken from PDF, PowerPoint and Word files.");
	if (!(await canConvert(file))) throw new Error("PowerPoint and Word files need Microsoft Office or LibreOffice for this. Without them, export the file as PDF and use that.");
}
const ask = (browser, port, file, query) =>
	scratchTab(browser, async ({ send, evalJs }) => {
		await send("Page.navigate", { url: `http://127.0.0.1:${port}/viewer.html?file=${encodeURIComponent(file)}&figures=${encodeURIComponent(JSON.stringify(query))}` });
		return viewerResult(evalJs);
	});

export async function findFigures(browser, file, { from, to }, port) {
	await pdfOnly(file);
	const first = Math.max(1, Math.floor(Number(from) || 1));
	const last = Math.min(Number(to) >= first ? Math.floor(Number(to)) : Infinity, first + MAX_PAGES - 1);
	return ask(browser, port, file, { from: first, to: last });
}
export function figuresText(name, r) {
	const out = [`${name}: ${r.pages} page${r.pages === 1 ? "" : "s"}, ${r.figures.length} figure${r.figures.length === 1 ? "" : "s"} found${r.last < r.pages ? ` up to page ${r.last}` : ""}.`];
	const size = (p) => r.sizes.find((s) => s.page === p);
	let page = 0;
	for (const f of r.figures) {
		if (f.page !== page) out.push(`Page ${(page = f.page)} (${size(page).width} x ${size(page).height} points):`);
		out.push(`- x ${f.x}, y ${f.y}, width ${f.width}, height ${f.height} (${f.kind}${f.dpi ? `, ${f.dpi} dpi` : ""})${f.caption ? ` ${JSON.stringify(f.caption)}` : ""}`);
	}
	if (r.skipped) out.push(`Left out: ${r.skipped} that repeat${r.skipped === 1 ? "s" : ""} on most pages (logo or template).`);
	if (r.last < r.pages) out.push(`Go on with from: ${r.last + 1}.`);
	out.push(r.figures.length ? "These are guesses from how the page is drawn: a figure may be split in two or miss a label. Compare with view_document and adjust the numbers before crop_figures if needed." : "Nothing that looks like a figure. Look at the pages with view_document and give crop_figures the area yourself.");
	return out.join("\n");
}

/** Saves areas of pages as image files. Everything is rendered before the first file is written. */
export async function cropFigures(browser, file, a, { cwd, port }) {
	await pdfOnly(file);
	const list = Array.isArray(a.crops) ? a.crops : [];
	if (!list.length) throw new Error("Give crops: a list of { page, x, y, width, height, output }.");
	if (list.length > MAX_CROPS) throw new Error(`At most ${MAX_CROPS} crops per call.`);
	const dpi = a.dpi === undefined ? 0 : Number(a.dpi);
	if (a.dpi !== undefined && !(dpi >= 50 && dpi <= 1200)) throw new Error("dpi must be between 50 and 1200.");
	const base = path.basename(file, path.extname(file)).replace(/[^\p{L}\p{N}_-]+/gu, "-");
	const used = new Set();
	const crops = list.map((c, i) => {
		const page = Number(c?.page);
		if (!Number.isInteger(page) || page < 1) throw new Error(`Crop ${i + 1}: page must be a whole number from 1.`);
		const given = ["x", "y", "width", "height"].map((k) => c[k]);
		const area = given.every((v) => v === undefined) ? {} : Object.fromEntries(["x", "y", "width", "height"].map((k) => [k, Number(c[k] ?? NaN)]));
		if (Object.values(area).some((v) => !Number.isFinite(v))) throw new Error(`Crop ${i + 1}: give x, y, width and height, or none of them for the whole page.`);
		let name = c.output ? String(c.output) : null;
		for (let n = 1; !name || (!c.output && used.has(path.resolve(cwd, name))); n++) name = path.join(path.dirname(file), "figures", `${base}-p${page}-${n}.png`);
		const output = path.resolve(cwd || process.cwd(), name);
		if (!/\.(png|jpe?g)$/i.test(output)) throw new Error(`Crop ${i + 1}: output must end in .png or .jpg.`);
		if (used.has(output)) throw new Error(`Two crops have the same output: ${output}`);
		if (fs.existsSync(output) && fs.statSync(output).isDirectory()) throw new Error(`${output} is a folder.`);
		used.add(output);
		return { page, ...area, output, jpeg: /\.jpe?g$/i.test(output) };
	});
	const { crops: made } = await ask(browser, port, file, { crops: crops.map(({ output, ...c }) => c), dpi, trim: a.trim !== false });
	return crops.map((c, i) => {
		const data = Buffer.from(made[i].data, "base64");
		fs.mkdirSync(path.dirname(c.output), { recursive: true });
		fs.writeFileSync(c.output, data);
		return { ...made[i], data: undefined, page: c.page, output: c.output, bytes: data.length };
	});
}
