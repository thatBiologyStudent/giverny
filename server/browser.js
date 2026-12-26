// A headless Edge, Chrome or Brave driven over the DevTools protocol. One page, shared by the user (through the
// side panel, which receives a live screencast) and the agent (through the MCP tools in mcp.js).
// Uses its own profile under ~/.giverny/browser-profile, so it is never signed in to your accounts.
import { execFile, spawn } from "node:child_process";
import { pageFind, pageSelect, pageSnapshot } from "./page-snapshot.js";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CANDIDATES = {
	win32: [
		"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
		"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
		"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
		path.join(os.homedir(), "AppData\\Local\\Google\\Chrome\\Application\\chrome.exe"),
		"C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
		path.join(os.homedir(), "AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
	],
	darwin: ["/Applications", path.join(os.homedir(), "Applications")].flatMap((dir) => ["Microsoft Edge", "Google Chrome", "Chromium", "Brave Browser", "Vivaldi"].map((app) => `${dir}/${app}.app/Contents/MacOS/${app}`)),
	linux: ["/usr/bin/microsoft-edge", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/brave-browser", "/usr/bin/vivaldi"],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Browser extends EventEmitter {
	constructor(opts = {}) {
		super();
		this.exe = opts.path || (CANDIDATES[process.platform] || []).find((p) => fs.existsSync(p)) || null;
		this.profile = opts.profile || path.join(os.homedir(), ".giverny", "browser-profile");
		this.proc = null;
		this.ws = null;
		this.nextId = 1;
		this.waiters = new Map();
		this.viewport = { width: 1280, height: 800 };
		this.fit = { width: 1280, height: 800 }; // the panel's size, used when no device is emulated
		this.device = null; // { name, label, width, height, dpr, mobile, ua } while emulating a phone or tablet
		this.url = "about:blank";
		this.title = "";
		this.console = []; // recent console messages and errors
		this.viewers = 0;
		this.casting = false;
		this.lastFrame = null;
		this.dialog = null; // an open confirm/prompt box
		this.alerts = []; // alert() messages not yet reported to the agent
		this.starting = null;
	}

	info() {
		return { running: !!this.ws, url: this.url, title: this.title, viewport: this.viewport, device: this.device ? { name: this.device.name, label: this.device.label } : null, dialog: this.dialog, available: !!this.exe };
	}

	async ensure() {
		if (this.ws) return;
		if (!this.starting) this.starting = this.#launch().finally(() => (this.starting = null));
		return this.starting;
	}

	async #launch() {
		if (!this.exe) throw new Error("No Edge, Chrome or Brave found. Set browserPath in config.json.");
		fs.mkdirSync(this.profile, { recursive: true });
		// The profile's lockfile can't be removed while a browser uses it: one is left over from before.
		const lock = path.join(this.profile, "lockfile");
		try {
			if (fs.existsSync(lock)) fs.unlinkSync(lock);
		} catch {
			await this.#closeLeftovers();
		}
		try {
			await this.#start();
		} catch (e) {
			// A headless browser left running on this profile (its server was killed) takes over every new
			// start and keeps the profile locked: close it and try once more.
			if (!(await this.#closeLeftovers())) throw e;
			await this.#start();
		}
	}

	// Ends headless browsers still running on this app's own profile. Never the user's own browser:
	// both the profile folder and --headless must be on the command line.
	#closeLeftovers() {
		const prof = this.profile;
		return new Promise((resolve) => {
			const done = (err, out) => resolve(!err && Number(String(out).trim()) > 0);
			if (process.platform === "win32") {
				const like = prof.replace(/'/g, "''").replace(/([[\]*?])/g, "`$1");
				const ps = `$n = 0; Get-CimInstance Win32_Process -Filter "Name='msedge.exe' or Name='chrome.exe' or Name='brave.exe'" | Where-Object { $_.CommandLine -like '*--headless*' -and $_.CommandLine -like '*${like}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }; Start-Sleep -Milliseconds 500; $n`;
				execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, timeout: 20_000 }, done);
			} else {
				// "--" ends pkill's own options: the pattern starts with dashes. Then a moment for them to quit.
				const pattern = `--headless.*--user-data-dir=${prof.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`;
				execFile("pkill", ["-f", "--", pattern], (err) => setTimeout(() => resolve(!err), err ? 0 : 1000));
			}
		});
	}

	async #start() {
		const portFile = path.join(this.profile, "DevToolsActivePort");
		try {
			fs.unlinkSync(portFile);
		} catch {}
		const args = [
			"--headless=new",
			"--remote-debugging-port=0",
			"--remote-allow-origins=*",
			`--user-data-dir=${this.profile}`,
			`--window-size=${this.viewport.width},${this.viewport.height}`,
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-features=Translate,MediaRouter",
			"--hide-scrollbars",
			// This profile is signed in to nothing, so it needs no place in the user's keychain, and must not ask for one.
			...(process.platform === "darwin" ? ["--use-mock-keychain"] : process.platform === "linux" ? ["--password-store=basic"] : []),
			"about:blank",
		];
		this.proc = spawn(this.exe, args, { stdio: "ignore", windowsHide: true });
		this.proc.on("exit", () => this.#closed("Browser exited"));
		let port = null;
		for (let i = 0; i < 100 && !port; i++) {
			await sleep(100);
			try {
				port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
			} catch {}
		}
		if (!port) {
			try {
				this.proc?.kill();
			} catch {}
			throw new Error("The browser did not start.");
		}
		this.port = port;
		const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
		let page = targets.find((t) => t.type === "page");
		if (!page) page = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
		await new Promise((resolve, reject) => {
			const ws = new WebSocket(page.webSocketDebuggerUrl);
			ws.onopen = () => {
				this.ws = ws;
				resolve();
			};
			ws.onerror = () => reject(new Error("Could not connect to the browser."));
			ws.onclose = () => this.#closed("Browser connection closed");
			ws.onmessage = (m) => this.#onMessage(JSON.parse(m.data));
		});
		await Promise.all([this.send("Page.enable"), this.send("Runtime.enable"), this.send("Log.enable")]);
		if (this.device) await this.#applyDevice();
		else await this.setViewport(this.fit.width, this.fit.height);
		if (this.viewers) this.#startCast();
		this.emit("state", this.info());
	}

	#closed(reason) {
		if (!this.ws && !this.proc) return;
		this.ws = null;
		this.casting = false;
		try {
			this.proc?.kill();
		} catch {}
		this.proc = null;
		for (const w of this.waiters.values()) w.reject(new Error(reason));
		this.waiters.clear();
		this.emit("state", this.info());
	}

	stop() {
		try {
			this.ws?.close();
		} catch {}
		this.#closed("stopped");
	}

	send(method, params = {}) {
		if (!this.ws) return Promise.reject(new Error("Browser not running"));
		const id = this.nextId++;
		this.ws.send(JSON.stringify({ id, method, params }));
		return new Promise((resolve, reject) => {
			const t = setTimeout(() => {
				this.waiters.delete(id);
				reject(new Error(`${method} timed out`));
			}, 30000);
			this.waiters.set(id, {
				resolve: (v) => (clearTimeout(t), resolve(v)),
				reject: (e) => (clearTimeout(t), reject(e)),
			});
		});
	}

	#onMessage(m) {
		if (m.id) {
			const w = this.waiters.get(m.id);
			if (!w) return;
			this.waiters.delete(m.id);
			if (m.error) w.reject(new Error(m.error.message));
			else w.resolve(m.result);
			return;
		}
		const p = m.params || {};
		switch (m.method) {
			case "Page.screencastFrame":
				this.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
				this.lastFrame = { data: p.data, width: p.metadata?.deviceWidth, height: p.metadata?.deviceHeight };
				this.emit("frame", this.lastFrame);
				break;
			// alert() boxes are closed at once and remembered for the agent; confirm, prompt and "leave
			// this page?" wait for an answer (answerDialog), as they decide something.
			case "Page.javascriptDialogOpening":
				if (p.type === "alert") {
					this.alerts.push(p.message);
					this.#log("dialog", `alert: ${p.message}`);
					this.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
				} else {
					this.dialog = { type: p.type, message: p.message, defaultPrompt: p.defaultPrompt || "" };
					this.emit("_dialog");
					this.emit("state", this.info());
				}
				break;
			case "Page.javascriptDialogClosed":
				this.dialog = null;
				this.beforeDialog = null;
				this.emit("state", this.info());
				break;
			case "Page.frameNavigated":
				if (!p.frame?.parentId) {
					this.url = p.frame.url;
					this.emit("state", this.info());
				}
				break;
			case "Page.loadEventFired":
				this.emit("_load");
				this.#refreshTitle();
				break;
			case "Runtime.consoleAPICalled":
				this.#log(p.type, (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(" "));
				break;
			case "Runtime.exceptionThrown":
				this.#log("exception", p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "exception");
				break;
			case "Log.entryAdded":
				this.#log(p.entry?.level || "log", `${p.entry?.text || ""}${p.entry?.url ? ` (${p.entry.url})` : ""}`);
				break;
		}
	}

	#log(level, text) {
		this.console.push({ level, text: text.slice(0, 2000), at: Date.now() });
		if (this.console.length > 300) this.console.shift();
	}

	async #refreshTitle() {
		try {
			const r = await this.send("Runtime.evaluate", { expression: "document.title", returnByValue: true });
			this.title = r.result?.value || "";
			this.emit("state", this.info());
		} catch {}
	}

	// ---- viewers (screencast) ----
	addViewer() {
		this.viewers++;
		if (this.ws) this.#startCast();
	}
	removeViewer() {
		this.viewers = Math.max(0, this.viewers - 1);
		if (!this.viewers && this.casting) {
			this.casting = false;
			this.send("Page.stopScreencast").catch(() => {});
		}
	}
	#startCast() {
		if (this.casting) return;
		this.casting = true;
		// Frames at most twice the page size: a phone at 3x pixel density would otherwise send huge frames.
		this.send("Page.startScreencast", { format: "jpeg", quality: 70, everyNthFrame: 1, maxWidth: this.viewport.width * 2, maxHeight: this.viewport.height * 2 }).catch(() => (this.casting = false));
	}

	// Emulates a device: "phone", "phone-small", "tablet", "desktop" (no emulation), or a custom size
	// ({ width, height, mobile }). Phones and tablets get a mobile user agent, touch input, their pixel
	// density and mobile layout; the page reloads so it sees the new device from the start.
	async setDevice(spec) {
		const d = resolveDevice(spec);
		this.device = d;
		await this.ensure();
		if (d) await this.#applyDevice();
		else {
			if (this.defaultUA) await this.send("Emulation.setUserAgentOverride", { userAgent: this.defaultUA }).catch(() => {});
			await this.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {});
			await this.setViewport(this.fit.width, this.fit.height, true);
		}
		if (this.url && this.url !== "about:blank") await this.reload().catch(() => {});
		this.emit("state", this.info());
		return this.info();
	}
	async #applyDevice() {
		const d = this.device;
		if (!this.defaultUA) this.defaultUA = (await this.send("Runtime.evaluate", { expression: "navigator.userAgent", returnByValue: true }).catch(() => null))?.result?.value || "";
		this.viewport = { width: d.width, height: d.height };
		await this.send("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: d.dpr, mobile: d.mobile, screenWidth: d.width, screenHeight: d.height, screenOrientation: d.width > d.height ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 } });
		if (d.ua) await this.send("Emulation.setUserAgentOverride", { userAgent: d.ua, platform: d.platform || "" }).catch(() => {});
		await this.send("Emulation.setTouchEmulationEnabled", { enabled: d.mobile, maxTouchPoints: d.mobile ? 5 : 0 }).catch(() => {});
		await this.#restartCast();
	}
	async #restartCast() {
		if (!this.casting) return;
		await this.send("Page.stopScreencast").catch(() => {});
		this.casting = false;
		this.#startCast();
	}

	async setViewport(width, height, force = false) {
		this.fit = { width: Math.max(320, Math.min(2560, Math.round(width))), height: Math.max(240, Math.min(1600, Math.round(height))) };
		if (this.device && !force) return; // a phone or tablet keeps its own size; the panel shows it scaled
		this.viewport = { width: Math.max(320, Math.min(2560, Math.round(width))), height: Math.max(240, Math.min(1600, Math.round(height))) };
		if (!this.ws) return;
		await this.send("Emulation.setDeviceMetricsOverride", { width: this.viewport.width, height: this.viewport.height, deviceScaleFactor: 1, mobile: false });
		if (this.casting) {
			// restart so frames use the new size
			await this.send("Page.stopScreencast").catch(() => {});
			this.casting = false;
			this.#startCast();
		}
	}

	// ---- actions (used by the panel and by the agent) ----
	async navigate(url) {
		await this.ensure();
		let u = String(url || "").trim();
		if (!/^[a-z]+:/i.test(u)) u = /^(localhost|127\.|\[::1\])/.test(u) ? `http://${u}` : `https://${u}`;
		if (!/^(https?:|about:|file:)/i.test(u)) throw new Error("Only http, https, file and about URLs can be opened.");
		const loaded = this.#waitLoad();
		const r = await this.send("Page.navigate", { url: u });
		if (r.errorText) throw new Error(`Could not open ${u}: ${r.errorText}`);
		await loaded;
		return this.info();
	}
	#waitLoad(ms = 15000) {
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(t);
				this.off("_load", done);
				resolve();
			};
			const t = setTimeout(done, ms);
			this.on("_load", done);
		});
	}
	async history(delta) {
		await this.ensure();
		const h = await this.send("Page.getNavigationHistory");
		const e = h.entries[h.currentIndex + delta];
		if (e) await this.send("Page.navigateToHistoryEntry", { entryId: e.id });
	}
	async reload() {
		await this.ensure();
		const loaded = this.#waitLoad();
		await this.send("Page.reload", {});
		await loaded;
	}
	async screenshot() {
		await this.ensure();
		// At page (CSS) size, so x/y read off the picture are the coordinates clicks use, even on a 3x phone.
		const dpr = this.device?.dpr || 1;
		const clip = dpr !== 1 ? { clip: { x: 0, y: 0, width: this.viewport.width, height: this.viewport.height, scale: 1 / dpr } } : {};
		const r = await this.send("Page.captureScreenshot", { format: "png", ...clip });
		return r.data;
	}
	async evaluate(expression) {
		await this.ensure();
		const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
		if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluation failed");
		return r.result?.value;
	}
	async text(maxChars = 20000) {
		const t = await this.evaluate("document.body ? document.body.innerText : ''");
		return String(t || "").slice(0, maxChars);
	}
	// The page as text and controls with ids (see page-snapshot.js).
	async snapshot(max = 30000) {
		const r = await this.evaluate(`(${pageSnapshot})(${JSON.stringify({ max })})`);
		return { url: this.url, title: this.title, ...r };
	}
	// A control by id or visible text: scrolled into view, with its middle point.
	async find(opts) {
		const r = await this.evaluate(`(${pageFind})(${pageSnapshot}, ${JSON.stringify({ ref: opts.ref, text: opts.text, role: opts.role })})`);
		if (r?.error) throw new Error(r.error);
		return r;
	}
	async selectOption(ref, option) {
		const r = await this.evaluate(`(${pageSelect})(${JSON.stringify({ ref, option })})`);
		if (r?.error) throw new Error(r.error);
		return r.chosen;
	}
	// After an action: give the page a moment, and wait for a page load it started.
	async settle() {
		await new Promise((r) => setTimeout(r, 350));
		for (let i = 0; i < 40; i++) {
			const state = await this.evaluate("document.readyState").catch(() => "loading");
			if (state === "complete" || state === "interactive") break;
			await new Promise((r) => setTimeout(r, 250));
		}
		await new Promise((r) => setTimeout(r, 150));
	}
	async answerDialog(accept, promptText) {
		if (!this.dialog) throw new Error("No dialog is open.");
		const d = this.dialog;
		await this.send("Page.handleJavaScriptDialog", { accept: !!accept, ...(promptText != null ? { promptText: String(promptText) } : {}) });
		this.dialog = null;
		return d;
	}
	// Runs an action, but stops waiting when it opens a confirm or prompt box (the page is paused then).
	async untilDialog(fn) {
		let onDialog;
		const opened = new Promise((r) => this.once("_dialog", (onDialog = r)));
		const run = Promise.resolve().then(fn);
		run.catch(() => {});
		await Promise.race([run, opened]);
		this.off("_dialog", onDialog);
		if (!this.dialog) await run;
	}
	async pointOf(selector) {
		const r = await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({block:'center', inline:'center'}); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
		if (!r) throw new Error(`No element matches ${selector}`);
		return r;
	}
	async click(x, y, opts = {}) {
		await this.ensure();
		if (this.device?.mobile) {
			// A phone gets a tap: touch events, then the click the page derives from them.
			const pt = [{ x, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }];
			await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt });
			await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			return;
		}
		const base = { x, y, button: "left", clickCount: opts.clickCount || 1 };
		await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
		await this.send("Input.dispatchMouseEvent", { ...base, type: "mousePressed" });
		await this.send("Input.dispatchMouseEvent", { ...base, type: "mouseReleased" });
	}
	async mouse(type, x, y) {
		await this.ensure();
		await this.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
	}
	async scroll(x, y, dx, dy) {
		await this.ensure();
		await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: dx, deltaY: dy });
	}
	async type(text) {
		await this.ensure();
		await this.send("Input.insertText", { text: String(text) });
	}
	async key(key) {
		await this.ensure();
		const map = { Enter: ["Enter", 13, "\r"], Tab: ["Tab", 9], Backspace: ["Backspace", 8], Escape: ["Escape", 27], Delete: ["Delete", 46], ArrowUp: ["ArrowUp", 38], ArrowDown: ["ArrowDown", 40], ArrowLeft: ["ArrowLeft", 37], ArrowRight: ["ArrowRight", 39], Home: ["Home", 36], End: ["End", 35], PageUp: ["PageUp", 33], PageDown: ["PageDown", 34] };
		const k = map[key];
		if (!k) {
			if (String(key).length === 1) return this.type(key);
			throw new Error(`Unknown key ${key}`);
		}
		const ev = { key: k[0], code: k[0], windowsVirtualKeyCode: k[1], nativeVirtualKeyCode: k[1], text: k[2] };
		await this.send("Input.dispatchKeyEvent", { ...ev, type: k[2] ? "keyDown" : "rawKeyDown" });
		await this.send("Input.dispatchKeyEvent", { ...ev, type: "keyUp", text: undefined });
	}
	consoleSince(ms = 0) {
		return this.console.filter((c) => c.at >= ms);
	}
}

// Devices for the browser's emulation. Sizes are CSS pixels (what the page's layout sees).
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const DEVICES = {
	phone: { label: "Phone (390×844)", width: 390, height: 844, dpr: 3, mobile: true, ua: ANDROID_PHONE, platform: "Android" },
	"phone-small": { label: "Small phone (360×740)", width: 360, height: 740, dpr: 3, mobile: true, ua: ANDROID_PHONE, platform: "Android" },
	"phone-landscape": { label: "Phone, landscape (844×390)", width: 844, height: 390, dpr: 3, mobile: true, ua: ANDROID_PHONE, platform: "Android" },
	tablet: { label: "Tablet (820×1180)", width: 820, height: 1180, dpr: 2, mobile: true, ua: ANDROID_TABLET, platform: "Android" },
	"tablet-landscape": { label: "Tablet, landscape (1180×820)", width: 1180, height: 820, dpr: 2, mobile: true, ua: ANDROID_TABLET, platform: "Android" },
	laptop: { label: "Laptop (1366×768)", width: 1366, height: 768, dpr: 1, mobile: false },
	desktop: null,
};
export function resolveDevice(spec) {
	if (spec == null || spec === "" || spec === "desktop" || spec === "fit") return null;
	if (typeof spec === "string") {
		if (!(spec in DEVICES)) throw new Error(`Unknown device "${spec}". Use one of: ${Object.keys(DEVICES).join(", ")}, or a width and height.`);
		return { name: spec, ...DEVICES[spec] };
	}
	const width = Math.round(Number(spec.width));
	const height = Math.round(Number(spec.height));
	if (!(width >= 240 && width <= 2560 && height >= 240 && height <= 2560)) throw new Error("Width and height must be between 240 and 2560.");
	const mobile = spec.mobile ?? width < 900;
	return { name: "custom", label: `${width}×${height}${mobile ? ", mobile" : ""}`, width, height, dpr: Number(spec.dpr) || (mobile ? 3 : 1), mobile, ua: mobile ? (width < 600 ? ANDROID_PHONE : ANDROID_TABLET) : null, platform: mobile ? "Android" : "" };
}
