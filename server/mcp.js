// A minimal MCP server (Streamable HTTP, JSON responses) that gives the agent the side-panel browser.
// The app passes its URL to the agent in session/new. The agent asks for your approval before using them, per its own rules.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ATTACH_DIR, OFFICE_EXT, canConvert, capturePage, documentText, extOf } from "./docs.js";
import { cropFigures, figuresText, findFigures } from "./figures.js";
import { findAttachment } from "./legacy.js";
import { copyStarter, STARTER_NAMES } from "./latex.js";
import { DOCUMENT_HOWTO, DRAWING_HOWTO, PAPER_HOWTO, SLIDES_HOWTO } from "./canvas-sessions.js";
import { DOC_SIZES, createDocument, createImage, createSheet, createSlides } from "./office.js";
import { describeData } from "./plotdata.js";
import { SHEET_HOWTO } from "./sheets.js";
import { PDF_SIZES, createPdf } from "./pdf.js";
import { ANCHORS, EDIT_OPS, editPdf, pdfInfo } from "./pdf-edit.js";
import { PUBMED_TOOLS, readPubmed, searchPubmed } from "./pubmed.js";
import { checkReferences } from "./references.js";
import { MEMORY_INSTRUCTIONS, MEMORY_TOOLS, runMemoryTool } from "./memory.js";
import { COMPUTER_INSTRUCTIONS, COMPUTER_TOOLS } from "./desktop.js";

export const MCP_TOKEN = crypto.randomBytes(18).toString("hex");
const PROTOCOL = "2025-06-18";

const TOOLS = [
	{
		name: "browser_navigate",
		description: "Open a URL in the browser shown in the user's side panel (for example your dev server at http://localhost:3000). Returns the page as a snapshot: its text and controls, each control with an id like [e12] to click or type into.",
		inputSchema: { type: "object", properties: { url: { type: "string", description: "URL to open" } }, required: ["url"] },
	},
	{
		name: "browser_snapshot",
		description: "Read the current page as text: headings, text, images, and every button, link, field and menu with an id like [e12], its state (value, checked, expanded, disabled) and where links go. The main way to see the page: cheaper and more exact than a screenshot. Use the ids with browser_click, browser_type and browser_select.",
		inputSchema: { type: "object", properties: {} },
	},
	{
		name: "browser_click",
		description: "Click (or on a phone, tap) a control. Best: ref, the id from browser_snapshot. Or text, the visible label of a button or link (optionally with role). Or a CSS selector, or x/y from a screenshot for things a snapshot cannot list (canvas, maps). Returns what changed on the page, so you rarely need another snapshot.",
		inputSchema: {
			type: "object",
			properties: {
				ref: { type: "string", description: "Id from browser_snapshot, e.g. e12" },
				text: { type: "string", description: "Visible label, e.g. Sign in" },
				role: { type: "string", description: "With text: button, link, checkbox, tab, menuitem, …" },
				selector: { type: "string" },
				x: { type: "number" },
				y: { type: "number" },
			},
		},
	},
	{
		name: "browser_type",
		description: "Type into a field: give its ref from browser_snapshot (or its label as text, or a CSS selector). What the field held is replaced unless clear is false. Without a target, types into the focused element. Set submit to press Enter afterwards. Returns what changed on the page.",
		inputSchema: {
			type: "object",
			properties: {
				text: { type: "string", description: "Text to type" },
				ref: { type: "string" },
				label: { type: "string", description: "The field's label, instead of ref" },
				selector: { type: "string" },
				clear: { type: "boolean", description: "Replace what the field holds (default true)" },
				submit: { type: "boolean" },
			},
			required: ["text"],
		},
	},
	{
		name: "browser_select",
		description: "Choose an option in a drop-down list (<select>) by its text or value. For custom menus, click them open and click the option instead.",
		inputSchema: { type: "object", properties: { ref: { type: "string" }, option: { type: "string" } }, required: ["ref", "option"] },
	},
	{
		name: "browser_press",
		description: "Press a key: Enter, Tab, Escape, Backspace, Delete, ArrowUp/Down/Left/Right, Home, End, PageUp, PageDown. Returns what changed on the page.",
		inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
	},
	{
		name: "browser_scroll",
		description: "Scroll the page by dy pixels (positive scrolls down). Snapshots already list the whole page, so this is for screenshots, lazy-loading lists and scroll effects.",
		inputSchema: { type: "object", properties: { dy: { type: "number" } }, required: ["dy"] },
	},
	{
		name: "browser_dialog",
		description: "Answer a confirm or prompt box the page opened (\"Are you sure?\"). The page waits until it is answered.",
		inputSchema: { type: "object", properties: { accept: { type: "boolean", description: "OK (true) or Cancel (false)" }, text: { type: "string", description: "For a prompt box: the text to enter" } }, required: ["accept"] },
	},
	{
		name: "browser_screenshot",
		description: "Take a screenshot of what the page looks like. Use it to check layout, colours, images and the phone view, or for things a snapshot cannot list (canvas, maps, games). To find and click things, use browser_snapshot instead.",
		inputSchema: { type: "object", properties: {} },
	},
	{
		name: "browser_read",
		description: "The page's plain visible text, with its URL and title, without controls. For reading long articles or docs.",
		inputSchema: { type: "object", properties: {} },
	},
	{
		name: "browser_resize",
		description:
			"Show the page as a phone, tablet or desktop, to test responsive and mobile layouts. Phones and tablets get a mobile user agent, touch input, high pixel density and mobile layout; the page reloads. Use a device name, or width and height (CSS pixels) for a custom size. \"desktop\" ends the emulation. Take a screenshot afterwards to check the layout.",
		inputSchema: {
			type: "object",
			properties: {
				device: { type: "string", enum: ["phone", "phone-small", "phone-landscape", "tablet", "tablet-landscape", "laptop", "desktop"], description: "phone 390×844, phone-small 360×740, tablet 820×1180, laptop 1366×768, desktop = fit the panel" },
				width: { type: "number", description: "Custom width in CSS pixels (with height, instead of device)" },
				height: { type: "number" },
				mobile: { type: "boolean", description: "For a custom size: emulate a mobile device (default: width under 900)" },
			},
		},
	},
	{
		name: "browser_console",
		description: "Recent console messages and JavaScript errors from the page.",
		inputSchema: { type: "object", properties: {} },
	},
	{
		name: "browser_evaluate",
		description: "Run a JavaScript expression in the page and return its JSON-serialisable result. For inspection and debugging.",
		inputSchema: { type: "object", properties: { expression: { type: "string" } }, required: ["expression"] },
	},
];

const DOC_TOOLS = [
	{
		name: "view_document",
		description:
			"Look at the pages of a document as the user would see them, one or up to 8 at once: PDF, Word (.docx/.doc/.odt/.rtf), Excel (.xlsx/.xls/.ods/.csv), PowerPoint (.pptx/.ppt/.odp) or an image. One page comes large, with its text; with to, PDF pages come two to a picture. Use it to check documents you created or changed: layout, overflowing text, tables, slide design. Pages are slides for presentations and sheets for spreadsheets. The user sees it open in their side panel.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "File path, absolute or relative to the project folder" },
				page: { type: "number", description: "Page, slide or sheet number, from 1. Default 1." },
				to: { type: "number", description: "Last page, to look at several at once (at most 8 per call)" },
			},
			required: ["path"],
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: "read_document",
		description:
			"Read the text of a PDF, Word, Excel or PowerPoint file, many pages at once, with page markers. Use it for papers and long documents; use view_document to see figures, tables and layout, and for scans, which hold no text. Long results are cut at a page and say where to go on.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "File path, absolute or relative to the project folder" },
				from: { type: "number", description: "First page, from 1. Default 1." },
				to: { type: "number", description: "Last page. Default: the end." },
				find: { type: "string", description: "Only return the pages that contain this text (case does not matter)" },
			},
			required: ["path"],
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: "data_info",
		description:
			"Look into a data file before you plot it or talk about its numbers: Excel (.xlsx/.xls), .ods, .csv, .tsv or a .sheet.json. Lists every sheet with its columns, their kind, range, groups and gaps, and suggests plots. Then explains how a chart takes its numbers straight from the file, with means, error bars and n worked out by Giverny. Use it whenever the user has data to plot; it works for files with thousands of rows.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "File path, absolute or relative to the project folder" },
				sheet: { type: "string", description: "Only this sheet" },
				range: { type: "string", description: "Only these cells, such as A3:F40, with the column names in the first row" },
			},
			required: ["path"],
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: "create_pdf",
		description:
			"Make a PDF from HTML, Markdown or LaTeX. The built-in way to make PDFs: nothing to install, no Python libraries needed. Best: write the source file (.html, .md or .tex) with your file tools, then pass it as source. To change the PDF later, edit the source and call this again. Without file tools, or for a throwaway, pass content instead. " +
			"HTML gives full control: any CSS, @page rules, SVG figures, MathML; scripts run before printing. Markdown gets a clean print style and may include images. LaTeX is best for papers with much maths, citations and cross-references; it needs a TeX installation and runs BibTeX or Biber itself. " +
			"Images are found relative to the source file. An existing PDF at output is replaced. Returns pictures of the pages (the first 8): check them, and look at the rest with view_document.",
		inputSchema: {
			type: "object",
			properties: {
				source: { type: "string", description: "Source file: .html, .md or .tex" },
				content: { type: "string", description: "The document's text, instead of source" },
				format: { type: "string", enum: ["markdown", "html", "latex"], description: "What content is written in. Default: html when it starts with <, else markdown." },
				output: { type: "string", description: "Path of the PDF. Default: next to source, with the same name." },
				title: { type: "string", description: "Markdown: the PDF's title. Default: its first heading." },
				page_size: { type: "string", enum: PDF_SIZES, description: "HTML and Markdown. Default a4; slides is 16:9. An @page size in the CSS wins." },
				landscape: { type: "boolean" },
				margin_mm: { type: "number", description: "HTML and Markdown. Default 20 (0 for slides). An @page margin in the CSS wins." },
				page_numbers: { type: "boolean", description: "HTML and Markdown: page numbers at the bottom. Needs a margin of 10 mm or more." },
				engine: { type: "string", enum: ["pdflatex", "xelatex", "lualatex"], description: "LaTeX only. Default pdflatex; use xelatex or lualatex for system fonts and other scripts." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "make_slides",
		description:
			"Make a PowerPoint file (.pptx) with real, editable text, tables and charts, from slides you design as HTML. Built in: no python-pptx or other library. Write the HTML file with your file tools and pass it as source; without file tools, pass content. To change the slides later, change the HTML and call this again. For slides as a PDF, give the same source to create_pdf with page_size slides.\n" +
			SLIDES_HOWTO +
			"\nReturns pictures of the slides and a list of what runs over an edge or is too small: fix that and make it again.",
		inputSchema: {
			type: "object",
			properties: {
				source: { type: "string", description: "The HTML file with the slides" },
				content: { type: "string", description: "The HTML, instead of source. It is kept next to the output, so it can be changed later." },
				output: { type: "string", description: "Path of the .pptx. Default: next to source, with the same name." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "make_document",
		description:
			"Make a Word file (.docx) with real headings, lists, tables, footnotes and figures, from HTML or Markdown. Built in: no python-docx or pandoc. Write the source file with your file tools and pass it as source; without file tools, pass content. To change the document later, change the source and call this again.\n" +
			DOCUMENT_HOWTO +
			"\nReturns pictures of the first pages: check them.",
		inputSchema: {
			type: "object",
			properties: {
				source: { type: "string", description: "Source file: .html or .md" },
				content: { type: "string", description: "The text, instead of source. It is kept next to the output, so it can be changed later." },
				format: { type: "string", enum: ["markdown", "html"], description: "What content is written in" },
				output: { type: "string", description: "Path of the .docx. Default: next to source, with the same name." },
				title: { type: "string", description: "Markdown: the document's title" },
				page_size: { type: "string", enum: DOC_SIZES, description: "Default a4" },
				landscape: { type: "boolean" },
				margin_mm: { type: "number", description: "Default 22" },
				page_numbers: { type: "boolean", description: "Page numbers at the bottom. Default true." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "make_sheet",
		description:
			"Make an Excel file (.xlsx) with live formulas, number formats, styles and real charts. Built in: no openpyxl or pandas. Write the source, a JSON file, with your file tools and pass it as source; without file tools, pass content. To change the spreadsheet later, change the source and call this again. It makes new files; to change an existing Excel file, read it with read_document and build it anew under another name, and tell the user so.\n" +
			SHEET_HOWTO +
			"\nReturns pictures of the calculated sheets and a list of formulas that give errors: fix those and make it again.",
		inputSchema: {
			type: "object",
			properties: {
				source: { type: "string", description: "The source file, name.sheet.json" },
				content: { type: "string", description: "The JSON, instead of source. It is kept next to the output, so it can be changed later." },
				output: { type: "string", description: "Path of the .xlsx. Default: next to source, with the same name." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "make_image",
		description:
			"Save an illustration, figure, poster, slide or page you design as HTML (or an SVG) as a picture, .png or .jpg, at its real size and resolution, or an illustration as .svg for Illustrator and Inkscape. For a PDF of it give the same source to create_pdf. Built in: use it instead of matplotlib when a chart is all that is needed.\n" +
			PAPER_HOWTO +
			"\n\n" +
			DRAWING_HOWTO +
			"\nReturns the picture and a list of problems found in drawings: check both.",
		inputSchema: {
			type: "object",
			properties: {
				source: { type: "string", description: "The .html, .md or .svg file" },
				content: { type: "string", description: "The HTML, instead of source. It is kept next to the output, so it can be changed later." },
				output: { type: "string", description: "Path of the .png, .jpg or .svg. Default: next to source, as .png." },
				dpi: { type: "number", description: "Default 300. Line art for journals: 600." },
				transparent: { type: "boolean", description: "PNG without a white background; give body.figure the CSS background: none" },
				slide: { type: "number", description: "Slides: only this one. Default: one picture a slide." },
				width: { type: "number", description: "Plain pages: window width in pixels. Default 1280." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "saved_style",
		description: "The looks the user has saved in Giverny (colours, fonts, layouts of earlier slides, documents, posters, figures, pages and spreadsheets). Without a name: the list. With a name: that style's CSS and an example, to use for something new. Call it when the user mentions a saved style, their usual look or their template.",
		inputSchema: { type: "object", properties: { name: { type: "string", description: "The style's name" } } },
		annotations: { readOnlyHint: false, destructiveHint: false },
	},
	{
		name: "latex_template",
		description: `Copy a ready LaTeX template into the project: main.tex, layout.tex for the look, and the text in files of its own with hints where to write. For papers, theses, Beamer slides, letters and CVs when the user has no template of their own (saved_style lists theirs). Starters: ${Object.entries(STARTER_NAMES).map(([k, v]) => `${k} = ${v}`).join("; ")}. Afterwards put in title, names and what the user told you, and adapt layout.tex. The user writes the text: leave the \\writehere hints unless you are asked to write.`,
		inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string", enum: Object.keys(STARTER_NAMES) }, folder: { type: "string", description: "Where to put it. Default: the project folder." } } },
		annotations: { readOnlyHint: false, destructiveHint: false },
	},
	{
		name: "show_page",
		description:
			"Look at a web page, slides, a document, poster, figure or spreadsheet of the project (.html, .md, .svg, .sheet.json), or typeset a LaTeX document (.tex) and see its pages, errors and warnings, as the user sees it, or at the running app. Returns pictures and any script errors, and shows it to the user when they have the canvas open. Use it to check your work after every larger change. width 390 shows it as on a phone.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "A file such as index.html, or a path of the running app such as /settings. Default: the app, or the newest page." },
				width: { type: "number", description: "Window width in pixels. Default 1280." },
				slide: { type: "number", description: "Slides: start with this one (16 per call). LaTeX: the first page to show (8 per call)" },
			},
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: "start_app",
		description:
			'Start the web app of this project and wait until it answers: runs the "dev" or "start" script of package.json (installs missing packages first), or the command in canvas.json ({"command": "..."}). It gets a free port in the PORT environment variable. The user can stop and start it with a button. Returns its address and output; look at it with show_page. Plain HTML pages need no start.',
		inputSchema: { type: "object", properties: { restart: { type: "boolean", description: "Stop it first when it runs already, for example after you changed server code" } } },
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "pdf_info",
		description: "Facts about a PDF: page count, page sizes in points, title, and every form field with its name, type, value and options. Use it before edit_pdf.",
		inputSchema: { type: "object", properties: { path: { type: "string", description: "PDF, absolute or relative to the project folder" } }, required: ["path"] },
		annotations: { readOnlyHint: true },
	},
	{
		name: "edit_pdf",
		description:
			"Change an existing PDF: a list of operations, applied in order. Built in, nothing to install. Call pdf_info first for page sizes and form fields. For a PDF made with create_pdf, change its source and make it again instead. " +
			"Pages: keep {pages} (only these, in this order; also extracts and reorders), delete {pages}, rotate {pages, degrees}, insert {file, pages, after} (merges another PDF in; after 0 is the front, default the end). " +
			"Drawing: text {text, x, y or at, size, color, bold, font, width, rotate, opacity}, image {file, x, y or at, width}, html {html} (a full-page layer with any HTML, CSS or SVG), highlight, cover {find, or x, y, width, height; color}, replace {find, text} (covers the words and writes new ones in their place; good for short fixes, as the rest of the line does not move). pages limits drawing to some pages; {page} and {pages} in a text become page numbers. " +
			"Forms: fill {fields: {name: value}}, flatten. title {text} sets the document title. " +
			"Positions are points (72 per inch) from the top left of the page as seen. Pages are written like \"1-3,5,last\". Returns pictures of the changed pages: check them.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "The PDF to change" },
				output: { type: "string", description: "Where to write the result. Default: next to it, as name-edited.pdf. Give the same path to change the file itself." },
				operations: {
					type: "array",
					items: {
						type: "object",
						properties: {
							op: { type: "string", enum: EDIT_OPS },
							pages: { type: "string", description: 'Like "1-3,5,last". Default: all pages.' },
							find: { type: "string", description: "Text on the page to highlight, cover or replace (case does not matter)" },
							text: { type: "string" },
							html: { type: "string" },
							file: { type: "string", description: "insert: the other PDF. image: the picture." },
							after: { type: "number" },
							degrees: { type: "number", description: "rotate: 90, 180 or 270, clockwise" },
							x: { type: "number" },
							y: { type: "number" },
							width: { type: "number" },
							height: { type: "number" },
							at: { type: "string", enum: ANCHORS, description: "Place on the page, instead of x and y" },
							margin: { type: "number", description: "With at: distance from the edge in points. Default 28." },
							size: { type: "number", description: "Font size in points" },
							color: { type: "string", description: "CSS colour" },
							background: { type: "string", description: "replace: the colour behind the text. Default white." },
							font: { type: "string", enum: ["sans", "serif", "mono"] },
							bold: { type: "boolean" },
							rotate: { type: "number", description: "text and image: degrees, clockwise (-45 for a watermark)" },
							opacity: { type: "number", description: "0 to 1" },
							fields: { type: "object", description: "fill: field name → value (text, true/false, or an option)" },
						},
						required: ["op"],
					},
				},
			},
			required: ["path", "operations"],
		},
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "find_figures",
		description:
			"Find the figures in a PDF (or PowerPoint and Word file): images and drawings such as plots, with their place on the page, sharpness and caption. Use it before crop_figures. Logos and templates that repeat on most pages are left out.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "File path, absolute or relative to the project folder" },
				from: { type: "number", description: "First page, from 1. Default 1." },
				to: { type: "number", description: "Last page. Default: the end (at most 60 pages per call)" },
			},
			required: ["path"],
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: "crop_figures",
		description:
			"Save figures from a PDF (or PowerPoint and Word file) as image files, to put into notes, web pages or LaTeX. Built in: no Python or PyMuPDF needed. Works for images and vector drawings alike. Take the areas from find_figures, or give your own: points (72 per inch) from the top left of the page as seen. A crop with only a page saves the whole page or slide. White edges are trimmed. Existing files at output are replaced. Returns pictures of the crops (the first 8): check that nothing is cut off, and crop again with a larger area if it is.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "The document, absolute or relative to the project folder" },
				crops: {
					type: "array",
					items: {
						type: "object",
						properties: {
							page: { type: "number" },
							x: { type: "number" },
							y: { type: "number" },
							width: { type: "number" },
							height: { type: "number" },
							output: { type: "string", description: "Image file to write, .png or .jpg. Default: figures/<name>-p<page>-<n>.png next to the document." },
						},
						required: ["page"],
					},
				},
				dpi: { type: "number", description: "Default: as sharp as the picture in the file, between 200 and 400" },
				trim: { type: "boolean", description: "Cut away the white edge. Default true." },
			},
			required: ["path", "crops"],
		},
		annotations: { readOnlyHint: false, destructiveHint: true },
	},
	{
		name: "check_references",
		description:
			"Check that references really exist. Looks each one up in Crossref, DataCite (arXiv) and PubMed, and compares title, authors and year; also reports wrong DOIs and retracted papers. Use it on every reference list you wrote or changed, before you call it done. Tell the user about each reference that was not found or differs; never replace one with a similar work without saying so. Long lists: it says where to go on.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "A .bib file, or a document (Markdown, LaTeX, text, PDF, Word) with a References section" },
				document: { type: "string", description: "With a .bib file: the .tex or .md file that cites it, to find citations without an entry" },
				references: { type: "array", items: { type: "string" }, description: "Instead of path: the references, each copied as one text" },
				from: { type: "number", description: "Go on with this reference, from 1" },
			},
		},
		annotations: { readOnlyHint: true, openWorldHint: true },
	},
	...PUBMED_TOOLS,
];
// A chat in the Work space has no project: nothing to run there.
const docTools = (ctx) => DOC_TOOLS.filter((t) => (t.name === "start_app" ? ctx.canvas && !ctx.noApps : t.name === "show_page" ? ctx.canvas : t.name === "saved_style" ? ctx.styles : true));
const MAX_VIEW = 8; // pages a call: Vibe passes on about 8 pictures a message
const DOC_EXT = new Set(["pdf", "docx", "doc", "docm", "odt", "rtf", "xlsx", "xls", "xlsm", "ods", "csv", "pptx", "ppt", "pptm", "odp", "png", "jpg", "jpeg", "gif", "webp", "svg"]);
let onView = null; // index.js shows the document in the side panel
export const setDocViewListener = (fn) => (onView = fn);

async function callDocTool(browser, name, a, ctx) {
	if (!docTools(ctx).some((t) => t.name === name)) throw Object.assign(new Error(`Unknown tool ${name}`), { rpc: -32602 });
	const readPages = (file) => documentText(browser, `http://127.0.0.1:${ctx.port}/viewer.html?file=${encodeURIComponent(file)}&text=1`);
	if (name === "check_references") return text(await checkReferences(a, { cwd: ctx.cwd, readText: async (file) => (await readPages(file)).pages.join("\n") }));
	if (name === "search_pubmed") return text(await searchPubmed(a));
	if (name === "read_pubmed") return text(await readPubmed(a));
	if (name === "saved_style") {
		const all = ctx.styles.list();
		if (!a.name) return text(all.length ? `Saved styles:\n${all.map((s) => `- ${s.name} (from a ${s.kind})`).join("\n")}\nCall saved_style again with one of these names.` : "The user has not saved any styles yet. They can do it in the canvas, under Styles.");
		const style = ctx.styles.find(a.name);
		if (!style) throw new Error(`No saved style “${a.name}”.${all.length ? ` There are: ${all.map((s) => s.name).join(", ")}.` : " There are none yet."}`);
		return text(ctx.styles.describe(style, ctx.cwd));
	}
	if (name === "latex_template") {
		const to = path.resolve(ctx.cwd || process.cwd(), String(a.folder || "."));
		const files = copyStarter(String(a.name), to);
		return text(`Copied into ${to}:\n${files.map((f) => `- ${f}`).join("\n")}\nTypeset it with ${ctx.canvas ? "show_page main.tex" : "create_pdf, source main.tex"}.`);
	}
	if (name === "data_info") {
		const file = findAttachment(path.resolve(ctx.cwd || process.cwd(), String(a.path || "")), ATTACH_DIR);
		const near = path.relative(ctx.cwd || process.cwd(), file);
		return text(describeData(file, { sheet: a.sheet, range: a.range, as: near.startsWith("..") || path.isAbsolute(near) ? file : near.split(path.sep).join("/") }));
	}
	if (name === "make_sheet") {
		const r = await createSheet(browser, a, ctx.cwd);
		onView?.(r.file, 1, true);
		const lines = [`Made ${r.file} (${r.sheets.length} sheet${r.sheets.length === 1 ? "" : "s"}, ${kbOf(r.file)} KB) from ${r.source}.`, ...r.notes.map((n) => `- ${n}`)];
		return { content: [...text(lines.join("\n")).content, ...r.views.map((v) => ({ type: "image", data: v.data, mimeType: "image/jpeg" }))] };
	}
	if (!browser.exe) throw new Error("No Edge, Chrome or Brave found to render documents.");
	if (name === "make_image") {
		const r = await createImage(browser, a, ctx.cwd);
		onView?.(r.files[0], 1, true);
		const lines = [`Made ${r.files[0]} (${r.vector ? "vector drawing" : `${r.width} x ${r.height} pixels, ${r.dpi} dpi`}, ${kbOf(r.files[0])} KB) from ${r.source}.`, ...(r.files.length > 1 ? [`And ${r.files.length - 1} more, up to ${path.basename(r.files.at(-1))}.`] : []), ...r.notes.map((n) => `- ${n}`)];
		return { content: [...text(lines.join("\n")).content, { type: "image", data: r.view, mimeType: "image/jpeg" }] };
	}
	if (name === "create_pdf") {
		const made = await createPdf(browser, a, ctx.cwd);
		return showResult(browser, ctx, "Made", made);
	}
	if (name === "make_slides") {
		const r = await createSlides(browser, a, ctx.cwd);
		onView?.(r.file, 1, true);
		const lines = [`Made ${r.file} (${r.count} slide${r.count === 1 ? "" : "s"}, ${kbOf(r.file)} KB) from ${r.source}.`, ...r.notes.map((n) => `- ${n}`)];
		if (r.count > 16) lines.push("Shown: the first 16 slides. Look at the others with show_page, or make them again after changes.");
		return { content: [...text(lines.join("\n")).content, ...r.views.flatMap((v) => slidePicture(v, r.count))] };
	}
	if (name === "make_document") {
		const r = await createDocument(browser, a, ctx.cwd);
		const made = await showResult(browser, ctx, "Made", { file: r.file, notes: [`Its source is ${r.source}.`, ...r.notes], first: 4 });
		return made;
	}
	if (name === "show_page") {
		const r = await ctx.canvas.show(ctx.cwd, a);
		if (r.latex) {
			const { pages } = await pdfInfo(r.pdf);
			const from = Math.min(pages, Math.max(1, Math.floor(Number(a.slide) || 1)));
			const seen = Array.from({ length: Math.min(MAX_VIEW, pages - from + 1) }, (_, i) => from + i);
			const shot = await pagePictures(browser, ctx, r.pdf, seen);
			return { content: [...text([`${r.name}: ${pages} page${pages === 1 ? "" : "s"}.${pages > seen.length ? ` Shown: ${from} to ${seen.at(-1)}; the others with slide.` : ""}`, ...r.notes.map((n) => `- ${n}`)].join("\n")).content, ...shot.content] };
		}
		const lines = [r.slides ? `${r.name}: ${r.slides} slides.` : `${r.name}, ${r.height} px tall.${r.height > 6400 ? " Shown: the top 6400 px." : ""}`];
		lines.push(...(r.notes || []).map((n) => `- ${n}`));
		if (r.errors.length) lines.push("Errors on the page:", ...r.errors.map((e) => `- ${e}`));
		return { content: [...text(lines.join("\n")).content, ...r.views.flatMap((v) => (r.slides ? slidePicture(v, r.slides) : [{ type: "image", data: v.data, mimeType: "image/jpeg" }]))] };
	}
	if (name === "start_app") {
		const { p, already } = await ctx.canvas.start(ctx.cwd, !!a.restart);
		return text(`The app ${already ? "is already running" : "runs"} at http://localhost:${p.app.port} (${p.app.command}).\n\n${p.app.log.slice(-1500)}`);
	}
	if (name === "edit_pdf") return showResult(browser, ctx, "Wrote", await editPdf(browser, a, ctx));
	const file = findAttachment(path.resolve(ctx.cwd || process.cwd(), String(a.path || "")), ATTACH_DIR);
	if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`No file at ${file}`);
	if (!DOC_EXT.has(extOf(file))) throw new Error("Not a document this viewer shows. Read text files directly instead.");
	if (name === "read_document") {
		const { pages, unit } = await readPages(file);
		return text(pagesText(path.basename(file), pages, unit, a));
	}
	if (name === "find_figures") return text(figuresText(path.basename(file), await findFigures(browser, file, a, ctx.port)));
	if (name === "crop_figures") {
		const made = await cropFigures(browser, file, a, ctx);
		const content = text(`Saved ${made.length} picture${made.length === 1 ? "" : "s"}:\n${made.map((m) => `- ${m.output} (page ${m.page}, ${m.width} x ${m.height} pixels, ${m.dpi} dpi, ${Math.max(1, Math.round(m.bytes / 1024))} KB)`).join("\n")}${made.length > MAX_VIEW ? `\nShown: the first ${MAX_VIEW}.` : ""}`).content;
		for (const m of made.slice(0, MAX_VIEW)) content.push({ type: "image", data: m.preview, mimeType: "image/png" }, { type: "text", text: path.basename(m.output) });
		return { content };
	}
	if (name === "pdf_info") {
		if (extOf(file) !== "pdf") throw new Error("pdf_info only reads PDF files.");
		return text(infoText(path.basename(file), await pdfInfo(file)));
	}
	const page = Math.max(1, Math.floor(Number(a.page) || 1));
	if (Number(a.to) > page) {
		const r = await pagePictures(browser, ctx, file, Array.from({ length: Math.min(MAX_VIEW, Math.floor(Number(a.to)) - page + 1) }, (_, i) => page + i));
		onView?.(file, Math.min(page, r.pages));
		const left = Math.min(r.pages, Math.floor(Number(a.to))) - r.last;
		return { content: [...r.content, ...text(`${path.basename(file)} has ${r.pages} ${r.unit}s.${left > 0 ? ` Go on with page: ${r.last + 1}.` : ""} read_document gives their text.`).content] };
	}
	const exact = await canConvert(file);
	const url = `http://127.0.0.1:${ctx.port}/viewer.html?file=${encodeURIComponent(file)}&page=${page}&shot=1`;
	const r = await capturePage(browser, url);
	onView?.(file, page);
	const notes = [`${path.basename(file)}: ${r.unit || "page"} ${r.page} of ${r.pages}.`];
	if (r.layout === "quick" && OFFICE_EXT[extOf(file)]) notes.push(exact ? "" : "Approximate layout: no Microsoft Office or LibreOffice is installed, so this is the app's own rendering; real Office output may differ in details.");
	if (r.note) notes.push(r.note);
	const body = (r.text || "").trim();
	return { content: [{ type: "image", data: r.data, mimeType: "image/png" }, { type: "text", text: `${notes.filter(Boolean).join(" ")}

${body ? body.slice(0, 30000) : "(no text on this page)"}` }] };
}

// Pictures of some pages, each followed by a line that says what it shows. Neighbouring PDF pages share a picture.
async function pagePictures(browser, ctx, file, numbers) {
	const content = [];
	let info = null;
	for (let i = 0; i < numbers.length; i++) {
		if (info && numbers[i] > info.pages) break;
		const two = numbers[i + 1] === numbers[i] + 1;
		const r = await capturePage(browser, `http://127.0.0.1:${ctx.port}/viewer.html?file=${encodeURIComponent(file)}&page=${numbers[i]}&shot=1${two ? `&to=${numbers[i + 1]}` : ""}`);
		info = r;
		const both = r.last > r.page;
		content.push({ type: "image", data: r.data, mimeType: "image/png" }, { type: "text", text: `${r.unit} ${r.page}${both ? ` and ${r.last}` : ""} of ${r.pages}${r.note ? ` (${r.note})` : ""}` });
		if (both) i++;
	}
	return { content, pages: info.pages, unit: info.unit || "page", last: info.last };
}
const slidePicture = (v, n) => [{ type: "image", data: v.data, mimeType: "image/jpeg" }, { type: "text", text: `slide ${v.from}${v.to > v.from ? ` and ${v.to}` : ""} of ${n}` }];
const kbOf = (file) => Math.max(1, Math.round(fs.statSync(file).size / 1024));
// What create_pdf, edit_pdf and make_document answer: the file, and how its (changed) pages look.
async function showResult(browser, ctx, verb, { file, notes, touched, first }) {
	const { pages } = first ? { pages: first } : await pdfInfo(file).catch(() => ({ pages: MAX_VIEW }));
	const all = touched?.length ? touched.filter((n) => n <= pages) : Array.from({ length: pages }, (_, i) => i + 1);
	const shown = all.slice(0, MAX_VIEW);
	const r = await pagePictures(browser, ctx, file, shown);
	onView?.(file, shown[0], true);
	const kb = kbOf(file);
	const rest = all.slice(MAX_VIEW);
	const lines = [`${verb} ${file} (${r.pages} page${r.pages === 1 ? "" : "s"}, ${kb} KB).`, ...notes];
	if (first && r.pages > r.last) lines.push(`Shown: the first ${r.last} pages. Look at the others with view_document.`);
	if (rest.length) lines.push(`Shown: the first ${shown.length} ${touched?.length ? "changed " : ""}pages. Not shown: ${rest.length} more, from page ${rest[0]}; look at them with view_document.`);
	return { content: [...text(lines.join("\n")).content, ...r.content] };
}
export function infoText(name, i) {
	const out = [`${name}: ${i.pages} page${i.pages === 1 ? "" : "s"}${i.title ? `, title ${JSON.stringify(i.title)}` : ""}${i.author ? `, author ${JSON.stringify(i.author)}` : ""}.${i.signed ? " Digitally signed: changing it breaks the signature." : ""}`];
	for (const s of i.sizes.slice(0, 20)) out.push(`Page${s.from === s.to ? ` ${s.from}` : `s ${s.from}-${s.to}`}: ${s.label}`);
	out.push(i.fields.length ? `Form fields:\n${i.fields.map((f) => `- ${JSON.stringify(f.name)} (${f.type}${f.readOnly ? ", read-only" : ""}${f.maxLength ? `, at most ${f.maxLength} characters` : ""})${f.value !== undefined ? ` = ${JSON.stringify(f.value)}` : ""}${f.options ? ` options ${JSON.stringify(f.options)}` : ""}`).join("\n")}` : "No form fields.");
	return out.join("\n").slice(0, 30000);
}

// The pages the agent asked for, as one text that ends at a page when it gets too long.
export function pagesText(name, pages, unit, { from, to, find } = {}, limit = 60000) {
	const first = Math.max(1, Math.floor(Number(from) || 1));
	const last = Math.min(pages.length, Math.floor(Number(to) || pages.length));
	const units = `${pages.length} ${unit}${pages.length === 1 ? "" : "s"}`;
	if (first > last) return `${name} has ${units}; there is nothing from ${first} to ${last}.`;
	const needle = String(find || "").toLowerCase();
	const out = [];
	let size = 0;
	let next = 0;
	for (let n = first; n <= last && !next; n++) {
		const body = pages[n - 1].trim();
		if (needle && !body.toLowerCase().includes(needle)) continue;
		if (out.length && size + body.length > limit) next = n;
		else {
			out.push(`--- ${unit} ${n} ---\n${body.length > limit ? `${body.slice(0, limit)}\n[… the rest of this ${unit} is cut]` : body || "(no text)"}`);
			size += body.length;
		}
	}
	const notes = [`${name}: ${units}.`];
	if (needle && !out.length) notes.push(`No ${unit} from ${first} to ${last} contains ${JSON.stringify(String(find))}.`);
	if (next) notes.push(`Cut for length: go on with from: ${next}.`);
	if (out.length && !size) notes.push("These pages hold no text (probably a scan): look at them with view_document.");
	return [notes.join(" "), ...out].join("\n\n");
}

const text = (t) => ({ content: [{ type: "text", text: t }] });

// A snapshot as the agent reads it.
function snapText(s, limit = 0) {
	let t = s.text || "(the page shows no text)";
	let cut = s.cut;
	if (limit && t.length > limit) {
		t = t.slice(0, t.lastIndexOf("\n", limit));
		cut = true;
	}
	return `Page: ${s.title || "(no title)"} — ${s.url}\nScrolled ${s.scroll}\n\n${t}${cut ? "\n… (the page goes on; browser_snapshot lists more)" : ""}`;
}
function dialogText(d) {
	return `The page opened a ${d.type === "beforeunload" ? '"leave this page?"' : d.type} box: ${JSON.stringify(d.message)}${d.type === "prompt" ? ` (suggested answer ${JSON.stringify(d.defaultPrompt)})` : ""}. It waits for an answer: use browser_dialog.`;
}
function alertsText(browser) {
	const a = browser.alerts.splice(0);
	return a.length ? `\nThe page showed ${a.length === 1 ? "a message" : "messages"}: ${a.map((m) => JSON.stringify(m)).join(", ")}` : "";
}
// Runs an action and tells the agent what it did to the page: the new page, or the lines that changed.
// A dialog pauses the page: the snapshot from before is kept, so answering it reports what changed.
async function act(browser, what, fn, given = null) {
	if (browser.dialog && !given) return text(dialogText(browser.dialog));
	const before = given || (await browser.snapshot().catch(() => null));
	await browser.untilDialog(fn);
	await (browser.dialog ? null : browser.settle());
	if (browser.dialog) {
		browser.beforeDialog = before;
		return text(`${what}.\n${dialogText(browser.dialog)}`);
	}
	const after = await browser.snapshot().catch(() => null);
	if (!after) return text(`${what}. Now at ${browser.url}${alertsText(browser)}`);
	if (!before || after.url !== before.url) return text(`${what}. A new page opened.${alertsText(browser)}\n\n${snapText(after, 8000)}`);
	const norm = (l) => l.replace(/, focused\)| \(focused\)/, (m) => (m.startsWith(",") ? ")" : ""));
	const old = new Set(before.text.split("\n").map(norm));
	const nowLines = after.text.split("\n");
	const now = new Set(nowLines.map(norm));
	const added = nowLines.filter((l) => !old.has(norm(l)));
	// A control whose line changed is in added; it did not go away.
	const refOf = (l) => / \[(e\d+)\]$/.exec(l)?.[1];
	const changed = new Set(added.map(refOf).filter(Boolean));
	const gone = [...old].filter((l) => !now.has(l) && !changed.has(refOf(l))).length;
	const out = [`${what}. Still at ${after.url}${after.title && after.title !== before.title ? ` — title now "${after.title}"` : ""}.${alertsText(browser)}`];
	if (added.length) out.push(`New or changed on the page:\n${added.slice(0, 40).join("\n")}${added.length > 40 ? `\n… and ${added.length - 40} more lines (browser_snapshot shows all)` : ""}`);
	if (gone) out.push(`${gone} line${gone === 1 ? "" : "s"} went away.`);
	if (!added.length && !gone) out.push("Nothing on the page changed.");
	return text(out.join("\n"));
}
// Where to click or type: a ref or label from the agent, a CSS selector, or x/y.
async function target(browser, a, label) {
	if (a.ref || label) return browser.find({ ref: a.ref, text: label, role: a.role });
	if (a.selector) return { ...(await browser.pointOf(a.selector)), desc: a.selector };
	return null;
}
const targetNote = (t) => `${t.covered ? ` (but ${t.covered} lies on top of it and may have got the click instead)` : ""}${t.more ? `. Also matching: ${t.more.join(", ")}` : ""}`;

async function callTool(browser, name, a = {}) {
	switch (name) {
		case "browser_navigate": {
			await browser.navigate(a.url);
			if (browser.dialog) return text(dialogText(browser.dialog));
			await browser.settle();
			return text(snapText(await browser.snapshot(), 8000) + alertsText(browser));
		}
		case "browser_snapshot": {
			await browser.ensure();
			if (browser.dialog) return text(dialogText(browser.dialog));
			return text(snapText(await browser.snapshot()) + alertsText(browser));
		}
		case "browser_screenshot": {
			const data = await browser.screenshot();
			return { content: [{ type: "image", data, mimeType: "image/png" }, { type: "text", text: `${browser.url} (${browser.viewport.width}×${browser.viewport.height})` }] };
		}
		case "browser_read": {
			const t = await browser.text();
			return text(`URL: ${browser.url}\nTitle: ${browser.title}\n\n${t}`);
		}
		case "browser_click": {
			const t = await target(browser, a, a.text);
			if (t) return act(browser, `Clicked ${t.desc}${targetNote(t)}`, () => browser.click(t.x, t.y));
			const p = { x: Number(a.x), y: Number(a.y) };
			if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error("Give ref (from browser_snapshot), text, selector, or x and y.");
			return act(browser, `Clicked (${Math.round(p.x)}, ${Math.round(p.y)})`, () => browser.click(p.x, p.y));
		}
		case "browser_type": {
			const t = await target(browser, a, a.label);
			const shown = JSON.stringify(String(a.text ?? "").slice(0, 80));
			return act(browser, `Typed ${shown} into ${t ? `${t.desc}${targetNote(t)}` : "the focused element"}${a.submit ? " and pressed Enter" : ""}`, async () => {
				if (t) {
					await browser.click(t.x, t.y);
					if (a.clear !== false) await browser.evaluate(`(() => { const e = document.activeElement; if (e && typeof e.select === "function") e.select(); else if (e && e.isContentEditable) document.execCommand("selectAll"); })()`);
				}
				await browser.type(a.text ?? "");
				if (a.submit) await browser.key("Enter");
			});
		}
		case "browser_select": {
			let chosen = "";
			return act(browser, `Chose an option in [${a.ref}]`, async () => (chosen = await browser.selectOption(a.ref, a.option))).then((r) => {
				r.content[0].text = r.content[0].text.replace(`Chose an option in [${a.ref}]`, `Chose ${JSON.stringify(chosen)} in [${a.ref}]`);
				return r;
			});
		}
		case "browser_press":
			return act(browser, `Pressed ${a.key}`, () => browser.key(a.key));
		case "browser_scroll":
			return act(browser, `Scrolled ${a.dy}px`, () => browser.scroll(browser.viewport.width / 2, browser.viewport.height / 2, 0, Number(a.dy) || 0));
		case "browser_dialog": {
			if (!browser.dialog) throw new Error("No dialog is open.");
			const d = browser.dialog;
			// The page is paused while the box is open, so it cannot be read now: compare with before it opened.
			const before = browser.beforeDialog || { text: "", url: browser.url, title: browser.title };
			browser.beforeDialog = null;
			return act(browser, `Answered the ${d.type} box ${JSON.stringify(d.message)} with ${a.accept ? "OK" : "Cancel"}`, () => browser.answerDialog(a.accept, a.text), before);
		}
		case "browser_resize": {
			const i = await browser.setDevice(a.width && a.height ? { width: a.width, height: a.height, mobile: a.mobile } : a.device || "desktop");
			return text(i.device ? `Now showing the page as ${i.device.label}. Viewport ${i.viewport.width}×${i.viewport.height}. ${browser.url}` : `Back to the desktop view (${i.viewport.width}×${i.viewport.height}). ${browser.url}`);
		}
		case "browser_console": {
			const lines = browser.consoleSince().slice(-80).map((c) => `[${c.level}] ${c.text}`);
			return text(lines.length ? lines.join("\n") : "No console messages.");
		}
		case "browser_evaluate": {
			const v = await browser.evaluate(String(a.expression || ""));
			return text(v === undefined ? "undefined" : JSON.stringify(v, null, 2).slice(0, 20000));
		}
	}
	throw Object.assign(new Error(`Unknown tool ${name}`), { rpc: -32602 });
}

// Handles one JSON-RPC message; returns the response object, or null for notifications.
export async function handleMcp(browser, msg, ctx = {}) {
	const { id, method, params = {} } = msg || {};
	const ok = (result) => ({ jsonrpc: "2.0", id, result });
	if (id === undefined || id === null) return null; // notifications/initialized and friends
	try {
		switch (method) {
			case "initialize":
				if (ctx.computer) return ok({ protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "giverny-computer", version: "0.6.0" }, instructions: COMPUTER_INSTRUCTIONS });
				if (ctx.memory) return ok({ protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "giverny-recall", version: "0.1.0" }, instructions: MEMORY_INSTRUCTIONS });
				if (ctx.docs) return ok({ protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "giverny-documents", version: "0.6.0" }, instructions: "Read, look at and make documents. read_document gives the text of many pages; view_document shows one page as the user sees it. To make a PDF, use create_pdf (from HTML, Markdown or LaTeX) instead of installing libraries or writing a script, and keep the source file so it can be changed later. For PowerPoint slides use make_slides, for Word files make_document: you design them as HTML and they come out editable. For Excel files use make_sheet, with formulas instead of numbers you worked out yourself. To plot data from a file, call data_info first: charts read the file themselves, no Python needed. For figures, illustrations and diagrams use make_image: it comes with ready-made scientific parts and arrows that connect by themselves; posters are HTML too, made into a PDF with create_pdf. When the user mentions a style they saved, get it with saved_style. Keep the source file next to the result. When the user just asks for a deck or a document, make it in one go with sensible choices, look at the pictures, fix what is wrong, and then name the file. To change a PDF from elsewhere (pages, forms, highlights, stamps, short text fixes), use edit_pdf. To get figures out of papers or slides as image files, use find_figures and crop_figures. For biomedical literature use search_pubmed and read_pubmed; read the abstract before you cite a paper. When you wrote or changed a reference list, run check_references on it. After creating or changing a PDF, Word, Excel or PowerPoint file, check every page that matters with view_document and fix what looks wrong." });
				return ok({ protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "giverny-browser", version: "0.3.0" }, instructions: "A real browser the user can watch in their side panel. Use it to open and check web pages and local dev servers. Work from browser_snapshot: it lists the page text and every control with an id like [e12]; click and type by id, and read what changed in the reply. Take screenshots only to check how something looks. To check mobile or responsive layouts, switch it to a phone or tablet with browser_resize, take a screenshot, and switch back to desktop when done." });
			case "ping":
				return ok({});
			case "tools/list":
				return ok({ tools: ctx.computer ? COMPUTER_TOOLS : ctx.memory ? MEMORY_TOOLS : ctx.docs ? docTools(ctx) : TOOLS });
			case "tools/call":
				if (ctx.computer) return ok(await ctx.computer.run(params.name, params.arguments || {}));
				try {
					return ok(ctx.memory ? await runMemoryTool(params.name, params.arguments || {}, ctx) : ctx.docs ? await callDocTool(browser, params.name, params.arguments || {}, ctx) : await callTool(browser, params.name, params.arguments || {}));
				} catch (e) {
					if (e.rpc) throw e;
					return ok({ ...text(`Error: ${e.message}`), isError: true });
				}
			default:
				return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
		}
	} catch (e) {
		return { jsonrpc: "2.0", id, error: { code: e.rpc || -32603, message: e.message } };
	}
}
