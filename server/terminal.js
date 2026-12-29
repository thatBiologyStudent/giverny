// Real terminals for the side panel: your own shell in a pseudo-terminal (node-pty, server/vendor/node-pty),
// so colors, prompts, passwords, editors and other full-screen programs work. The agent has no access to them.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VENDOR = path.join(path.dirname(fileURLToPath(import.meta.url)), "vendor", "node-pty");
const KEEP = 400_000; // characters kept per terminal, to show it again after a reload
const AHEAD = 500_000; // characters sent that no window has drawn yet, before the program has to wait
const MAX_TERMINALS = 30;
const SHELLS = /^(ba|z|da|k|tc|c|fi)?sh$/; // macOS runs /bin/sh as bash, so the names can differ

let pty = null;
function loadPty() {
	if (pty) return pty;
	try {
		// The npm package loses this flag, and a copied folder can too. Without it no shell starts.
		const helper = path.join(VENDOR, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper");
		if (fs.existsSync(helper) && !(fs.statSync(helper).mode & 0o100)) fs.chmodSync(helper, 0o755);
		return (pty = createRequire(import.meta.url)("./vendor/node-pty"));
	} catch (e) {
		throw new Error(`The terminal is not available on this system (${process.platform} ${process.arch}). Commands with ! in a chat still work. ${String(e.message).slice(0, 200)}`);
	}
}

export function shellCommand(env = process.env, platform = process.platform) {
	if (platform === "win32") return { file: "powershell.exe", args: ["-NoLogo"] };
	const file = env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/sh");
	return { file, args: ["-l"] };
}
// What the shell inherits: your environment without Giverny's own settings and keys.
export function shellEnv(env = process.env, secrets = []) {
	const out = {};
	for (const [k, v] of Object.entries(env)) if (v !== undefined && !/^(GIVERNY_|ELECTRON_)/.test(k) && !secrets.includes(k)) out[k] = v;
	// Apps started from the Dock have no language set; umlauts would come out broken.
	if (!out.LC_ALL && !out.LC_CTYPE && !out.LANG && process.platform !== "win32") out.LANG = "en_US.UTF-8";
	return Object.assign(out, { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "Giverny" });
}
const size = (n, or, max) => Math.max(2, Math.min(max, Math.round(Number(n)) || or));

export class Terminals {
	#all = new Map();
	#seq = 1;
	constructor(send, { secrets = () => [], shell = shellCommand } = {}) {
		Object.assign(this, { send, secrets, shell });
	}
	#get(id) {
		const t = this.#all.get(id);
		if (!t) throw Object.assign(new Error("This terminal has ended."), { http: 404 });
		return t;
	}
	open({ cwd, cols, rows }) {
		if (!cwd || !path.isAbsolute(cwd) || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error("No such folder");
		if (this.#all.size >= MAX_TERMINALS) throw new Error(`${MAX_TERMINALS} terminals are open. Close one first.`);
		const { file, args } = this.shell();
		const p = loadPty().spawn(file, args, { name: "xterm-256color", cwd, cols: size(cols, 80, 500), rows: size(rows, 24, 300), env: shellEnv(process.env, this.secrets()) });
		const t = { id: `p${process.pid}-${this.#seq++}`, cwd, shell: path.basename(file).replace(/\.exe$/i, ""), pty: p, kept: "", sent: 0, drawn: 0, wait: "", timer: null, paused: null };
		this.#all.set(t.id, t);
		p.onData((d) => {
			t.wait += d;
			t.timer ||= setTimeout(() => this.#flush(t), 8);
		});
		p.onExit(({ exitCode, signal }) => {
			this.#flush(t);
			clearTimeout(t.paused);
			this.#all.delete(t.id);
			this.send({ id: t.id, type: "exit", code: exitCode, signal: signal || 0 });
		});
		return this.#info(t);
	}
	#flush(t) {
		clearTimeout(t.timer);
		t.timer = null;
		const text = t.wait;
		if (!text) return;
		t.wait = "";
		t.sent += text.length;
		t.kept += text;
		if (t.kept.length > KEEP * 1.5) {
			const cut = t.kept.length - KEEP;
			t.kept = t.kept.slice(t.kept.indexOf("\n", cut) + 1 || cut); // from a line start, not inside a color code
		}
		this.send({ id: t.id, type: "data", text, at: t.sent });
		// A flood of output waits for the window, so Ctrl+C still gets through. With no window it trickles on.
		if (t.sent - t.drawn > AHEAD && !t.paused) {
			t.pty.pause();
			t.paused = setTimeout(() => this.#resume(t, t.sent), 2000);
		}
	}
	#resume(t, drawn) {
		t.drawn = Math.max(t.drawn, drawn);
		if (!t.paused || t.sent - t.drawn > AHEAD / 2) return;
		clearTimeout(t.paused);
		t.paused = null;
		t.pty.resume();
	}
	#info(t) {
		let program = "";
		try {
			program = path.basename(t.pty.process || "").replace(/^-/, "");
		} catch {}
		// Windows doesn't say what runs in the shell.
		return { id: t.id, cwd: t.cwd, shell: t.shell, busy: process.platform !== "win32" && !!program && program !== t.shell && !SHELLS.test(program) ? program : "" };
	}
	list() {
		return [...this.#all.values()].map((t) => this.#info(t));
	}
	// All that is on record, and up to where: later events carry on from "at".
	read(id) {
		const t = this.#get(id);
		this.#flush(t);
		return { ...this.#info(t), text: t.kept, at: t.sent };
	}
	write(id, text) {
		this.#get(id).pty.write(String(text));
	}
	resize(id, cols, rows) {
		this.#get(id).pty.resize(size(cols, 80, 500), size(rows, 24, 300));
	}
	drawn(id, at) {
		const t = this.#get(id);
		this.#resume(t, Math.min(Number(at) || 0, t.sent));
	}
	close(id) {
		const t = this.#all.get(id);
		if (!t) return false;
		if (t.paused) t.pty.resume(); // it must be able to end
		t.pty.kill();
		return true;
	}
	closeAll() {
		for (const id of this.#all.keys()) {
			try {
				this.close(id);
			} catch {}
		}
	}
}
