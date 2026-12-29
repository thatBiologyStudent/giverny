// Computer use on Windows and macOS: the agent sees and drives desktop apps through the "computer" MCP tools.
// Screenshots, mouse and keyboard go through a helper: desktop-helper.cs (compiled once by PowerShell), or
// desktop-helper.swift (packed with the Mac app; compiled once when run from source). Safety:
// the user approves each app the first time the agent wants it, some apps can never be controlled,
// input only lands on approved apps, and Stop (button or Ctrl+Alt+Esc) revokes everything at once.
// Clicks described in words are located by a fast vision model in a hidden Vibe session.
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MAC = process.platform === "darwin";
export const DESKTOP_SUPPORTED = process.platform === "win32" || MAC;

// Apps that are never controlled: terminals (they run anything), browsers (your signed-in sessions;
// the agent has its own browser), password managers and system tools.
export const DEFAULT_BLOCKED = ["cmd", "powershell", "pwsh", "windowsterminal", "wt", "conhost", "openconsole", "msedge", "chrome", "firefox", "brave", "opera", "vivaldi", "arc", "1password", "keepass", "keepassxc", "bitwarden", "regedit", "mmc", "taskmgr", "sechealthui", "giverny"];
const BAD_KEYS = [/(^|\+)win(\+|$)/, /^alt\+tab$/, /^alt\+esc$/, /^ctrl\+esc$/, /^ctrl\+alt\+(del|delete|esc|escape)$/, /^ctrl\+shift\+esc$/];
// The same on a Mac, by bundle id: names there are translated, and any app can call itself anything.
export const DEFAULT_BLOCKED_MAC = [
	"com.apple.terminal", "com.googlecode.iterm2", "dev.warp.warp-stable", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "org.alacritty", "com.github.wez.wezterm", "co.zeit.hyper",
	"com.apple.safari", "com.google.chrome", "org.mozilla.firefox", "com.microsoft.edgemac", "com.brave.browser", "com.operasoftware.opera", "com.vivaldi.vivaldi", "company.thebrowser.browser", "org.chromium.chromium", "app.zen-browser.zen",
	"com.apple.passwords", "com.apple.keychainaccess", "com.1password.1password", "com.agilebits.onepassword7", "com.bitwarden.desktop", "org.keepassxc.keepassxc", "com.lastpass.lastpassmacdesktop",
	"com.apple.systempreferences", "com.apple.scripteditor2", "com.apple.automator", "com.apple.shortcuts", "com.apple.activitymonitor", "com.apple.diskutility",
];
// Where macOS asks for passwords and permissions, and its own surfaces. Not on the list you can edit.
const NEVER_MAC = ["system", "com.giverny.desktop", "com.apple.securityagent", "com.apple.localauthentication.uiagent", "com.apple.loginwindow", "com.apple.usernotificationcenter", "com.apple.notificationcenterui", "com.apple.coreservices.uiagent", "com.apple.controlcenter", "com.apple.systemuiserver", "com.apple.dock", "com.apple.spotlight", "com.apple.installer", "com.apple.screensharing"];
/** Which setting holds the list on this computer, and what is in it at first. */
export const blockedSetting = (mac = MAC) => (mac ? { key: "blockedMac", list: DEFAULT_BLOCKED_MAC } : { key: "blocked", list: DEFAULT_BLOCKED });
// Shortcuts that act outside the app: other apps, search, spaces, screenshots, lock, log out, force quit.
const BAD_KEYS_MAC = [/^(alt\+)?(shift\+)?cmd\+tab$/, /^(alt\+|ctrl\+)?(shift\+)?cmd\+space$/, /^ctrl\+(alt\+)?space$/, /^alt\+(shift\+)?cmd\+(esc|escape)$/, /^ctrl\+alt\+(esc|escape)$/, /^ctrl\+(shift\+)?(up|down|left|right|arrow\w+|\d)$/, /^(ctrl\+)?shift\+cmd\+[3-6]$/, /^ctrl\+cmd\+q$/, /^(alt\+)?shift\+cmd\+q$/, /^alt\+cmd\+d$/, /^f11$/, /^f12$/];
const MOD_NAMES = { cmd: "cmd", command: "cmd", meta: "cmd", super: "cmd", win: "cmd", "⌘": "cmd", option: "alt", opt: "alt", alt: "alt", "⌥": "alt", control: "ctrl", ctrl: "ctrl", "⌃": "ctrl", shift: "shift", "⇧": "shift" };
/** "Command+Shift+S" → "shift+cmd+s": one spelling and order, for the check above and the helper. */
export function macCombo(combo) {
	const parts = String(combo).toLowerCase().replace(/\s+/g, "").replace(/\+\+$/, "+plus").replace(/^\+$/, "plus").split("+").filter(Boolean);
	const mods = new Set(parts.map((p) => MOD_NAMES[p]).filter(Boolean));
	return [...["ctrl", "alt", "shift", "cmd"].filter((m) => mods.has(m)), ...parts.filter((p) => !MOD_NAMES[p])].join("+");
}
export const badMacKeys = (combo) => BAD_KEYS_MAC.some((re) => re.test(macCombo(combo)));
const ASK_TIMEOUT = 120_000;
const ACTIVE_FOR = 20_000;

const TOOLS = [
	{
		name: "desktop_open",
		description: "Start a desktop program on the user's Windows PC (for example notepad, calc, mspaint, or the path to an app you built) and make it the window you control. The user is asked to allow it first.",
		inputSchema: { type: "object", properties: { app: { type: "string", description: "Program name or path" }, args: { type: "string", description: "Command-line arguments" } }, required: ["app"] },
	},
	{
		name: "desktop_windows",
		description: "List the open windows (id and app; titles only for apps the user allowed). Use desktop_focus to pick one to control.",
		inputSchema: { type: "object", properties: {} },
	},
	{
		name: "desktop_focus",
		description: "Bring a window to the front and control it from now on. Give its id from desktop_windows, or part of its title or app name.",
		inputSchema: { type: "object", properties: { window: { type: "string" } }, required: ["window"] },
	},
	{
		name: "desktop_screenshot",
		description: "Take a screenshot of the window you control (with its dialogs). x/y you pass to other tools refer to the latest screenshot.",
		inputSchema: { type: "object", properties: {} },
	},
	{
		name: "desktop_elements",
		description: "List the window's controls (buttons, fields, menu and list items…) with ids and names. Clicking by id is the most reliable way to click. Some apps (games, canvases) list few or none: then describe the target in words instead.",
		inputSchema: { type: "object", properties: { filter: { type: "string", description: "Only controls whose name or type contains this text" } } },
	},
	{
		name: "desktop_click",
		description: "Click in the window you control. Give one of: element (an id from desktop_elements, most reliable), target (describe it in words, e.g. 'the Save button' — a vision model finds it on a fresh screenshot), or x and y from the latest screenshot.",
		inputSchema: {
			type: "object",
			properties: {
				element: { type: "string" },
				target: { type: "string" },
				x: { type: "number" },
				y: { type: "number" },
				button: { type: "string", enum: ["left", "right", "middle"] },
				double: { type: "boolean" },
			},
		},
	},
	{
		name: "desktop_type",
		description: "Type text into the window you control. Optionally click a field first (element, target or x/y as for desktop_click). Set clear to replace what is in the field. Newlines press Enter.",
		inputSchema: { type: "object", properties: { text: { type: "string" }, element: { type: "string" }, target: { type: "string" }, x: { type: "number" }, y: { type: "number" }, clear: { type: "boolean" } }, required: ["text"] },
	},
	{
		name: "desktop_key",
		description: "Press a key or shortcut in the window you control, e.g. enter, esc, tab, ctrl+s, ctrl+shift+n, alt+f4, f5, down. Windows-key shortcuts and window switching are not allowed.",
		inputSchema: { type: "object", properties: { keys: { type: "string" } }, required: ["keys"] },
	},
	{
		name: "desktop_scroll",
		description: "Scroll the mouse wheel over a point (element, target or x/y; default the middle of the window). amount is in wheel notches, positive scrolls down.",
		inputSchema: { type: "object", properties: { amount: { type: "number" }, element: { type: "string" }, target: { type: "string" }, x: { type: "number" }, y: { type: "number" } }, required: ["amount"] },
	},
	{
		name: "desktop_drag",
		description: "Drag with the left mouse button from x,y to x2,y2 (coordinates of the latest screenshot).",
		inputSchema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, x2: { type: "number" }, y2: { type: "number" } }, required: ["x", "y", "x2", "y2"] },
	},
];
const MAC_TEXT = {
	desktop_open: "Start an app on the user's Mac (its name, for example TextEdit, its bundle id, or the full path of an .app you built) and make it the window you control. The user is asked to allow it first. A program that is not an .app: start it with your shell, then pick its window with desktop_focus.",
	desktop_elements: "List the window's controls (buttons, fields, rows…) and the app's menus in the menu bar, with ids and names. Clicking by id is the most reliable way to click. The entries of a menu are listed once it is open. Some apps (games, canvases) list few or none: then describe the target in words instead.",
	desktop_key: "Press a key or shortcut in the window you control, e.g. enter, esc, tab, cmd+s, cmd+shift+n, cmd+w, f5, down. On a Mac most shortcuts use cmd, not ctrl. Shortcuts that act outside the app (cmd+tab, cmd+space…) are not allowed.",
};
export const computerTools = (mac = MAC) => TOOLS.map((t) => (!mac ? t : { ...t, description: MAC_TEXT[t.name] || t.description, ...(t.name === "desktop_open" ? { inputSchema: { type: "object", properties: { app: { type: "string", description: "App name, bundle id, or path of an .app" }, args: { type: "string", description: "The full path of one file to open in it, or command-line arguments" } }, required: ["app"] } } : {}) }));
export const COMPUTER_TOOLS = computerTools();
export const COMPUTER_INSTRUCTIONS =
	`Use the user's ${MAC ? "Mac" : "Windows"} desktop apps: open or focus a window, look with desktop_screenshot, then act. Prefer desktop_elements and click by element id; otherwise describe the target in words. Take a new screenshot after actions to check what happened. The user approves each app and can stop you at any time; if they stop you, do not try again unless they ask.${MAC ? " Passwords are the user's to type." : ""}`;

const text = (t) => ({ content: [{ type: "text", text: t }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What approvals go by: the bundle id on a Mac, the program name on Windows.
const idOf = (win) => win.key || keyOf(win.exe);
const keyOf = (exe) => String(exe || "").toLowerCase().replace(/\.exe$/, "");
class Refused extends Error {}

export class DesktopControl {
	/** @param {{ broadcast: (ev: object) => void, settings: () => object, locate: (png: string, w: number, h: number, what: string) => Promise<{x:number,y:number,model?:string}>, selfPid?: number, mac?: boolean, start?: () => object }} o  mac and start (the helper process) are for tests */
	constructor(o) {
		this.o = o;
		this.mac = o.mac ?? MAC;
		this.lacks = null; // macOS permissions Giverny does not have: { ax, screen }
		this.proc = null;
		this.waiting = new Map(); // helper request id -> {resolve, reject}
		this.nextId = 1;
		this.approved = new Map(); // app key -> label
		this.asks = new Map(); // ask id -> {resolve, app}
		this.stopped = false;
		this.target = null; // window info of the window being controlled
		this.shot = null; // mapping of the latest screenshot {x,y,w,h,iw,ih,pid}
		this.lastAction = 0;
		this.queue = Promise.resolve();
		this.idleTimer = null;
	}

	// ---------- helper process ----------
	#helper() {
		if (this.proc && !this.proc.killed && this.proc.exitCode === null) return this.ready;
		if (this.o.start) return this.#connect(this.o.start());
		if (this.mac) return (this.starting ||= macHelper().then((file) => this.#connect(spawn(file, [], { stdio: ["pipe", "pipe", "pipe"] }))).finally(() => (this.starting = null)));
		const src = path.join(here, "desktop-helper.cs");
		const hash = crypto.createHash("sha1").update(fs.readFileSync(src)).digest("hex").slice(0, 10);
		const dll = path.join(os.homedir(), ".giverny", `desktop-helper-${hash}.dll`);
		fs.mkdirSync(path.dirname(dll), { recursive: true });
		const q = (s) => `'${s.replace(/'/g, "''")}'`;
		// Compiled once per helper version into ~/.giverny, then loaded from there.
		const script = `$ErrorActionPreference='Stop'; if (-not (Test-Path ${q(dll)})) { Add-Type -TypeDefinition ([IO.File]::ReadAllText(${q(src)})) -ReferencedAssemblies System.Drawing,System.Web.Extensions,UIAutomationClient,UIAutomationTypes,WindowsBase -OutputAssembly ${q(dll)} -OutputType Library }; Add-Type -Path ${q(dll)}; Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Web.Extensions,System.Drawing; [DesktopHelper]::Run()`;
		const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
		return this.#connect(proc);
	}
	#connect(proc) {
		this.proc = proc;
		let buf = "";
		let err = "";
		this.ready = new Promise((resolve, reject) => {
			const t = setTimeout(() => reject(new Error(`The desktop helper did not start. ${err.slice(-400)}`)), 60_000);
			proc.stdout.on("data", (d) => {
				buf += d.toString("utf8");
				let i;
				while ((i = buf.indexOf("\n")) >= 0) {
					const line = buf.slice(0, i).trim();
					buf = buf.slice(i + 1);
					if (!line) continue;
					let m;
					try {
						m = JSON.parse(line);
					} catch {
						continue;
					}
					if (m.ready) {
						clearTimeout(t);
						resolve();
						continue;
					}
					const w = this.waiting.get(m.id);
					if (!w) continue;
					this.waiting.delete(m.id);
					m.ok ? w.resolve(m.result) : w.reject(new Error(m.error));
				}
			});
			proc.stderr.on("data", (d) => (err += d.toString("utf8")));
			proc.stdin.on("error", () => {});
			proc.on("error", (e) => (clearTimeout(t), reject(new Error(`The desktop helper did not start: ${e.message}`))));
			proc.on("exit", () => {
				if (this.proc !== proc) return; // replaced meanwhile
				clearTimeout(t);
				reject(new Error(`The desktop helper stopped. ${err.slice(-400)}`));
				for (const w of this.waiting.values()) w.reject(new Error("The desktop helper stopped."));
				this.waiting.clear();
			});
		});
		this.ready.catch(() => {});
		return this.ready;
	}
	async call(op, args = {}) {
		await this.#helper();
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			this.waiting.set(id, { resolve, reject });
			this.proc.stdin.write(`${JSON.stringify({ id, op, ...args })}\n`);
		});
	}
	dispose() {
		try {
			this.proc?.kill();
		} catch {}
	}

	// ---------- approval and stop ----------
	blocked(win) {
		const own = blockedSetting(this.mac);
		const list = (this.o.settings().computer?.[own.key] || own.list).map(keyOf);
		if (this.mac && NEVER_MAC.includes(idOf(win))) return true;
		return list.includes(idOf(win)) || list.includes(keyOf(win.exe)) || (this.mac && !win.pid) || (this.o.selfPid && win.pid === this.o.selfPid);
	}
	state() {
		return { kind: "desktopState", supported: DESKTOP_SUPPORTED, lacks: this.lacks, active: !this.stopped && Date.now() - this.lastAction < ACTIVE_FOR, stopped: this.stopped, apps: [...this.approved].map(([key, label]) => ({ key, label })), target: this.target ? { title: this.target.title, app: this.target.exe } : null, asking: [...this.asks].map(([id, a]) => ({ id, ...a.info })) };
	}
	#emit() {
		this.o.broadcast(this.state());
	}
	#touch() {
		this.lastAction = Date.now();
		this.#emit();
		clearTimeout(this.idleTimer);
		this.idleTimer = setTimeout(() => this.#emit(), ACTIVE_FOR + 200);
	}
	stop() {
		this.stopped = true;
		this.approved.clear();
		this.target = null;
		this.shot = null;
		for (const a of this.asks.values()) a.resolve(false);
		this.asks.clear();
		this.lastAction = 0;
		this.#emit();
	}
	// A new message from the user lifts a stop.
	resume() {
		if (!this.stopped) return;
		this.stopped = false;
		this.#emit();
	}
	revoke(key) {
		this.approved.delete(key);
		if (this.target && idOf(this.target) === key) this.target = null;
		this.#emit();
	}
	answer(id, allow) {
		const a = this.asks.get(id);
		if (!a) return false;
		this.asks.delete(id);
		a.resolve(!!allow);
		this.#emit();
		return true;
	}
	// macOS lets a program see and operate others only after you allow it in System Settings.
	async permissions(ask) {
		if (!this.mac) return null;
		let s = await this.call("status");
		if (ask) s = await this.call("request", { what: ask });
		if (!s.ax || !s.screen) {
			// A process keeps the answer it got at its start: ask a new one next time.
			const old = this.proc;
			this.proc = null;
			old?.kill();
		}
		const lacks = s.ax && s.screen ? null : { ax: !s.ax, screen: !s.screen };
		const changed = JSON.stringify(lacks) !== JSON.stringify(this.lacks);
		this.lacks = lacks;
		if (changed) this.#emit();
		return s;
	}
	async #allowedByMac() {
		if (!this.mac || this.trusted) return;
		const s = await this.permissions();
		if (!s.ax || !s.screen) throw new Refused(`macOS does not let Giverny ${[!s.screen && "see", !s.ax && "operate"].filter(Boolean).join(" or ")} other apps yet. The user can allow it in Giverny under Settings › Computer use. Tell them, and do not try again until they have.`);
		this.trusted = true;
	}
	#checkStopped() {
		if (this.stopped) throw new Refused("The user stopped computer use. Do not use the desktop tools again unless the user asks you to.");
	}
	async approve(win, why = "control") {
		this.#checkStopped();
		if (this.blocked(win)) throw new Refused(`${win.exe || "That app"} can't be controlled: it is on the blocked list (Settings › Computer use).`);
		await this.#allowedByMac();
		const key = idOf(win);
		if (this.approved.has(key)) return;
		const id = crypto.randomUUID();
		const info = { app: win.exe, title: win.title || "", why };
		const ok = await new Promise((resolve) => {
			const t = setTimeout(() => resolve(false), ASK_TIMEOUT);
			this.asks.set(id, { info, resolve: (v) => (clearTimeout(t), resolve(v)) });
			this.#emit();
		});
		this.asks.delete(id);
		this.#emit();
		this.#checkStopped();
		if (!ok) throw new Refused(`The user did not allow control of ${win.exe}. Ask them in chat if you need it.`);
		this.approved.set(key, `${win.title ? `${win.title} — ` : ""}${win.exe}`.replace(/^(.{60}).+ — /, "$1… — "));
	}

	// ---------- windows ----------
	async windows() {
		return (await this.call("windows")) || [];
	}
	async #findWindow(spec) {
		const all = await this.windows();
		const s = String(spec || "").trim().toLowerCase();
		const byId = all.find((w) => String(w.hwnd) === s.replace(/^w/, ""));
		if (byId) return byId;
		const hits = all.filter((w) => !this.blocked(w) && (w.title.toLowerCase().includes(s) || keyOf(w.exe) === s || keyOf(w.exe).includes(s)));
		if (!hits.length) throw new Error(`No open window matches "${spec}". List them with desktop_windows.`);
		return hits.find((w) => w.focused) || hits[0];
	}
	// The window to act on: the one picked before, or the app in front if it may be controlled.
	async #target() {
		if (this.target) {
			const all = await this.windows();
			const same = all.find((w) => w.hwnd === this.target.hwnd) || all.find((w) => w.pid === this.target.pid);
			if (same) return (this.target = same);
			const fg = await this.call("fg");
			if (fg && fg.pid === this.target.pid) return (this.target = fg);
			this.target = null;
			throw new Error("The window you were controlling has closed. Open or focus another one.");
		}
		const fg = await this.call("fg");
		if (!fg || this.blocked(fg)) throw new Error("No window picked yet. Start a program with desktop_open, or pick an open window with desktop_windows and desktop_focus.");
		return (this.target = fg);
	}
	// Approve, bring to front, and check that what is in front belongs to an approved app.
	async #prepare() {
		this.#checkStopped();
		const win = await this.#target();
		await this.approve(win);
		let fg = await this.call("fg");
		if (!fg || fg.pid !== win.pid) fg = await this.call("focus", { hwnd: win.hwnd });
		if (!fg || (fg.pid !== win.pid && !this.approved.has(idOf(fg)))) throw new Error(`Couldn't bring ${win.exe} to the front (${fg?.exe || "another window"} is there). Try desktop_focus.`);
		this.#checkStopped();
		return win;
	}
	async #area(win) {
		const r = (await this.call("pidRect", { pid: win.pid })) || { x: win.x, y: win.y, w: win.w, h: win.h };
		return r;
	}
	async #capture(win) {
		const a = await this.#area(win);
		const s = await this.call("shot", { ...a, pid: win.pid, maxW: 1280 });
		this.shot = { x: s.x, y: s.y, w: s.w, h: s.h, iw: s.iw, ih: s.ih, pid: win.pid };
		return s;
	}
	#toScreen(ix, iy) {
		const s = this.shot;
		return { x: Math.round(s.x + (Number(ix) * s.w) / s.iw), y: Math.round(s.y + (Number(iy) * s.h) / s.ih) };
	}
	#toImage(x, y) {
		const s = this.shot;
		return { x: Math.round(((x - s.x) * s.iw) / s.w), y: Math.round(((y - s.y) * s.ih) / s.h) };
	}
	// Turns element / target / x,y into a screen point, with a description for the reply.
	async #point(win, a, fallbackCentre = false) {
		if (a.element) {
			const e = await this.call("element", { eid: String(a.element) });
			return { x: e.x, y: e.y, how: `${e.type} "${e.name}"` };
		}
		if (a.target) {
			const s = await this.#capture(win);
			const p = await this.o.locate(s.png, s.iw, s.ih, String(a.target));
			const pt = this.#toScreen(p.x, p.y);
			return { ...pt, how: `"${a.target}" (found at ${p.x},${p.y} by ${p.model || "the locator model"})` };
		}
		if (Number.isFinite(Number(a.x)) && Number.isFinite(Number(a.y)) && a.x !== undefined && a.y !== undefined) {
			if (!this.shot || this.shot.pid !== win.pid) throw new Error("Take a desktop_screenshot first: x and y refer to it.");
			if (a.x < 0 || a.y < 0 || a.x > this.shot.iw || a.y > this.shot.ih) throw new Error(`(${a.x}, ${a.y}) is outside the screenshot (${this.shot.iw}×${this.shot.ih}).`);
			return { ...this.#toScreen(a.x, a.y), how: `(${a.x}, ${a.y})` };
		}
		if (fallbackCentre) {
			const r = await this.#area(win);
			return { x: Math.round(r.x + r.w / 2), y: Math.round(r.y + r.h / 2), how: "the middle of the window" };
		}
		throw new Error("Give element, target, or x and y.");
	}
	// Input only goes to approved apps: refuse a point that lands on another app's window.
	async #checkPoint(p) {
		const w = await this.call("rootAt", { x: p.x, y: p.y });
		if (!w) return;
		if (this.blocked(w) || !this.approved.has(idOf(w))) throw new Error(`That point is over ${w.title ? `"${w.title}" ` : ""}(${w.exe}), not an app you were allowed to control. Take a new screenshot.`);
	}

	// ---------- tools ----------
	run(name, a = {}) {
		const job = this.queue.then(() => this.#run(name, a));
		this.queue = job.catch(() => {});
		return job;
	}
	async #run(name, a) {
		if (!DESKTOP_SUPPORTED && !this.o.start) throw new Error("Computer use works on Windows and macOS only.");
		try {
			const r = await this.#tool(name, a);
			return r;
		} catch (e) {
			return { ...text(`Error: ${e.message}`), isError: true };
		}
	}
	async #tool(name, a) {
		switch (name) {
			case "desktop_windows": {
				this.#checkStopped();
				const all = await this.windows();
				// Titles can be private (chats, documents), so only allowed apps show theirs.
				const lines = all.map((w) => {
					if (this.blocked(w)) return `w${w.hwnd}  ${w.exe}  (blocked)`;
					const ok = this.approved.has(idOf(w));
					return `w${w.hwnd}  ${w.exe}${ok ? `  "${w.title}"  [allowed]` : ""}${w.focused ? "  [front]" : ""}${this.target?.hwnd === w.hwnd ? "  [controlling]" : ""}`;
				});
				return text(lines.length ? lines.join("\n") : "No open windows.");
			}
			case "desktop_focus": {
				this.#checkStopped();
				const w = await this.#findWindow(a.window);
				await this.approve(w);
				const fg = await this.call("focus", { hwnd: w.hwnd });
				this.target = w;
				this.shot = null;
				this.#touch();
				return text(`Now controlling "${w.title}" (${w.exe})${fg?.pid === w.pid ? "" : ", but it did not come to the front"}.`);
			}
			case "desktop_open": {
				this.#checkStopped();
				const app = String(a.app || "").trim();
				if (!app) throw new Error("Say which program to open.");
				const found = this.mac ? await this.call("resolve", { file: app.replace(/^"|"$/g, "") }) : null;
				const base = found ? found.name : keyOf(path.basename(app.replace(/^"|"$/g, "")));
				const probe = { exe: base, key: found?.key, title: "", pid: -1 };
				const its = (w) => idOf(w) === idOf(probe);
				if (this.blocked(probe)) throw new Refused(`${base} can't be controlled: it is on the blocked list (Settings › Computer use).`);
				await this.approve(probe, "open");
				const before = new Set((await this.windows()).map((w) => w.hwnd));
				const { pid } = await this.call("launch", { file: found?.path || app, args: String(a.args || "") });
				let win = null;
				for (let i = 0; i < 40 && !win; i++) {
					await sleep(250);
					const all = await this.windows();
					win = all.find((w) => !before.has(w.hwnd) && (w.pid === pid || its(w))) || (i > 8 && !this.mac ? all.find((w) => !before.has(w.hwnd) && !this.blocked(w)) : null);
					// Single-instance apps open in a window that already exists.
					if (!win && i > (this.mac ? 6 : 16)) win = all.find((w) => w.focused && its(w)) || null;
				}
				if (!win) return text(`Started ${app}, but no new window appeared within 10 seconds. Check with desktop_windows.`);
				if (this.blocked(win)) throw new Refused(`${app} opened ${win.exe}, which is on the blocked list.`);
				// Opening it was approved; the window it made belongs to that app.
				if (!this.approved.has(idOf(win))) this.approved.set(idOf(win), `${win.title} — ${win.exe}`);
				await this.call("focus", { hwnd: win.hwnd });
				this.target = win;
				this.shot = null;
				this.#touch();
				return text(`Opened "${win.title}" (${win.exe}). Take a screenshot to see it.`);
			}
			case "desktop_screenshot": {
				const win = await this.#prepare();
				await sleep(120);
				const s = await this.#capture(win);
				this.#touch();
				return { content: [{ type: "image", data: s.png, mimeType: "image/png" }, { type: "text", text: `"${win.title}" (${win.exe}), shown at ${s.iw}×${s.ih}. Coordinates you give refer to this image.` }] };
			}
			case "desktop_elements": {
				const win = await this.#prepare();
				const r = await this.call("elements", { pid: win.pid, max: 300 });
				const f = String(a.filter || "").toLowerCase();
				const els = r.elements.filter((e) => !f || e.name.toLowerCase().includes(f) || e.type.toLowerCase().includes(f));
				const map = this.shot && this.shot.pid === win.pid;
				const lines = els.map((e) => {
					let at = map ? this.#toImage(e.x, e.y) : null;
					if (at && (at.x < 0 || at.y < 0 || at.x > this.shot.iw || at.y > this.shot.ih)) at = null; // outside the last screenshot
					return `${e.id}  ${e.type}  ${JSON.stringify(e.name)}${e.value ? `  value=${JSON.stringify(e.value)}` : ""}${e.enabled ? "" : "  (disabled)"}${at ? `  at ${at.x},${at.y}` : ""}`;
				});
				this.#touch();
				if (!lines.length) return text("This window lists no controls (it may draw its own UI). Describe targets in words with desktop_click target, or use x/y from a screenshot.");
				return text(`${lines.join("\n")}${r.truncated ? "\n(more controls not listed; use filter)" : ""}`);
			}
			case "desktop_click": {
				const win = await this.#prepare();
				const p = await this.#point(win, a);
				await this.#checkPoint(p);
				this.#checkStopped();
				await this.call("click", { x: p.x, y: p.y, button: a.button || "left", double: !!a.double });
				this.#touch();
				await sleep(350);
				return text(`${a.double ? "Double-clicked" : a.button === "right" ? "Right-clicked" : "Clicked"} ${p.how}.`);
			}
			case "desktop_type": {
				const win = await this.#prepare();
				let how = "";
				if (a.element || a.target || (a.x !== undefined && a.y !== undefined)) {
					const p = await this.#point(win, a);
					await this.#checkPoint(p);
					await this.call("click", { x: p.x, y: p.y, button: "left" });
					await sleep(150);
					how = ` into ${p.how}`;
				}
				const fg = await this.call("fg");
				if (!fg || !this.approved.has(idOf(fg)) || this.blocked(fg)) throw new Error(`${fg?.exe || "Another app"} is in front now, so nothing was typed.`);
				this.#checkStopped();
				if (a.clear) await this.call("keys", { combo: this.mac ? "cmd+a" : "ctrl+a" });
				await this.call("type", { text: String(a.text ?? "") });
				this.#touch();
				return text(`Typed ${JSON.stringify(String(a.text ?? "").slice(0, 80))}${how}.`);
			}
			case "desktop_key": {
				const combo = this.mac ? macCombo(a.keys || "") : String(a.keys || "").toLowerCase().replace(/\s+/g, "");
				if (!combo) throw new Error("Say which keys.");
				if (this.mac ? badMacKeys(combo) : BAD_KEYS.some((re) => re.test(combo))) throw new Refused(`${combo} is not allowed: it acts outside the app you control.`);
				await this.#prepare();
				const fg = await this.call("fg");
				if (!fg || !this.approved.has(idOf(fg)) || this.blocked(fg)) throw new Error(`${fg?.exe || "Another app"} is in front now, so no key was pressed.`);
				this.#checkStopped();
				await this.call("keys", { combo });
				this.#touch();
				await sleep(250);
				return text(`Pressed ${combo}.`);
			}
			case "desktop_scroll": {
				const win = await this.#prepare();
				const p = await this.#point(win, a, true);
				await this.#checkPoint(p);
				const n = Math.max(-30, Math.min(30, Math.round(Number(a.amount) || 0)));
				await this.call("scroll", { x: p.x, y: p.y, dy: n });
				this.#touch();
				await sleep(200);
				return text(`Scrolled ${n > 0 ? "down" : "up"} ${Math.abs(n)} at ${p.how}.`);
			}
			case "desktop_drag": {
				const win = await this.#prepare();
				const from = await this.#point(win, { x: a.x, y: a.y });
				const to = await this.#point(win, { x: a.x2, y: a.y2 });
				await this.#checkPoint(from);
				await this.#checkPoint(to);
				await this.call("drag", { x: from.x, y: from.y, x2: to.x, y2: to.y });
				this.#touch();
				return text(`Dragged from ${from.how} to ${to.how}.`);
			}
		}
		throw Object.assign(new Error(`Unknown tool ${name}`), { rpc: -32602 });
	}
}

// The Mac helper: packed with the app, or compiled from source into ~/.giverny once per version.
async function macHelper() {
	const src = path.join(here, "desktop-helper.swift");
	const hash = crypto.createHash("sha1").update(fs.readFileSync(src)).digest("hex");
	const packed = path.join(here, "bin", "desktop-helper-mac");
	if (fs.existsSync(packed) && fs.readFileSync(`${packed}.sha1`, "utf8").trim() === hash) return packed;
	const file = path.join(os.homedir(), ".giverny", `desktop-helper-${hash.slice(0, 10)}`);
	if (fs.existsSync(file)) return file;
	const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 180_000 }, (e, out, err) => (e ? reject(new Error(String(err || e.message).slice(-400))) : resolve(out))));
	// Without the tools, calling swiftc would open an install window.
	await run("xcode-select", ["-p"]).catch(() => {
		throw new Error("Run from source, computer use needs Apple's command line tools (xcode-select --install). The packaged app has all it needs.");
	});
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	await run("swiftc", ["-swift-version", "5", "-parse-as-library", "-O", src, "-o", tmp]);
	fs.renameSync(tmp, file);
	return file;
}

// The locator's question, and reading its answer.
export function locatorPrompt(w, h, what) {
	return `This image is a ${w}x${h} pixel screenshot of an app window. Find: ${what}\nReply with only JSON: {"x":<int>,"y":<int>} for the point to click on it (x from the left edge, y from the top edge), or {"found":false} if it is not visible. Do not use any tools.`;
}
export function parseLocator(reply, w, h) {
	const m = String(reply || "").match(/\{[^{}]*\}/g) || [];
	for (const s of m.reverse()) {
		try {
			const j = JSON.parse(s);
			if (j.found === false) return null;
			const x = Number(j.x),
				y = Number(j.y);
			if (Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= w && y <= h) return { x: Math.round(x), y: Math.round(y) };
		} catch {}
	}
	return null;
}
