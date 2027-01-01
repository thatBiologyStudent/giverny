// Settings for Giverny and the Vibe files it edits for you:
//   ~/.giverny/settings.json      app settings (permission rules, defaults, MCP servers, browser, prices…)
//   ~/.giverny/commands/*.md      custom slash commands ($ARGUMENTS is replaced by what follows the command)
//   ~/.vibe/AGENTS.md             user instructions (Vibe reads it in every session)
//   <project>/AGENTS.md           project instructions
//   ~/.vibe/skills/<name>/SKILL.md, <project>/.vibe/skills/<name>/SKILL.md   skills
//   ~/.vibe/hooks.toml            hooks ([[hooks]] name, type, command, match, timeout)
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_BLOCKED, DEFAULT_BLOCKED_MAC } from "./desktop.js";
import { isInboxHook } from "./legacy.js";
import * as secrets from "./secrets.js";

// With --mock (development), settings and Vibe files live in a sandbox so tests never touch the real ones.
const MOCK = process.argv.includes("--mock");
const appDir = MOCK ? path.join(os.homedir(), ".giverny", "mock-settings") : path.join(os.homedir(), ".giverny");
const vibeHome = () => process.env.VIBE_HOME || (MOCK ? path.join(os.homedir(), ".giverny", "mock-vibe") : path.join(os.homedir(), ".vibe"));
const settingsFile = path.join(appDir, "settings.json");
const commandsDir = path.join(appDir, "commands");

export const DEFAULT_SETTINGS = {
	theme: "dark", // dark | light | system
	sendKey: "enter", // enter | ctrl-enter
	notifications: true,
	sound: false,
	expandThinking: false,
	defaultSpace: "code",
	showClaudeCodeChats: false, // on: also list the background chats the Claude Code plugin "mistral-acp" starts (their ids are in ~/.claude/mistral-acp/sessions.txt); off: they stay out of the sidebar and the search
	newSession: { agent: "giverny", model: "", thinking: "", mode: "" }, // applied to every new Code session ("" = agent default)
	newWorkSession: { model: "", thinking: "" },
	permissionRules: [], // { decision: "allow" | "deny", kind: "any" | "read" | "edit" | "execute" | "fetch" | "delete" | "other", pattern: "npm test*" }
	mcpServers: [], // { name, type: "stdio" | "http", command, args: [], env: {}, url, headers: {}, enabled, spaces: ["code","work"] }
	browser: { code: true, work: false },
	memory: true, // notes across chats and the search over earlier chats (server/memory.js)
	docTools: true, // the agent's document tools: view_document, read_document, create_pdf, pdf_info, edit_pdf, find_figures, crop_figures, data_info
	// Computer use: desktop tools per space, the model that finds click targets, apps never controlled.
	computer: { code: false, work: false, locatorModel: "zai-glm-5-3-flash", blocked: DEFAULT_BLOCKED, blockedMac: DEFAULT_BLOCKED_MAC },
	shellTimeout: 120,
	askWhenUnsure: true, // first message of a new session asks the agent to ask before ambiguous decisions
	autoCompact: { enabled: false, tokens: 280000 }, // on: Vibe compacts each model at this many tokens, or the most its window allows (written to Vibe's config); off: Vibe's own thresholds
	autoContinue: { enabled: true, max: 2, checkInMinutes: 10 }, // nudge the agent when a turn ends right after announcing a step it never took
	subagents: { model: "" }, // the model subagents run on ("" = the session's model)
	// Orchestrator mode: the conversation's model plans and reviews; tasks are handed to subagents on
	// their own model. A task with model "" stays with the orchestrator (the session's model).
	orchestrator: {
		enabled: false, // on: new Code sessions start in orchestrator mode
		tasks: [
			{ id: "code", name: "Coding", description: "Implementing features and fixing bugs in code", model: "" },
			{ id: "test", name: "Testing", description: "Writing and running tests, reproducing and debugging behavior", model: "" },
			{ id: "write", name: "Writing & docs", description: "Prose, documentation, READMEs and comments", model: "" },
			{ id: "research", name: "Research", description: "Reading codebases and the web to gather facts", model: "" },
		],
	},
	modelPicker: { curated: false, included: [], showAllInSettings: false }, // curated on: the chat model menu lists only the included models (plus the session's current one); showAllInSettings lets the Settings dropdowns bypass the filter
	providerKeys: {}, // API keys for the providers in Vibe's config, by env var name: { "OPENROUTER_API_KEY": "…" }
	prices: {}, // per-model price overrides: { "<model>": { input, cached, output } }
	// Settings sync (Settings › Sync): Nextcloud WebDAV. All of it stays on this machine — the
	// synced file never contains these credentials.
	sync: { url: "", username: "", appPassword: "", remotePath: "giverny-sync.json", enabled: false, keys: false }, // keys: provider API keys travel too, readable in the synced file
};

const readJson = (f, d) => {
	try {
		return JSON.parse(fs.readFileSync(f, "utf8"));
	} catch {
		return d;
	}
};
const writeFile = (f, text) => {
	fs.mkdirSync(path.dirname(f), { recursive: true });
	fs.writeFileSync(f, text);
};

// ---------- app settings ----------
let current = null;
// The parts of the settings that hold keys, tokens or passwords. On disk they are one encrypted text ("sealed").
const takeSecrets = (s) => {
	const { providerKeys, mcpServers, sealed: _old, ...plain } = s;
	const { appPassword, ...sync } = plain.sync || {};
	return { plain: { ...plain, sync }, secret: { providerKeys: providerKeys || {}, mcpServers: mcpServers || [], appPassword: appPassword || "" } };
};
const anySecret = (x) => !!(Object.keys(x.providerKeys).length || x.mcpServers.length || x.appPassword);
let lockedText = null; // sealed secrets this start could not open: kept as they are until they can be
export const secretsLocked = () => !!lockedText;
/** The settings as they are written to disk. */
export function settingsText(s) {
	const { plain, secret } = takeSecrets(s);
	if (lockedText) return JSON.stringify({ ...plain, sealed: lockedText }, null, 2);
	if (!secrets.hasKey()) return JSON.stringify(s, null, 2);
	return JSON.stringify(anySecret(secret) ? { ...plain, sealed: secrets.seal(secret) } : plain, null, 2);
}
const store = (s) => writePrivate(settingsFile, settingsText(s));
function writePrivate(f, text) {
	fs.mkdirSync(path.dirname(f), { recursive: true });
	const tmp = `${f}.tmp`;
	fs.writeFileSync(tmp, text, { mode: 0o600 });
	fs.renameSync(tmp, f);
}
function checkUnlocked(next) {
	if (lockedText && anySecret(takeSecrets(next).secret)) throw new Error("The saved keys are locked, so new ones cannot be stored. Restart Giverny and allow access to the keychain, or forget the saved keys under Settings › Providers.");
}
/** Gives up sealed secrets that can no longer be opened. */
export function forgetSecrets() {
	lockedText = null;
	fs.rmSync(path.join(appDir, "key.bin"), { force: true }); // the desktop app makes a new one at its next start
	store(getSettings());
}
function readSaved(file) {
	const { sealed, ...saved } = readJson(file, {});
	if (!sealed) return { saved, plain: anySecret(takeSecrets(saved).secret) };
	const secret = secrets.open(sealed);
	if (!secret) return { saved, sealed };
	return { saved: { ...saved, providerKeys: secret.providerKeys, mcpServers: secret.mcpServers, sync: { ...(saved.sync || {}), appPassword: secret.appPassword } } };
}
export function getSettings() {
	if (!current) {
		const { saved, sealed, plain } = readSaved(settingsFile);
		lockedText = sealed || null;
		current = { ...structuredClone(DEFAULT_SETTINGS), ...saved, newSession: { ...DEFAULT_SETTINGS.newSession, ...(saved.newSession || {}) }, newWorkSession: { ...DEFAULT_SETTINGS.newWorkSession, ...(saved.newWorkSession || {}) }, browser: { ...DEFAULT_SETTINGS.browser, ...(saved.browser || {}) }, computer: { ...DEFAULT_SETTINGS.computer, ...(saved.computer || {}) }, autoCompact: { ...DEFAULT_SETTINGS.autoCompact, ...(saved.autoCompact || {}) }, autoContinue: { ...DEFAULT_SETTINGS.autoContinue, ...(saved.autoContinue || {}) }, subagents: { ...DEFAULT_SETTINGS.subagents, ...(saved.subagents || {}) }, orchestrator: { ...DEFAULT_SETTINGS.orchestrator, ...(saved.orchestrator || {}) }, modelPicker: { ...DEFAULT_SETTINGS.modelPicker, ...(saved.modelPicker || {}) }, sync: { ...DEFAULT_SETTINGS.sync, ...(saved.sync || {}) } };
		// Keys written without the desktop app get their protection now, the older copy included.
		if (secrets.hasKey() && !lockedText) {
			if (plain) store(current);
			const bak = readSaved(`${settingsFile}.bak`);
			if (bak.plain) writePrivate(`${settingsFile}.bak`, settingsText(bak.saved));
		}
	}
	return current;
}
export function saveSettings(patch) {
	const s = getSettings();
	checkUnlocked(patch || {});
	for (const [k, v] of Object.entries(patch || {})) {
		if (!(k in DEFAULT_SETTINGS)) continue;
		s[k] = v && typeof v === "object" && !Array.isArray(v) && typeof DEFAULT_SETTINGS[k] === "object" && !Array.isArray(DEFAULT_SETTINGS[k]) ? { ...s[k], ...v } : v;
	}
	store(s);
	return s;
}
// Replaces the whole settings object from a settings-sync download (server/sync.js): the caller
// merges the remote payload over the local settings first, so machine-local keys the payload does
// not contain (sync credentials, computer use, …) stay as they are. The previous file is kept as .bak.
export function replaceSettings(next) {
	getSettings();
	checkUnlocked(next);
	if (fs.existsSync(settingsFile)) fs.copyFileSync(settingsFile, `${settingsFile}.bak`);
	current = { ...structuredClone(DEFAULT_SETTINGS), ...next };
	store(current);
	return current;
}
// Updates local-only bookkeeping keys (the sync state) without touching the saved settings.
export function patchLocal(patch) {
	const s = getSettings();
	Object.assign(s, patch || {});
	store(s);
	return s;
}

// ---------- permission rules ----------
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
export function describeToolCall(tc = {}) {
	const raw = tc.rawInput || {};
	const subject = raw.command || raw.cmd || raw.path || raw.file_path || raw.url || raw.pattern || raw.query || "";
	return { kind: tc.kind || "other", title: tc.title || "", subject: Array.isArray(subject) ? subject.join(" ") : String(subject) };
}
// Returns "allow" | "deny" | null for a permission request. Deny rules win over allow rules.
// Sent after the first message of a new session when "Ask when unsure" is on.
export const PLAN_GUIDANCE = `[Session guidance from Giverny settings] Plan mode is on: the user wants a plan, not changes.
Do not edit, write or delete files and do not run commands; such requests are refused automatically.
Research what you need (read files, search), ask with ask_user_question if a decision is genuinely the
user's, then end with the plan: Goal, numbered Steps (files as path:line), Verification, Risks.`;
// Orchestrator mode reminder, generated from the task table: every task with a model gets a delegation
// line naming its subagent profile (task-<id>, written by syncOrchestrator in server/profiles.js); a task
// without a model stays with the orchestrator and gets no line. Only ids of the profile shape get a
// profile, so rows with any other id are left out as well.
const ORCH_TASK_ID = /^[a-z0-9][a-z0-9-]{0,30}$/;
export function orchGuidance(orch) {
	const rows = (Array.isArray(orch?.tasks) ? orch.tasks : []).filter((t) => t && t.model && ORCH_TASK_ID.test(t.id || ""));
	const delegated = rows.length
		? `Each runs on its own model:\n${rows.map((t) => `  ${t.name || t.id}: agents.spawn config_name "task-${t.id}" (model ${t.model}).${t.description ? ` ${t.description}` : ""}`).join("\n")}`
		: "No task is mapped to a model right now: do the work yourself, or spawn a bare subagent (no config_name) that runs on your model.";
	return `[Session guidance from Giverny settings] Orchestrator mode is on: you are the orchestrator.
When a request matches a task row, delegate it right away with agents.spawn instead of doing it yourself — do not wait to be asked.
${delegated}
Do the work yourself only for one-line edits, quick lookups, or work that matches no row. Tell the user in one line when you hand something off
and when it comes back.`;
}
export const ASK_GUIDANCE_PREFIX = "[Session guidance from Giverny settings]";
export const ASK_GUIDANCE = `${ASK_GUIDANCE_PREFIX}
When a decision is ambiguous or has real trade-offs (approach, architecture, library, naming, scope, or anything destructive or hard to undo), do not guess: ask me first with the ask_user_question tool, offering 2-4 concrete options and saying which one you recommend. For routine choices with an obvious default, go ahead without asking.`;
export function matchRules(rules, toolCall) {
	const d = describeToolCall(toolCall);
	let result = null;
	for (const r of rules || []) {
		if (!r || !r.pattern || r.enabled === false) continue;
		if (r.kind && r.kind !== "any" && r.kind !== d.kind) continue;
		const re = globRe(r.pattern.trim());
		if (re.test(d.subject) || re.test(d.title)) {
			if (r.decision === "deny") return "deny";
			result = "allow";
		}
	}
	return result;
}

// ---------- instructions (AGENTS.md) ----------
function instructionsPath(scope, cwd) {
	if (scope === "user") return path.join(vibeHome(), "AGENTS.md");
	if (!cwd) throw new Error("No project folder");
	return path.join(path.resolve(cwd), "AGENTS.md");
}
export function readInstructions(scope, cwd) {
	const file = instructionsPath(scope, cwd);
	return { path: file, text: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "" };
}
export function writeInstructions(scope, cwd, text) {
	const file = instructionsPath(scope, cwd);
	writeFile(file, String(text ?? ""));
	return { path: file };
}
// "#" in the composer: append one line to the instructions file.
export function rememberLine(scope, cwd, line) {
	const { path: file, text } = readInstructions(scope, cwd);
	const add = `- ${String(line).trim()}\n`;
	const next = text ? `${text.replace(/\s*$/, "")}\n${add}` : `# Instructions\n\n${add}`;
	writeFile(file, next);
	return { path: file };
}

// ---------- skills ----------
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** Where new skills go: ~/.vibe/skills, or the project's .vibe/skills. */
export const skillRoot = (scope, cwd) => (scope === "project" ? path.join(path.resolve(cwd), ".vibe", "skills") : path.join(vibeHome(), "skills"));
function skillRoots(cwd) {
	const roots = [
		{ scope: "user", dir: path.join(vibeHome(), "skills") },
		{ scope: "user", dir: path.join(os.homedir(), ".agents", "skills") },
	];
	if (cwd) roots.push({ scope: "project", dir: path.join(path.resolve(cwd), ".vibe", "skills") }, { scope: "project", dir: path.join(path.resolve(cwd), ".agents", "skills") });
	return roots;
}
export function frontmatter(text) {
	const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
	if (!m) return { meta: {}, body: text };
	const meta = {};
	for (const line of m[1].split(/\r?\n/)) {
		const kv = /^([\w-]+):\s*(.*)$/.exec(line);
		if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
	}
	return { meta, body: m[2] };
}
export function listSkills(cwd) {
	const out = [];
	for (const root of skillRoots(cwd)) {
		let entries = [];
		try {
			entries = fs.readdirSync(root.dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const e of entries) {
			if (!e.isDirectory()) continue;
			const file = path.join(root.dir, e.name, "SKILL.md");
			if (!fs.existsSync(file)) continue;
			const { meta, body } = frontmatter(fs.readFileSync(file, "utf8"));
			out.push({ scope: root.scope, name: meta.name || e.name, description: meta.description || "", dir: path.join(root.dir, e.name), file, body });
		}
	}
	return out;
}
export function saveSkill({ scope, cwd, name, description, body }) {
	if (!SKILL_NAME.test(name || "")) throw new Error("Skill names use lowercase letters, digits and dashes.");
	const file = path.join(skillRoot(scope, cwd), name, "SKILL.md");
	const desc = String(description || "").replace(/\r?\n/g, " ").trim();
	writeFile(file, `---\nname: ${name}\ndescription: ${desc}\n---\n\n${String(body || "").trim()}\n`);
	return { file };
}
export function deleteSkill(file) {
	const dir = path.dirname(path.resolve(file));
	if (path.basename(file) !== "SKILL.md" || !/[\\/]skills[\\/][^\\/]+$/.test(dir)) throw new Error("Not a skill folder");
	fs.rmSync(dir, { recursive: true, force: true });
}

// ---------- custom slash commands ----------
const CMD_NAME = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
export function listCommands() {
	let files = [];
	try {
		files = fs.readdirSync(commandsDir).filter((f) => f.endsWith(".md"));
	} catch {}
	return files.map((f) => {
		const { meta, body } = frontmatter(fs.readFileSync(path.join(commandsDir, f), "utf8"));
		return { name: f.slice(0, -3), description: meta.description || "", body: body.trim() };
	});
}
export function saveCommand({ name, description, body, previous }) {
	if (!CMD_NAME.test(name || "")) throw new Error("Command names use letters, digits, dashes and underscores.");
	if (previous && previous !== name && CMD_NAME.test(previous)) fs.rmSync(path.join(commandsDir, `${previous}.md`), { force: true });
	writeFile(path.join(commandsDir, `${name}.md`), `---\ndescription: ${String(description || "").replace(/\r?\n/g, " ")}\n---\n\n${String(body || "").trim()}\n`);
}
export function deleteCommand(name) {
	if (!CMD_NAME.test(name || "")) throw new Error("Bad command name");
	fs.rmSync(path.join(commandsDir, `${name}.md`), { force: true });
}

// ---------- hooks (~/.vibe/hooks.toml) ----------
export const HOOK_TYPES = ["pre_tool", "post_tool", "pre_agent", "post_agent", "notification", "session_start", "session_end", "pre_llm", "post_llm"];
const hooksFile = () => path.join(vibeHome(), "hooks.toml");
const tomlStr = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
function tomlValue(v) {
	v = v.trim();
	if (v.startsWith('"')) return JSON.parse(v.replace(/\\'/g, "'"));
	if (v.startsWith("'")) return v.slice(1, -1);
	if (v === "true" || v === "false") return v === "true";
	const n = Number(v);
	return Number.isFinite(n) ? n : v;
}
export const VIBE_HOME = vibeHome;
export const APP_DIR = appDir;
export function readHooks() {
	const file = hooksFile();
	let text = "";
	try {
		text = fs.readFileSync(file, "utf8");
	} catch {
		return { path: file, hooks: [], raw: "" };
	}
	const hooks = [];
	let cur = null;
	let other = false;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		if (line === "[[hooks]]") {
			cur = {};
			hooks.push(cur);
			continue;
		}
		if (line.startsWith("[")) {
			cur = null;
			other = true;
			continue;
		}
		const m = /^([\w-]+)\s*=\s*(.+)$/.exec(line);
		if (m && cur) {
			try {
				cur[m[1]] = tomlValue(m[2]);
			} catch {
				cur[m[1]] = m[2];
			}
		}
	}
	return { path: file, hooks, raw: text, otherTables: other };
}
// Hooks Giverny keeps in hooks.toml for itself; the hooks editor neither shows nor drops them.
export function writeHooks(hooks, { keepOwn = true } = {}) {
	const { otherTables, raw, hooks: before } = readHooks();
	if (keepOwn) hooks = [...(hooks || []).filter((h) => !isInboxHook(h)), ...before.filter((h) => isInboxHook(h))];
	if (otherTables) throw new Error("hooks.toml has other tables; edit it by hand.");
	const out = ["# Vibe hooks. Written by Giverny; you can also edit this file by hand.", ""];
	for (const h of hooks || []) {
		if (!h.name || !h.command || !HOOK_TYPES.includes(h.type)) throw new Error("Each hook needs a name, a type and a command.");
		out.push("[[hooks]]", `name = ${tomlStr(h.name)}`, `type = ${tomlStr(h.type)}`, `command = ${tomlStr(h.command)}`);
		if (h.match) out.push(`match = ${tomlStr(h.match)}`);
		if (h.timeout) out.push(`timeout = ${Number(h.timeout)}`);
		if (h.description) out.push(`description = ${tomlStr(h.description)}`);
		out.push("");
	}
	if (raw) writeFile(`${hooksFile()}.bak`, raw);
	writeFile(hooksFile(), out.join("\n"));
	return readHooks();
}

// ---------- shell ("!" commands) ----------
const jobs = new Map();
let jobSeq = 1;
export function runShell(cwd, command, onEvent, timeoutSec = 120) {
	if (!cwd || !fs.existsSync(cwd)) throw new Error("No such folder");
	const id = `t${jobSeq++}`;
	const win = process.platform === "win32";
	const child = win ? spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`], { cwd, windowsHide: true }) : spawn(process.env.SHELL || "/bin/sh", ["-lc", command], { cwd });
	jobs.set(id, child);
	let out = "";
	const push = (stream) => (d) => {
		const text = d.toString("utf8");
		if (out.length < 400000) out += text;
		onEvent({ id, type: "data", stream, text });
	};
	child.stdout.on("data", push("stdout"));
	child.stderr.on("data", push("stderr"));
	const timer = timeoutSec ? setTimeout(() => killShell(id), timeoutSec * 1000) : null;
	const done = new Promise((resolve) => {
		child.on("close", (code) => {
			clearTimeout(timer);
			jobs.delete(id);
			onEvent({ id, type: "exit", code });
			resolve({ id, code, output: out });
		});
		child.on("error", (e) => {
			clearTimeout(timer);
			jobs.delete(id);
			onEvent({ id, type: "exit", code: -1, error: e.message });
			resolve({ id, code: -1, output: e.message });
		});
	});
	return { id, done };
}
export function killShell(id) {
	const child = jobs.get(id);
	if (!child) return false;
	if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
	else child.kill("SIGTERM");
	return true;
}
