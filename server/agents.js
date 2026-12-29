// AgentHost: one ACP agent process (e.g. vibe-acp) hosting many sessions.
// Keeps per-session state and an event log so browser reloads can rebuild the transcript.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AcpConnection, RpcError } from "./acp.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === "win32";
const CLIENT_INFO = { name: "giverny", title: "Giverny", version: "0.2.0" };
const LOG_CAP = 20000;

// ---------- launcher resolution ----------
function findExecutable(name, extraDirs = []) {
	if (path.isAbsolute(name)) return fs.existsSync(name) ? name : null;
	const exts = isWin ? [".exe", ".cmd", ".bat", ""] : [""];
	const dirs = [...extraDirs, ...(process.env.PATH || "").split(path.delimiter)];
	for (const dir of dirs) {
		if (!dir) continue;
		for (const ext of exts) {
			const full = path.join(dir, name + ext);
			try {
				if (fs.statSync(full).isFile()) return full;
			} catch {}
		}
	}
	return null;
}

export const BUILTIN_AGENTS = {
	// Vibe would tell the model to add "Co-Authored-By: Mistral Vibe" to every commit (GitHub then lists it as a contributor).
	vibe: { name: "Mistral Vibe", command: "vibe-acp", args: [], env: { VIBE_INCLUDE_COMMIT_SIGNATURE: "false" } },
	mock: { name: "Mock agent (offline demo)", command: process.execPath, args: [path.join(here, "mock-acp.js")] },
};

export function resolveLaunch(spec) {
	const extra = [path.join(os.homedir(), ".local", "bin"), path.join(os.homedir(), ".cargo", "bin")];
	const cmd = findExecutable(spec.command, extra);
	if (!cmd) return null;
	return { command: cmd, args: spec.args || [], shell: isWin && /\.(cmd|bat)$/i.test(cmd), env: spec.env || {} };
}

// ---------- host ----------
export class AgentHost {
	/**
	 * @param {string} id
	 * @param {{name: string, command: string, args?: string[], env?: object}} spec
	 * @param {(msg: object) => void} broadcast
	 */
	constructor(id, spec, broadcast) {
		this.id = id;
		this.spec = spec;
		this.broadcast = broadcast;
		this.conn = null;
		this.status = "stopped"; // stopped | starting | ready | exited | missing
		this.init = null; // initialize result
		this.error = null;
		this.sessions = new Map(); // sessionId -> session state
		this.startPromise = null;
		this.stderr = [];
	}

	info() {
		return {
			id: this.id,
			name: this.spec.name,
			status: this.status,
			error: this.error,
			agentInfo: this.init?.agentInfo || null,
			capabilities: this.init?.agentCapabilities || null,
			authMethods: this.init?.authMethods || [],
			launch: resolveLaunch(this.spec)?.command || null,
		};
	}

	#emitAgent() {
		this.broadcast({ kind: "agent", data: this.info() });
	}

	ensureStarted() {
		if (this.status === "ready") return Promise.resolve();
		if (this.startPromise) return this.startPromise;
		this.startPromise = this.#start().finally(() => {
			this.startPromise = null;
		});
		return this.startPromise;
	}

	async #start() {
		const launch = resolveLaunch(this.spec);
		if (!launch) {
			this.status = "missing";
			this.error = `Could not find "${this.spec.command}". Install the agent or set its path in config.json.`;
			this.#emitAgent();
			throw new Error(this.error);
		}
		this.status = "starting";
		this.error = null;
		this.#emitAgent();
		const conn = new AcpConnection(launch);
		this.conn = conn;
		conn.on("notification", (method, params) => conn === this.conn && this.#onNotification(method, params));
		conn.on("request", (id, method, params) => conn === this.conn && this.#onRequest(id, method, params));
		conn.on("stderr", (line) => {
			if (conn !== this.conn) return;
			this.stderr.push(line);
			if (this.stderr.length > 500) this.stderr.shift();
			this.broadcast({ kind: "stderr", agent: this.id, data: line });
		});
		conn.on("exit", (info) => {
			if (conn !== this.conn) return;
			this.status = "exited";
			this.error = `Agent process exited (code ${info.code ?? info.signal}).`;
			for (const s of this.sessions.values()) {
				s.busy = false;
				s.pending.clear();
				this.#sessionChanged(s);
			}
			this.broadcast({ kind: "agent_exit", agent: this.id, data: info });
			this.#emitAgent();
		});
		conn.start();
		try {
			this.init = await conn.request("initialize", {
				protocolVersion: 1,
				clientCapabilities: {
					fs: { readTextFile: false, writeTextFile: false },
					terminal: false,
					elicitation: { form: {} },
					// Vibe opt-in: report connectors that need a one-click connect as such.
					_meta: { "connectors-connect": true },
				},
				clientInfo: CLIENT_INFO,
			});
		} catch (e) {
			this.status = "exited";
			this.error = `initialize failed: ${e.message}`;
			this.#emitAgent();
			conn.stop();
			throw e;
		}
		this.status = "ready";
		this.#emitAgent();
	}

	// between: work to do while the agent is fully stopped (e.g. updating it); it runs after the process has exited.
	async restart(between) {
		const open = [...this.sessions.values()].map((s) => ({ sessionId: s.sessionId, cwd: s.cwd }));
		const old = this.conn;
		this.conn = null;
		if (between && old && !old.exited) {
			const gone = new Promise((r) => {
				old.once("exit", r);
				setTimeout(r, 10000);
			});
			old.stop();
			await gone;
			await new Promise((r) => setTimeout(r, 1000));
		} else old?.stop();
		this.status = "stopped";
		this.init = null;
		let failed = null;
		if (between) {
			this.#emitAgent();
			try {
				await between();
			} catch (e) {
				failed = e;
			}
		}
		await this.ensureStarted();
		// Reopen sessions that were open before.
		for (const o of open) {
			const s = this.sessions.get(o.sessionId);
			if (s) s.log = [];
			try {
				await this.loadSession(o.sessionId, o.cwd);
			} catch (e) {
				this.#log(s, { kind: "note", level: "error", text: `Could not reopen session: ${e.message}` });
			}
		}
		if (failed) throw failed;
	}

	// ---------- sessions ----------
	#newState(sessionId, cwd, extra = {}) {
		const s = {
			sessionId,
			agent: this.id,
			cwd,
			title: extra.title || null,
			busy: false,
			configOptions: [],
			modes: null,
			commands: [],
			usage: null,
			plan: null,
			pending: new Map(), // rpcId -> {rpcId, method, params}
			log: [],
			createdAt: Date.now(),
			loading: false,
		};
		this.sessions.set(sessionId, s);
		return s;
	}

	// index.js installs this to add derived fields (prices, Work/Code space) to every session snapshot.
	static decorate = (info) => info;
	// index.js installs this to hand the agent the app's own tools (the side-panel browser) as MCP servers.
	static mcpServersFor = (_host, _cwd) => [];
	// Settings hooks: auto-answer permissions ("allow" | "deny" | "plan" = refused in plan mode | null), run after a new session starts,
	// and react to a request that needs the user.
	static autoPermission = (_s, _params) => null;
	static onAttention = (_s, _p) => {};
	static onTurnEnd = (_host, _s, _ev) => {};
	static savedDirs = (_sessionId) => [];

	sessionInfo(s) {
		return AgentHost.decorate({
			sessionId: s.sessionId,
			agent: s.agent,
			cwd: s.cwd,
			dirs: s.dirs || [],
			title: s.title,
			busy: s.busy,
			loading: s.loading,
			configOptions: s.configOptions,
			modes: s.modes,
			commands: s.commands,
			usage: s.usage,
			plan: s.plan,
			pending: [...s.pending.values()],
		});
	}

	#sessionChanged(s) {
		this.broadcast({ kind: "session", data: this.sessionInfo(s) });
	}

	#applySetupResult(s, r) {
		if (!r) return;
		if (r.configOptions) s.configOptions = r.configOptions;
		if (r.modes) s.modes = r.modes;
	}

	// Extra workspace folders (Vibe: like --add-dir). Vibe accepts them without announcing it; other agents must announce it.
	#dirParams(dirs) {
		if (!dirs?.length) return {};
		const ok = this.init?.agentCapabilities?.sessionCapabilities?.additionalDirectories || /mistral-vibe/i.test(this.init?.agentInfo?.name || "") || /vibe/i.test(this.spec.command);
		if (!ok) throw new Error("This agent cannot work in several folders.");
		return { additionalDirectories: dirs };
	}

	async newSession(cwd, dirs = []) {
		await this.ensureStarted();
		// Vibe saves a model pick as everyone's default, so a new session must not start while a hidden
		// ask has its own model set (it puts the old one back when it ends).
		await this.hiddenRun?.catch(() => {});
		const r = await this.#openChat(this.conn, "session/new", { cwd, ...this.#dirParams(dirs), mcpServers: AgentHost.mcpServersFor(this, cwd) });
		const s = this.#newState(r.sessionId, cwd);
		s.dirs = [...dirs];
		this.#applySetupResult(s, r);
		this.#sessionChanged(s);
		return s;
	}

	// One chat at a time. Vibe mixes chats up that open at the same moment: tools of one then work in the
	// folder of the other. A chat that hangs holds up the rest for half a minute at most.
	#opening = Promise.resolve();
	#openChat(conn, method, params) {
		const before = this.#opening;
		let late;
		const run = Promise.race([before, new Promise((r) => (late = setTimeout(r, 30000)))]).then(() => {
			clearTimeout(late);
			return conn.request(method, params);
		});
		this.#opening = run.catch(() => {});
		return run;
	}

	async loadSession(sessionId, cwd, title, force = false, dirs = null) {
		await this.ensureStarted();
		if (!this.init?.agentCapabilities?.loadSession) throw new Error("This agent cannot reopen saved sessions.");
		let s = this.sessions.get(sessionId);
		if (s && s.log.length && this.status === "ready" && !s.loading && !force) return s; // already open
		if (!s) s = this.#newState(sessionId, cwd, { title });
		s.dirs = dirs || (s.dirs?.length ? s.dirs : AgentHost.savedDirs(sessionId));
		s.log = [];
		s.loading = true;
		this.#sessionChanged(s);
		this.broadcast({ kind: "reset", sessionId });
		try {
			// The agent replays the history as session/update notifications before answering.
			const r = await this.#openChat(this.conn, "session/load", { sessionId, cwd, ...this.#dirParams(s.dirs), mcpServers: AgentHost.mcpServersFor(this, cwd) });
			this.#applySetupResult(s, r);
		} catch (e) {
			this.sessions.delete(sessionId);
			this.broadcast({ kind: "closed", sessionId });
			throw e;
		} finally {
			s.loading = false;
		}
		this.#sessionChanged(s);
		return s;
	}

	/** A second chat that knows this one up to a message (not including it), or all of it. The first stays as it is. */
	async fork(sessionId, messageId, title) {
		const s = this.#get(sessionId);
		if (s.busy) throw new Error("Stop the agent first, or wait until it is done.");
		if (!this.init?.agentCapabilities?.sessionCapabilities?.fork) throw new Error("This agent cannot branch chats.");
		await this.hiddenRun?.catch(() => {});
		let child;
		// Vibe branches after a message and its answer, so to leave a message out, take the one before it.
		const all = messageId ? await this.#replay(s) : [];
		const at = all.findIndex((m) => m.id === messageId);
		if (messageId && at < 0) throw new Error("The agent no longer has this message, so you cannot branch there.");
		if (at === 0) {
			child = await this.newSession(s.cwd, s.dirs || []); // nothing comes before the first one
			child.title = title;
		} else {
			// Vibe reads the message from _meta only, and copies the whole chat when it finds none.
			const r = await this.#openChat(this.conn, "session/fork", { sessionId, cwd: s.cwd, ...this.#dirParams(s.dirs), mcpServers: AgentHost.mcpServersFor(this, s.cwd), ...(at > 0 ? { _meta: { messageId: all[at - 1].id } } : {}) });
			child = await this.loadSession(r.sessionId, s.cwd, title, true, [...(s.dirs || [])]); // the fork itself does not send the history
			if (at > 0 && (await this.#replay(child)).length > at) {
				await this.deleteSession(child.sessionId).catch(() => {});
				throw new Error("This version of the agent cannot branch at a message, only the whole chat.");
			}
		}
		// Same model, thinking and permissions as the chat it comes from. The model first: the levels depend on it.
		for (const id of ["agent", "model", "thinking", "mode"]) {
			const of = (x) => x.configOptions.find((o) => o.id === id);
			const want = of(s)?.currentValue;
			if (want && of(child) && of(child).currentValue !== want) await this.setConfig(child.sessionId, id, want).catch((e) => console.warn(`Branch, ${id}: ${e.message}`));
		}
		return child;
	}

	// Changes a session's extra folders: Vibe fixes them when a session opens, so close it and open it again.
	async setDirs(sessionId, dirs) {
		const s = this.#get(sessionId);
		if (s.busy) throw new Error("Stop the agent first, or wait until it is done.");
		this.#dirParams(dirs);
		if (this.init?.agentCapabilities?.sessionCapabilities?.close) await this.conn.request("session/close", { sessionId }).catch(() => {});
		const r = await this.loadSession(sessionId, s.cwd, s.title, true, [...dirs]);
		r.dirsNote = `[Giverny] The workspace folders of this session changed. Now: ${[s.cwd, ...dirs].join(", ")} (main folder first).${dirs.length ? "" : " There are no extra folders any more."} Work only in these.`;
		return r;
	}

	// Runs slash commands ("/reload", "/mcp login x") in a session of their own that the UI never shows,
	// passing the agent's message text to onText as it arrives. The session is deleted afterwards.
	async runHidden(cwd, commands, onText = () => {}) {
		await this.ensureStarted();
		const conn = this.conn;
		const r = await this.#openChat(conn, "session/new", { cwd, mcpServers: [] });
		const sid = r.sessionId;
		const listen = (method, params) => {
			const u = params?.update;
			if (method === "session/update" && params.sessionId === sid && u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") onText(u.content.text);
		};
		conn.on("notification", listen);
		try {
			for (const text of commands) {
				onText("\n");
				await conn.request("session/prompt", { sessionId: sid, prompt: [{ type: "text", text }] });
			}
		} finally {
			conn.off("notification", listen);
			if (this.init?.agentCapabilities?.sessionCapabilities?.delete) conn.request("session/delete", { sessionId: sid }).catch(() => {});
			else if (this.init?.agentCapabilities?.sessionCapabilities?.close) conn.request("session/close", { sessionId: sid }).catch(() => {});
		}
	}

	// Opens a throwaway session so the agent fetches its current model catalog (Vibe refreshes its
	// cached catalog when a session starts), then closes it again. Returns the session's config options.
	// Own chain, separate from the hidden asks: a catalog refresh can take seconds (network), and a new
	// session — the user's first message — must not wait for it. It still waits for any hidden ask, so
	// it never opens a session while one has its own model set.
	refreshCatalog(cwd) {
		const run = Promise.all([(this.hiddenRun || Promise.resolve()).catch(() => {}), (this.catalogRun || Promise.resolve()).catch(() => {})]).then(() => this.#refreshCatalog(cwd));
		this.catalogRun = run;
		return run;
	}
	async #refreshCatalog(cwd) {
		await this.ensureStarted();
		const conn = this.conn;
		const r = await this.#openChat(conn, "session/new", { cwd, mcpServers: [] });
		const sid = r.sessionId;
		try {
			return r.configOptions || [];
		} finally {
			if (this.init?.agentCapabilities?.sessionCapabilities?.delete) conn.request("session/delete", { sessionId: sid }).catch(() => {});
			else if (this.init?.agentCapabilities?.sessionCapabilities?.close) conn.request("session/close", { sessionId: sid }).catch(() => {});
		}
	}

	// One prompt (text and images) in a throwaway session, optionally on another model; returns the reply
	// text and the model that answered. Used by computer use to locate click targets.
	// One at a time: each run changes Vibe's saved default model and puts it back afterwards.
	askHidden(cwd, prompt, opts = {}) {
		const run = (this.hiddenRun || Promise.resolve()).catch(() => {}).then(() => this.#askHidden(cwd, prompt, opts));
		this.hiddenRun = run;
		return run;
	}
	async #askHidden(cwd, prompt, { model = "", thinking = "" } = {}) {
		await this.ensureStarted();
		const conn = this.conn;
		const r = await this.#openChat(conn, "session/new", { cwd, mcpServers: [] });
		const sid = r.sessionId;
		let text = "";
		const listen = (method, params) => {
			const u = params?.update;
			if (method === "session/update" && params.sessionId === sid && u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") text += u.content.text;
		};
		conn.on("notification", listen);
		// Vibe writes a model or thinking change to its config for every session, not just this one:
		// remember what was set and put it back when done.
		let opts = r.configOptions || [];
		const was = (id) => opts.find((x) => x.id === id || x.category === id);
		const before = Object.fromEntries(["model", "thinking"].map((id) => [id, was(id) && { configId: was(id).id, value: was(id).currentValue }]));
		const changed = new Set();
		try {
			const values = (o) => (o?.options || []).flatMap((x) => x.options || [x]).map((x) => x.value);
			const set = async (id, value) => {
				const o = opts.find((x) => x.id === id || x.category === id);
				if (!value || !o || !values(o).includes(value) || o.currentValue === value) return o?.currentValue;
				changed.add(id);
				const res = await conn.request("session/set_config_option", { sessionId: sid, configId: o.id, value });
				if (res?.configOptions) opts = res.configOptions;
				return value;
			};
			const used = await set("model", model);
			await set("thinking", thinking);
			await conn.request("session/prompt", { sessionId: sid, prompt });
			return { text, model: used || "" };
		} finally {
			conn.off("notification", listen);
			// The model first: the thinking levels on offer depend on it.
			for (const id of ["model", "thinking"]) {
				const b = before[id];
				if (b?.value && changed.size) await conn.request("session/set_config_option", { sessionId: sid, configId: b.configId, value: b.value }).catch((e) => console.warn(`Restoring the ${id}: ${e.message}`));
			}
			if (this.init?.agentCapabilities?.sessionCapabilities?.delete) conn.request("session/delete", { sessionId: sid }).catch(() => {});
			else if (this.init?.agentCapabilities?.sessionCapabilities?.close) conn.request("session/close", { sessionId: sid }).catch(() => {});
		}
	}

	async listSessions(cwd) {
		await this.ensureStarted();
		if (!this.init?.agentCapabilities?.sessionCapabilities?.list) return [];
		const r = await this.conn.request("session/list", cwd ? { cwd } : {});
		return r?.sessions || [];
	}

	async closeSession(sessionId) {
		const s = this.sessions.get(sessionId);
		if (!s) return;
		this.#cancelPending(s);
		this.sessions.delete(sessionId);
		if (this.status === "ready" && this.init?.agentCapabilities?.sessionCapabilities?.close) {
			try {
				await this.conn.request("session/close", { sessionId });
			} catch {}
		}
		this.broadcast({ kind: "closed", sessionId });
	}

	async deleteSession(sessionId) {
		await this.ensureStarted();
		if (!this.init?.agentCapabilities?.sessionCapabilities?.delete) throw new Error("This agent cannot delete sessions.");
		if (this.sessions.has(sessionId)) await this.closeSession(sessionId);
		await this.conn.request("session/delete", { sessionId });
	}

	prompt(sessionId, blocks, displayText, extra = {}) {
		const s = this.#get(sessionId);
		if (this.status !== "ready") throw new Error("The agent process is not running. Restart it from the menu.");
		if (s.busy) throw new Error("A turn is already running in this session.");
		s.busy = true;
		if (!extra.nudge) s.nudges = 0; // automatic "continue" prompts since your last message
		if (s.plan?.length && s.plan.every((e) => e.status === "completed")) s.plan = null; // finished task list
		const imgs = blocks.filter((b) => b.type === "image");
		// The images themselves too, so your message shows what was sent.
		this.#log(s, { kind: "user", text: displayText, images: imgs.length, pics: imgs.slice(0, 8).map((b) => ({ mimeType: b.mimeType, data: b.data })), files: extra.files?.length ? extra.files : undefined, auto: extra.nudge ? extra.autoLabel || true : undefined });
		this.#sessionChanged(s);
		// After the folders changed, the agent still remembers the old ones from the conversation: tell it.
		if (s.dirsNote) {
			blocks = [{ type: "text", text: s.dirsNote }, ...blocks];
			s.dirsNote = null;
		}
		const start = () => this.conn.request("session/prompt", { sessionId, prompt: blocks });
		(s.collecting ? s.collecting.then(start, start) : start())
			.then((r) => this.#turnEnded(s, r?.stopReason || "end_turn"))
			.catch((e) => this.#turnEnded(s, "error", e));
	}

	#turnEnded(s, stopReason, err) {
		s.busy = false;
		this.#cancelPending(s);
		const ev = { kind: "turn_end", stopReason };
		if (err) {
			ev.error = err.message;
			ev.code = err.code;
			if (err.code === -32000) ev.authRequired = true;
			if (err.code === -31001) ev.limited = err.data?.reason === "usage_limit" ? "allowance" : "rate";
		}
		this.#log(s, ev);
		this.#sessionChanged(s);
		AgentHost.onTurnEnd(this, s, ev);
	}

	cancel(sessionId) {
		const s = this.#get(sessionId);
		this.conn?.notify("session/cancel", { sessionId });
		this.#cancelPending(s);
		this.#sessionChanged(s);
	}

	#cancelPending(s) {
		if (!s) return;
		for (const p of s.pending.values()) {
			if (p.method === "session/request_permission") this.conn?.respond(p.rpcId, { outcome: { outcome: "cancelled" } });
			else if (p.method === "elicitation/create") this.conn?.respond(p.rpcId, { action: "cancel" });
			this.broadcast({ kind: "pending_resolved", sessionId: s.sessionId, rpcId: p.rpcId, label: "Cancelled" });
			this.#log(s, { kind: "pending_answer", rpcId: p.rpcId, method: p.method, result: p.method === "elicitation/create" ? { action: "cancel" } : { outcome: { outcome: "cancelled" } } });
		}
		s.pending.clear();
	}

	async setConfig(sessionId, configId, value) {
		const s = this.#get(sessionId);
		const r = await this.conn.request("session/set_config_option", { sessionId, configId, value });
		if (r?.configOptions) s.configOptions = r.configOptions;
		this.#sessionChanged(s);
		return r;
	}

	async setMode(sessionId, modeId) {
		const s = this.#get(sessionId);
		await this.conn.request("session/set_mode", { sessionId, modeId });
		if (s.modes) s.modes.currentModeId = modeId;
		this.#sessionChanged(s);
	}

	async authenticate(methodId) {
		await this.ensureStarted();
		return this.conn.request("authenticate", { methodId });
	}

	/** Your messages as the agent keeps them, in order: loading an open chat again replays it. Read here, not shown. */
	#replay(s) {
		s.collecting ||= (async () => {
			const got = (s.replay = new Map()); // id → its texts
			try {
				await this.#openChat(this.conn, "session/load", { sessionId: s.sessionId, cwd: s.cwd, ...this.#dirParams(s.dirs), mcpServers: AgentHost.mcpServersFor(this, s.cwd) });
			} finally {
				s.replay = null;
				s.collecting = null;
			}
			return [...got].map(([id, texts]) => ({ id, texts }));
		})();
		return s.collecting;
	}
	/**
	 * The ids of your messages, by the time they were logged: { [t]: id }. Rewind and branch need them, but Vibe
	 * does not report the id of a message sent in this run.
	 */
	async messageIds(sessionId) {
		const s = this.#get(sessionId);
		if (s.busy) throw new Error("Stop the agent first, or wait until it is done.");
		const mine = s.log.filter((e) => e.kind === "user" && !e.midTurn);
		if (mine.some((e) => !e.messageId && !e.auto) && this.init?.agentCapabilities?.loadSession) matchMessages(mine, await this.#replay(s));
		return Object.fromEntries(mine.filter((e) => e.messageId).map((e) => [e.t, e.messageId]));
	}

	/** Vibe extension: rewind the conversation to before a user message, optionally restoring files. */
	async rewind(sessionId, messageId, restoreFiles = true, preview = false) {
		const s = this.#get(sessionId);
		if (s.busy) throw new Error("Stop the agent first.");
		try {
			if (preview) return await this.conn.request("_rewind/preview", { sessionId, messageId });
			const r = await this.conn.request("_rewind/to", { sessionId, messageId, restoreFiles });
			await this.loadSession(sessionId, s.cwd, s.title, true);
			return r;
		} catch (e) {
			if (e.code === -32601) throw new Error("This agent cannot rewind.");
			throw e;
		}
	}

	/** Add a visible note to a session's transcript. */
	/** A message you sent while the turn ran, now handed to the agent mid-turn. */
	userMidTurn(sessionId, text) {
		const s = this.sessions.get(sessionId);
		if (s) this.#log(s, { kind: "user", text, midTurn: true });
	}

	note(sessionId, text, level = "") {
		const s = this.sessions.get(sessionId);
		if (s) this.#log(s, { kind: "note", text, level });
	}

	/** Re-send a session snapshot (after app-side changes such as a rename). */
	touch(sessionId) {
		const s = this.sessions.get(sessionId);
		if (s) this.#sessionChanged(s);
	}

	/** Vibe extensions account/read + identity/read: plan, monthly allowance used, who is signed in. */
	async account() {
		await this.ensureStarted();
		const s = [...this.sessions.values()].at(-1); // the most recently opened session
		if (!s) return { needsSession: true };
		const ext = async (m) => {
			try {
				return await this.conn.request(`_${m}`, { sessionId: s.sessionId });
			} catch (e) {
				if (e.code === -32601) return null;
				throw e;
			}
		};
		try {
			const [account, identity] = await Promise.all([ext("account/read"), ext("identity/read").catch(() => null)]);
			return { account, identity: identity ? { name: [identity.firstName, identity.lastName].filter(Boolean).join(" ") || null, workspace: identity.workspace?.name || null } : null };
		} catch (e) {
			return { account: null, error: e.message || String(e) }; // answered with 200; the UI shows the reason
		}
	}

	/** Vibe extension: Mistral connectors (hosted tool sources) for a session. */
	async connectors(sessionId, action = "list", extra = {}) {
		this.#get(sessionId);
		if (!["list", "connect", "toggle", "authUrl", "refresh"].includes(action)) throw new Error("unknown connectors action");
		try {
			return await this.conn.request(`_connectors/${action}`, { sessionId, ...extra });
		} catch (e) {
			if (e.code === -32601) return { connectors: [], unsupported: true };
			throw e;
		}
	}

	/** Answer a request the agent sent us (permission or elicitation). */
	respond(sessionId, rpcId, result) {
		const s = this.#get(sessionId);
		const p = s.pending.get(rpcId);
		if (!p) throw new Error("That request is no longer pending.");
		s.pending.delete(rpcId);
		this.conn.respond(rpcId, result);
		this.#log(s, { kind: "pending_answer", rpcId, method: p.method, result });
		this.broadcast({ kind: "pending_resolved", sessionId, rpcId });
		this.#sessionChanged(s);
	}

	#get(sessionId) {
		const s = this.sessions.get(sessionId);
		if (!s) throw new Error("Unknown session");
		return s;
	}

	// ---------- incoming ----------
	#onNotification(method, params) {
		if (method !== "session/update") return; // auth/status_update etc. are informational
		const s = this.sessions.get(params.sessionId);
		if (!s) return;
		const u = params.update || {};
		if (s.replay && /^(user_message_chunk|agent_|tool_call|plan$|session_info)/.test(u.sessionUpdate)) {
			if (u.sessionUpdate === "user_message_chunk" && u.messageId) {
				if (!s.replay.has(u.messageId)) s.replay.set(u.messageId, []);
				if (u.content?.type === "text") s.replay.get(u.messageId).push(u.content.text);
			}
			return;
		}
		switch (u.sessionUpdate) {
			case "session_info_update":
				if (u.title) s.title = u.title;
				this.#sessionChanged(s);
				break;
			case "config_option_update":
				if (u.configOptions) s.configOptions = u.configOptions;
				this.#sessionChanged(s);
				return;
			case "current_mode_update":
				if (s.modes) s.modes.currentModeId = u.currentModeId;
				else s.modes = { currentModeId: u.currentModeId, availableModes: [] };
				this.#sessionChanged(s);
				return;
			case "available_commands_update":
				s.commands = u.availableCommands || [];
				this.#sessionChanged(s);
				return;
			case "usage_update":
				s.usage = { used: u.used, size: u.size, cost: u.cost || null, meta: u._meta || null };
				this.#sessionChanged(s);
				return;
			case "plan":
				s.plan = u.entries || [];
				this.#sessionChanged(s);
				break;
			case "user_message_chunk":
				// Live turns echo nothing we need: we log our own prompt. Replays (session/load) need it.
				// Keep the message id though: rewinding to a message needs it.
				if (s.busy && !s.loading) {
					if (u.messageId) {
						const userEv = [...s.log].reverse().find((e) => e.kind === "user");
						if (userEv && !userEv.messageId) {
							userEv.messageId = u.messageId;
							this.broadcast({ kind: "message_id", sessionId: s.sessionId, data: { messageId: u.messageId } });
						}
					}
					return;
				}
				break;
		}
		this.#log(s, { kind: "update", update: u });
	}

	#onRequest(rpcId, method, params) {
		const sessionId = params.sessionId || params.mode?.sessionId;
		const s = sessionId ? this.sessions.get(sessionId) : null;
		if ((method === "session/request_permission" || method === "elicitation/create") && s) {
			const p = { rpcId, method, params, at: Date.now() };
			// Permission rules from Settings answer matching requests without asking.
			const decision = method === "session/request_permission" ? AgentHost.autoPermission(s, { ...params, toolCall: this.#fullToolCall(s, params.toolCall) }) : null;
			const opts = params.options || [];
			const opt = decision === "allow" ? opts.find((o) => o.kind === "allow_once") || opts.find((o) => o.kind?.startsWith("allow")) : decision === "deny" || decision === "plan" ? opts.find((o) => o.kind === "reject_once") || opts.find((o) => o.kind?.startsWith("reject")) : null;
			if (opt) {
				const result = { outcome: { outcome: "selected", optionId: opt.optionId } };
				this.conn.respond(rpcId, result);
				this.#log(s, { kind: "pending", ...p, auto: decision });
				this.#log(s, { kind: "pending_answer", rpcId, method, result, auto: decision });
				return;
			}
			s.pending.set(rpcId, p);
			this.#log(s, { kind: "pending", ...p });
			this.#sessionChanged(s);
			AgentHost.onAttention(s, p);
			return;
		}
		// We advertise no fs/terminal capabilities, so agents should not call them.
		this.conn.respondError(rpcId, -32601, `Method not supported by this client: ${method}`);
	}

	// Permission requests may carry only the tool call id; merge in what earlier updates said about it.
	#fullToolCall(s, tc = {}) {
		const merged = {};
		if (tc.toolCallId)
			for (const ev of s.log) {
				const u = ev.kind === "update" ? ev.update : null;
				if (u && (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") && u.toolCallId === tc.toolCallId)
					for (const k of ["title", "kind", "rawInput", "locations"]) if (u[k] !== undefined && u[k] !== null) merged[k] = u[k];
			}
		for (const [k, v] of Object.entries(tc)) if (v !== undefined && v !== null) merged[k] = v;
		return merged;
	}

	#log(s, ev) {
		if (!s) return;
		ev.t = Date.now();
		// Coalesce streamed chunks to keep the replay log compact.
		const last = s.log[s.log.length - 1];
		const u = ev.update;
		if (ev.kind === "update" && last?.kind === "update" && (u.sessionUpdate === "agent_message_chunk" || u.sessionUpdate === "agent_thought_chunk" || u.sessionUpdate === "user_message_chunk")) {
			const lu = last.update;
			if (lu.sessionUpdate === u.sessionUpdate && lu.content?.type === "text" && u.content?.type === "text" && (lu.messageId || null) === (u.messageId || null)) {
				lu.content = { ...lu.content, text: lu.content.text + u.content.text };
				this.broadcast({ kind: "event", sessionId: s.sessionId, data: ev });
				return;
			}
		}
		s.log.push(structuredClone(ev));
		if (s.log.length > LOG_CAP) s.log.splice(0, s.log.length - LOG_CAP);
		this.broadcast({ kind: "event", sessionId: s.sessionId, data: ev });
	}

	stop() {
		this.conn?.stop();
	}
}

/** Gives logged messages the id of the replayed message with the same text, from the last one back. */
export function matchMessages(events, replayed) {
	let end = replayed.length;
	for (const e of [...events].reverse()) {
		if (e.messageId) {
			const i = replayed.findIndex((r) => r.id === e.messageId);
			if (i >= 0) end = Math.min(end, i);
			continue;
		}
		const text = String(e.text || "").trim();
		if (!text || e.auto) continue;
		for (let i = end - 1; i >= 0; i--) {
			const all = replayed[i].texts.join("\n").trim(); // guidance may stand before it, attached files after it
			if (!replayed[i].texts.some((t) => t.trim() === text) && !all.endsWith(`\n${text}`) && !all.startsWith(`${text}\n`)) continue;
			e.messageId = replayed[i].id;
			end = i;
			break;
		}
	}
}

export { RpcError };
