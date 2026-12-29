// Computer use: the click-finder reply parser, the prompt, and the safety defaults (no desktop needed).
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { badMacKeys, computerTools, DEFAULT_BLOCKED, DEFAULT_BLOCKED_MAC, DesktopControl, locatorPrompt, macCombo, parseLocator } from "../server/desktop.js";

test("parseLocator reads the point, inside the image only", () => {
	assert.deepEqual(parseLocator('{"x":120,"y":45}', 400, 300), { x: 120, y: 45 });
	assert.deepEqual(parseLocator('Sure.\n```json\n{"x": 10.6, "y": 20.2}\n```', 400, 300), { x: 11, y: 20 });
	assert.deepEqual(parseLocator('first {"x":1,"y":1} then {"x":50,"y":60}', 400, 300), { x: 50, y: 60 });
	assert.equal(parseLocator('{"found":false}', 400, 300), null);
	assert.equal(parseLocator('{"x":500,"y":10}', 400, 300), null);
	assert.equal(parseLocator('{"x":-1,"y":10}', 400, 300), null);
	assert.equal(parseLocator("no idea", 400, 300), null);
	assert.equal(parseLocator("", 400, 300), null);
});

test("locatorPrompt names the size and the target", () => {
	const p = locatorPrompt(562, 412, "the green square");
	assert.match(p, /562x412/);
	assert.match(p, /the green square/);
	assert.match(p, /"found":false/);
});

test("terminals, browsers and Giverny are blocked by default", () => {
	for (const app of ["cmd", "powershell", "windowsterminal", "chrome", "msedge", "brave", "regedit", "taskmgr", "giverny"]) assert.ok(DEFAULT_BLOCKED.includes(app), app);
});

test("computer tools have names, descriptions and schemas", () => {
	assert.match(computerTools(true).find((t) => t.name === "desktop_key").description, /cmd\+s/);
	assert.deepEqual(computerTools(true).map((t) => t.name), computerTools(false).map((t) => t.name));
	const names = computerTools(false).map((t) => t.name);
	for (const n of ["desktop_open", "desktop_screenshot", "desktop_elements", "desktop_click", "desktop_type", "desktop_key"]) assert.ok(names.includes(n), n);
	for (const t of [...computerTools(true), ...computerTools(false)]) {
		assert.ok(t.description?.length > 10, t.name);
		assert.equal(t.inputSchema?.type, "object", t.name);
	}
});

test("Mac shortcuts: one spelling, and none that act outside the app", () => {
	assert.equal(macCombo("Command + Shift + S"), "shift+cmd+s");
	assert.equal(macCombo("⌘+⌥+I"), "alt+cmd+i");
	assert.equal(macCombo("cmd++"), "cmd+plus");
	for (const k of ["cmd+tab", "shift+command+tab", "cmd+space", "option+cmd+space", "cmd+opt+esc", "ctrl+cmd+q", "cmd+shift+q", "cmd+shift+4", "ctrl+cmd+shift+3", "ctrl+left", "win+tab", "ctrl+option+esc", "f11"]) assert.ok(badMacKeys(k), k);
	for (const k of ["cmd+s", "cmd+q", "cmd+shift+n", "cmd+left", "shift+down", "esc", "space", "cmd+3", "f5", "ctrl+a"]) assert.ok(!badMacKeys(k), k);
});

// A helper that plays a small desktop: an editor in front, a chat app beside it, a terminal.
const FAKE = `
const W = { ed: { hwnd: 1, title: "Notes.txt", pid: 10, exe: "Editor", key: "org.test.editor", x: 100, y: 50, w: 800, h: 600 }, chat: { hwnd: 2, title: "Secret chat", pid: 20, exe: "Editor", key: "org.test.chat", x: 900, y: 50, w: 300, h: 600 }, term: { hwnd: 3, title: "zsh", pid: 30, exe: "Klemme", key: "com.apple.terminal", x: 0, y: 700, w: 300, h: 100 } };
let front = W.ed; const perm = JSON.parse(process.argv[1]); const log = [];
const ops = { status: () => perm, windows: () => Object.values(W).map((w) => ({ ...w, focused: w === front })), fg: () => front, focus: (c) => (front = Object.values(W).find((w) => w.hwnd === c.hwnd)),
 pidRect: (c) => { const w = Object.values(W).find((x) => x.pid === c.pid); return { x: w.x, y: w.y, w: w.w, h: w.h }; }, shot: (c) => (log.push(["shot", c.pid]), { png: "AA==", x: c.x, y: c.y, w: c.w, h: c.h, iw: c.w / 2, ih: c.h / 2 }),
 rootAt: (c) => Object.values(W).find((w) => c.x >= w.x && c.x < w.x + w.w && c.y >= w.y && c.y < w.y + w.h) || { hwnd: 0, pid: 0, exe: "the desktop", key: "system", title: "" },
 resolve: (c) => (c.file === "Klemme" ? { path: "/x/Klemme.app", name: "Klemme", key: "com.apple.terminal" } : { path: "/x/Editor.app", name: "Editor", key: "org.test.editor" }), launch: () => ({ pid: 10 }), log: () => log };
console.log('{"ready":true}');
require("readline").createInterface({ input: process.stdin }).on("line", (l) => { const c = JSON.parse(l); const f = ops[c.op]; if (!f) log.push([c.op, c.x ?? c.combo ?? c.text, c.y]); console.log(JSON.stringify({ id: c.id, ok: true, result: f ? f(c) : null })); });`;
function control(perm = { ax: true, screen: true }, allow = true) {
	const asked = [];
	const d = new DesktopControl({ mac: true, start: () => spawn(process.execPath, ["-e", FAKE, JSON.stringify(perm)]), settings: () => ({}), locate: async () => ({ x: 10, y: 20 }), broadcast: (st) => st.asking.filter((a) => !asked.some((x) => x.id === a.id)).forEach((a) => (asked.push(a), setImmediate(() => d.answer(a.id, allow)))) });
	return { d, asked, said: async (...a) => (await d.run(...a)).content.map((c) => c.text || c.type).join(" ") };
}
test("on a Mac, apps are allowed one by one by their bundle id, and input stays in them", async () => {
	const { d, asked, said } = control();
	try {
		const list = await said("desktop_windows");
		assert.doesNotMatch(list, /Secret chat|Notes\.txt/);
		assert.match(list, /Klemme {2}\(blocked\)/); // a terminal under a translated name
		assert.match(await said("desktop_open", { app: "Klemme" }), /can't be controlled/);
		assert.match(await said("desktop_focus", { window: "w1" }), /Now controlling "Notes\.txt"/);
		assert.match(await said("desktop_screenshot"), /400×300/);
		await said("desktop_click", { x: 50, y: 100 });
		assert.match(await said("desktop_click", { x: 400, y: 100 }), /not an app you were allowed/); // the chat app has the same name
		assert.match(await said("desktop_key", { keys: "Command+Tab" }), /not allowed/);
		await said("desktop_type", { text: "hi", clear: true });
		assert.deepEqual(await d.call("log"), [["shot", 10], ["click", 200, 250], ["keys", "cmd+a", null], ["type", "hi", null]]);
		assert.equal(asked.length, 1);
		d.stop();
		assert.match(await said("desktop_click", { x: 50, y: 100 }), /stopped computer use/);
	} finally {
		d.dispose();
	}
});
test("without the macOS permissions nobody is asked and nothing happens", async () => {
	const { d, asked, said } = control({ ax: false, screen: true });
	try {
		assert.match(await said("desktop_focus", { window: "w1" }), /does not let Giverny operate other apps yet.*Settings › Computer use/);
		assert.equal(asked.length, 0);
		assert.deepEqual(d.state().lacks, { ax: true, screen: false });
	} finally {
		d.dispose();
	}
	const no = control(undefined, false);
	assert.match(await no.said("desktop_focus", { window: "w1" }), /did not allow/);
	no.d.dispose();
});
test("terminals, browsers, password apps and System Settings are blocked on a Mac", () => {
	for (const app of ["com.apple.terminal", "com.apple.safari", "com.google.chrome", "com.apple.passwords", "com.apple.systempreferences"]) assert.ok(DEFAULT_BLOCKED_MAC.includes(app), app);
	const d = new DesktopControl({ mac: true, settings: () => ({ computer: { blockedMac: [] } }), broadcast() {} });
	assert.ok(d.blocked({ exe: "x", key: "com.apple.securityagent", pid: 5 })); // also with an empty list
	assert.ok(!d.blocked({ exe: "x", key: "org.test.editor", pid: 5 }));
});
const swift = process.platform === "darwin" && (() => {
	try {
		return !!execFileSync("xcode-select", ["-p"], { stdio: ["ignore", "pipe", "ignore"] });
	} catch {
		return false;
	}
})();
test("the Mac helper compiles and answers", { skip: !swift && "needs a Mac with Apple's command line tools" }, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-helper-"));
	try {
		const file = path.join(dir, "helper");
		await promisify(execFile)("swiftc", ["-swift-version", "5", "-parse-as-library", "-Onone", fileURLToPath(new URL("../server/desktop-helper.swift", import.meta.url)), "-o", file]);
		const d = new DesktopControl({ mac: true, start: () => spawn(file, []), settings: () => ({}), broadcast() {} });
		assert.equal(typeof (await d.call("status")).ax, "boolean");
		assert.equal((await d.call("resolve", { file: "TextEdit" })).key, "com.apple.textedit");
		assert.equal((await d.call("resolve", { file: "com.apple.Terminal" })).key, "com.apple.terminal");
		await assert.rejects(d.call("resolve", { file: "/bin/ls" }), /no app at/);
		assert.equal((await d.call("keys", { combo: "cmd+left", dry: true })).code, 123);
		await assert.rejects(d.call("keys", { combo: "cmd+nope", dry: true }), /Unknown key/);
		assert.ok(Array.isArray(await d.call("windows")));
		d.dispose();
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
