#!/usr/bin/env node
// Offline stand-in for an ACP agent, modelled on what vibe-acp actually sends:
// config options (mode/model/thinking), slash commands, thought + message chunks, tool calls whose
// output arrives as appended text deltas, diffs, plans, permission requests with Vibe's option ids,
// elicitation forms, usage updates, session list/load/close/delete. No model is called.
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { attachJsonlReader } from "./acp.js";

const store = path.join(process.env.ACP_MOCK_DIR || path.join(os.homedir(), ".giverny", "mock-sessions"));
fs.mkdirSync(store, { recursive: true });

const MODELS = [
	{ value: "mistral-large-4-0", name: "Mistral Large 4" },
	{ value: "mistral-medium-3.5", name: "Mistral Medium 3.5" },
];
const AGENTS = [
	{ value: "default", name: "Default" },
	{ value: "giverny", name: "Giverny" },
	{ value: "giverny-plan", name: "Giverny (plan)" },
	{ value: "giverny-work", name: "Work chat" },
];
// Like Vibe: the built-in agents plus every profile in VIBE_HOME/agents (the sandboxed mock-vibe folder).
function agentOptions() {
	const list = [...AGENTS];
	const dir = path.join(process.env.VIBE_HOME || path.join(os.homedir(), ".giverny", "mock-vibe"), "agents");
	try {
		for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".toml"))) {
			const value = f.slice(0, -5);
			const name = /^display_name\s*=\s*"([^"]*)"/m.exec(fs.readFileSync(path.join(dir, f), "utf8"))?.[1] || value;
			const i = list.findIndex((o) => o.value === value);
			if (i >= 0) list[i] = { value, name };
			else list.push({ value, name });
		}
	} catch {}
	return list;
}
const MODES = [
	{ id: "default", name: "Default", description: "Ask before edits and commands" },
	{ id: "accept-edits", name: "Accept edits", description: "Edit files without asking" },
	{ id: "auto-approve", name: "Auto approve", description: "Run everything without asking" },
];
const THINKING = ["off", "low", "medium", "high"];
const CONNECTORS = [
	{ name: "le_chat", enabled: true, reachability: "connected", tools: [{ name: "search_conversations", description: "Search your Le Chat conversations", enabled: true }], error: null },
	{ name: "gmail", enabled: false, reachability: "needs_connect", tools: [], error: null },
];

const sessions = new Map(); // id -> {id, cwd, title, history:[updates], mode, model, thinking, cancel, tokens}
const waiters = new Map(); // our outgoing request id -> resolve
let nextOut = 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`);
const reply = (id, result) => out({ id, result });
const fail = (id, code, message) => out({ id, error: { code, message } });
const callClient = (method, params) =>
	new Promise((resolve) => {
		const id = `m${nextOut++}`;
		waiters.set(id, resolve);
		out({ id, method, params });
	});

function persist(s) {
	fs.writeFileSync(path.join(store, `${s.id}.json`), JSON.stringify({ id: s.id, cwd: s.cwd, title: s.title, history: s.history, updatedAt: Date.now() }));
}
function update(s, u, record = true) {
	if (record) s.history.push(u);
	out({ method: "session/update", params: { sessionId: s.id, update: u } });
}
function configOptions(s) {
	return [
		{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: s.mode, options: MODES.map((m) => ({ value: m.id, name: m.name, description: m.description })) },
		{ id: "model", name: "Model", category: "model", type: "select", currentValue: s.model, options: MODELS },
		{ id: "thinking", name: "Thinking", category: "thought_level", type: "select", currentValue: s.thinking, options: THINKING.map((t) => ({ value: t, name: t })) },
		{ id: "agent", name: "Agent", type: "select", currentValue: s.agent || "default", options: agentOptions() },
	];
}
function modes(s) {
	return { currentModeId: s.mode, availableModes: MODES };
}
function newState(id, cwd) {
	const s = { id, cwd, title: null, history: [], mode: "default", model: MODELS[0].value, thinking: "medium", cancel: false, tokens: 4200 };
	sessions.set(id, s);
	return s;
}
function sendCommands(s) {
	update(
		s,
		{
			sessionUpdate: "available_commands_update",
			availableCommands: [
				{ name: "compact", description: "Summarize the conversation to free context" },
				{ name: "review", description: "Review the current git diff" },
				{ name: "init", description: "Create an AGENTS.md for this project", input: null },
				{ name: "frontend-design", description: "Skill: build polished frontend UIs", input: { hint: "what to build" } },
			],
		},
		false,
	);
}
function usage(s) {
	update(s, { sessionUpdate: "usage_update", used: s.tokens, size: 256000, cost: { amount: s.tokens * 0.0000004, currency: "USD" } }, false);
}

async function stream(s, kind, text, messageId) {
	for (const piece of text.match(/\S+\s*|\s+/g) || []) {
		if (s.cancel) return;
		update(s, { sessionUpdate: kind, messageId, content: { type: "text", text: piece } });
		await sleep(kind === "agent_thought_chunk" ? 10 : 18);
	}
}

async function permission(s, toolCallId, opts = {}) {
	if (s.mode === "auto-approve" || (s.mode === "accept-edits" && opts.edit)) return true;
	const options = [
		{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
		{ optionId: "allow_always", name: "Allow for remainder of this session", kind: "allow_always" },
		{ optionId: "allow_always_permanent", name: "Always allow", kind: "allow_always" },
		{ optionId: "reject_once", name: "Deny", kind: "reject_once" },
	];
	const r = await callClient("session/request_permission", { sessionId: s.id, toolCall: { toolCallId }, options });
	return r?.outcome?.outcome === "selected" && r.outcome.optionId.startsWith("allow");
}

function pickFile(cwd) {
	try {
		return fs.readdirSync(cwd, { withFileTypes: true }).find((e) => e.isFile() && /\.(md|js|ts|json|py|txt|toml)$/i.test(e.name))?.name;
	} catch {
		return undefined;
	}
}

const mockSignedIn = new Set(); // "/mcp login" names, for "/mcp status"
async function runTurn(s, text) {
	s.cancel = false;
	const p = text.toLowerCase();
	const file = pickFile(s.cwd);
	const abs = (f) => path.join(s.cwd, f);
	if (!s.title) {
		s.title = text.replace(/^\[Giverny\] The workspace folders[\s\S]*?Work only in these\.\s*/, "").replace(/\s+/g, " ").slice(0, 48);
		update(s, { sessionUpdate: "session_info_update", title: s.title, updatedAt: new Date().toISOString() });
	}
	const mid = randomUUID().slice(0, 8);
	if (text.startsWith("[Giverny] Check-in:")) {
		await stream(s, "agent_message_chunk", "Checked: the subagent finished and reported. Carrying on: all done.", `a${mid}`);
		return "end_turn";
	}
	// "which folders": lists the workspace roots the session was opened with (main folder + extra folders).
	if (/\bwhich folders\b/.test(p)) {
		await stream(s, "agent_message_chunk", [`Main folder: ${s.cwd}`, ...(s.dirs || []).map((d) => `Extra folder: ${d}`)].join("\n"), `a${mid}`);
		persist(s);
		return "end_turn";
	}
	// "long command": one shell step that runs 20 s, to check the standing-by line.
	if (/\blong command\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: "bash: mkdir /d/tools-dev/Tools/Mezzanine && mv /d/tools-dev/old-folder /d/tools-dev/Tools/Mezzanine/new-folder", kind: "execute", status: "in_progress", rawInput: {}, _meta: { tool_name: "bash" } });
		for (let i = 0; i < 40 && !s.cancel; i++) await sleep(500);
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" });
		update(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
		return s.cancel ? "cancelled" : "end_turn";
	}
	// "held build": a background build prints its last line and is done, but a helper it left running keeps its
	// terminal open, so Vibe still lists it as running and never tells the waiting agent. Giverny should check in.
	if (/\bheld build\b/.test(p)) {
		const pid = `process-mock-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
		const dir = path.join(process.env.VIBE_HOME || path.join(os.homedir(), ".giverny", "mock-vibe"), "logs", "session", "unified", s.id, "processes", pid);
		fs.mkdirSync(path.join(dir, "segments"), { recursive: true });
		fs.writeFileSync(path.join(dir, "output-state.json"), JSON.stringify({ finalized: false, process_id: pid }));
		const wid = `call_${randomUUID().slice(0, 8)}`;
		update(s, { sessionUpdate: "tool_call", toolCallId: wid, title: "Waiting for background work", kind: "other", status: "in_progress", rawInput: { timeout_ms: 3600000 }, _meta: { tool_name: "self.wait", effect_kind: "tool" } });
		await sleep(1500);
		fs.writeFileSync(path.join(dir, "segments", "00000000000000000000.bin"), "Finished 2 bundles\r\nBUILD_EXIT=0\r\n");
		while (!s.cancel) await sleep(250);
		update(s, { sessionUpdate: "tool_call_update", toolCallId: wid, status: "failed", _meta: { tool_name: "self.wait" } });
		return "cancelled";
	}
	// "slow work": several steps; after each one the post_tool hooks in VIBE_HOME/hooks.toml run, as in Vibe,
	// and text they hand back (additional_context) reaches the agent mid-turn.
	if (/\bslow work\b/.test(p)) {
		let hooks = [];
		try {
			const toml = fs.readFileSync(path.join(process.env.VIBE_HOME || "", "hooks.toml"), "utf8");
			hooks = [...toml.matchAll(/type = "post_tool"\ncommand = "((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
		} catch {}
		for (let n = 1; n <= 5 && !s.cancel; n++) {
			const id = `call_${randomUUID().slice(0, 8)}`;
			update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `Run \`step ${n}\``, kind: "execute", status: "in_progress", rawInput: { command: `step ${n}` } });
			await sleep(2500);
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" });
			for (const cmd of hooks) {
				// The mock posts the hook payload itself (plain "bash" can be WSL on Windows, which cannot reach the app).
				const url = (cmd.match(/http:\/\/127\.0\.0\.1:\d+\/hook\/\S+/) || [])[0];
				if (!url) continue;
				let ctx = "";
				try {
					const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hook_event_name: "post_tool", session_id: s.id, parent_session_id: null, tool_name: "file_system.bash" }) });
					const t = await r.text();
					ctx = t ? JSON.parse(t).hook_specific_output?.additional_context || "" : "";
				} catch {}
				if (ctx) await stream(s, "agent_message_chunk", `Noted your message (${ctx.split("\n\n").pop()}). Continuing with that in mind.\n\n`, `a${mid}h${n}`);
			}
		}
		await stream(s, "agent_message_chunk", "All five steps are done.", `a${mid}`);
		return s.cancel ? "cancelled" : "end_turn";
	}
	// The nudge Giverny sends after a stalled turn.
	if (text.startsWith("[Giverny] Your turn ended right after")) {
		await stream(s, "agent_message_chunk", "Continuing: done with that step. Everything is finished.", `a${mid}`);
		return "end_turn";
	}
	// "stall": a tool call, then an announced step that never comes (what some models do).
	if (/\bstall\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `List ${s.cwd}`, kind: "search", status: "completed", rawInput: { path: "." } });
		await stream(s, "agent_message_chunk", "Found the file. Opening it now:", `a${mid}`);
		return "end_turn";
	}
	// "subagent": a spawn like Vibe's agents.spawn, with the child's steps written to its session log over time.
	if (/\bsubagent\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		const child = `child-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
		const task = "Read README.md and report what the project does.";
		const meta = { tool_name: "agents.spawn", effect_kind: "subagent", agent: "explore", task };
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: "Starting explore", kind: "think", status: "in_progress", _meta: meta });
		const dir = path.join(process.env.VIBE_HOME || path.join(os.homedir(), ".giverny", "mock-vibe"), "logs", "session", "unified", child, "journal");
		fs.mkdirSync(dir, { recursive: true });
		const file = path.join(dir, "0000000000000001.jsonl");
		const put = (delta) => fs.appendFileSync(file, JSON.stringify({ type: "projection_delta", payload: { delta } }) + "\n");
		const effect = (eid, summary, input, done) => ({ op: done ? "replace_entry" : "append_entry", entry: { id: eid, type: "effect", title: summary, generationStatus: done ? "completed" : "in_progress", detail: { display: { summary }, input }, state: { type: done ? "completed" : "running" } } });
		put([{ op: "set_envelope", state: { latestTurn: { status: "running" } } }]);
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", content: [{ type: "content", content: { type: "text", text: "Started explore" } }], _meta: { ...meta, child_session_id: child } });
		await sleep(1200);
		put([effect("e1", "file_system.read_file", { path: "README.md" }, false)]);
		await sleep(1500);
		put([effect("e1", "file_system.read_file", { path: "README.md" }, true)]);
		put([effect("e2", "grep", { pattern: "export function" }, false)]);
		await sleep(1500);
		put([effect("e2", "grep", { pattern: "export function" }, true)]);
		put([{ op: "append_entry", entry: { id: "m1", type: "message", role: "assistant", content: [{ type: "text", text: "The project is a small demo app; README.md describes how to run it." }] } }, { op: "set_envelope", state: { latestTurn: { status: "completed", completedAt: Date.now() } } }]);
		const wid = `call_${randomUUID().slice(0, 8)}`;
		// "long wait": the agent waits far longer than it needs to, until it is interrupted.
		if (/\blong wait\b/.test(p)) {
			update(s, { sessionUpdate: "tool_call", toolCallId: wid, title: "Waiting for background work", kind: "other", status: "in_progress", rawInput: { timeout_ms: 3600000 }, _meta: { tool_name: "self.wait", effect_kind: "tool" } });
			while (!s.cancel) await sleep(250);
			update(s, { sessionUpdate: "tool_call_update", toolCallId: wid, status: "failed", _meta: { tool_name: "self.wait" } });
			return "cancelled";
		}
		update(s, { sessionUpdate: "tool_call", toolCallId: wid, title: "Waiting for background work", kind: "other", status: "completed", _meta: { tool_name: "self.wait", effect_kind: "tool" } });
		await stream(s, "agent_message_chunk", "The explore subagent reports: it is a small demo app.", `a${mid}`);
		return "end_turn";
	}
	// Vibe's config commands, as vibe-acp answers them.
	if (text.trim() === "/reload") {
		await stream(s, "agent_message_chunk", "Configuration reloaded (includes agent instructions and skills).", `a${mid}`);
		return "end_turn";
	}
	if (text.trim() === "/mcp status") {
		let names = [];
		try {
			const cfg = fs.readFileSync(path.join(process.env.VIBE_HOME || "", "config.toml"), "utf8");
			names = [...cfg.matchAll(/\[\[mcp_servers\]\]\s*\nname = "([^"]+)"/g)].map((m) => m[1]);
		} catch {}
		const lines = names.length ? ["### MCP auth status", "", ...names.sort().map((n) => `- \`${n}\`: \`${mockSignedIn.has(n) ? "connected" : "needs_auth"}\``)] : ["No MCP servers configured."];
		await stream(s, "agent_message_chunk", lines.join("\n"), `a${mid}`);
		return "end_turn";
	}
	const login = /^\/mcp login (\S+)$/.exec(text.trim());
	if (login) {
		mockSignedIn.add(login[1]);
		await stream(s, "agent_message_chunk", `Authenticate MCP server \`${login[1]}\`: https://example.com/oauth/authorize?client_id=mock`, `a${mid}`);
		await new Promise((r) => setTimeout(r, 2500));
		await stream(s, "agent_message_chunk", `\nMCP server \`${login[1]}\` authenticated.`, `b${mid}`);
		return "end_turn";
	}
	// Mock context controls: "/compact" summarises, "fill context" pushes usage near the limit.
	if (text.trim() === "/compact") {
		s.tokens = 4200;
		await stream(s, "agent_message_chunk", "Conversation compacted.", `a${mid}`);
		usage(s);
		return "end_turn";
	}
	if (/fill context/i.test(text)) s.tokens = 235000;
	if (s.thinking !== "off") await stream(s, "agent_thought_chunk", `The user wants: "${text.slice(0, 70)}". Let me check the project and decide which tools to use.`, `t${mid}`);
	if (s.cancel) return "cancelled";

	const wantsPlan = /\b(plan|steps|todo)\b/.test(p);
	const plan = [
		{ content: "Explore the project structure", priority: "high", status: "in_progress" },
		{ content: "Make the requested change", priority: "high", status: "pending" },
		{ content: "Run checks", priority: "medium", status: "pending" },
	];
	if (wantsPlan) update(s, { sessionUpdate: "plan", entries: plan });

	// "tool <server> <name> {json}": one call to a client tool, to try any of them offline.
	const direct = /^tool (\w+) (\w+)\s*(\{[\s\S]*\})?\s*$/.exec(text.trim());
	const server0 = direct && (s.mcp || []).find((m) => m.type === "http" && m.name === direct[1]);
	if (server0) {
		const id = `mcp_${randomUUID().slice(0, 8)}`;
		const args = JSON.parse(direct[3] || "{}");
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `${direct[1]}: ${direct[2]}`, kind: "other", status: "in_progress", rawInput: args });
		const r = await fetch(server0.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: direct[2], arguments: args } }) }).then((x) => x.json());
		const content = r.result?.content || [{ type: "text", text: r.error?.message || "no result" }];
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: r.result?.isError ? "failed" : "completed", content: content.map((c) => ({ type: "content", content: c })) });
		usage(s);
		persist(s);
		return "end_turn";
	}
	// A document named in the message: look at it with the client's view_document tool.
	const docs = (s.mcp || []).find((m) => m.type === "http" && m.name === "documents");
	const docName = (text.match(/[\w./\\-]+\.(?:pdf|docx|xlsx|pptx|csv)(?![\w])/i) || [])[0];
	if (docs && docName) {
		const id = `mcp_${randomUUID().slice(0, 8)}`;
		const args = { path: docName, page: Number((text.match(/page (\d+)|slide (\d+)|sheet (\d+)/i) || []).slice(1).find(Boolean)) || 1 };
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: "documents: view_document", kind: "read", status: "in_progress", rawInput: args });
		const r = await fetch(docs.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "view_document", arguments: args } }) }).then((x) => x.json());
		const content = r.result?.content || [{ type: "text", text: r.error?.message || "no result" }];
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: r.result?.isError ? "failed" : "completed", content: content.map((c) => ({ type: "content", content: c })) });
		await stream(s, "agent_message_chunk", `I looked at ${docName}. ${(content.find((c) => c.type === "text")?.text || "").split(String.fromCharCode(10))[0]}`, `m${mid}d`);
		usage(s);
		persist(s);
		return "end_turn";
	}
	// "browse" / "screenshot": use the client's MCP browser tools, like Vibe does with MCP servers it is given.
	// "use the desktop app \"<window>\"": computer use, like Vibe with the client's computer tools.
	const computer = (s.mcp || []).find((m) => m.type === "http" && m.name === "computer");
	if (computer && /\b(desktop|computer use)\b/.test(p)) {
		const target = (text.match(/"([^"]+)"/) || [])[1] || "CU Test App";
		for (const [name, args] of [["desktop_focus", { window: target }], ["desktop_screenshot", {}]]) {
			const id = `mcp_${randomUUID().slice(0, 8)}`;
			update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `computer: ${name}`, kind: "other", status: "pending", rawInput: args });
			if (!(await permission(s, id))) {
				update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "failed", content: [{ type: "content", content: { type: "text", text: "Denied" } }] });
				break;
			}
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "in_progress" });
			const r = await fetch(computer.url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then((x) => x.json());
			const content = r.result?.content || [{ type: "text", text: r.error?.message || "no result" }];
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: r.result?.isError ? "failed" : "completed", content: content.map((c) => ({ type: "content", content: c })) });
			if (r.result?.isError) break;
		}
		await stream(s, "agent_message_chunk", `I tried to use ${target} on your desktop.`, `m${mid}c`);
		usage(s);
		persist(s);
		return "end_turn";
	}
	const server = (s.mcp || []).find((m) => m.type === "http" && m.name === "browser");
	if (server && /\b(browse|screenshot|check the page)\b/.test(p)) {
		const url = (text.match(/https?:\/\/\S+|localhost:\d+\S*/) || [])[0] || "https://example.com";
		const call = async (name, args) => {
			const r = await fetch(server.url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: "tools/call", params: { name, arguments: args } }) }).then((x) => x.json());
			return r.result?.content || [{ type: "text", text: r.error?.message || "no result" }];
		};
		for (const [name, args] of [["browser_navigate", { url }], ["browser_screenshot", {}]]) {
			const id = `mcp_${randomUUID().slice(0, 8)}`;
			update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `${server.name}: ${name}`, kind: name === "browser_navigate" ? "fetch" : "other", status: "pending", rawInput: args });
			if (!(await permission(s, id))) {
				update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "failed", content: [{ type: "content", content: { type: "text", text: "Denied" } }] });
				break;
			}
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "in_progress" });
			const content = await call(name, args);
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", content: content.map((c) => ({ type: "content", content: c })) });
		}
		await stream(s, "agent_message_chunk", `I opened ${url} in the side-panel browser and took a screenshot. The page loaded fine.`, `m${mid}b`);
		usage(s);
		persist(s);
		return "end_turn";
	}

	await stream(s, "agent_message_chunk", "Let me look around first.\n", `a${mid}`);

	// read-only tool: list files
	const lsId = `call_${randomUUID().slice(0, 8)}`;
	update(s, { sessionUpdate: "tool_call", toolCallId: lsId, title: `List ${s.cwd}`, kind: "search", status: "in_progress", rawInput: { path: "." }, locations: [{ path: s.cwd }] });
	await sleep(250);
	let listing = "";
	try {
		listing = fs.readdirSync(s.cwd, { withFileTypes: true }).slice(0, 40).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join("\n");
	} catch (e) {
		listing = String(e.message);
	}
	update(s, { sessionUpdate: "tool_call_update", toolCallId: lsId, status: "completed", content: [{ type: "content", content: { type: "text", text: listing } }] });
	if (wantsPlan) update(s, { sessionUpdate: "plan", entries: plan.map((e, i) => ({ ...e, status: i === 0 ? "completed" : i === 1 ? "in_progress" : "pending" })) });

	if (file && /\b(read|explain|show|open)\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `Read ${file}`, kind: "read", status: "in_progress", locations: [{ path: abs(file), line: 1 }], rawInput: { path: file } });
		await sleep(200);
		const body = fs.readFileSync(abs(file), "utf8").split("\n").slice(0, 40).join("\n");
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", content: [{ type: "content", content: { type: "text", text: body } }] });
	}

	if (/\b(run|test|git|status|command)\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		const command = "git status --short";
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `Run \`${command}\``, kind: "execute", status: "pending", rawInput: { command } });
		if (!(await permission(s, id))) {
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "failed", content: [{ type: "content", content: { type: "text", text: "User rejected the tool call" } }] });
		} else {
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "in_progress" });
			let output;
			try {
				output = execSync(command, { cwd: s.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000 }) || "(clean working tree)\n";
			} catch (e) {
				output = String(e.stderr || e.message);
			}
			// Vibe streams shell output as appended deltas in tool_call_update.
			for (const chunk of output.match(/[^\n]*\n?/g).filter(Boolean)) {
				update(s, { sessionUpdate: "tool_call_update", toolCallId: id, content: [{ type: "content", content: { type: "text", text: chunk } }] });
				await sleep(60);
			}
			update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" });
		}
	}

	if (/\b(edit|fix|change|refactor)\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		const target = abs(file || "README.md");
		const diff = { type: "diff", path: target, oldText: "const answer = 41;\nconsole.log(answer);\n", newText: "const answer = 42;\nconsole.log(`answer: ${answer}`);\n" };
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `Edit ${path.basename(target)}`, kind: "edit", status: "pending", content: [diff], locations: [{ path: target, line: 3 }] });
		const ok = await permission(s, id, { edit: true });
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: ok ? "completed" : "failed", content: ok ? [diff, { type: "content", content: { type: "text", text: "(mock: file not actually changed)" } }] : [{ type: "content", content: { type: "text", text: "User rejected the tool call" } }] });
	}

	if (/\b(write|create)\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		const target = abs("notes/todo.md");
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: "Write notes/todo.md", kind: "edit", status: "pending", content: [{ type: "diff", path: target, oldText: null, newText: "# TODO\n\n- [ ] try the GUI\n- [ ] ship it\n" }], locations: [{ path: target }] });
		const ok = await permission(s, id, { edit: true });
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: ok ? "completed" : "failed" });
	}

	let choice = null;
	if (/\b(ask|question|choose|which)\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: "Ask user", kind: "other", status: "in_progress" });
		const r = await callClient("elicitation/create", {
			message: "User input required",
			mode: {
				type: "form",
				sessionId: s.id,
				toolCallId: id,
				requestedSchema: {
					type: "object",
					description: "You can also type your own answer.",
					required: ["q0", "q1"],
					properties: {
						q0: { type: "string", title: "Framework", description: "Which framework should the new page use?", oneOf: [{ const: "React", title: "React" }, { const: "Vue", title: "Vue" }, { const: "Plain HTML", title: "Plain HTML" }] },
						q1: { type: "array", title: "Extras", description: "Which extras do you want?", items: { anyOf: [{ const: "Dark mode", title: "Dark mode" }, { const: "Tests", title: "Tests" }, { const: "Docs", title: "Docs" }] } },
					},
				},
			},
		});
		choice = r?.action === "accept" ? r.content : null;
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: choice ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: choice ? JSON.stringify(choice) : "User declined" } }] });
	}

	if (/\b(danger|delete|rm)\b/.test(p)) {
		const id = `call_${randomUUID().slice(0, 8)}`;
		update(s, { sessionUpdate: "tool_call", toolCallId: id, title: "Run `rm -rf ./build`", kind: "delete", status: "pending", rawInput: { command: "rm -rf ./build" } });
		const ok = await permission(s, id);
		update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: ok ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: ok ? "(mock: nothing deleted)" : "User rejected the tool call" } }] });
	}

	if (s.cancel) return "cancelled";
	if (wantsPlan) update(s, { sessionUpdate: "plan", entries: plan.map((e) => ({ ...e, status: "completed" })) });
	const answer =
		`Done — this is the **offline mock agent**, so no model was called.\n\n` +
		(choice ? `You picked **${choice.q0}** with ${Array.isArray(choice.q1) ? choice.q1.join(", ") : "no extras"}.\n\n` : "") +
		`Words in your prompt trigger tools:\n\n| Word | What happens |\n|---|---|\n| \`read\` / \`explain\` | read a file |\n| \`run\` / \`git\` | shell command (asks first) |\n| \`edit\` / \`fix\` | edit with a diff |\n| \`write\` / \`create\` | new file |\n| \`ask\` / \`which\` | multiple-choice question |\n| \`plan\` / \`todo\` | task list |\n| \`delete\` | destructive command |\n\n` +
		"```js\nfunction greet(name) {\n  return `Hello, ${name}!`;\n}\n```\n" +
		`Mode: **${s.mode}**, model: **${s.model}**, thinking: **${s.thinking}**.`;
	await stream(s, "agent_message_chunk", answer, `b${mid}`);
	s.tokens += Math.round((text.length + answer.length) / 3) + 800;
	usage(s);
	persist(s);
	return s.cancel ? "cancelled" : "end_turn";
}

async function handle(msg) {
	const { id, method, params = {} } = msg;
	switch (method) {
		case "initialize":
			return reply(id, {
				protocolVersion: 1,
				agentInfo: { name: "mock-acp", title: "Mock agent", version: "0.1.0" },
				agentCapabilities: {
					loadSession: true,
					promptCapabilities: { image: true, audio: false, embeddedContext: true },
					mcpCapabilities: { http: true, sse: false },
					sessionCapabilities: { list: {}, close: {}, delete: {}, fork: {}, additionalDirectories: {} },
				},
				authMethods: [{ id: "browser-auth", name: "Sign in", description: "Sign in from your browser" }],
			});
		case "authenticate":
			await sleep(300);
			return reply(id, {});
		case "session/new": {
			const s = newState(`mock_${randomUUID().slice(0, 12)}`, params.cwd);
			s.mcp = params.mcpServers || [];
			s.dirs = params.additionalDirectories || [];
			persist(s);
			reply(id, { sessionId: s.id, modes: modes(s), configOptions: configOptions(s) });
			setTimeout(() => {
				sendCommands(s);
				usage(s);
			}, 50);
			return;
		}
		case "session/load": {
			const f = path.join(store, `${params.sessionId}.json`);
			if (!fs.existsSync(f)) return fail(id, -32002, "Session not found");
			const saved = JSON.parse(fs.readFileSync(f, "utf8"));
			const s = newState(saved.id, params.cwd || saved.cwd);
			s.mcp = params.mcpServers || [];
			s.dirs = params.additionalDirectories || [];
			s.title = saved.title;
			for (const u of saved.history) update(s, u);
			sendCommands(s);
			usage(s);
			return reply(id, { modes: modes(s), configOptions: configOptions(s) });
		}
		case "session/fork": {
			const f = path.join(store, `${params.sessionId}.json`);
			if (!fs.existsSync(f)) return fail(id, -32002, "Session not found");
			const from = JSON.parse(fs.readFileSync(f, "utf8"));
			// Like Vibe: up to and including the message in _meta and its answer; the whole chat without one.
			const mine = (u) => u.sessionUpdate === "user_message_chunk";
			const at = params._meta?.messageId;
			const first = at ? from.history.findIndex((u) => mine(u) && u.messageId === at) : 0;
			if (first < 0) return fail(id, -32602, "Unknown message");
			const next = at ? from.history.findIndex((u, k) => k > first && mine(u) && u.messageId !== at) : -1;
			const i = next < 0 ? from.history.length : next;
			const s = newState(`mock_${randomUUID().slice(0, 12)}`, params.cwd);
			s.history = from.history.slice(0, i);
			s.title = from.title;
			persist(s);
			return reply(id, { sessionId: s.id, modes: modes(s), configOptions: configOptions(s) });
		}
		case "session/list": {
			const items = fs
				.readdirSync(store)
				.filter((f) => f.endsWith(".json"))
				.map((f) => JSON.parse(fs.readFileSync(path.join(store, f), "utf8")))
				.filter((x) => x.history.length && (!params.cwd || path.resolve(x.cwd).toLowerCase() === path.resolve(params.cwd).toLowerCase()))
				.sort((a, b) => b.updatedAt - a.updatedAt)
				.map((x) => ({ sessionId: x.id, cwd: x.cwd, title: x.title, updatedAt: new Date(x.updatedAt).toISOString() }));
			return reply(id, { sessions: items });
		}
		case "session/close":
			sessions.delete(params.sessionId);
			return reply(id, {});
		case "session/delete":
			sessions.delete(params.sessionId);
			fs.rmSync(path.join(store, `${params.sessionId}.json`), { force: true });
			return reply(id, {});
		case "session/prompt": {
			const s = sessions.get(params.sessionId);
			if (!s) return fail(id, -32002, "Unknown session");
			const text = (params.prompt || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
			const links = (params.prompt || []).filter((b) => b.type === "resource_link").map((b) => b.name);
			const messageId = `um_${Date.now().toString(36)}`;
			for (const b of params.prompt || []) s.history.push({ sessionUpdate: "user_message_chunk", messageId, content: b });
			persist(s); // like Vibe, the id of a new message is not reported: it comes with session/load
			const stopReason = await runTurn(s, text + (links.length ? ` (files: ${links.join(", ")})` : ""));
			return reply(id, { stopReason });
		}
		case "session/set_config_option": {
			const s = sessions.get(params.sessionId);
			if (!s) return fail(id, -32002, "Unknown session");
			if (params.configId === "mode") s.mode = params.value;
			else if (params.configId === "model") s.model = params.value;
			else if (params.configId === "thinking") s.thinking = params.value;
			else if (params.configId === "agent") s.agent = params.value;
			else return fail(id, -32602, `Unsupported config option ${params.configId}`);
			if (params.configId === "mode") update(s, { sessionUpdate: "current_mode_update", currentModeId: s.mode }, false);
			return reply(id, { configOptions: configOptions(s) });
		}
		case "_rewind/preview":
		case "_rewind/to": {
			const s = sessions.get(params.sessionId);
			if (!s) return fail(id, -32002, "Unknown session");
			const i = s.history.findIndex((u) => u.sessionUpdate === "user_message_chunk" && u.messageId === params.messageId);
			if (i < 0) return fail(id, -32602, "Unknown message");
			const content = s.history.filter((u) => u.messageId === params.messageId).map((u) => u.content);
			if (method === "_rewind/to") {
				s.history = s.history.slice(0, i);
				persist(s);
			}
			return reply(id, { messageContent: content, files: [] });
		}
		case "_account/read":
			return reply(id, { status: "ready", plan: { kind: "chat", name: "pro", title: "Le Chat Pro" }, budget: { usagePercentage: 37.5, resetAt: new Date(Date.now() + 12 * 864e5).toISOString(), paygEnabled: false } });
		case "_identity/read":
			return reply(id, { id: "u1", firstName: "Mock", lastName: "User", workspace: { id: "w1", name: "Personal" } });
		case "_connectors/list":
		case "_connectors/toggle":
		case "_connectors/connect": {
			if (method === "_connectors/toggle") {
				const c = CONNECTORS.find((x) => x.name === params.name);
				if (c) c.enabled = !params.disabled;
			}
			if (method === "_connectors/connect") {
				const c = CONNECTORS.find((x) => x.name === params.name);
				if (c) (c.reachability = "connected"), (c.enabled = true);
			}
			return reply(id, { connectors: CONNECTORS, error: null });
		}
		case "session/set_mode": {
			const s = sessions.get(params.sessionId);
			if (s) s.mode = params.modeId;
			return reply(id, {});
		}
		default:
			if (id !== undefined) fail(id, -32601, `Method not found: ${method}`);
	}
}

attachJsonlReader(process.stdin, (line) => {
	if (!line.trim()) return;
	let msg;
	try {
		msg = JSON.parse(line);
	} catch {
		return out({ id: null, error: { code: -32700, message: "Parse error" } });
	}
	if (msg.method === "session/cancel") {
		const s = sessions.get(msg.params?.sessionId);
		if (s) s.cancel = true;
		for (const [k, w] of waiters) {
			waiters.delete(k);
			w({ outcome: { outcome: "cancelled" }, action: "cancel" });
		}
		return;
	}
	if (msg.method === undefined && msg.id !== undefined) {
		const w = waiters.get(msg.id);
		if (w) {
			waiters.delete(msg.id);
			w(msg.result);
		}
		return;
	}
	handle(msg).catch((e) => msg.id !== undefined && fail(msg.id, -32603, String(e?.message || e)));
});
process.stdin.on("end", () => process.exit(0));
process.stderr.write("[mock-acp] ready\n");
