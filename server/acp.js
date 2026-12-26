// AcpConnection: JSON-RPC 2.0 over a child process's stdio, newline-delimited (Agent Client Protocol).
// Both sides send requests: we call the agent (initialize, session/*), and the agent calls us
// (session/request_permission, elicitation/create, ...).
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { StringDecoder } from "node:string_decoder";

export class RpcError extends Error {
	constructor(code, message, data) {
		super(message);
		this.code = code;
		this.data = data;
	}
}

export class AcpConnection extends EventEmitter {
	/** @param {{command: string, args: string[], shell: boolean, cwd?: string, env?: object}} launch */
	constructor(launch) {
		super();
		this.launch = launch;
		this.proc = null;
		this.nextId = 1;
		this.pending = new Map();
		this.exited = false;
		this.stderrTail = [];
	}

	start() {
		const { command, args, shell, cwd, env } = this.launch;
		const cmd = shell ? quoteForCmd(command) : command;
		const argv = shell ? args.map(quoteForCmd) : args;
		this.proc = spawn(cmd, argv, {
			cwd: cwd || process.cwd(),
			env: { ...process.env, ...(env || {}) },
			shell,
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		attachJsonlReader(this.proc.stdout, (line) => this.#onLine(line));
		const dec = new StringDecoder("utf8");
		this.proc.stderr.on("data", (chunk) => {
			for (const l of dec.write(chunk).split(/\r?\n/)) {
				if (!l.trim()) continue;
				this.stderrTail.push(l);
				if (this.stderrTail.length > 300) this.stderrTail.shift();
				this.emit("stderr", l);
			}
		});
		this.proc.on("error", (e) => {
			this.stderrTail.push(String(e?.message || e));
			this.#onExit(null, String(e?.message || e));
		});
		this.proc.on("exit", (code, signal) => this.#onExit(code, signal));
		this.proc.stdin.on("error", () => {});
	}

	#onExit(code, signal) {
		if (this.exited) return;
		this.exited = true;
		for (const p of this.pending.values()) p.reject(new RpcError(-32099, "agent process exited"));
		this.pending.clear();
		this.emit("exit", { code, signal, stderr: this.stderrTail.slice(-40) });
	}

	#onLine(line) {
		if (!line.trim()) return;
		let msg;
		try {
			msg = JSON.parse(line);
		} catch {
			this.emit("stderr", `[non-JSON stdout] ${line}`);
			return;
		}
		const hasId = msg.id !== undefined && msg.id !== null;
		if (hasId && msg.method === undefined) {
			// response to one of our requests
			const p = this.pending.get(msg.id);
			if (!p) return;
			this.pending.delete(msg.id);
			if (msg.error) p.reject(new RpcError(msg.error.code, msg.error.message, msg.error.data));
			else p.resolve(msg.result);
			return;
		}
		if (hasId) this.emit("request", msg.id, msg.method, msg.params || {});
		else if (msg.method) this.emit("notification", msg.method, msg.params || {});
	}

	request(method, params) {
		if (this.exited || !this.proc) return Promise.reject(new RpcError(-32099, "agent process is not running"));
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			this.#write({ jsonrpc: "2.0", id, method, params });
		});
	}

	notify(method, params) {
		if (!this.exited) this.#write({ jsonrpc: "2.0", method, params });
	}

	respond(id, result) {
		if (!this.exited) this.#write({ jsonrpc: "2.0", id, result });
	}

	respondError(id, code, message) {
		if (!this.exited) this.#write({ jsonrpc: "2.0", id, error: { code, message } });
	}

	#write(obj) {
		this.proc.stdin.write(`${JSON.stringify(obj)}\n`);
	}

	stop() {
		if (!this.proc || this.exited) return;
		try {
			this.proc.stdin.end();
		} catch {}
		const p = this.proc;
		setTimeout(() => {
			if (this.exited) return;
			try {
				if (process.platform === "win32") spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], { windowsHide: true });
				else p.kill("SIGTERM");
			} catch {}
		}, 1500);
	}
}

/** Split on "\n" only (Node's readline also splits on U+2028/2029, which are legal inside JSON strings). */
export function attachJsonlReader(stream, onLine) {
	const dec = new StringDecoder("utf8");
	let buf = "";
	stream.on("data", (chunk) => {
		buf += dec.write(chunk);
		let i;
		while ((i = buf.indexOf("\n")) !== -1) {
			let line = buf.slice(0, i);
			buf = buf.slice(i + 1);
			if (line.endsWith("\r")) line = line.slice(0, -1);
			onLine(line);
		}
	});
	stream.on("end", () => {
		buf += dec.end();
		if (buf) onLine(buf.endsWith("\r") ? buf.slice(0, -1) : buf);
	});
}

function quoteForCmd(s) {
	if (/^[\w\-.:\\/=@]+$/.test(s)) return s;
	return `"${String(s).replace(/"/g, '""')}"`;
}
