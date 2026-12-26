// Giverny desktop shell: a native window around the local server (Windows and macOS).
// The server runs as a child process (Electron's own Node), the UI loads from it.
// The app's top bar is the window's title bar; Windows draws min/max/close into it, macOS its traffic lights.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserWindow, Menu, app, clipboard, dialog, globalShortcut, ipcMain, nativeTheme, safeStorage, screen, shell } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dataDir = path.join(os.homedir(), ".giverny");
const APP_ID = "com.giverny.desktop";
const TITLEBAR_H = 48; // same as #topbar in styles.css
const THEMES = { dark: { bg: "#111a1a", fg: "#a3b8b3" }, light: { bg: "#f6faf8", fg: "#48605a" } }; // --bg and --muted in styles.css
const MOCK = process.argv.includes("--mock");
const MAC = process.platform === "darwin";

// Apps started from Finder or the Dock get a bare PATH (/usr/bin:/bin…), so vibe-acp, npx and uvx
// would not be found. Take the PATH your login shell sets up, plus the usual install folders.
if (process.platform !== "win32") {
	let shellPath = "";
	try {
		const r = spawnSync(process.env.SHELL || (MAC ? "/bin/zsh" : "/bin/bash"), ["-ilc", 'printf "__PATH__%s__PATH__" "$PATH"'], { encoding: "utf8", timeout: 4000 });
		shellPath = /__PATH__(.*)__PATH__/.exec(r.stdout || "")?.[1] || "";
	} catch {}
	const extra = [path.join(os.homedir(), ".local", "bin"), path.join(os.homedir(), ".cargo", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
	process.env.PATH = [...new Set([...shellPath.split(":"), ...(process.env.PATH || "").split(":"), ...extra].filter(Boolean))].join(":");
}

app.setAppUserModelId(APP_ID);
app.setName("Giverny");
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let server = null;
let port = 0;
let quitting = false;
fs.mkdirSync(dataDir, { recursive: true });
const log = fs.createWriteStream(path.join(dataDir, "desktop.log"), { flags: "w" });

// ---------- server ----------
function freePort(preferred) {
	return new Promise((resolve) => {
		const s = net.createServer();
		s.once("error", () => {
			const t = net.createServer();
			t.listen(0, "127.0.0.1", () => {
				const p = t.address().port;
				t.close(() => resolve(p));
			});
		});
		s.listen(preferred, "127.0.0.1", () => s.close(() => resolve(preferred)));
	});
}
// The key that protects API keys in settings.json (server/secrets.js). The file holds it encrypted by the
// system: Keychain on macOS, your Windows account on Windows. "" when the system offers or allows neither.
function dataKey() {
	const file = path.join(MOCK ? path.join(dataDir, "mock-settings") : dataDir, "key.bin");
	try {
		if (!safeStorage.isEncryptionAvailable()) return "";
		if (fs.existsSync(file)) return safeStorage.decryptString(fs.readFileSync(file));
		const key = randomBytes(32).toString("base64");
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, safeStorage.encryptString(key), { mode: 0o600 });
		return key;
	} catch (e) {
		log.write(`\n[key: ${e.message}]\n`);
		return "";
	}
}
async function startServer() {
	// A fixed port keeps the UI's local storage (panel width, last space…) between launches.
	port = await freePort(MOCK ? 4549 : 4547);
	const args = [path.join(root, "server", "index.js"), "--port", String(port)];
	if (MOCK) args.push("--mock");
	server = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", GIVERNY_KEY_STDIN: "1" }, windowsHide: true });
	server.stdin.on("error", () => {});
	server.stdin.end(dataKey());
	server.stdout.pipe(log, { end: false });
	server.stderr.pipe(log, { end: false });
	server.on("exit", (code) => {
		log.write(`\n[server exited with ${code}]\n`);
		if (!quitting && win) win.loadURL(`data:text/html,${encodeURIComponent(errorPage(code))}`);
	});
	for (let i = 0; i < 100; i++) {
		try {
			const r = await fetch(`http://127.0.0.1:${port}/api/config`, { headers: { "X-Giverny": "1" } });
			if (r.ok) return;
		} catch {}
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error("The local server did not start.");
}
function stopServer() {
	if (!server || server.exitCode !== null) return;
	// Kill the whole tree: the server and the agent / browser processes it started.
	if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { windowsHide: true });
	else server.kill();
}
const errorPage = (code) => `<body style="font:14px Segoe UI;background:#111a1a;color:#a3b8b3;padding:40px">
<h2 style="font-weight:600">Giverny's local server stopped (${code}).</h2>
<p>Details are in ${path.join(dataDir, "desktop.log").replace(/</g, "")}. Restart the app to try again.</p></body>`;

// ---------- window ----------
const boundsFile = path.join(dataDir, "window.json");
function savedBounds() {
	try {
		const b = JSON.parse(fs.readFileSync(boundsFile, "utf8"));
		const visible = screen.getAllDisplays().some((d) => b.x < d.workArea.x + d.workArea.width - 80 && b.x + b.width > d.workArea.x + 80 && b.y >= d.workArea.y - 10 && b.y < d.workArea.y + d.workArea.height - 80);
		return visible ? b : { width: b.width, height: b.height, maximized: b.maximized };
	} catch {
		return { width: 1320, height: 860 };
	}
}
function saveBounds() {
	if (!win || win.isDestroyed()) return;
	try {
		fs.writeFileSync(boundsFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
	} catch {}
}
function themeColors(theme) {
	return THEMES[theme] || (nativeTheme.shouldUseDarkColors ? THEMES.dark : THEMES.light);
}
function createWindow() {
	const b = savedBounds();
	const c = themeColors();
	win = new BrowserWindow({
		x: b.x,
		y: b.y,
		width: b.width,
		height: b.height,
		minWidth: 760,
		minHeight: 520,
		show: false,
		title: "Giverny",
		...(MAC ? {} : { icon: path.join(root, "build", "icon.ico") }),
		backgroundColor: c.bg,
		titleBarStyle: "hidden",
		// macOS: the traffic lights, centred in the app's 48px top bar. Elsewhere: Windows' own buttons drawn over it.
		...(MAC ? { trafficLightPosition: { x: 16, y: 17 } } : { titleBarOverlay: { color: c.bg, symbolColor: c.fg, height: TITLEBAR_H } }),
		webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: true },
	});
	if (b.maximized) win.maximize();
	win.once("ready-to-show", () => win.show());
	for (const ev of ["resize", "move", "maximize", "unmaximize"]) win.on(ev, () => scheduleSave());
	win.on("close", saveBounds);
	win.on("focus", () => win.flashFrame(false));

	const wc = win.webContents;
	const origin = `http://127.0.0.1:${port}`;
	// Links: only the app's own pages load in the window; https links open in the default browser.
	wc.setWindowOpenHandler(({ url }) => {
		if (/^https:\/\//i.test(url)) shell.openExternal(url);
		return { action: "deny" };
	});
	wc.on("will-navigate", (e, url) => {
		if (!url.startsWith(origin)) {
			e.preventDefault();
			if (/^https:\/\//i.test(url)) shell.openExternal(url);
		}
	});
	wc.on("context-menu", (_e, p) => contextMenu(p));
	wc.on("before-input-event", (e, input) => {
		if (input.type !== "keyDown") return;
		const mod = input.control || input.meta;
		if (input.key === "F12" || (mod && input.shift && input.key.toLowerCase() === "i")) wc.toggleDevTools();
		else if (mod && (input.key === "=" || input.key === "+")) wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4));
		else if (mod && input.key === "-") wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3));
		else if (mod && input.key === "0") wc.setZoomLevel(0);
		else return;
		e.preventDefault();
	});
	win.loadURL(origin);
}
let saveTimer = null;
function scheduleSave() {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(saveBounds, 500);
}
function contextMenu(p) {
	const items = [];
	for (const s of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
	if (items.length) items.push({ type: "separator" });
	if (p.isEditable) items.push({ role: "cut", enabled: p.editFlags.canCut }, { role: "copy", enabled: p.editFlags.canCopy }, { role: "paste", enabled: p.editFlags.canPaste }, { type: "separator" }, { role: "selectAll" });
	else if (p.selectionText) items.push({ role: "copy" });
	if (p.linkURL && /^https?:/i.test(p.linkURL)) items.push({ type: "separator" }, { label: "Copy link", click: () => clipboard.writeText(p.linkURL) });
	if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
}

// ---------- renderer → shell ----------
ipcMain.on("theme", (_e, theme) => {
	if (!win) return;
	const c = themeColors(theme);
	win.setBackgroundColor(c.bg);
	if (!MAC) win.setTitleBarOverlay({ color: c.bg, symbolColor: c.fg, height: TITLEBAR_H });
});
// Taskbar button: pulsing while an agent works, yellow + flashing when one waits for you.
ipcMain.on("activity", (_e, { busy, attention }) => {
	if (!win) return;
	if (attention) {
		win.setProgressBar(1, { mode: "paused" });
		if (!win.isFocused()) win.flashFrame(true);
	} else if (busy) win.setProgressBar(1, { mode: "indeterminate" });
	else win.setProgressBar(-1);
});
// Native folder picker (Explorer on Windows, Finder on macOS).
// Runs a downloaded update: only a file in Giverny's own update folder. Windows: the installer runs
// silently after the app quits and starts Giverny again; macOS: the disk image opens.
ipcMain.handle("install-update", async (_e, file) => {
	const dir = path.join(os.tmpdir(), "giverny-update");
	const full = path.resolve(file);
	if (path.dirname(full) !== dir || !fs.existsSync(full)) return { error: "Unknown update file." };
	if (process.platform === "win32" && /^Giverny-Setup-.*\.exe$/i.test(path.basename(full))) {
		spawn(full, ["/S", "--force-run"], { detached: true, stdio: "ignore", windowsHide: false }).unref();
		setTimeout(() => app.quit(), 300);
		return { ok: true, restarting: true };
	}
	if (process.platform === "darwin" && /\.dmg$/i.test(full)) {
		const err = await shell.openPath(full);
		return err ? { error: err } : { ok: true, opened: true };
	}
	return { error: "Not an installer for this computer." };
});
ipcMain.handle("pick-folder", async (_e, defaultPath) => {
	if (!win) return null;
	const opts = { title: "Choose a project folder", buttonLabel: "Open folder", properties: ["openDirectory", "createDirectory", "dontAddToRecent"] };
	if (typeof defaultPath === "string" && defaultPath && fs.existsSync(defaultPath)) opts.defaultPath = defaultPath;
	const r = await dialog.showOpenDialog(win, opts);
	return r.canceled ? null : r.filePaths[0] || null;
});
// Settings › Backup: the folder a backup goes to, or the backup file to restore.
ipcMain.handle("pick-path", async (_e, kind, defaultPath) => {
	if (!win) return null;
	const opts = kind === "file" ? { title: "Choose a backup", properties: ["openFile", "dontAddToRecent"], filters: [{ name: "Backup", extensions: ["zip"] }] } : { title: "Choose where to save the backup", buttonLabel: "Save here", properties: ["openDirectory", "createDirectory", "dontAddToRecent"] };
	if (typeof defaultPath === "string" && defaultPath && fs.existsSync(defaultPath)) opts.defaultPath = defaultPath;
	const r = await dialog.showOpenDialog(win, opts);
	return r.canceled ? null : r.filePaths[0] || null;
});
ipcMain.on("focus", () => {
	if (!win) return;
	if (win.isMinimized()) win.restore();
	win.show();
	// Windows won't let a background app take focus; a moment on top brings it forward anyway.
	win.setAlwaysOnTop(true);
	win.focus();
	win.setAlwaysOnTop(false);
	if (!win.isFocused()) win.flashFrame(true);
});

// ---------- computer use ----------
// While the agent uses desktop apps: a small always-on-top window with a Stop button (kept out of
// screenshots), and Ctrl+Alt+Esc as a stop key for as long as any app is allowed.
let overlay = null;
const STOP_KEY = "Control+Alt+Escape";
const stopControl = () => fetch(`http://127.0.0.1:${port}/api/desktop/stop`, { method: "POST", headers: { "X-Giverny": "1" } }).catch(() => {});
ipcMain.on("desktop-control", (_e, st) => {
	if (st.armed && !globalShortcut.isRegistered(STOP_KEY)) globalShortcut.register(STOP_KEY, stopControl);
	else if (!st.armed && !st.active && globalShortcut.isRegistered(STOP_KEY)) globalShortcut.unregister(STOP_KEY);
	if (!st.active) {
		if (overlay && !overlay.isDestroyed()) overlay.hide();
		return;
	}
	if (!overlay || overlay.isDestroyed()) {
		const wa = screen.getPrimaryDisplay().workArea;
		overlay = new BrowserWindow({ width: 400, height: 42, x: wa.x + wa.width - 416, y: wa.y + wa.height - 58, frame: false, resizable: false, minimizable: false, maximizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, backgroundColor: "#1f1f1f", webPreferences: { sandbox: true, contextIsolation: true } });
		overlay.setAlwaysOnTop(true, "screen-saver");
		overlay.setContentProtection(true);
		overlay.webContents.on("will-navigate", (e) => e.preventDefault());
		overlay.loadURL(`http://127.0.0.1:${port}/overlay.html`);
		overlay.once("ready-to-show", () => overlay.showInactive());
		overlay.webContents.once("did-finish-load", () => overlay.webContents.executeJavaScript(`setLabel(${JSON.stringify(st.label)})`).catch(() => {}));
		return;
	}
	if (!overlay.isVisible()) overlay.showInactive();
	overlay.webContents.executeJavaScript(`setLabel(${JSON.stringify(st.label)})`).catch(() => {});
});

// Jump list (right-click the taskbar button).
function setJumpList() {
	if (process.platform !== "win32") return;
	const exe = process.execPath;
	const extra = app.isPackaged ? [] : [root];
	const task = (title, action, description) => ({ program: exe, arguments: [...extra, `--action=${action}`].map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" "), title, description, iconPath: exe, iconIndex: 0 });
	app.setUserTasks([task("New Code session", "new-code", "Start a coding session"), task("New Work session", "new-work", "Start a chat"), task("Settings", "settings", "Open Giverny settings")]);
}
function runAction(argv) {
	const a = argv.find((x) => x.startsWith("--action="));
	if (a && win) win.webContents.send("action", a.slice(9));
}

app.on("second-instance", (_e, argv) => {
	if (!win) return;
	if (win.isMinimized()) win.restore();
	win.show();
	win.focus();
	runAction(argv);
});
app.on("before-quit", () => {
	quitting = true;
	globalShortcut.unregisterAll();
	saveBounds();
	stopServer();
});
app.on("window-all-closed", () => app.quit());

app.whenReady().then(async () => {
	// macOS needs an app menu for Cmd+C/V/X/A, Cmd+Q and Cmd+W to work; Windows uses none.
	Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
	try {
		await startServer();
	} catch (e) {
		log.write(`\n${e.stack}\n`);
	}
	createWindow();
	setJumpList();
	win.webContents.once("did-finish-load", () => setTimeout(() => runAction(process.argv), 600));
});
