// The Canvas: live previews of the pages, apps and documents in a project folder.
// Every project gets a small web server of its own, on another port than the app. For the browser that is
// another origin, so a page the agent wrote can never use Giverny's own interface.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { TREE_IGNORE } from "./files.js";
import { markdownPage } from "./pdf.js";
import { withParts } from "./parts.js";
import { withPlots } from "./plotdata.js";
import { readSheets, sheetPage } from "./sheets.js";
import { Versions } from "./versions.js";

// On screen a Markdown file looks like a document on paper.
const markdownDoc = (md) => markdownPage(md).replace("</head><body>", '</head><body class="document">');

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const TYPES = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", pdf: "application/pdf", csv: "text/csv; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", wasm: "application/wasm", xml: "application/xml" };
const FRAME = { "Content-Security-Policy": "frame-ancestors http://127.0.0.1:* http://localhost:*" };
/** The source of a spreadsheet, see sheets.js. */
export const isSheet = (p) => /\.sheet\.json$/i.test(p);
const TEX_ROOT = /^[^%\n]*\\documentclass\b/m;
const extOf = (p) => path.extname(p).slice(1).toLowerCase();
const KINDS = { html: "page", htm: "page", svg: "image", png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", pdf: "document", docx: "document", pptx: "slides", xlsx: "sheet", md: "document" };

const escHtml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** A spreadsheet source as a page. Mistakes in it are shown instead. */
function sheetView(text, dir, load, print) {
	try {
		return sheetPage(readSheets(text, dir, load), { print });
	} catch (e) {
		return `<!doctype html><html><head><title>Spreadsheet</title></head><body style="font:15px system-ui,sans-serif;padding:40px;color:#8a2b20"><b>This spreadsheet can't be shown yet.</b><p>${escHtml(e.message)}</p><script>addEventListener("load",()=>{throw new Error(${JSON.stringify(e.message).replace(/</g, "\\u003c")})})</script></body></html>`;
	}
}

/** The script every previewed page gets: charts, comments, fitting slides to the window, reloading. */
export const frameScript = () => ["charts.js", "drawing.js", "canvas-frame.js"].map((f) => fs.readFileSync(path.join(PUBLIC, f), "utf8")).join("\n");
const TAG = '<script src="/__giverny/frame.js"></script>';
/** at: { dir, root } of a page from a file, for charts that read a data file. */
export function inject(html, tag = TAG, at = null) {
	html = withParts(html);
	if (at) html = withPlots(html, at.dir, at.root);
	if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + tag);
	if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${tag}</head>`);
	return /<!doctype[^>]*>/i.test(html) ? html.replace(/<!doctype[^>]*>/i, (m) => m + tag) : tag + html;
}
/** A path inside root, or null. Hidden files (.env, .git) are never served. */
export function insideOf(root, rel) {
	const full = path.resolve(root, `.${path.sep}${rel}`);
	const r = path.relative(root, full);
	if (r.startsWith("..") || path.isAbsolute(r) || r.split(path.sep).some((x) => x.startsWith(".") && x !== ".well-known")) return null;
	try {
		const real = path.relative(fs.realpathSync(root), fs.realpathSync(full));
		if (real.startsWith("..") || path.isAbsolute(real)) return null; // a link that leads out
	} catch {}
	return full;
}

/** What an HTML file is: slides (section.slide), a document, poster, figure or illustration (class of body) or a page. */
export function htmlKind(text) {
	if (/<section[^>]*\bclass\s*=\s*["'][^"']*\bslide\b/i.test(text)) return "slides";
	const body = /<body[^>]*\bclass\s*=\s*["'][^"']*\b(document|poster|figure|illustration)\b/i.exec(text);
	if (body) return body[1].toLowerCase();
	return "page";
}
/** Everything in a project that can be shown, newest first: { path, kind, mtime }. */
export function viewables(root, limit = 60) {
	const out = [];
	let seen = 0;
	const walk = (dir, depth) => {
		let list = [];
		try {
			list = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
		} catch {}
		for (const e of list) {
			if (e.name.startsWith(".") || TREE_IGNORE.has(e.name) || ++seen > 5000) continue;
			const rel = dir ? `${dir}/${e.name}` : e.name;
			if (e.isDirectory()) {
				if (depth < 5) walk(rel, depth + 1);
				continue;
			}
			const sheet = isSheet(rel);
			let kind = sheet ? "sheet" : extOf(e.name) === "tex" ? (e.isFile() && TEX_ROOT.test(head(path.join(root, rel), 20000)) ? "latex" : "") : KINDS[extOf(e.name)];
			if (!kind || !e.isFile()) continue;
			const full = path.join(root, rel);
			if (kind === "page") kind = htmlKind(head(full, 200000));
			out.push({ path: rel, kind, source: sheet || /^(html?|md|tex)$/.test(extOf(rel)), mtime: fs.statSync(full).mtimeMs });
		}
	};
	walk("", 0);
	const rank = (v) => (v.path.endsWith(".md") ? 2 : v.source ? 0 : v.kind === "image" ? 3 : 1);
	return out.sort((a, b) => rank(a) - rank(b) || b.mtime - a.mtime).slice(0, limit);
}
function head(file, n) {
	const fd = fs.openSync(file, "r");
	try {
		const b = Buffer.alloc(n);
		return b.toString("utf8", 0, fs.readSync(fd, b, 0, n, 0));
	} finally {
		fs.closeSync(fd);
	}
}
const readJson = (f) => {
	try {
		return JSON.parse(fs.readFileSync(f, "utf8"));
	} catch {
		return null;
	}
};
/** How to run the app in this folder: { command, dir, install } from canvas.json or package.json, or null. */
export function startCommand(root) {
	const own = readJson(path.join(root, "canvas.json"));
	if (own?.command) return { command: String(own.command), dir: insideOf(root, String(own.folder || ".")) || root, install: "" };
	let dir = root;
	let pkg = readJson(path.join(root, "package.json"));
	if (!pkg) {
		let subs = [];
		try {
			subs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !TREE_IGNORE.has(e.name) && fs.existsSync(path.join(root, e.name, "package.json")));
		} catch {}
		if (subs.length !== 1) return null;
		dir = path.join(root, subs[0].name);
		pkg = readJson(path.join(dir, "package.json"));
	}
	const script = ["dev", "start", "serve"].find((s) => pkg?.scripts?.[s]);
	if (!script) return null;
	const has = (f) => fs.existsSync(path.join(dir, f));
	const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") || has("bun.lock") ? "bun" : "npm";
	const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
	return { command: `${pm} run ${script}`, dir, install: deps && !has("node_modules") ? `${pm} install` : "" };
}
/** The address a dev server prints, without colour codes. */
export function urlIn(text) {
	const plain = String(text).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
	const m = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/i.exec(plain);
	return m ? Number(m[1]) : null;
}
const freePort = () =>
	new Promise((resolve, reject) => {
		const s = net.createServer();
		s.once("error", reject);
		s.listen(0, "127.0.0.1", () => {
			const { port } = s.address();
			s.close(() => resolve(port));
		});
	});
const reachable = (port) =>
	new Promise((resolve) => {
		const s = net.connect({ port, host: "localhost" });
		const done = (v) => (s.destroy(), resolve(v));
		s.once("connect", () => done(true));
		s.once("error", () => done(false));
		s.setTimeout(1000, () => done(false));
	});

class Project extends EventEmitter {
	constructor(root, versionsOf, secrets) {
		super();
		this.secrets = secrets;
		this.root = root;
		this.versionsOf = versionsOf;
		this.server = null;
		this.port = 0;
		this.streams = new Set();
		this.app = { status: "stopped", port: 0, command: "", log: "", error: "" };
		this.child = null;
	}
	url(rel = "") {
		return `http://127.0.0.1:${this.port}/${rel.split("/").map(encodeURIComponent).join("/")}`;
	}
	async listen(wanted) {
		if (this.server) return this.starting;
		this.server = http.createServer((q, r) => this.#serve(q, r).catch((e) => (r.headersSent ? r.destroy() : (r.writeHead(500), r.end(e.message)))));
		this.server.on("upgrade", (q, s, h) => this.#upgrade(q, s, h));
		const on = (port) =>
			new Promise((resolve, reject) => {
				this.server.once("error", reject);
				this.server.listen(port, "127.0.0.1", () => (this.server.off("error", reject), resolve()));
			});
		// The same port as last time where possible: what a page saved in the browser belongs to its address.
		this.starting = on(wanted || 0)
			.catch(() => on(0))
			.then(() => (this.port = this.server.address().port));
		this.#watch();
		return this.starting;
	}
	#watch() {
		let timer = null;
		try {
			this.watcher = fs.watch(this.root, { recursive: true }, (_ev, name) => {
				const parts = String(name || "").split(/[\\/]/);
				if (parts.some((x) => x.startsWith(".") || TREE_IGNORE.has(x) || /tmp$/.test(x))) return;
				clearTimeout(timer);
				timer = setTimeout(() => {
					if (this.app.status !== "running") for (const r of this.streams) r.write("data: reload\n\n");
					this.emit("files");
				}, 250);
			});
			this.watcher.on("error", () => {});
		} catch {}
	}
	async #serve(req, res) {
		if (!["127.0.0.1", "localhost"].includes((req.headers.host || "").replace(/:\d+$/, ""))) return res.writeHead(403), res.end();
		const url = new URL(req.url, "http://127.0.0.1");
		const send = (code, body, type = "text/plain; charset=utf-8", more = {}) => (res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", ...FRAME, ...more }), res.end(req.method === "HEAD" ? undefined : body));
		if (url.pathname === "/__giverny/frame.js") return send(200, frameScript(), TYPES.js);
		if (url.pathname === "/__giverny/events") {
			res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
			res.write(": hello\n\n");
			this.streams.add(res);
			return void req.on("close", () => this.streams.delete(res));
		}
		let rel;
		try {
			rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
		} catch {
			return send(400, "Bad address");
		}
		const old = /^__giverny\/version\/([\w-]+)\/(\d+)\/(.*)$/.exec(rel);
		if (old) {
			const data = this.versionsOf(old[1])?.read(old[2], old[3]);
			if (!data) return send(404, "This version has no such file.");
			if (isSheet(old[3])) {
				const at = path.posix.dirname(old[3]);
				return send(200, inject(sheetView(data.toString("utf8"), path.join(this.root, at), (f) => this.versionsOf(old[1])?.read(old[2], at === "." ? f : `${at}/${f}`) || null)), TYPES.html);
			}
			if (extOf(old[3]) === "md") return send(200, inject(markdownDoc(data.toString("utf8"))), TYPES.html);
			return send(200, /^html?$/.test(extOf(old[3])) ? inject(data.toString("utf8"), TAG, { dir: path.join(this.root, path.posix.dirname(old[3])), root: this.root }) : data, TYPES[extOf(old[3])] || "application/octet-stream");
		}
		if (this.app.status === "running" && !url.searchParams.has("__giverny_file") && !url.searchParams.has("__giverny_raw") && !this.#fromFile(req)) return this.#proxy(req, res);
		if (req.method !== "GET" && req.method !== "HEAD") return send(405, "Only for looking at files");
		let file = insideOf(this.root, rel || ".");
		if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) {
			if (rel && !rel.endsWith("/")) return send(302, "", undefined, { Location: `/${encodeURI(rel)}/${url.search}` });
			file = path.join(file, "index.html");
		}
		if (!file || !fs.existsSync(file)) return send(404, "Not found");
		const type = TYPES[extOf(file)] || "application/octet-stream";
		if (isSheet(file) && url.searchParams.has("__giverny_file")) return send(200, inject(sheetView(fs.readFileSync(file, "utf8"), path.dirname(file), null, url.searchParams.has("__giverny_print"))), TYPES.html);
		// Markdown and pictures get a page around them, so they can be looked at and commented on.
		if (url.searchParams.has("__giverny_file") && extOf(file) === "md") return send(200, inject(markdownDoc(fs.readFileSync(file, "utf8")), TAG, { dir: path.dirname(file), root: this.root }), TYPES.html);
		if (url.searchParams.has("__giverny_file") && type.startsWith("image/")) return send(200, inject(`<!doctype html><html><head></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#e9eeec"><img src="?__giverny_raw" style="max-width:100%" alt=""></body></html>`), TYPES.html);
		if (type.startsWith("text/html")) return send(200, inject(fs.readFileSync(file, "utf8"), TAG, { dir: path.dirname(file), root: this.root }), type);
		const size = fs.statSync(file).size;
		const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
		const start = m ? (m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))) : 0;
		const end = m && m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
		if (m && start > end) return send(416, "");
		res.writeHead(m ? 206 : 200, { "Content-Type": type, "Cache-Control": "no-store", "Accept-Ranges": "bytes", "Content-Length": size ? end - start + 1 : 0, ...(m ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}), ...FRAME });
		if (req.method === "HEAD" || !size) return res.end();
		fs.createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
	}
	// What a page shown as a file (not by the running app) loads: its own styles and pictures.
	#fromFile(req) {
		return /[?&]__giverny_file/.test(req.headers.referer || "");
	}
	#headers(req) {
		const h = { ...req.headers, host: `localhost:${this.app.port}` };
		const here = new RegExp(`^http://(127\\.0\\.0\\.1|localhost):${this.port}`);
		for (const k of ["origin", "referer"]) if (h[k]) h[k] = h[k].replace(here, `http://localhost:${this.app.port}`);
		return h;
	}
	// The dev server's answer, with the canvas script added to its pages.
	#proxy(req, res) {
		return new Promise((resolve) => {
			const up = http.request({ host: "localhost", port: this.app.port, method: req.method, path: req.url, headers: { ...this.#headers(req), "accept-encoding": "identity" } }, (r) => {
				const h = { ...r.headers };
				delete h["x-frame-options"];
				delete h["content-security-policy"];
				delete h["content-security-policy-report-only"];
				if (h.location) h.location = h.location.replace(new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${this.app.port}`), "");
				if (!/text\/html/i.test(h["content-type"] || "") || req.method === "HEAD") {
					res.writeHead(r.statusCode, { ...h, ...FRAME });
					r.pipe(res);
					return r.on("end", resolve);
				}
				const chunks = [];
				r.on("data", (c) => chunks.push(c));
				r.on("end", () => {
					let body = Buffer.concat(chunks);
					const enc = h["content-encoding"];
					try {
						if (enc === "gzip") body = zlib.gunzipSync(body);
						else if (enc === "br") body = zlib.brotliDecompressSync(body);
						else if (enc === "deflate") body = zlib.inflateSync(body);
					} catch {}
					for (const k of ["content-encoding", "content-length", "transfer-encoding", "etag"]) delete h[k];
					res.writeHead(r.statusCode, { ...h, ...FRAME });
					res.end(inject(body.toString("utf8")));
					resolve();
				});
			});
			up.on("error", (e) => {
				if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", ...FRAME });
				res.end(`The app does not answer: ${e.message}`);
				resolve();
			});
			req.pipe(up);
		});
	}
	#upgrade(req, sock, first) {
		sock.on("error", () => {});
		const origin = req.headers.origin;
		if (this.app.status !== "running" || (origin && !new RegExp(`^http://(127\\.0\\.0\\.1|localhost):${this.port}$`).test(origin))) return sock.destroy();
		const up = net.connect({ port: this.app.port, host: "localhost" }, () => {
			const h = this.#headers(req);
			up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
			if (first.length) up.write(first);
			up.pipe(sock).pipe(up);
		});
		up.on("error", () => sock.destroy());
		sock.on("close", () => up.destroy());
	}

	// ---------- the app of the project ----------
	#set(patch) {
		Object.assign(this.app, patch);
		this.emit("app");
	}
	async start() {
		if (["starting", "running"].includes(this.app.status)) return;
		const how = startCommand(this.root);
		if (!how) throw new Error('Nothing to start here: no "dev" or "start" script in package.json, and no canvas.json with a command.');
		const line = [how.install, how.command].filter(Boolean).join(" && ");
		this.#set({ status: "starting", command: line, log: "", error: "", port: 0 });
		const port = await freePort();
		const env = { ...process.env, PORT: String(port), BROWSER: "none", NO_COLOR: "1", FORCE_COLOR: "0" };
		for (const k of ["ELECTRON_RUN_AS_NODE", ...this.secrets()]) delete env[k];
		const win = process.platform === "win32";
		const child = win ? spawn("cmd.exe", ["/d", "/s", "/c", line], { cwd: how.dir, env, windowsHide: true }) : spawn(process.env.SHELL || "/bin/sh", ["-lc", line], { cwd: how.dir, env, detached: true });
		this.child = child;
		const add = (d) => {
			this.app.log = (this.app.log + d.toString("utf8").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")).slice(-40000);
			this.emit("log");
		};
		child.stdout.on("data", add);
		child.stderr.on("data", add);
		child.on("error", (e) => add(`${e.message}\n`));
		child.on("close", (code) => {
			if (this.child !== child) return;
			this.child = null;
			const failed = this.app.status !== "stopping" && code !== 0;
			this.#set({ status: failed ? "failed" : "stopped", port: 0, error: failed ? `The app ended with exit code ${code}.` : "" });
		});
		// Ready when the address it printed (or the port it was given) answers. Installing packages can take a while.
		const until = Date.now() + (how.install ? 600000 : 120000);
		while (this.child === child && this.app.status === "starting") {
			for (const p of [urlIn(this.app.log), port]) if (p && (await reachable(p)) && this.child === child && this.app.status === "starting") return this.#set({ status: "running", port: p });
			if (Date.now() > until) {
				this.stop();
				this.#set({ error: "The app did not open an address in time." });
				break;
			}
			await new Promise((r) => setTimeout(r, 300));
		}
		if (this.app.status !== "running") throw new Error(`${this.app.error || "The app did not start."}\n${this.app.log.slice(-3000)}`.trim());
	}
	stop() {
		const child = this.child;
		if (!child) return;
		this.#set({ status: "stopping" });
		if (process.platform === "win32") return void spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
		const kill = (sig) => {
			try {
				process.kill(-child.pid, sig); // the shell and everything it started
			} catch {}
		};
		kill("SIGTERM");
		setTimeout(() => this.child === child && kill("SIGKILL"), 4000).unref();
	}
	close() {
		if (this.child && process.platform !== "win32") {
			try {
				process.kill(-this.child.pid, "SIGTERM");
			} catch {}
		} else this.stop();
		this.watcher?.close();
		this.server?.close();
		this.server?.closeAllConnections?.();
	}
}

/** All previews of this run. ports: remembered between runs. */
export class Canvas extends EventEmitter {
	constructor({ versionsDir, ports = {}, savePorts = () => {}, secrets = () => [] }) {
		super();
		this.secrets = secrets; // names of environment variables that started apps must not see
		this.versionsDir = versionsDir;
		this.ports = ports;
		this.savePorts = savePorts;
		this.projects = new Map();
		this.stores = new Map(); // address part of a preview → Versions
	}
	async project(root) {
		const full = path.resolve(root);
		if (!fs.existsSync(full)) throw new Error("This folder is gone.");
		const key = full.toLowerCase();
		let p = this.projects.get(key);
		if (!p) {
			this.projects.set(key, (p = new Project(full, (id) => this.stores.get(id), this.secrets)));
			for (const ev of ["app", "files", "log"]) p.on(ev, () => this.emit(ev, p));
		}
		await p.listen(this.ports[key]);
		if (this.ports[key] !== p.port) {
			this.ports[key] = p.port;
			this.savePorts();
		}
		return p;
	}
	/** The versions of a project; a folder shared by many chats keeps them per chat (key). */
	versions(root, key = root) {
		const v = new Versions(this.versionsDir, key, root);
		this.stores.set(path.basename(v.dir), v);
		return v;
	}
	close() {
		for (const p of this.projects.values()) p.close();
	}
}
