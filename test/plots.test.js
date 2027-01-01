// Charts that take their numbers from a file: reading, joining, errors, and what becomes of them in PowerPoint.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Browser } from "../server/browser.js";
import { Canvas } from "../server/canvas.js";
import { CanvasSessions } from "../server/canvas-sessions.js";
import { capturePage, createImage, createSlides } from "../server/office.js";
import { describeData, numberIn, pinData, plotFrom, readTables, resolvePlot, summary, t95, tableOf, withPlots } from "../server/plotdata.js";
import { xlsx } from "../server/sheets.js";
import { removeDir } from "../test-helpers/remove-dir.mjs";

const JSZip = createRequire(import.meta.url)("../server/vendor/jszip.cjs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-plots-"));
const browser = new Browser({ profile: path.join(dir, "profile") });
const canvas = new Canvas({ versionsDir: path.join(dir, "versions") });
const skip = !browser.exe && "no browser installed";
after(async () => {
	browser.stop();
	canvas.close();
	await removeDir(dir);
});
const put = (name, text) => (fs.writeFileSync(path.join(dir, name), text), path.join(dir, name));
// A path as it appears inside the JSON-encoded (and HTML-encoded) data-chart attribute.
const inJson = (p) => JSON.stringify(p).slice(1, -1);
const table = (columns, rows) => ({ sheet: "S", columns, rows });
const X = xlsx();
{
	const wb = X.utils.book_new();
	const add = (name, rows) => (X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), name), wb.Sheets[name]);
	add("Growth", [["Growth, plate reader"], [], ["Time (h)", "Strain", "OD600"], [0, "WT", 0.1], [0, "WT", 0.3], [2, "WT", 0.5], [2, "WT", 0.7], [10, "WT", "n.d."], [10, "WT", 2]]);
	add("Sites", [["Site", "Year", "Herons"], ["Seine", 2024, 12], [null, 2025, 15], ["Marne", 2024, 5], [null, 2025, 9]])["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }, { s: { r: 3, c: 0 }, e: { r: 4, c: 0 } }];
	fs.writeFileSync(path.join(dir, "lab.xlsx"), X.write(wb, { type: "buffer", bookType: "xlsx" }));
}

test("statistics agree with known values", () => {
	const s = summary([2, 4, 4, 4, 5, 5, 7, 9]);
	assert.equal(s.mean, 5);
	assert.ok(Math.abs(s.sd - 2.13809) < 1e-5);
	assert.ok(Math.abs(s.sem - 0.755929) < 1e-5);
	assert.ok(Math.abs(s.ci95 - 2.365 * 0.755929) < 1e-3);
	assert.equal(s.median, 4.5);
	assert.ok(Math.abs(t95(60) - 2.0003) < 1e-3 && Math.abs(t95(31) - 2.0395) < 1e-3);
	assert.equal(summary([3]).sd, null);
});
test("numbers typed as text; what could mean two things stays text", () => {
	assert.deepEqual(["12,5", " 3.1 ", "0,125", "-2", "1e-5", "1,234", "n.d.", "<0.1", "", "3 mg"].map(numberIn), [12.5, 3.1, 0.125, -2, 0.00001, null, null, null, null, null]);
});
test("Excel: titles above the table, merged names, the right sheet", () => {
	const sheets = readTables(path.join(dir, "lab.xlsx"));
	const t = tableOf(sheets, { sheet: "growth" });
	assert.deepEqual([t.columns, t.headRow, t.rows.length], [["Time (h)", "Strain", "OD600"], 3, 6]);
	assert.deepEqual(tableOf(sheets, { sheet: "Sites" }).rows.map((r) => r[0]), ["Seine", "Seine", "Marne", "Marne"]);
	assert.deepEqual(tableOf(sheets, { sheet: "Sites", range: "B1:C3" }).rows, [[2024, 12], [2025, 15]]);
	assert.throws(() => tableOf(sheets, { sheet: "Nope" }), /There are: Growth, Sites/);
});
test("CSV from a German Excel: semicolons, decimal commas, umlauts", () => {
	const f = put("de.csv", Buffer.from("Größe;Wert\r\nklein;1,5\r\ngroß;2,25\r\n", "latin1"));
	const t = tableOf(readTables(f));
	assert.deepEqual([t.columns, t.rows], [["Größe", "Wert"], [["klein", 1.5], ["groß", 2.25]]]);
});
test("a changed file is read again", () => {
	const f = put("live.csv", "a,b\nx,1\n");
	assert.equal(tableOf(readTables(f)).rows[0][1], 1);
	fs.writeFileSync(f, "a,b\nx,25\n");
	assert.equal(tableOf(readTables(f)).rows[0][1], 25);
});
test("repeats become mean and SD, uneven times keep their distance, left-out cells are reported", () => {
	const r = resolvePlot({ type: "line", data: "lab.xlsx", sheet: "Growth", x: "Time (h)", y: "od600" }, dir);
	assert.deepEqual([r.type, r.lines, r.series[0].x, r.series[0].values], ["scatter", true, [0, 2, 10], [0.2, 0.6, 2]]);
	assert.ok(Math.abs(r.series[0].errors[0] - 0.1414214) < 1e-6);
	assert.equal(r.series[0].errors[2], 0);
	assert.match(r.notes[0], /Mean ± SD, n = 1 to 2\..*one single value.*1 cell in “OD600” holds no number and was left out: n\.d\./);
	assert.deepEqual([r.xTitle, r.yTitle], ["Time (h)", "OD600"]);
});
test("groups: by, where, order, one column a group, one column a replicate", () => {
	const t = table(["Strain", "Day", "V"], [["KO", 1, 1], ["WT", 1, 2], ["KO", 2, 3], ["WT", 2, 4]]);
	const a = plotFrom({ x: "Strain", y: "V", by: "Day", order: ["WT"] }, t);
	assert.deepEqual([a.labels, a.series.map((s) => [s.name, s.values])], [["WT", "KO"], [["1", [2, 1]], ["2", [4, 3]]]]);
	assert.deepEqual(plotFrom({ x: "Strain", y: "V", where: { Day: 2 } }, t).series[0].values, [3, 4]);
	const wide = table(["Gene", "R1", "R2"], [["a", 1, 3], ["b", 5, 5]]);
	assert.deepEqual(plotFrom({ x: "Gene", y: ["R1", "R2"], replicates: true }, wide).series.map((s) => s.values), [[2, 5]]);
	assert.deepEqual(plotFrom({ x: "Gene", y: ["R1", "R2"] }, wide).series.map((s) => [s.name, s.values, s.errors]), [["R1", [1, 5], undefined], ["R2", [3, 5], undefined]]);
	const loose = plotFrom({ y: ["R1", "R2"], points: true }, wide);
	assert.deepEqual([loose.labels, loose.series[0].values, loose.series[0].dots], [["R1", "R2"], [3, 4], [[1, 5], [3, 5]]]);
	assert.deepEqual(plotFrom({ type: "box", x: "Strain", y: "V" }, t).series[0].groups, [[1, 3], [2, 4]]);
	assert.deepEqual(plotFrom({ type: "bar", x: "Gene", y: "R1", sort: "down" }, wide).labels, ["b", "a"]);
});
test("a volcano plot takes p values, and only those", () => {
	const v = plotFrom({ type: "volcano", x: "fc", y: "p", label: "g" }, table(["g", "fc", "p"], [["A", 2, 0.001], ["B", -1, 0], ["C", 1, null]]));
	assert.deepEqual([v.series[0].values, v.series[0].names], [[3, 3], ["A", "B"]]);
	assert.match(v.notes.join(" "), /exactly 0.*2 points; 1 rows without both/);
	assert.throws(() => plotFrom({ type: "volcano", x: "fc", y: "p" }, table(["fc", "p"], [[1, 7.5]])), /not their logarithm/);
});
test("heat maps from wide and long tables, z-scores by row", () => {
	const w = table(["Gene", "A", "B", "C"], [["g1", 1, 2, 3], ["g2", 10, null, 30]]);
	assert.deepEqual(plotFrom({ type: "heatmap", x: "Gene" }, w).cells, [[1, 2, 3], [10, null, 30]]);
	assert.deepEqual(plotFrom({ type: "heatmap", x: "Gene", zscore: true }, w).cells[0], [-1, 0, 1]);
	const l = plotFrom({ type: "heatmap", x: "c", by: "g", y: "v" }, table(["g", "c", "v"], [["g1", "A", 1], ["g1", "B", 2], ["g2", "A", 3]]));
	assert.deepEqual([l.labels, l.rows, l.cells], [["A", "B"], ["g1", "g2"], [[1, 2], [3, null]]]);
});
test("mistakes say what would be right", () => {
	const t = table(["Strain", "OD"], [["WT", 1]]);
	assert.throws(() => plotFrom({ x: "Strian", y: "OD" }, t), /no column “Strian”. It has: Strain, OD/);
	assert.throws(() => plotFrom({ x: "Strain", y: "OD", error: "stdev" }, t), /error is one of sd, sem, ci95/);
	assert.throws(() => plotFrom({ x: "Strain", y: "OD", where: { Strain: "KO" } }, t), /No row fits/);
	assert.throws(() => readTables(path.join(dir, "gone.csv")), /There is no data file gone\.csv/);
	assert.throws(() => readTables(path.join(dir, "x.docx")), /charts read \.xlsx/);
});
test("the page keeps its chart as written; files outside the project stay closed", () => {
	const root = path.join(dir, "project");
	fs.mkdirSync(root);
	const html = `<div class="chart" data-chart='{"data":"../lab.xlsx","sheet":"Sites","x":"Year","y":"Herons","by":"Site"}'></div><i data-chart='{"values":[1]}'></i>`;
	const open = withPlots(html, root);
	assert.ok(open.startsWith(html.slice(0, html.indexOf("></div>"))));
	assert.equal(open.match(/data-plot/g).length, 1);
	assert.match(open, /&quot;values&quot;:\[12,15\]/);
	assert.match(withPlots(html, root, root), /data-plot="{&quot;error&quot;:&quot;.*not in the project folder/);
	// Windows cannot create file symlinks without admin rights, but directory junctions work there.
	const outside = path.join(dir, "outside");
	fs.mkdirSync(outside);
	fs.copyFileSync(path.join(dir, "lab.xlsx"), path.join(outside, "lab.xlsx"));
	fs.symlinkSync(outside, path.join(root, "linkdir"), "junction");
	assert.match(withPlots(html.replace("../lab.xlsx", "linkdir/lab.xlsx"), root, root), /not in the project folder/);
	if (process.platform !== "win32") {
		fs.symlinkSync(path.join(dir, "lab.xlsx"), path.join(root, "link.xlsx"));
		assert.match(withPlots(html.replace("../lab", "link"), root, root), /not in the project folder/);
	}
});
test("HTML given as text finds its data from the project and beside the output", () => {
	const out = path.join(dir, "out");
	fs.mkdirSync(out);
	put("out/beside.csv", "a,b\nx,1\n");
	const html = (f) => `<div data-chart='{"data":"${f}","x":"a","y":"b"}'></div>`;
	assert.ok(pinData(html("beside.csv"), dir, out).includes(inJson(path.join(out, "beside.csv"))));
	assert.ok(pinData(html("live.csv"), dir, out).includes(inJson(path.join(dir, "live.csv"))));
	assert.equal(pinData(html("gone.csv"), dir, out), html("gone.csv"));
	assert.equal(pinData(html("live.csv"), dir, dir), html("live.csv"));
	assert.match(withPlots(pinData(html("beside.csv"), dir, out), dir), /&quot;values&quot;:\[1\]/);
});
test("data_info names sheets, columns and fitting plots", () => {
	const t = describeData(path.join(dir, "lab.xlsx"));
	assert.match(t, /## Growth: 6 rows, 3 columns; the column names are in row 3/);
	assert.match(t, /"OD600": numbers 0\.1 to 2.*1 no number: n\.d\./);
	assert.match(t, /"Site": text, Seine \(2\), Marne \(2\)/);
	assert.match(t, /"type":"line","x":"Time \(h\)","y":"OD600"/);
	assert.match(t, /Never type numbers over/);
	assert.match(describeData(path.join(dir, "lab.xlsx"), { as: "data/lab.xlsx" }), /^lab\.xlsx: 2 sheets\. In charts write "data":"data\/lab\.xlsx"\./);
});
test("attached data files get a copy in the canvas project, none is overwritten", () => {
	const home = path.join(dir, "canvas");
	const cwd = path.join(home, "p");
	fs.mkdirSync(cwd, { recursive: true });
	const c = new CanvasSessions({ canvas, dir: home, workDir: dir, state: {}, saveState() {}, broadcast() {}, texDir: path.join(dir, "tex") });
	const one = [{ name: "live.csv", path: path.join(dir, "live.csv") }, { name: "photo.png", path: "/nowhere" }];
	assert.deepEqual(c.takeData({ cwd }, one), [{ name: "live.csv", path: "data/live.csv" }]);
	assert.deepEqual(c.takeData({ cwd }, one)[0].path, "data/live.csv");
	assert.equal(c.takeData({ cwd }, [{ name: "live.csv", path: path.join(dir, "de.csv") }])[0].path, "data/live-2.csv");
	assert.deepEqual(c.takeData({ cwd: dir }, one), []);
});

const chart = (o, h = 300) => `<div class="chart" style="height:${h}px;width:600px" data-chart='${JSON.stringify(o)}'></div>`;
test("every type is drawn, and the notes arrive", { skip, timeout: 60000 }, async () => {
	put("genes.csv", `g,fc,p\n${Array.from({ length: 500 }, (_, i) => `G${i},${(i - 250) / 60},${10 ** -(Math.abs(i - 250) / 40)}`).join("\n")}`);
	const all = [
		{ type: "box", data: "genes.csv", y: ["fc", "p"] }, { type: "histogram", data: "genes.csv", x: "fc" }, { type: "volcano", data: "genes.csv", x: "fc", y: "p", label: "g" }, { type: "heatmap", data: "lab.xlsx", sheet: "Sites", x: "Year", by: "Site", y: "Herons" },
		{ type: "scatter", data: "genes.csv", x: "fc", y: "p", yLog: true, trend: true }, { type: "column", data: "lab.xlsx", sheet: "Sites", x: "Site", y: "Herons", points: true, marks: [{ from: "Seine", to: "Marne", text: "*" }] },
		{ type: "box", series: [{ name: "A", values: [1, 2, 3, 4, 20] }] }, { type: "column", labels: ["a", "b"], values: [1, 2] }, { type: "column", data: "lab.xlsx", sheet: "Sites", x: "Nope", y: "Herons" },
	];
	const root = path.join(dir, "all");
	fs.mkdirSync(root);
	for (const f of ["genes.csv", "lab.xlsx"]) fs.copyFileSync(path.join(dir, f), path.join(root, f));
	fs.writeFileSync(path.join(root, "all.html"), `<!doctype html><body>${all.map((o) => chart(o)).join("")}</body>`);
	const p = await canvas.project(root);
	const r = await capturePage(browser, `${p.url("all.html")}?__giverny_file`, { width: 700 });
	assert.deepEqual(r.errors, ["A chart could not be drawn: x: the sheet “Sites” has no column “Nope”. It has: Site, Year, Herons."]);
	const notes = r.notes.join("\n");
	assert.match(notes, /190 up, 189 down|\d+ up, \d+ down, at p < 0\.05/);
	assert.match(notes, /Straight line: log₁₀ y = /);
	assert.match(notes, /Mean ± SD, n = 2/);
	const made = await createImage(browser, { source: "all.html" }, root);
	assert.match(made.files[0], /all\.png$/);
	assert.match(made.notes.join(), /no column “Nope”/);
});
test("PowerPoint: real error bars and trend line, every repeated point, gaps instead of zeros", { skip, timeout: 60000 }, async () => {
	put("calib.csv", "c,a\n1,1.1\n1,0.9\n2,2.1\n2,1.9\n3,3\n");
	const slide = (o) => `<section class="slide">${chart(o)}</section>`;
	const r = await createSlides(browser, { output: "deck.pptx", content: slide({ data: "lab.xlsx", sheet: "Sites", x: "Site", y: "Herons" }) + slide({ type: "scatter", data: "calib.csv", x: "c", y: "a", trend: true }) + slide({ type: "line", labels: ["a", "b", "c"], values: [1, null, 0] }) + slide({ type: "box", data: "lab.xlsx", sheet: "Sites", x: "Site", y: "Herons" }) }, dir);
	assert.match(r.notes.join("\n"), /Slide 4: PowerPoint can't draw box plots/);
	const zip = await JSZip.loadAsync(fs.readFileSync(path.join(dir, "deck.pptx")));
	const names = Object.keys(zip.files).filter((n) => /charts\/chart\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/) - b.match(/\d+/));
	assert.equal(names.length, 3);
	const [col, dots, line] = await Promise.all(names.map((n) => zip.file(n).async("string")));
	assert.match(col, /<c:errBars><c:errBarType val="both"\/>.*<c:v>2\.12132<\/c:v>.*<\/c:errBars><c:cat>/s);
	assert.match(dots, /<c:trendlineType val="linear"\/>.*<\/c:trendline><c:xVal>/s);
	assert.match(dots, /<c:yVal>.*ptCount val="5"/s);
	assert.equal(dots.match(/<c:yVal>[\s\S]*<\/c:yVal>/)[0].match(/<c:pt /g).length, 5);
	const vals = line.match(/<c:val>[\s\S]*?<\/c:val>/)[0];
	assert.deepEqual([...vals.matchAll(/<c:pt idx="(\d)"><c:v>([^<]*)/g)].map((m) => [m[1], m[2]]), [["0", "1"], ["2", "0"]]);
	const book = /embeddings\/[^"]+/.exec(await zip.file(names[2].replace("charts/", "charts/_rels/") + ".rels").async("string"))[0];
	const cells = await (await JSZip.loadAsync(await zip.file(`ppt/${book}`).async("nodebuffer"))).file("xl/worksheets/sheet1.xml").async("string");
	assert.match(cells, /<c r="B2"><v>1<\/v>/);
	assert.doesNotMatch(cells, /<c r="B3"/);
	assert.match(cells, /<c r="B4"><v>0<\/v>/);
});
