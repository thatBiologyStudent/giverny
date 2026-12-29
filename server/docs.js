// Documents: exact-layout PDF copies of Office files (through Microsoft Office or LibreOffice when one is
// installed), saved message attachments, and page captures for the agent's view_document tool.
// Everything stays on this machine.
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA_EXT = /\.(csv|tsv|xlsx|xlsm|xls|ods)$/i;
const HOME = path.join(os.homedir(), ".giverny");
const CACHE = path.join(HOME, "doc-cache");
export const ATTACH_DIR = path.join(HOME, "attachments");

export const OFFICE_EXT = { docx: "word", doc: "word", docm: "word", rtf: "word", odt: "word", xlsx: "excel", xls: "excel", xlsm: "excel", ods: "excel", pptx: "powerpoint", ppt: "powerpoint", pptm: "powerpoint", odp: "powerpoint" };
export const MIME = {
	pdf: "application/pdf",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	doc: "application/msword",
	xls: "application/vnd.ms-excel",
	ppt: "application/vnd.ms-powerpoint",
	odt: "application/vnd.oasis.opendocument.text",
	ods: "application/vnd.oasis.opendocument.spreadsheet",
	odp: "application/vnd.oasis.opendocument.presentation",
	csv: "text/csv; charset=utf-8",
	txt: "text/plain; charset=utf-8",
	md: "text/markdown; charset=utf-8",
	json: "application/json; charset=utf-8",
	html: "text/html; charset=utf-8",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	svg: "image/svg+xml",
};
export const extOf = (p) => path.extname(String(p)).slice(1).toLowerCase();

// ---------- converters ----------
const SOFFICE = {
	win32: [path.join(process.env.ProgramFiles || "C:\\Program Files", "LibreOffice", "program", "soffice.exe"), path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "LibreOffice", "program", "soffice.exe")],
	darwin: ["/Applications/LibreOffice.app/Contents/MacOS/soffice"],
	linux: ["/usr/bin/soffice", "/usr/bin/libreoffice", "/usr/local/bin/soffice", "/snap/bin/libreoffice"],
};
let found = null;
function regHas(key) {
	return new Promise((resolve) => execFile("reg", ["query", key], { windowsHide: true }, (err) => resolve(!err)));
}
// Which converters exist: Office apps (Windows, through COM) and LibreOffice.
export async function converters() {
	if (found) return found;
	const soffice = (SOFFICE[process.platform] || []).find((p) => fs.existsSync(p)) || null;
	const office = {};
	if (process.platform === "win32") for (const [app, key] of [["word", "Word.Application"], ["excel", "Excel.Application"], ["powerpoint", "PowerPoint.Application"]]) office[app] = await regHas(`HKCR\\${key}\\CLSID`);
	found = { soffice, office };
	return found;
}
export async function canConvert(file) {
	const kind = OFFICE_EXT[extOf(file)];
	if (!kind) return null;
	const c = await converters();
	if (c.office[kind]) return "Microsoft Office";
	if (c.soffice) return "LibreOffice";
	return null;
}

// PowerShell for each Office app. Paths come in through environment variables, never through the script text.
const PS = {
	word: `$a=New-Object -ComObject Word.Application; $a.Visible=$false; $a.DisplayAlerts=0; try { $d=$a.Documents.Open($env:DOC_SRC,$false,$true,$false); $d.ExportAsFixedFormat($env:DOC_OUT,17); $d.Close(0) } finally { $a.Quit() }`,
	excel: `$a=New-Object -ComObject Excel.Application; $a.Visible=$false; $a.DisplayAlerts=$false; try { $w=$a.Workbooks.Open($env:DOC_SRC,0,$true); $w.ExportAsFixedFormat(0,$env:DOC_OUT); $w.Close($false) } finally { $a.Quit() }`,
	powerpoint: `$a=New-Object -ComObject PowerPoint.Application; try { $p=$a.Presentations.Open($env:DOC_SRC,-1,0,0); $p.SaveAs($env:DOC_OUT,32); $p.Close() } finally { $a.Quit() }`,
};
function run(cmd, args, opts, ms) {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], ...opts });
		let err = "";
		child.stderr.on("data", (d) => (err += d).length > 4000 && (err = err.slice(-4000)));
		const t = setTimeout(() => {
			if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
			else child.kill("SIGKILL");
			reject(new Error("The conversion took too long."));
		}, ms);
		child.on("error", (e) => (clearTimeout(t), reject(e)));
		child.on("exit", (code) => (clearTimeout(t), code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || `Converter exited with ${code}`))));
	});
}
const pending = new Map();
// A PDF copy of an Office file, cached until the file changes. Returns its path.
export async function toPdf(file) {
	const st = fs.statSync(file);
	const key = crypto.createHash("sha1").update(`${path.resolve(file)}|${st.size}|${st.mtimeMs}`).digest("hex");
	const out = path.join(CACHE, `${key}.pdf`);
	if (fs.existsSync(out)) return out;
	if (pending.has(key)) return pending.get(key);
	const job = (async () => {
		const kind = OFFICE_EXT[extOf(file)];
		if (!kind) throw new Error("Not an Office file.");
		const c = await converters();
		fs.mkdirSync(CACHE, { recursive: true });
		if (c.office[kind]) {
			const tmp = path.join(CACHE, `${key}.tmp.pdf`);
			await run("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", PS[kind]], { env: { ...process.env, DOC_SRC: path.resolve(file), DOC_OUT: tmp } }, kind === "excel" ? 45000 : 120000);
			fs.renameSync(tmp, out);
		} else if (c.soffice) {
			// Its own profile, so a LibreOffice window you have open does not block the conversion.
			const dir = fs.mkdtempSync(path.join(CACHE, "lo-"));
			try {
				const profile = `file:///${path.join(HOME, "libreoffice-profile").replace(/\\/g, "/").replace(/^\//, "")}`;
				await run(c.soffice, [`-env:UserInstallation=${profile}`, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir, path.resolve(file)], {}, 120000);
				const made = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith(".pdf"));
				if (!made) throw new Error("LibreOffice made no PDF.");
				fs.renameSync(path.join(dir, made), out);
			} finally {
				fs.rmSync(dir, { recursive: true, force: true });
			}
		} else throw Object.assign(new Error("Install Microsoft Office or LibreOffice for an exact copy."), { noConverter: true });
		return out;
	})().finally(() => pending.delete(key));
	pending.set(key, job);
	return job;
}

// ---------- attachments ----------
const MAX_TEXT = 400000;
const safeName = (n) => String(n || "file").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "_").slice(0, 120) || "file";
// Saves each attached file under ~/.giverny/attachments/<session>/<message>/ and returns the prompt blocks for it.
export function attachmentBlocks(sessionId, files, embedded) {
	const dir = path.join(ATTACH_DIR, safeName(sessionId), String(Date.now()));
	const blocks = [];
	const saved = [];
	for (const f of (files || []).slice(0, 20)) {
		const name = safeName(f.name);
		fs.mkdirSync(dir, { recursive: true });
		const full = path.join(dir, name);
		if (f.data) fs.writeFileSync(full, Buffer.from(String(f.data), "base64"));
		else fs.writeFileSync(full, String(f.text || ""), "utf8");
		const size = fs.statSync(full).size;
		saved.push({ name, path: full, size });
		const uri = `file:///${full.replace(/\\/g, "/").replace(/^\//, "")}`;
		let text = typeof f.text === "string" ? f.text : null;
		if (text && text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n\n[… cut here: the rest of this file is not included]`;
		// Long tables: the start is enough to know them. The numbers are read from the file.
		if (text && text.length > 20000 && DATA_EXT.test(name)) text = `${text.slice(0, text.lastIndexOf("\n", 6000) + 1 || 6000)}\n[… only the start of this table. The whole file is at ${full}: data_info describes it and charts read it directly; read_document gives all rows]`;
		if (text === null) blocks.push({ type: "resource_link", uri, name, mimeType: f.mimeType || undefined, size });
		else if (embedded) blocks.push({ type: "resource", resource: { uri, mimeType: f.extracted ? "text/plain" : f.mimeType || "text/plain", text: f.extracted ? `[Text extracted from ${name}; the original file is at ${full}]\n\n${text}` : text } });
		else blocks.push({ type: "text", text: `Attached file ${name} (saved at ${full})${f.extracted ? ", text extracted" : ""}:\n\n\`\`\`\n${text}\n\`\`\`` });
	}
	return { blocks, saved };
}

// ---------- scratch tabs: page captures, text and printing for the agent ----------
// Opens a tab of its own in the headless browser for fn, and closes it afterwards.
export async function scratchTab(browser, fn) {
	await browser.ensure();
	const t = await fetch(`http://127.0.0.1:${browser.port}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
	const ws = new WebSocket(t.webSocketDebuggerUrl);
	let id = 0;
	let loaded = null;
	const waiting = new Map();
	const failAll = (why) => {
		for (const w of waiting.values()) w.reject(new Error(why));
		waiting.clear();
	};
	ws.onmessage = (m) => {
		const d = JSON.parse(m.data);
		if (d.method === "Page.loadEventFired") return loaded?.();
		// Nobody can answer a dialog here, and it would hold up the page.
		if (d.method === "Page.javascriptDialogOpening") return send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
		const w = d.id && waiting.get(d.id);
		if (!w) return;
		waiting.delete(d.id);
		d.error ? w.reject(new Error(d.error.message)) : w.resolve(d.result);
	};
	ws.onclose = () => failAll("The browser closed the tab.");
	const send = (method, params = {}) =>
		new Promise((resolve, reject) => {
			const n = ++id;
			const timer = setTimeout(() => (waiting.delete(n), reject(new Error(`${method} took too long.`))), 120000);
			waiting.set(n, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
			ws.send(JSON.stringify({ id: n, method, params }));
		});
	const evalJs = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
	// Opens a page and waits until it has loaded (at most 30 s: a slow web font must not block forever).
	const goto = async (url) => {
		let timer;
		const done = new Promise((resolve) => ((loaded = resolve), (timer = setTimeout(resolve, 30000))));
		const r = await send("Page.navigate", { url });
		if (r.errorText) throw (clearTimeout(timer), new Error(`Could not open the page: ${r.errorText}`));
		await done;
		clearTimeout(timer);
	};
	try {
		await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = () => reject(new Error("Could not open a scratch tab.")))));
		await send("Page.enable");
		return await fn({ send, evalJs, goto });
	} finally {
		try {
			ws.close();
		} catch {}
		fetch(`http://127.0.0.1:${browser.port}/json/close/${t.id}`).catch(() => {});
	}
}

// Waits for the viewer page to leave its result in window.__docShot.
export async function viewerResult(evalJs) {
	for (let i = 0; i < 240; i++) {
		await new Promise((r) => setTimeout(r, 250));
		const state = await evalJs("window.__docShot || null").catch(() => null);
		if (state?.error) throw new Error(state.error);
		if (state) return state;
	}
	throw new Error("The document did not render in time.");
}

// Renders one page of a document (or two next to each other, with &to=) and returns a PNG and the first one's text.
export const capturePage = (browser, viewerUrl) =>
	scratchTab(browser, async ({ send, evalJs }) => {
		await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1400, deviceScaleFactor: 1, mobile: false });
		await send("Page.navigate", { url: viewerUrl });
		const state = await viewerResult(evalJs);
		const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...state.rect, scale: state.rect.width > 1540 ? 1540 / state.rect.width : 1 } });
		return { ...state, data: shot.data };
	});

// The text of every page of a document: { pages: [text…], unit }.
export const documentText = (browser, viewerUrl) =>
	scratchTab(browser, async ({ send, evalJs }) => {
		await send("Page.navigate", { url: viewerUrl });
		return viewerResult(evalJs);
	});
