// Spreadsheets, posters, figures, pictures and saved styles. What needs a browser is skipped where none is installed.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Browser } from "../server/browser.js";
import { htmlKind, isSheet, viewables } from "../server/canvas.js";
import { Calculator, CellError, fileFormula, UNKNOWN } from "../server/formulas.js";
import { handleMcp } from "../server/mcp.js";
import { createSheet, pngWithDpi } from "../server/office.js";
import { csvRows, readSheets, setCell, sheetPage, writeXlsx } from "../server/sheets.js";
import { Styles } from "../server/styles.js";
import { removeDir } from "../test-helpers/remove-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-sheets-"));
const browser = new Browser({ profile: path.join(dir, "profile") });
const skip = browser.exe ? false : "no browser installed";
after(async () => {
	browser.stop();
	await removeDir(dir);
});
const calc = (rows, names) => new Calculator([{ name: "A", rows }, { name: "My data", rows: [[7, 8]] }], { names, format: (v, f) => `${f}:${v}` });
const val = (f, rows = []) => calc([[f, ...(rows[0] || [])], ...rows.slice(1)]).value(0, 0, 0);

test("formulas give what Excel gives", () => {
	for (const [f, want] of [
		["=1+2*3^2", 19], ["=-2^2", 4], ["=10%*50", 5], ['="a"&1&TRUE', "a1TRUE"], ['="A"="a"', true], ["=SUM(B1:D1)", 6], ["=AVERAGE(B1:E1)", 2], ["=IF(B1>1,1,2)", 2],
		["='My data'!B1+1", 9], ["=ROUND(2.5,0)", 3], ["=ROUND(-2.5,0)", -3], ['=COUNTIF(B1:D1,">1")', 2], ["=INDEX(B1:D1,1,2)", 2], ["=MATCH(3,B1:D1,0)", 3], ["=DATE(2024,2,29)", 45351], ['=IFERROR(1/0,"none")', "none"],
	])
		assert.equal(val(f, [[1, 2, 3, "x"]]), want, f);
	assert.equal(val("=1/0").code, "#DIV/0!");
	assert.equal(val("=NOSUCH(1)"), UNKNOWN);
	const round = calc([["=B1", "=A1"]]).value(0, 0, 0);
	assert.ok(round instanceof CellError && round.code === "#CIRCULAR!");
	assert.match(fileFormula("=XLOOKUP(1,A1:A2,B1:B2)"), /^_xlfn\.XLOOKUP\(/);
});

test("CSV files: separators, quotes, ids and decimal commas", () => {
	assert.deepEqual(csvRows('a,b\n1,"x, ""y"""\n007,\n'), [["a", "b"], [1, 'x, "y"'], ["007", null]]);
	assert.deepEqual(csvRows("a;b\r\n1,5;2\r\n"), [["a", "b"], [1.5, 2]]);
	assert.deepEqual(csvRows("a\n=1+1\n"), [["a"], ["'=1+1"]]); // a formula in data stays text
});

const SOURCE = {
	names: { Rate: "Inputs!$B$1" },
	sheets: [
		{ name: "Costs", rows: [["Item", "Cost"], ["Seeds & soil", 120.5], ["Tools", 80], ["Total", "=SUM(B2:B3)*(1+Rate)"], ["Day", "2027-03-01"], ["Id", "'0012"]], styles: [{ range: "A1:B1", bold: true, fill: "#1f5f5b" }, { range: "B2:B4", format: "#,##0.00" }], charts: [{ type: "bar", labels: "A2:A3", series: [{ name: "B1", values: "B2:B3" }], at: "D2" }], freeze: "A2", merge: ["A8:B8"] },
		{ name: "Inputs", rows: [["VAT", 0.19]] },
	],
};
test("a spreadsheet source becomes an .xlsx another library reads", async () => {
	const book = readSheets(JSON.stringify(SOURCE), dir);
	assert.deepEqual(book.notes, []);
	const mod = { exports: {} };
	new Function("module", "exports", "require", fs.readFileSync(new URL("../public/vendor/xlsx.full.min.js", import.meta.url), "utf8"))(mod, mod.exports, () => ({}));
	const back = mod.exports.read(await writeXlsx(book), { type: "buffer", cellFormula: true, cellNF: true });
	assert.deepEqual(back.SheetNames, ["Costs", "Inputs"]);
	const s = back.Sheets.Costs;
	assert.equal(s.A2.v, "Seeds & soil");
	assert.equal(s.B4.f, "SUM(B2:B3)*(1+Rate)");
	assert.ok(Math.abs(s.B4.v - 238.595) < 1e-9);
	assert.equal(s.B5.t, "n");
	assert.equal(s.B5.w, "2027-03-01");
	assert.equal(s.B6.v, "0012");
	const zip = await createRequire(import.meta.url)("../server/vendor/jszip.cjs").loadAsync(await writeXlsx(book));
	assert.match(await zip.file("xl/charts/chart1.xml").async("string"), /<c:f>'Costs'!\$B\$2:\$B\$3<\/c:f>/);
	const page = sheetPage(book);
	assert.match(page, /data-cell="B4"[^>]*data-raw="=SUM/);
	assert.match(page, />238\.60</); // rounded as Excel does, although 238.595 is stored a little smaller
	assert.match(page, /Seeds &amp; soil/);
});

test("spreadsheet mistakes are named with their cell", () => {
	const notes = readSheets(JSON.stringify({ sheets: [{ rows: [["=1/0", "12"], ["=SUM(", "=FOO(1)"]] }] }), dir).notes.join("\n");
	assert.match(notes, /#DIV\/0!: A1/);
	assert.match(notes, /Numbers written as text.*B1/);
	assert.match(notes, /=SUM\( cannot be read/);
	assert.match(notes, /FOO/);
	assert.throws(() => readSheets("{", dir), /not valid JSON/);
	assert.throws(() => readSheets('{"sheets":[{"csv":"../x.csv"}]}', dir), /same folder/);
	assert.throws(() => readSheets('{"sheets":[{"name":"a/b","rows":[]}]}', dir), /Sheet name/);
});

test("changing one cell keeps the rest of the source", () => {
	const next = JSON.parse(setCell(JSON.stringify(SOURCE), "Inputs", "B1", "7%"));
	assert.equal(next.sheets[1].rows[0][1], 0.07);
	assert.deepEqual(next.sheets[0], SOURCE.sheets[0]);
	assert.equal(JSON.parse(setCell(JSON.stringify(SOURCE), "Inputs", "C3", "=B1*2")).sheets[1].rows[2][2], "=B1*2");
	assert.equal(setCell('{"sheets":[{"name":"D","rows":[["a"]],"csv":"d.csv"}]}', "D", "A2", "1"), null);
});

test("kinds: posters, figures and spreadsheets are recognized", () => {
	assert.equal(htmlKind('<body class="poster" data-size="a0">'), "poster");
	assert.equal(htmlKind('<body data-width="90" class="figure dark">'), "figure");
	const at = fs.mkdtempSync(path.join(dir, "kinds-"));
	fs.writeFileSync(path.join(at, "t.sheet.json"), "{}");
	fs.writeFileSync(path.join(at, "package.json"), "{}");
	assert.deepEqual(viewables(at).map((v) => [v.path, v.kind, v.source]), [["t.sheet.json", "sheet", true]]);
	assert.ok(isSheet("a/T.SHEET.JSON"));
});

test("saved styles: CSS, example and pictures come back in another project", () => {
	const [a, b] = [fs.mkdtempSync(path.join(dir, "a-")), fs.mkdtempSync(path.join(dir, "b-"))];
	fs.mkdirSync(path.join(a, "img"));
	fs.writeFileSync(path.join(a, "img/logo.png"), "x");
	fs.writeFileSync(path.join(dir, "secret.png"), "s");
	fs.writeFileSync(path.join(a, "slides.html"), '<html><head><style>h1{color:#123456}</style></head><body><section class="slide"><h1>Hi</h1><img src="img/logo.png"><img src="../secret.png"></section></body></html>');
	const styles = new Styles(path.join(dir, "styles"));
	assert.equal(styles.save("Lab talks", a, "slides.html").kind, "slides");
	const s = styles.find("lab TALKS");
	assert.deepEqual(s.images.map((i) => i.ref), ["img/logo.png"]); // nothing from outside the project
	assert.match(styles.describe(s, b), /#123456[\s\S]*<h1>Hi/);
	assert.ok(fs.existsSync(path.join(b, "img/logo.png")));
	assert.throws(() => styles.save("x", a, "../secret.png"));
	assert.throws(() => styles.remove("../a"), /No such style/);
	styles.remove("lab-talks");
	assert.deepEqual(styles.list(), []);
});

test("the style tool lists and gives saved styles", async () => {
	const styles = new Styles(path.join(dir, "styles2"));
	const call = async (args) => (await handleMcp(browser, { id: 1, method: "tools/call", params: { name: "saved_style", arguments: args } }, { docs: true, cwd: dir, styles })).result.content[0].text;
	assert.match(await call({}), /not saved any styles/);
	fs.writeFileSync(path.join(dir, "p.html"), "<style>b{color:red}</style><body><b>x</b></body>");
	styles.save("Red", dir, "p.html");
	assert.match(await call({}), /- Red \(from a page\)/);
	assert.match(await call({ name: "red" }), /b\{color:red\}/);
});

test("make_sheet without a browser still writes the file", async () => {
	const r = await createSheet(null, { content: JSON.stringify(SOURCE), output: "made.xlsx" }, dir);
	assert.ok(fs.statSync(r.file).size > 3000);
	assert.equal(path.basename(r.source), "made.sheet.json");
	assert.deepEqual(JSON.parse(fs.readFileSync(r.source, "utf8")), SOURCE);
});

const call = (name, args) => handleMcp(browser, { id: 1, method: "tools/call", params: { name, arguments: args } }, { docs: true, cwd: dir, port: 1 }).then((r) => r.result);
const FIGURE = `<style>body{font:7pt Arial;padding:2mm}</style><body class="figure" data-width="90"><div class="chart" style="height:50mm" data-chart='{"labels":["a","b"],"series":[{"values":[1,2],"errors":[0.5,[0.2,4]]}]}'></div></body>`;
test("make_image: a figure at its real size and resolution", { skip, timeout: 60000 }, async () => {
	const r = await call("make_image", { content: FIGURE, output: "fig.png", dpi: 600 });
	assert.match(r.content[0].text, /^Made .*fig\.png \(2126 x \d+ pixels, 600 dpi/);
	const png = fs.readFileSync(path.join(dir, "fig.png"));
	assert.equal(png.readUInt32BE(16), 2126); // 90 mm at 600 dpi
	assert.equal(png.toString("latin1", 37, 41), "pHYs");
	assert.equal(png.readUInt32BE(41), 23622);
	assert.ok(fs.existsSync(path.join(dir, "fig.html")));
});
test("text at the edge of a poster is reported", { skip, timeout: 60000 }, async () => {
	const { createPdf } = await import("../server/pdf.js");
	const notes = async (style) => (await createPdf(browser, { content: `<style>* { margin: 0; padding: 0 } ${style}</style><body class="poster" data-size="a1"><p>Text</p></body>`, format: "html", output: "edge.pdf" }, dir)).notes.join("\n");
	assert.match(await notes(""), /within 0 mm of the edge .* about 18 mm/);
	assert.doesNotMatch(await notes("body { padding: 20mm }"), /edge/);
});
test("a poster becomes a PDF of its real size, and says when text runs over", { skip, timeout: 60000 }, async () => {
	const { createPdf } = await import("../server/pdf.js");
	const make = (h) => createPdf(browser, { content: `<body class="poster" data-size="a1 landscape"><div style="height:${h}mm">x</div></body>`, output: "poster.pdf" }, dir);
	assert.match((await make(100)).notes.join(), /841 x 594 mm/);
	assert.match(fs.readFileSync(path.join(dir, "poster.pdf"), "latin1"), /MediaBox \[0 0 238[34][\d.]* 168[34][\d.]*\]/);
	assert.match((await make(700)).notes.join(), /10\d mm too large/);
});
test("pngWithDpi puts the resolution after the header", () => {
	const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(25), Buffer.from("rest")]);
	const out = pngWithDpi(png, 300);
	assert.equal(out.length, png.length + 21);
	assert.equal(out.readUInt32BE(41), 11811);
	assert.equal(out.toString("latin1", out.length - 4), "rest");
});
