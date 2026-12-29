// The Terminal tab: real shells on the server, and which keys stay with the app.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { shellCommand, shellEnv, Terminals } from "../server/terminal.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "giverny-term-")));
const running = [];
after(() => running.forEach((t) => t.closeAll()));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const supported = fs.existsSync(path.join(root, "server/vendor/node-pty/prebuilds", `${process.platform}-${process.arch}`));
const skip = supported && process.platform !== "win32" ? false : "needs macOS";

function start() {
	const seen = { text: "", exit: null };
	const terms = new Terminals((e) => (e.type === "data" ? (seen.text += e.text) : (seen.exit = e)), { shell: () => ({ file: "/bin/sh", args: [] }) });
	running.push(terms);
	const until = async (ok, what) => {
		for (let i = 0; i < 400; i++) {
			if (ok()) return;
			await new Promise((r) => setTimeout(r, 25));
		}
		assert.fail(`${what} did not happen: ${JSON.stringify(seen.text.slice(-300))}`);
	};
	return { seen, terms, until };
}

test("the shell is yours and gets none of Giverny's settings or keys", () => {
	assert.deepEqual(shellCommand({ SHELL: "/bin/fish" }, "darwin"), { file: "/bin/fish", args: ["-l"] });
	assert.equal(shellCommand({}, "darwin").file, "/bin/zsh");
	assert.equal(shellCommand({}, "win32").file, "powershell.exe");
	const env = shellEnv({ PATH: "/bin", ELECTRON_RUN_AS_NODE: "1", GIVERNY_KEY_STDIN: "1", MY_KEY: "s", LANG: "de_DE.UTF-8" }, ["MY_KEY"]);
	assert.deepEqual(env, { PATH: "/bin", LANG: "de_DE.UTF-8", TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "Giverny" });
});
test("a folder is needed, and an ended terminal says so", () => {
	const { terms } = start();
	assert.throws(() => terms.open({ cwd: path.join(dir, "none") }), /No such folder/);
	assert.throws(() => terms.open({ cwd: "." }), /No such folder/);
	assert.throws(() => terms.write("x", "ls"), /has ended/);
	assert.equal(terms.close("x"), false);
});
test("a real terminal: size, typing, Ctrl+C, catching up, ending", { skip, timeout: 30000 }, async () => {
	const { seen, terms, until } = start();
	const { id, shell } = terms.open({ cwd: dir, cols: 90, rows: 20 });
	assert.equal(shell, "sh");
	terms.write(id, "stty size; pwd; test -t 1 && echo is-a-\"\"tty\r");
	await until(() => /is-a-tty\r/.test(seen.text), "the output");
	assert.match(seen.text, /20 90\r/);
	assert.ok(seen.text.includes(dir));
	terms.resize(id, 70, 15);
	terms.write(id, "stty size\r");
	await until(() => /15 70\r/.test(seen.text), "the new size");
	terms.write(id, "sleep 60\r");
	await until(() => terms.list()[0].busy === "sleep", "sleep showing as running");
	terms.write(id, "\x03");
	await until(() => !terms.list()[0].busy, "Ctrl+C");
	const all = terms.read(id);
	assert.equal(all.text, seen.text);
	assert.equal(all.at, seen.text.length);
	terms.write(id, "exit 3\r");
	await until(() => seen.exit, "the end");
	assert.equal(seen.exit.code, 3);
	assert.deepEqual(terms.list(), []);
});
test("a flood waits for the window and can still be stopped", { skip, timeout: 30000 }, async () => {
	const { seen, terms, until } = start();
	const { id } = terms.open({ cwd: dir });
	terms.write(id, "yes\r");
	await until(() => seen.text.length > 500_000, "the flood");
	await new Promise((r) => setTimeout(r, 300));
	const held = seen.text.length;
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(seen.text.length, held); // held back
	assert.ok(terms.read(id).text.length <= 600_000);
	terms.write(id, "\x03");
	terms.drawn(id, held);
	await until(() => !terms.list()[0].busy, "Ctrl+C");
	terms.closeAll();
	await until(() => seen.exit, "closing");
});
test("what ships is complete, runnable and credited", () => {
	const v = path.join(root, "server/vendor/node-pty");
	for (const f of ["LICENSE", "node-addon-api.LICENSE.md", "package.json", "prebuilds/win32-x64/conpty.node", "prebuilds/win32-x64/conpty_console_list.node"]) assert.ok(fs.existsSync(path.join(v, f)), f);
	for (const a of ["arm64", "x64"]) assert.ok(process.platform === "win32" || fs.statSync(path.join(v, `prebuilds/darwin-${a}/spawn-helper`)).mode & 0o100, a);
	for (const f of ["LICENSE", "addon-fit.LICENSE", "xterm.mjs", "xterm.css", "addon-fit.mjs"]) assert.ok(fs.existsSync(path.join(root, "public/vendor/xterm", f)), f);
	const credits = fs.readFileSync(path.join(root, "THIRD-PARTY.md"), "utf8");
	for (const n of ["node-pty", "node-addon-api", "xterm.js"]) assert.ok(credits.includes(`[${n}]`), n);
});
test("which keys the app keeps", async () => {
	const { appKey, clipKey } = await import("../public/terminal.js");
	const k = (key, o = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
	assert.ok(appKey(k("k", { metaKey: true }), true));
	assert.ok(appKey(k("`", { ctrlKey: true }), true));
	assert.ok(!appKey(k("n", { ctrlKey: true }), false));
	assert.ok(!appKey(k("Escape"), true));
	assert.equal(clipKey(k("c", { ctrlKey: true }), false, false), null); // stops the program
	assert.equal(clipKey(k("c", { ctrlKey: true }), true, false), "copy");
	assert.equal(clipKey(k("v", { ctrlKey: true }), false, false), "paste");
	assert.equal(clipKey(k("c", { ctrlKey: true }), true, true), null); // Mac: Cmd+C copies
});
