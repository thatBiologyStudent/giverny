// Giverny — browser client. Desktop-style chat UI for ACP agents, split into Work (chat), Code (projects) and Canvas (things to look at).
import { renderMarkdown } from "./markdown.js";
import { extractText, isTextFile, joinPages, kindOf } from "./doclib.js";
import { pickerModels, withDefaults, orderCurationRows, ownModelIds, orderTickRows, mergeTickRows, modelsToSave, modelPickerIds, diffPickerIds, applyPickerDiff } from "./picker-filter.js";
import { findMessages, wordsOf } from "./chat-find.js";
import { CANVAS_KINDS, setupCanvas } from "./canvas.js";
import { setupTerminal } from "./terminal.js";
import { setupGit } from "./git.js";

const $ = (s) => document.querySelector(s);
// Let append/replaceChildren skip null/false children (conditional UI parts) instead of printing "null".
for (const name of ["append", "replaceChildren"]) {
	const orig = Element.prototype[name];
	Element.prototype[name] = function (...kids) {
		return orig.apply(this, kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
	};
}
const h = (tag, attrs = {}, ...kids) => {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === undefined || v === null || v === false) continue;
		if (k === "class") el.className = v;
		else if (k === "html") el.innerHTML = v;
		else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
		else el.setAttribute(k, v === true ? "" : v);
	}
	for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
	return el;
};

// ---------------- icons ----------------
const ICONS = {
	plus: "M12 5v14M5 12h14",
	list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
	search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
	plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
	terminal: "M4 5h16v14H4zM8 10l3 2-3 2M13 15h3",
	sidebar: "M4 5h16v14H4zM9 5v14",
	sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
	dots: "M5 12h.01M12 12h.01M19 12h.01",
	"arrow-up": "M12 19V5M6 11l6-6 6 6",
	stop: "M7 7h10v10H7z",
	x: "M6 6l12 12M18 6 6 18",
	download: "M12 4v11M7 10l5 5 5-5M5 20h14",
	chev: "M9 6l6 6-6 6",
	"chev-down": "M6 9l6 6 6-6",
	check: "M5 12l5 5 9-10",
	folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
	image: "M4 5h16v14H4zM8 10a1.5 1.5 0 1 0 0-.01M20 16l-5-5-9 8",
	at: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1",
	slash: "M15 4 9 20",
	copy: "M9 9h11v11H9zM5 15H4V4h11v1",
	globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18",
	shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
	cpu: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
	undo: "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3",
	trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
	refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
	panel: "M4 5h16v14H4zM15 5v14",
	play: "M8 5l11 7-11 7z",
	redo: "M5 12a7 7 0 1 0 2-5M7 3v4h4M10.5 9.5l4 2.5-4 2.5z",
	comment: "M4 5h16v11H9l-5 4z",
	monitor: "M3 5h18v11H3zM9 20h6M12 16v4",
	tablet: "M6 3h12v18H6zM11 18h2",
	phone: "M8 3h8v18H8zM11 18h2",
	clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2",
	alert: "M12 4 3 20h18zM12 10v4M12 17h.01",
	slides: "M4 5h16v11H4zM12 16v4M8 20h8",
	table: "M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14",
	poster: "M6 3h12v18H6zM9 7h6M9 11h6v6H9z",
	chart: "M4 4v16h16M8 16v-5M12 16V8M16 16v-7",
	plot: "M4 4v16h16M8.5 15.5h.01M11.5 11.5h.01M15 12.5h.01M18 7.5h.01",
	sigma: "M17 5H7l5.5 7L7 19h10",
	shapes: "M12 3l5 8H7zM4 14h7v7H4zM17.5 14a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
	branch: "M7 4v10M7 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM17 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM17 10c0 4-4 5-7.5 5.5",
	minus: "M5 12h14",
	palette: "M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.6-2.2-.5-1.4.3-2.8 1.9-2.8H18a3 3 0 0 0 3-3c0-5.5-4-10-9-10zM7.5 12h.01M9.5 8h.01M14.5 8h.01",
	"arrow-left": "M19 12H5M11 6l-6 6 6 6",
	"arrow-right": "M5 12h14M13 6l6 6-6 6",
	file: "M6 3h8l4 4v14H6zM14 3v4h4",
	gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
};
function icon(name, cls = "i") {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("class", cls);
	const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
	p.setAttribute("d", ICONS[name] || "");
	svg.append(p);
	return svg;
}
for (const el of document.querySelectorAll("[data-icon]")) el.prepend(icon(el.dataset.icon));
// Inside the Giverny desktop app (Electron): the top bar doubles as the window's title bar.
const DESKTOP = window.desktop || null;
if (DESKTOP) document.documentElement.classList.add("desktop", `os-${DESKTOP.platform}`);

async function api(method, url, body) {
	const r = await fetch(url, { method, headers: { "Content-Type": "application/json", "X-Giverny": "1" }, body: body === undefined ? undefined : JSON.stringify(body) });
	const j = await r.json().catch(() => ({}));
	if (!r.ok) {
		const e = new Error(j.error || r.statusText);
		e.authRequired = !!j.authRequired;
		throw e;
	}
	return j;
}
const sid = (cs) => encodeURIComponent(cs.id);

// ---------------- state ----------------
const S = {
	config: null,
	agents: new Map(), // id -> info
	sessions: new Map(), // sessionId -> client session
	order: [], // open session ids, most recent first
	active: null,
	history: [],
	hiddenChats: 0, // how many plugin-started chats the last history answer left out
	logs: [],
	space: ["work", "canvas"].includes(localStorage.getItem("acp-space")) ? localStorage.getItem("acp-space") : "code",
	canvasStyle: "", // the saved style it starts with
	canvasStyles: null,
	canvasKind: "web", // what the next Canvas project makes
	draftCwd: null, // folder chosen for the next Code session
	draftDirs: [], // extra folders for the next Code session
	closedProjects: new Set(JSON.parse(localStorage.getItem("acp-closed-projects") || "[]")),
};

function clientSession(info) {
	let cs = S.sessions.get(info.sessionId);
	if (!cs) {
		cs = { id: info.sessionId, info, el: h("div", { class: "tab-transcript" }), view: freshView(), queue: [], attachments: [], draft: "", unread: false };
		cs.el.style.display = "none";
		S.sessions.set(info.sessionId, cs);
		S.order.unshift(info.sessionId);
		$("#messages").append(cs.el);
	} else cs.info = info;
	cacheOptions(spaceOf(info), info.configOptions); // only fills an empty cache
	cacheAgentCommands(spaceOf(info), info.commands);
	return cs;
}
function freshView() {
	return { block: null, seg: null, userBubble: null, tools: new Map(), asks: new Map(), turnPending: false, turnTools: [] };
}
const activeCs = () => (S.active ? S.sessions.get(S.active) : null);
const agentOf = (cs) => S.agents.get(cs?.info.agent);
// Code and Canvas chats have a folder of their own and the tools to work in it.
const hasProject = (space) => space !== "work";
const spaceOf = (x) => x?.space || (S.config && samePath(x?.cwd, S.config.workDir) ? "work" : "code");
const samePath = (a, b) => !!a && !!b && a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();

// ---------------- transcript rendering ----------------
let rafQueue = new Set();
function scheduleRender(fn) {
	rafQueue.add(fn);
	if (rafQueue.size === 1)
		requestAnimationFrame(() => {
			flushRender();
			autoscroll();
		});
}
function flushRender() {
	const q = rafQueue;
	rafQueue = new Set();
	for (const f of q) f();
}
let stick = true; // at the newest message: new content keeps it in view
let following = true; // a chat was just opened or reloaded: hold the bottom until you scroll or click in it
let lastTop = 0;
$("#transcript").addEventListener("scroll", () => {
	const t = $("#transcript");
	// Content that grows below also widens the gap. Only moving up means you left the bottom.
	stick = following || t.scrollHeight - t.scrollTop - t.clientHeight < 80 || (stick && t.scrollTop >= lastTop);
	lastTop = t.scrollTop;
});
function autoscroll(force) {
	if (!force && !stick) return;
	const t = $("#transcript");
	t.scrollTop = t.scrollHeight;
	lastTop = t.scrollTop;
}
function followNewest() {
	stick = following = true;
	autoscroll(true);
}
for (const type of ["wheel", "touchmove", "pointerdown"]) $("#transcript").addEventListener(type, () => (following = false), { passive: true });
document.addEventListener("keydown", (e) => ["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(e.key) && (following = false), true);
// The side panel, the window or the message box changed the chat's size; or a chat just opened is still filling.
new ResizeObserver(() => autoscroll()).observe($("#transcript"));
new ResizeObserver(() => following && autoscroll()).observe($("#messages"));

// A sent image as a thumbnail; click to see it full size.
function userPic(p) {
	const src = `data:${p.mimeType || "image/png"};base64,${p.data}`;
	const img = h("img", { src, alt: "Attached image", title: "Click to enlarge", class: "user-pic" });
	img.addEventListener("load", () => (img.title = `${img.naturalWidth}×${img.naturalHeight} · click to enlarge`));
	img.addEventListener("click", () => {
		openModal(h("img", { src, class: "pic-full", alt: "Attached image" }));
		$("#modalCard").classList.add("wide");
	});
	return img;
}
// A file you attached: a chip that opens it in the side panel.
function fileChip(f) {
	return h("button", { class: "user-file", title: `${f.path || f.name} · click to open`, onclick: () => openDoc(f.path, 1) }, icon("file"), h("span", {}, f.name), f.size ? h("small", {}, fmtSize(f.size)) : null);
}
function fmtSize(n) {
	return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;
}
// Attachments are saved under ~/.giverny/attachments; their file:// URIs come back when a session is replayed.
function attachedFileOf(c) {
	const uri = c?.type === "resource" ? c.resource?.uri : c?.type === "resource_link" ? c.uri : null;
	if (!uri || !/^file:\/\/.*[\\/]\.[\w-]+[\\/]attachments[\\/]/i.test(decodeURI(uri))) return null;
	let p = decodeURI(uri).replace(/^file:\/\//, "");
	if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
	if (/^[a-zA-Z]:/.test(p)) p = p.replace(/\//g, "\\");
	return { path: p, name: p.split(/[\\/]/).pop() };
}
function addUserBubble(cs, text, extra = {}) {
	endBlock(cs);
	// The note sent with your first message after the folders changed (replayed history).
	text = String(text || "").replace(/^\[[\w ]+\] The workspace folders of this session changed\.[^\n]*?Work only in these\.\s*/, "");
	if (/^\[[\w ]+\] (Your turn ended right after|Check-in:)/.test(text || "")) {
		// The automatic nudge after a stalled turn (Settings › Context).
		cs.el.append(h("div", { class: "msg-auto" }, /Check-in:/.test(text) ? "↻ Check-in (sent automatically)" : "↻ Continue (sent automatically: the agent had stopped mid-step)"));
		return;
	}
	const b = h("div", { class: "msg-user" });
	b.append(
		h(
			"div",
			{ class: "user-acts" },
			h("button", { class: "icon-btn", title: "Copy", onclick: () => navigator.clipboard.writeText(bubbleText(b)).then(() => toast("Copied")) }, icon("copy")),
			h("button", { class: "icon-btn rw", title: "Branch from here: a second chat that starts before this message", onclick: () => branchChat(cs, b) }, icon("branch")),
			h("button", { class: "icon-btn rw", title: "Rewind to here", onclick: () => rewindTo(cs, b) }, icon("undo")),
		),
	);
	if (extra.messageId) b.dataset.mid = extra.messageId;
	else if (extra.t) b.dataset.t = extra.t; // its id is asked for when it is needed
	if (text) b.append(text);
	if (extra.files?.length) b.append(h("div", { class: "user-files" }, ...extra.files.map(fileChip)));
	if (extra.pics?.length) b.append(h("div", { class: "user-pics" }, ...extra.pics.map(userPic)));
	else if (extra.images) b.append(h("div", { class: "user-chip" }, `${extra.images} image${extra.images > 1 ? "s" : ""}`));
	cs.el.append(b);
	cs.view.userBubble = b;
	return b;
}
function ensureBlock(cs) {
	if (!cs.view.block) {
		const el = h("div", { class: "msg-assistant" });
		cs.el.append(el);
		cs.view.block = { el };
		cs.view.seg = null;
	}
	cs.view.userBubble = null;
	return cs.view.block;
}
function endBlock(cs) {
	if (cs.view.seg) finishSeg(cs.view.seg);
	cs.view.block = null;
	cs.view.seg = null;
}
function finishSeg(seg) {
	seg.el.classList.remove("cursor");
	if (seg.type === "thought" && seg.details && !S.settings?.expandThinking) seg.details.open = false;
	if (seg.type === "text") seg.render();
}
function appendText(cs, type, messageId, text) {
	const block = ensureBlock(cs);
	let seg = cs.view.seg;
	if (!seg || seg.type !== type || seg.messageId !== (messageId || null)) {
		if (seg) finishSeg(seg);
		if (type === "text") {
			const el = h("div", { class: "md cursor" });
			seg = { type, messageId: messageId || null, text: "", el };
			seg.render = () => (el.innerHTML = renderMarkdown(seg.text));
			block.el.append(el);
		} else {
			const body = h("div", { class: "body" });
			const details = h("details", { class: "thinking", open: true }, h("summary", {}, "Thinking"), body);
			seg = { type, messageId: messageId || null, text: "", el: body, details };
			seg.render = () => (body.textContent = seg.text);
			block.el.append(details);
		}
		cs.view.seg = seg;
	}
	seg.text += text;
	scheduleRender(seg.render);
}
const isGuidance = (c) => (c?.type === "text" && /^\[(Session guidance from [\w ]+|From the [\w ]+ canvas)\]/.test(c.text)) || (c?.type === "resource" && String(c.resource?.uri || "").includes("://guidance/"));
function contentText(c) {
	if (!c) return "";
	if (c.type === "text") return c.text;
	if (c.type === "resource_link") return `@${c.name || c.uri}`;
	if (c.type === "resource") return `@${c.resource?.uri || "resource"}`;
	if (c.type === "image") return "[image]";
	return "";
}

// ----- tool rows -----
const VERB = { read: "Read", edit: "Edit", delete: "Delete", move: "Move", search: "Search", execute: "Run", think: "Agent", fetch: "Fetch", switch_mode: "Mode" };
function toolCard(cs, id) {
	let t = cs.view.tools.get(id);
	if (t) return t;
	const block = ensureBlock(cs);
	if (cs.view.seg) {
		finishSeg(cs.view.seg);
		cs.view.seg = null;
	}
	const el = h("div", { class: "tool pending collapsed" });
	const head = h("div", { class: "tool-head" });
	const body = h("div", { class: "tool-body" });
	el.append(head, body);
	head.addEventListener("click", () => {
		el.classList.toggle("collapsed");
		t.userToggled = true;
	});
	block.el.append(el);
	t = { cs, id, el, head, body, data: { title: "", kind: "other", status: "pending", diffs: [], text: "", images: [], rawInput: null, locations: [] }, userToggled: false, ask: null };
	cs.view.tools.set(id, t);
	cs.view.turnTools.push(t);
	return t;
}
function mergeTool(t, u, isUpdate) {
	const d = t.data;
	const m = u._meta;
	if (m?.effect_kind === "subagent") d.subagent = { ...(d.subagent || {}), agent: m.agent || d.subagent?.agent || "", task: m.task || d.subagent?.task || "", childId: m.child_session_id || d.subagent?.childId || "" };
	if (m?.tool_name) d.toolName = m.tool_name;
	if (u.title) d.title = u.title;
	if (u.kind) d.kind = u.kind;
	if (u.status === "in_progress" && d.status !== "in_progress") d.since = t.cs?.view.lastT || Date.now();
	if (u.status) d.status = u.status;
	if (u.rawInput !== undefined && u.rawInput !== null) d.rawInput = u.rawInput;
	if (u.locations) d.locations = u.locations;
	if (Array.isArray(u.content)) {
		const diffs = u.content.filter((c) => c.type === "diff");
		const texts = u.content.filter((c) => c.type === "content" && c.content?.type !== "image").map((c) => contentText(c.content));
		const imgs = u.content.filter((c) => c.type === "content" && c.content?.type === "image").map((c) => c.content);
		if (imgs.length) d.images = imgs;
		if (diffs.length) {
			const seen = new Set();
			d.diffs = diffs.filter((x) => {
				const k = `${x.path}\u0000${x.oldText}\u0000${x.newText}`;
				if (seen.has(k)) return false;
				seen.add(k);
				return true;
			});
		}
		if (texts.length) {
			const joined = texts.join("");
			// Spec says content replaces; Vibe streams shell output as appended deltas. Accept both.
			if (!isUpdate || (d.text && joined.startsWith(d.text))) d.text = joined;
			else if (!d.text.endsWith(joined)) d.text += joined;
		}
	}
}
function diffStat(df) {
	if (df.oldText === null || df.oldText === undefined) return { a: (df.newText || "").replace(/\n$/, "").split("\n").length, d: 0 };
	let a = 0;
	let d = 0;
	for (const [k] of lineDiff(df.oldText.replace(/\n$/, ""), (df.newText || "").replace(/\n$/, ""))) k === "add" ? a++ : k === "del" ? d++ : 0;
	return { a, d };
}
function renderTool(t) {
	const d = t.data;
	const state = d.status === "completed" ? "ok" : d.status === "failed" ? "err" : d.status === "in_progress" ? "running" : "pending";
	t.el.className = `tool ${state}${t.el.classList.contains("collapsed") ? " collapsed" : ""}`;
	const title = d.title || commandOf(d.rawInput) || "Tool call";
	const verb = VERB[d.kind];
	const showVerb = verb && !title.toLowerCase().startsWith(verb.toLowerCase());
	let stat = null;
	if (d.diffs.length) {
		const s = d.diffs.map(diffStat).reduce((x, y) => ({ a: x.a + y.a, d: x.d + y.d }), { a: 0, d: 0 });
		stat = h("span", { class: "stat" }, h("span", { class: "a" }, `+${s.a}`), h("span", { class: "d" }, `-${s.d}`));
	}
	t.head.replaceChildren(
		h("span", { class: "ico" }),
		showVerb ? h("span", { class: "verb" }, verb) : null,
		h("span", { class: "title", title }, title),
		stat,
		h("span", { class: "state" }, d.status === "in_progress" ? (isWaitTool(d) ? "standing by" : "running") : d.status === "pending" && !t.ask ? "" : d.status === "failed" ? "failed" : ""),
		h("span", { class: "chev" }, icon("chev")),
	);
	const parts = [];
	if (d.locations?.length && !d.diffs.length) parts.push(h("div", { class: "loc" }, d.locations.map((l) => `${l.path}${l.line ? `:${l.line}` : ""}`).join("  ")));
	for (const df of d.diffs) parts.push(renderDiff(df));
	for (const im of d.images || []) parts.push(h("img", { class: "tool-img", src: `data:${im.mimeType};base64,${im.data}`, title: "Open full size", onclick: (e) => window.open(e.target.src) }));
	if (d.subagent) parts.push(subagentView(t));
	else if (d.text) parts.push(h("pre", { class: "result" }, d.text.length > 60000 ? `…${d.text.slice(-60000)}` : d.text));
	if (!d.subagent && !d.diffs.length && !d.text && d.rawInput && Object.keys(d.rawInput).length) parts.push(h("div", { class: "label" }, "Input"), h("pre", {}, JSON.stringify(d.rawInput, null, 2)));
	t.body.replaceChildren(...parts);
	if (t.ask) t.el.append(t.ask.el);
	if (!t.userToggled) {
		const expand = (d.kind === "execute" && d.status === "in_progress") || (t.ask && !t.ask.done && d.diffs.length > 0) || (d.images?.length > 0) || (d.subagent?.childId && t.sub?.status !== "done");
		t.el.classList.toggle("collapsed", !expand || !parts.length);
	}
}
// The model each subagent agent runs on, resolved once per agent name from /api/agent-model (the ACP
// stream does not carry the child's model). null = a bare spawn on the session's model, or a failed
// lookup; cards that appear while a lookup is in flight wait for the same answer.
const subagentModels = new Map(); // agent -> model | null
const subagentModelFetches = new Map(); // agent -> Promise, while the first lookup is in flight
function subagentModel(agent, cb) {
	if (subagentModels.has(agent)) return cb(subagentModels.get(agent));
	let p = subagentModelFetches.get(agent);
	if (!p) {
		p = api("GET", `/api/agent-model?agent=${encodeURIComponent(agent)}`)
			.then((r) => r.model || null, () => null)
			.then((m) => {
				subagentModels.set(agent, m);
				subagentModelFetches.delete(agent);
				return m;
			});
		subagentModelFetches.set(agent, p);
	}
	p.then(cb);
}
// What a subagent is doing: its steps, read from Vibe's log of the child session while it runs.
function subagentView(t) {
	const sa = t.data.subagent;
	if (!t.sub) {
		t.sub = { el: h("div", { class: "sub" }), status: "", timer: null, id: "", model: undefined, modelFor: "", last: null };
	}
	const v = t.sub;
	const draw = (r) => {
		v.last = r;
		const rows = (r?.entries || []).map((e) =>
			e.kind === "tool"
				? h("div", { class: `sub-tool${e.failed ? " err" : ""}` }, h("span", { class: "sub-dot" }), h("span", { class: "sub-t" }, e.title), e.subject ? h("span", { class: "sub-s", title: e.subject }, e.subject) : null)
				: e.kind === "thought"
					? h("div", { class: "sub-thought" }, e.text.length > 300 ? `${e.text.slice(0, 300)}…` : e.text)
					: h("div", { class: "sub-text" }, e.text),
		);
		const state = !sa.childId ? "starting" : !r ? "loading…" : !r.found ? "no activity log yet" : r.status === "done" ? "finished" : "working";
		// The model the subagent runs on: its own model, or the session's model for a bare spawn
		// ("generic") or an agent whose model is unknown; omitted while the lookup is still running.
		const sessionModel = (t.cs?.info?.configOptions || []).find((o) => o.category === "model" || o.id === "model")?.currentValue || "";
		const model = v.model || (v.model === null ? sessionModel : "");
		v.el.replaceChildren(
			h("div", { class: "sub-head" }, h("span", { class: "sub-name" }, `Subagent${sa.agent && sa.agent !== "generic" ? ` · ${sa.agent}` : ""}${model ? ` · ${model}` : ""}`), h("span", { class: `sub-state ${state === "working" ? "on" : ""}` }, state)),
			sa.task ? h("div", { class: "sub-task" }, sa.task.length > 400 ? `${sa.task.slice(0, 400)}…` : sa.task, model ? h("span", { class: "muted" }, ` — model: ${model}`) : null) : null,
			...rows,
			!rows.length && sa.childId && r?.found ? h("div", { class: "sub-thought" }, "No steps yet.") : null,
		);
	};
	// Resolve the agent's model once per agent name; the card redraws when the answer arrives.
	if (sa.agent && v.modelFor !== sa.agent) {
		v.modelFor = sa.agent;
		subagentModel(sa.agent, (m) => {
			v.model = m;
			draw(v.last);
		});
	}
	if (sa.childId && v.id !== sa.childId) {
		v.id = sa.childId;
		const poll = async () => {
			v.timer = null;
			let r = null;
			try {
				r = await api("GET", `/api/subagent?id=${encodeURIComponent(v.id)}`);
			} catch {}
			v.status = r?.status || v.status;
			draw(r);
			// Keep following it while it works and the card is on screen; a finished child is read once more and left.
			if (r?.status !== "done" && v.el.isConnected !== false) v.timer = setTimeout(poll, 1500);
			else if (r?.status === "done" && !t.userToggled) t.el.classList.add("collapsed");
		};
		poll();
	} else if (!v.el.childNodes.length) draw(null);
	return v.el;
}
function commandOf(raw) {
	if (!raw) return "";
	return raw.command || raw.cmd || raw.path || raw.file_path || raw.pattern || raw.query || raw.url || "";
}

// Line diff via LCS (bounded), falling back to whole-block replace for large inputs.
function lineDiff(a, b) {
	const A = a.split("\n");
	const B = b.split("\n");
	if (A.length * B.length > 250000) return [...A.map((l) => ["del", l]), ...B.map((l) => ["add", l])];
	const n = A.length;
	const m = B.length;
	const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
	const out = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (A[i] === B[j]) {
			out.push(["ctx", A[i]]);
			i++;
			j++;
		} else if (dp[i + 1][j] >= dp[i][j + 1]) out.push(["del", A[i++]]);
		else out.push(["add", B[j++]]);
	}
	while (i < n) out.push(["del", A[i++]]);
	while (j < m) out.push(["add", B[j++]]);
	return out;
}
function renderDiff(df) {
	const el = h("div", { class: "diff" }, h("div", { class: "file" }, df.path));
	if (df.oldText === null || df.oldText === undefined) {
		el.append(h("div", { class: "newfile" }, "new file"));
		const lines = (df.newText || "").split("\n");
		for (const l of lines.slice(0, 400)) el.append(h("div", { class: "add" }, l));
		if (lines.length > 400) el.append(h("div", { class: "newfile" }, `… ${lines.length - 400} more lines`));
		return el;
	}
	const trim = (x) => x.replace(/\n$/, "");
	const rows = lineDiff(trim(df.oldText), trim(df.newText || ""));
	let run = [];
	const flush = () => {
		if (run.length > 6) {
			for (const r of run.slice(0, 2)) el.append(h("div", { class: "ctx" }, r));
			el.append(h("div", { class: "sep" }, `  ⋯ ${run.length - 4} unchanged lines`));
			for (const r of run.slice(-2)) el.append(h("div", { class: "ctx" }, r));
		} else for (const r of run) el.append(h("div", { class: "ctx" }, r));
		run = [];
	};
	for (const [k, l] of rows) {
		if (k === "ctx") run.push(l);
		else {
			flush();
			el.append(h("div", { class: k }, l));
		}
	}
	flush();
	return el;
}

// ----- "Open in canvas" card: pages, slides and documents a turn made in Work or Code -----
function madeFiles(cs, tools) {
	const out = new Map();
	const add = (p) => {
		const full = p && joinPath(cs.info.cwd, String(p));
		if (full && full.toLowerCase().startsWith(cs.info.cwd.toLowerCase())) out.set(full.toLowerCase(), full);
	};
	for (const t of tools) {
		const d = t.data;
		if (d.status !== "completed") continue;
		for (const df of d.diffs) if (/\.(html?|svg|sheet\.json|tex)$/i.test(df.path)) add(df.path);
		const made = /(?:^|\n)(?:Made|Wrote) (.+?\.(?:pptx|docx|xlsx|pdf|png|jpe?g|svg))\b/.exec(d.text || "");
		if (made && /make_(slides|document|sheet|image)|create_pdf|edit_pdf/.test(`${d.title} ${d.toolName || ""}`)) add(made[1]);
	}
	// The design source and its result are one thing.
	const all = [...out.values()];
	const stem = (p) => p.replace(/\.[^.\\/]+$/, "").replace(/\.(slides|document|sheet)$/, "").toLowerCase();
	const source = (p) => /\.(html?|sheet\.json|tex)$/i.test(p);
	// Of a LaTeX document, the main file stands for its parts.
	const main = all.find((p) => /[\\/]main\.tex$/i.test(p));
	if (main) return madeOnly(all.filter((p) => p === main || !/\.tex$/i.test(p)), source, stem);
	return madeOnly(all, source, stem);
}
function madeOnly(all, source, stem) {
	return all.filter((p) => !source(p) || !all.some((q) => q !== p && !source(q) && stem(q) === stem(p)));
}
function renderMade(cs, ended) {
	const files = madeFiles(cs, cs.view.turnTools);
	if (!ended) cs.view.turnTools = [];
	if (!files.length || spaceOf(cs.info) === "canvas") return;
	const rel = (p) => p.slice(cs.info.cwd.length).replace(/^[\\/]/, "");
	cs.el.append(
		h(
			"div",
			{ class: "made" },
			...files.slice(-4).map((p) => h("div", { class: "made-row" }, icon(/pptx$/i.test(p) ? "slides" : /(xlsx|sheet\.json)$/i.test(p) ? "table" : /(png|jpe?g)$/i.test(p) ? "image" : /svg$/i.test(p) ? "shapes" : /html?$|svg$/i.test(p) ? "globe" : "file"), h("button", { class: "made-name", title: `${p}\nClick to look at it in the side panel`, onclick: () => (/html?$|svg$|sheet\.json$/i.test(p) ? canvas.open(cs, p) : openDoc(p, 1)) }, rel(p)), h("button", { class: "btn", title: "A large preview with the chat beside it: click on things to say what should change", onclick: () => canvas.open(cs, p) }, "Open in canvas"))),
		),
	);
}

// ----- changed-files card (end of turn) -----
function renderChanges(cs) {
	const changes = [];
	for (const t of cs.view.turnTools) if (t.data.status === "completed") for (const df of t.data.diffs) changes.push({ df, tool: t });
	cs.view.turnTools = [];
	if (!changes.length) return;
	const files = new Map();
	for (const { df, tool } of changes) {
		const s = diffStat(df);
		const f = files.get(df.path) || { path: df.path, a: 0, d: 0, tool };
		f.a += s.a;
		f.d += s.d;
		files.set(df.path, f);
	}
	const tot = [...files.values()].reduce((x, y) => ({ a: x.a + y.a, d: x.d + y.d }), { a: 0, d: 0 });
	const rel = (p) => (cs.info.cwd && p.toLowerCase().startsWith(cs.info.cwd.toLowerCase()) ? p.slice(cs.info.cwd.length).replace(/^[\\/]/, "") : p);
	const list = h("div", { class: "changes-list hidden" });
	const fileRows = [...files.values()];
	for (const f of fileRows)
		list.append(
			h("div", { class: "f", title: f.path, onclick: () => openPanel("changes", f.path) }, h("span", { class: "p" }, rel(f.path)), h("span", { class: "a" }, `+${f.a}`), h("span", { class: "d" }, `-${f.d}`)),
		);
	const card = h("div", { class: "changes" });
	const moreBtn = h("button", { class: "btn", onclick: () => (list.classList.toggle("hidden"), (moreBtn.textContent = list.classList.contains("hidden") ? "Show files" : "Hide files")) }, "Show files");
	const undoBtn = h(
		"button",
		{
			class: "btn",
			title: "Restore these files to how they were before this turn",
			onclick: async () => {
				const ok = await confirmDialog("Undo these changes?", `${files.size} file${files.size > 1 ? "s" : ""} will be restored to how they were before this turn. Files changed since then are skipped.`, "Undo changes");
				if (!ok) return;
				try {
					const r = await api("POST", `/api/sessions/${sid(cs)}/revert`, { changes: changes.map(({ df }) => ({ path: df.path, oldText: df.oldText ?? null, newText: df.newText ?? "" })) });
					if (r.conflicts?.length) toast(`Restored ${r.reverted.length}; skipped ${r.conflicts.length} changed since: ${r.conflicts.map(basename).join(", ")}`, "error");
					else toast(`Restored ${r.reverted.length} file${r.reverted.length === 1 ? "" : "s"}`);
					if (r.reverted.length) {
						card.classList.add("reverted");
						undoBtn.disabled = true;
						undoBtn.textContent = "Undone";
					}
				} catch (e) {
					toast(e.message, "error");
				}
			},
		},
		icon("undo"),
		" Undo",
	);
	card.append(h("div", { class: "changes-head" }, h("b", {}, `Changed ${files.size} file${files.size > 1 ? "s" : ""}`), h("span", { class: "stat" }, h("span", { class: "a" }, `+${tot.a}`), h("span", { class: "d" }, `-${tot.d}`)), h("span", { class: "spacer" }), undoBtn, moreBtn), list);
	cs.el.append(card);
}

// ----- permission & elicitation -----
function renderPending(cs, p, live) {
	if (cs.view.asks.has(p.rpcId)) return;
	if (p.method === "session/request_permission") {
		const tc = p.params.toolCall || {};
		const t = toolCard(cs, tc.toolCallId || `perm_${p.rpcId}`);
		mergeTool(t, tc, true);
		const opts = p.params.options || [];
		const el = h("div", { class: "ask" });
		const ask = { el, p, resolve: null };
		const btns = h("div", { class: "btns" });
		opts.forEach((o, i) => {
			const cls = o.kind?.startsWith("allow") ? (o.kind === "allow_once" ? "allow" : "") : "reject";
			btns.append(h("button", { class: cls, "data-opt": o.optionId, onclick: () => answerPermission(cs, p, o) }, o.name, i < 9 ? h("kbd", {}, String(i + 1)) : null));
		});
		const once = opts.find((o) => o.kind === "allow_once");
		if (once && !opts.some((o) => o.kind === "allow_always")) btns.append(h("button", { class: "", title: "Add a permission rule (Settings › Permissions) and allow", onclick: () => alwaysAllow(cs, p, once, t.data) }, "Always allow…"));
		el.append(h("div", { class: "q" }, permissionQuestion(t.data)), btns);
		ask.resolve = (label) => {
			el.className = "ask resolved";
			el.replaceChildren(h("div", { class: "done" }, label));
			ask.done = true;
		};
		t.ask = ask;
		cs.view.asks.set(p.rpcId, ask);
		renderTool(t);
		if (live) {
			notify("Approval needed", t.data.title || "The agent wants to run a tool.");
			if (cs.id === S.active) setTimeout(() => btns.querySelector("button.allow")?.focus(), 30);
		}
	} else if (p.method === "elicitation/create") {
		ensureBlock(cs);
		const el = renderElicitation(cs, p);
		cs.view.block.el.append(el.el);
		cs.view.asks.set(p.rpcId, el);
		if (live) notify("Question from the agent", p.params.message || "The agent needs your input.");
	}
	autoscroll(true);
}
function permissionQuestion(d) {
	const what = d.title || commandOf(d.rawInput) || "this tool";
	if (d.kind === "edit") return `Allow edits to ${basename(d.locations?.[0]?.path || d.diffs?.[0]?.path || "") || "this file"}?`;
	if (d.kind === "execute") return "Allow this command?";
	if (d.kind === "delete") return `Allow deleting ${basename(d.locations?.[0]?.path || "") || "this file"}?`;
	return `Allow ${what}?`;
}
function rulePattern(d) {
	const cmd = commandOf(d.rawInput);
	if (d.kind === "execute" && cmd) return `${cmd.trim().split(/\s+/)[0]}*`;
	const path = d.locations?.[0]?.path || d.rawInput?.path || d.rawInput?.file_path;
	if (path) return d.kind === "edit" || d.kind === "read" ? `${path.replace(/[\\/][^\\/]*$/, "")}*` : path;
	return d.title || "*";
}
async function alwaysAllow(cs, p, option, d) {
	const pat = h("input", { type: "text", class: "mono", value: rulePattern(d), spellcheck: "false" });
	const kind = ["execute", "edit", "read", "fetch", "search", "delete"].includes(d.kind) ? d.kind : "any";
	const save = async () => {
		const pattern = pat.value.trim();
		if (!pattern) return;
		closeModal();
		if (!(await saveSettings({ permissionRules: [...(S.settings?.permissionRules || []), { decision: "allow", kind, pattern }] }))) return;
		toast(`Rule added: allow ${kind === "any" ? "" : `${kind} `}${pattern}`);
		answerPermission(cs, p, option);
	};
	pat.addEventListener("keydown", (e) => e.key === "Enter" && save());
	openModal(h("h2", {}, "Always allow"), h("p", { class: "muted", style: "margin:0" }, `Matching ${kind === "any" ? "tool calls" : `${(VERB[kind] || kind).toLowerCase()} requests`} are allowed without asking, in every session. * is a wildcard. Edit rules in Settings › Permissions.`), h("div", { class: "row-f" }, pat), h("div", { class: "modal-foot" }, h("button", { class: "secondary", onclick: closeModal }, "Cancel"), h("button", { class: "btn primary", onclick: save }, "Add rule and allow")));
	setTimeout(() => pat.focus(), 30);
}
async function answerPermission(cs, p, option) {
	try {
		await api("POST", `/api/sessions/${sid(cs)}/respond`, { rpcId: p.rpcId, result: { outcome: { outcome: "selected", optionId: option.optionId } } });
	} catch (e) {
		toast(e.message, "error");
	}
}
function renderElicitation(cs, p) {
	const params = p.params || {};
	const schema = params.requestedSchema || params.mode?.requestedSchema || { properties: {} };
	const form = h("form", { class: "elicit" });
	const getters = {};
	if (params.message && params.message !== "User input required") form.append(h("div", { class: "q" }, params.message));
	for (const [key, prop] of Object.entries(schema.properties || {})) {
		const fs = h("fieldset", {});
		if (prop.title) fs.append(h("legend", {}, prop.title));
		if (prop.description) fs.append(h("div", { class: "desc" }, prop.description));
		const name = `f_${p.rpcId}_${key}`;
		const single = prop.oneOf || (prop.enum && prop.enum.map((v) => ({ const: v, title: v })));
		const multi = prop.type === "array" ? prop.items?.anyOf || prop.items?.oneOf || (prop.items?.enum || []).map((v) => ({ const: v, title: v })) : null;
		if (multi) {
			for (const o of multi) fs.append(h("label", { class: "opt" }, h("input", { type: "checkbox", name, value: o.const }), o.title || o.const));
			getters[key] = () => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((x) => x.value);
		} else if (single) {
			single.forEach((o, i) => fs.append(h("label", { class: "opt" }, h("input", { type: "radio", name, value: o.const, checked: i === 0 }), o.title || o.const)));
			const other = h("input", { type: "text", placeholder: "Or type your own answer…" });
			fs.append(other);
			getters[key] = () => other.value.trim() || form.querySelector(`input[name="${name}"]:checked`)?.value;
		} else if (prop.type === "boolean") {
			const cb = h("input", { type: "checkbox", checked: !!prop.default });
			fs.append(h("label", { class: "opt" }, cb, "Yes"));
			getters[key] = () => cb.checked;
		} else {
			const inp = h("input", { type: "text", value: prop.default ?? "" });
			fs.append(inp);
			getters[key] = () => (prop.type === "number" || prop.type === "integer" ? Number(inp.value) : inp.value);
		}
		form.append(fs);
	}
	if (schema.description) form.append(h("div", { class: "desc" }, schema.description));
	const send = async (result) => {
		try {
			await api("POST", `/api/sessions/${sid(cs)}/respond`, { rpcId: p.rpcId, result });
		} catch (e) {
			toast(e.message, "error");
		}
	};
	form.append(h("div", { class: "btns" }, h("button", { type: "submit", class: "btn primary" }, "Submit"), h("button", { type: "button", class: "btn", onclick: () => send({ action: "decline" }) }, "Decline")));
	form.addEventListener("submit", (e) => {
		e.preventDefault();
		const content = {};
		for (const [k, g] of Object.entries(getters)) content[k] = g();
		send({ action: "accept", content });
	});
	const ask = {
		el: form,
		p,
		resolve: (label) => {
			form.classList.add("resolved");
			for (const x of form.querySelectorAll("input,button")) x.disabled = true;
			form.querySelector(".btns")?.replaceWith(h("div", { class: "note" }, label));
			ask.done = true;
		},
	};
	return ask;
}
function resolveAsk(cs, rpcId, label) {
	const a = cs.view.asks.get(rpcId);
	if (a && !a.done) a.resolve(label);
}
function answerLabel(ev) {
	const r = ev.result || {};
	if (ev.method === "session/request_permission") {
		if (r.outcome?.outcome !== "selected") return "Cancelled";
		return `Answered: ${r.outcome.optionId.replace(/_/g, " ")}`;
	}
	if (r.action === "accept") return `Answered: ${Object.values(r.content || {}).map((v) => (Array.isArray(v) ? v.join(", ") : v)).join(" · ")}`;
	return r.action === "decline" ? "Declined" : "Cancelled";
}

// ----- event application -----
function applyEvent(cs, ev, live) {
	switch (ev.kind) {
		case "user":
			renderMade(cs);
			if (cs.held?.length && !ev.auto) {
				cs.held = [];
				if (cs.id === S.active) renderQueue();
			}
			if (ev.midTurn) {
				addUserBubble(cs, ev.text, { messageId: ev.messageId });
				cs.el.append(h("div", { class: "msg-auto" }, "Read by the agent while it worked"));
				break;
			}
			if (ev.auto) {
				endBlock(cs);
				cs.el.append(h("div", { class: "msg-auto" }, typeof ev.auto === "string" ? ev.auto : "↻ Continue (sent automatically: the agent had stopped mid-step)"));
			} else addUserBubble(cs, ev.text, { images: ev.images, pics: ev.pics, files: ev.files, messageId: ev.messageId, t: ev.t });
			cs.view.turnPending = true;
			cs.view.turnTools = [];
			break;
		case "update":
			cs.view.lastT = ev.t;
			applyUpdate(cs, ev.update, live);
			break;
		case "pending":
			renderPending(cs, ev, live && !ev.auto);
			break;
		case "pending_answer": {
			const a = cs.view.asks.get(ev.rpcId);
			if (a) {
				let label = answerLabel(ev);
				if (ev.method === "session/request_permission") {
					const opt = (a.p.params.options || []).find((o) => o.optionId === ev.result?.outcome?.optionId);
					if (opt) label = `${opt.kind?.startsWith("reject") ? "✕" : "✓"} ${opt.name}`;
					if (ev.auto) label = ev.auto === "allow" ? "✓ Allowed by a permission rule" : ev.auto === "plan" ? "✕ Refused: plan mode is on" : "✕ Denied by a permission rule";
				}
				resolveAsk(cs, ev.rpcId, label);
			}
			break;
		}
		case "turn_end": {
			const last = cs.view.block?.el;
			endBlock(cs);
			cs.view.turnPending = false;
			for (const [id, a] of cs.view.asks) if (!a.done) resolveAsk(cs, id, "Cancelled");
			for (const t of cs.view.tools.values())
				if ((t.data.status === "pending" || t.data.status === "in_progress") && ev.stopReason === "cancelled") {
					t.data.status = "failed";
					t.data.text ||= "Cancelled";
					renderTool(t);
				}
			renderMade(cs, true);
			renderChanges(cs);
			if (live) canvas.turnEnded(cs);
			// Plan mode: a finished turn is a plan to approve.
			if (cs.info.planMode && ev.stopReason === "end_turn" && last) cs.planReady = true;
			if (last && ev.stopReason === "end_turn") {
				const text = [...last.querySelectorAll(":scope > .md")].map((m) => m.innerText).join("\n\n");
				if (text) last.append(h("div", { class: "turn-foot" }, h("button", { class: "icon-btn", title: "Copy response", onclick: (e) => navigator.clipboard.writeText(text).then(() => toast("Copied")) }, icon("copy"))));
			}
			if (ev.stopReason !== "end_turn") {
				const msg = ev.error ? `Error: ${ev.error}` : { cancelled: "Interrupted", max_tokens: "Stopped: token limit reached", max_turn_requests: "Stopped: turn limit reached", refusal: "The agent declined this request" }[ev.stopReason] || `Stopped (${ev.stopReason})`;
				cs.el.append(h("div", { class: `note ${ev.limited ? "limit" : ev.error ? "err" : "warn"}` }, ev.limited === "allowance" ? `${ev.error.replace(/^Error: /, "")} You can switch to pay-as-you-go in your Mistral account settings.` : msg));
				if (ev.authRequired && live) showSignIn(cs.info.agent);
			}
			if (live) {
				refreshAccount();
				if (S.settings?.sound) chime();
				if (document.hidden || cs.id !== S.active) notify("Turn finished", cs.info.title || "The agent is done.");
				if (cs.id !== S.active) cs.unread = true;
				setTimeout(() => drainQueue(cs), 50);
			}
			break;
		}
		case "note":
			cs.el.append(h("div", { class: `note ${ev.level || ""}` }, ev.text));
			break;
	}
}
function applyUpdate(cs, u, live) {
	switch (u.sessionUpdate) {
		case "user_message_chunk": {
			if (isGuidance(u.content)) break; // app-added guidance, not something you typed
			const text = contentText(u.content);
			const att = attachedFileOf(u.content);
			if (att) {
				if (!cs.view.userBubble || cs.view.block) addUserBubble(cs, "", { messageId: u.messageId });
				let row = cs.view.userBubble.querySelector(":scope > .user-files");
				if (!row) cs.view.userBubble.append((row = h("div", { class: "user-files" })));
				row.append(fileChip(att));
				break;
			}
			if (cs.view.userBubble && !cs.view.block) {
				markBubble(cs, cs.view.userBubble, u.messageId);
				if (u.content?.type === "image" && u.content.data) {
					let row = cs.view.userBubble.querySelector(":scope > .user-pics");
					if (!row) cs.view.userBubble.append((row = h("div", { class: "user-pics" })));
					row.append(userPic(u.content));
				} else if (u.content?.type === "resource_link" || u.content?.type === "image") cs.view.userBubble.append(h("span", { class: "user-chip" }, text));
				else cs.view.userBubble.append(text);
			} else {
				const pic = u.content?.type === "image" && u.content.data ? u.content : null;
				renderMade(cs);
				addUserBubble(cs, pic ? "" : text, { messageId: u.messageId, pics: pic ? [pic] : undefined });
				cs.view.turnTools = [];
			}
			break;
		}
		case "agent_message_chunk":
			appendText(cs, "text", u.messageId, contentText(u.content));
			break;
		case "agent_thought_chunk":
			appendText(cs, "thought", u.messageId, contentText(u.content));
			break;
		case "tool_call": {
			const t = toolCard(cs, u.toolCallId);
			mergeTool(t, u, false);
			renderTool(t);
			if (live && cs.id === S.active && !canvas.active() && /browser_(navigate|screenshot|click|type|press|scroll|read|console|evaluate)/.test(`${t.data.title} ${JSON.stringify(t.data.rawInput || {})}`)) openPanel("browser");
			break;
		}
		case "tool_call_update": {
			const t = toolCard(cs, u.toolCallId);
			mergeTool(t, u, true);
			scheduleRender(() => renderTool(t));
			if (live && cs.id === S.active && u.status === "completed" && t.data.diffs.length) schedulePanel();
			break;
		}
		default:
			break; // plan / usage / commands / config are shown from session info
	}
	if (live && cs.id !== S.active) cs.unread = true;
}
function rebuild(cs, log) {
	cs.el.replaceChildren();
	cs.view = freshView();
	for (const ev of log) applyEvent(cs, ev, false);
	for (const p of cs.info.pending || []) renderPending(cs, p, false);
	if (cs.info.busy) cs.view.turnPending = true;
	else renderMade(cs);
	for (const seg of cs.el.querySelectorAll(".cursor")) seg.classList.remove("cursor");
	cs.view.seg?.render?.();
}
async function loadLog(cs) {
	const r = await api("GET", `/api/sessions/${sid(cs)}/log`);
	cs.info = r.session;
	rebuild(cs, r.log);
}

// ---------------- chrome ----------------
function setActive(id) {
	if (id !== F.id) closeFind();
	const prev = activeCs();
	if (prev) prev.draft = $("#input").value;
	S.active = id;
	const cs = activeCs();
	for (const x of S.sessions.values()) x.el.style.display = x.id === id ? "" : "none";
	if (cs) {
		cs.unread = false;
		if (spaceOf(cs.info) !== S.space) setSpace(spaceOf(cs.info), true);
		$("#input").value = cs.draft || "";
	} else $("#input").value = "";
	autosize();
	renderAll();
	followNewest();
	$("#input").focus();
	panelSessionChanged();
}
function setSpace(space, keepActive) {
	S.space = space;
	localStorage.setItem("acp-space", space);
	if (!keepActive && activeCs() && spaceOf(activeCs().info) !== space) {
		const next = S.order.map((id) => S.sessions.get(id)).find((c) => spaceOf(c.info) === space);
		return setActive(next ? next.id : null);
	}
	renderAll();
}
function renderAll() {
	$("#main").classList.toggle("empty", !activeCs());
	for (const b of $("#spaceSwitch").children) b.classList.toggle("on", b.dataset.space === S.space);
	renderSidebar();
	renderTop();
	renderHero();
	renderPlan();
	renderComposer();
	renderUnderbar();
	renderBanner();
	canvas.render();
}

function dotClass(cs) {
	if (!cs) return "dot";
	const a = agentOf(cs);
	if (a && a.status === "exited") return "dot dead";
	if (cs.info.pending?.length) return "dot wait";
	if (cs.info.busy) return "dot busy";
	if (cs.unread) return "dot unread";
	return "dot";
}
// Sessions shown in the sidebar: saved history plus open sessions not yet listed, in the current space.
function sidebarItems() {
	const q = new Map();
	for (const it of S.history) q.set(it.sessionId, { ...it });
	for (const id of S.order) {
		const cs = S.sessions.get(id);
		if (!q.has(id)) q.set(id, { sessionId: id, title: cs.info.title, cwd: cs.info.cwd, copy: cs.info.copy, branchOf: cs.info.branchOf, updatedAt: new Date().toISOString(), open: true });
		else if (cs.info.title) q.get(id).title = cs.info.title;
	}
	return [...q.values()].filter((it) => spaceOf(it) === S.space).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}
function sessionRow(it) {
	const cs = S.sessions.get(it.sessionId);
	const more = h("button", { class: "more", title: "More", onclick: (e) => (e.stopPropagation(), sessionMenu(e.currentTarget, it)) }, icon("dots"));
	return h("button", { class: `row${it.sessionId === S.active ? " active" : ""}`, title: it.title || "", onclick: () => openHistory(it) }, cs ? h("span", { class: dotClass(cs) }) : null, it.copy ? h("span", { class: "row-mark", title: it.copy.gone ? "Its copy of the project was removed" : `Own copy, branch ${it.copy.branch}` }, icon("copy")) : it.branchOf ? h("span", { class: "row-mark", title: `Branched from “${it.branchOf.title}”` }, icon("branch")) : null, h("span", { class: "t" }, it.title || "New session"), h("span", { class: "when" }, ago(it.updatedAt)), more);
}
function renderSidebar() {
	const list = $("#sideList");
	const items = sidebarItems();
	list.replaceChildren();
	if (S.space !== "code") {
		list.append(h("div", { class: "side-label" }, "Recents"));
		for (const it of items.slice(0, 80)) list.append(sessionRow(it));
		if (!items.length) list.append(h("div", { class: "empty-side" }, S.space === "canvas" ? "Nothing made yet" : "No chats yet"));
	} else {
		const groups = new Map();
		for (const p of S.config?.recentProjects || []) groups.set(p.toLowerCase(), { cwd: p, items: [] });
		if (S.draftCwd && !groups.has(S.draftCwd.toLowerCase())) groups.set(S.draftCwd.toLowerCase(), { cwd: S.draftCwd, items: [] });
		const hidden = S.config?.hiddenProjects || [];
		for (const it of items) {
			const home = it.copy?.project || it.cwd || ""; // sessions in a copy are listed with their project
			const k = home.toLowerCase();
			if (hidden.some((p) => samePath(p, home)) && !S.sessions.has(it.sessionId)) continue;
			if (!groups.has(k)) groups.set(k, { cwd: home, items: [] });
			groups.get(k).items.push(it);
		}
		list.append(h("div", { class: "side-label" }, "Projects"));
		for (const g of groups.values()) {
			const closed = S.closedProjects.has(g.cwd.toLowerCase());
			const box = h("div", { class: `proj${closed ? " closed" : ""}` });
			const head = h(
				"div",
				{ class: "proj-head", title: g.cwd, onclick: () => toggleProject(g.cwd) },
				h("span", { class: "chev" }, icon("chev-down")),
				h("span", { class: "t" }, basename(g.cwd) || g.cwd),
				h("button", { class: "add", title: "Project options", onclick: (e) => (e.stopPropagation(), projectMenu(e.currentTarget, g.cwd)) }, icon("dots")),
				h("button", { class: "add", title: `New session in ${basename(g.cwd)}`, onclick: (e) => (e.stopPropagation(), newSession(g.cwd)) }, icon("plus")),
			);
			const its = h("div", { class: "proj-items" }, ...g.items.slice(0, 30).map(sessionRow));
			if (!g.items.length) its.append(h("div", { class: "empty-side" }, "No sessions"));
			box.append(head, its);
			list.append(box);
		}
		if (!groups.size) list.append(h("div", { class: "empty-side" }, "Open a folder to start"));
	}
	renderFoot();
}
function projectMenu(anchor, cwd) {
	popover(anchor, () => [
		h("div", { class: "ph", title: cwd }, basename(cwd) || cwd),
		pi("New session here", () => newSession(cwd), { icon: "plus" }),
		pi("Copy path", () => navigator.clipboard.writeText(cwd).then(() => toast("Path copied")), { icon: "copy" }),
		h("hr"),
		pi("Hide project and its sessions", () => removeProject(cwd), { icon: "x", sub: "Nothing is deleted. Show it again in Settings › Projects, or find its sessions with Ctrl+K" }),
	]);
}
async function removeProject(cwd) {
	try {
		const r = await api("POST", "/api/projects/remove", { cwd });
		S.config.recentProjects = r.recentProjects;
		S.config.hiddenProjects = r.hiddenProjects;
		for (const cs of [...S.sessions.values()]) if (samePath(cs.info.cwd, cwd) && !cs.info.busy) await closeSession(cs.id);
		if (samePath(S.draftCwd, cwd)) S.draftCwd = S.config.recentProjects[0] || null;
		renderAll();
		toast(`${basename(cwd)} hidden. Settings › Projects shows it again.`);
	} catch (e) {
		toast(e.message, "error");
	}
}
function toggleProject(cwd) {
	const k = cwd.toLowerCase();
	S.closedProjects.has(k) ? S.closedProjects.delete(k) : S.closedProjects.add(k);
	localStorage.setItem("acp-closed-projects", JSON.stringify([...S.closedProjects]));
	renderSidebar();
}
function renderFoot() {
	const id = currentAgentId();
	const a = S.agents.get(id);
	const foot = $("#sideFoot");
	if (!a) return foot.replaceChildren();
	const status = { ready: "Connected", starting: "Starting…", exited: "Stopped", missing: "Not installed", stopped: "Idle" }[a.status] || a.status;
	const acc = S.account?.account;
	const budget = acc?.budget;
	const name = S.account?.identity?.name || a.agentInfo?.title || a.name;
	const plan = acc?.plan ? acc.plan.title || cap(acc.plan.name) : null;
	const sub = a.status !== "ready" ? status : [plan, budget ? `${Math.round(budget.usagePercentage)}% used` : null].filter(Boolean).join(" · ") || (a.agentInfo?.version ? `${status} · v${a.agentInfo.version}` : status);
	foot.replaceChildren(
		budget ? quotaBar(budget) : null,
		h(
			"button",
			{ class: "acct", onclick: (e) => accountMenu(e.currentTarget) },
			h("span", { class: "avatar" }, (name || "?").slice(0, 1).toUpperCase()),
			h("span", { class: "who" }, h("b", {}, name), h("span", {}, sub)),
			h("span", { class: `status-dot ${a.status}`, title: status }),
		),
	);
}
function currentAgentId() {
	return activeCs()?.info.agent || S.config?.defaultAgent || "vibe";
}

function renderTop() {
	const cs = activeCs();
	$("#sessionTitle").textContent = cs ? cs.info.title || "New session" : "";
	$("#sessionSub").textContent = cs && spaceOf(cs.info) === "code" ? basename(cs.info.copy?.project || cs.info.cwd) : "";
	$("#expandBtn").classList.toggle("hidden", !$("#app").classList.contains("collapsed"));
}
function greeting() {
	const hr = new Date().getHours();
	return hr < 5 ? "Still up?" : hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
}
function renderHero() {
	if (activeCs()) return;
	const work = S.space === "work";
	if (S.space === "canvas") return renderCanvasStart();
	$("#heroTitle").textContent = work ? greeting() : "What are we building?";
	const a = S.agents.get(S.config?.defaultAgent);
	$("#heroSub").textContent = a?.status === "missing" ? a.error : work ? "Chat with web search and your connectors. Your files stay untouched." : S.draftCwd ? `New session in ${S.draftCwd}` : "Pick a project folder below, then describe the task.";
	const chips = work
		? [
				["globe", "Search the web", "Search the web for "],
				["search", "Find in my conversations", "Look through my Le Chat conversations for "],
				["copy", "Summarize", "Summarize this for me:\n"],
				["check", "Plan my day", "Help me plan my day. Here's what I have: "],
			]
		: [
				["search", "Explain this codebase", "Give me an overview of this codebase: structure, main modules and how they fit together."],
				["shield", "Find and fix a bug", "Find and fix the bug where "],
				["check", "Write tests", "Write tests for "],
				["slash", "/init", "/init"],
			];
	$("#chips").replaceChildren(
		...chips.map(([ic, label, text]) =>
			h("button", { onclick: () => (($("#input").value = text), autosize(), $("#input").focus(), $("#input").setSelectionRange(text.length, text.length)) }, icon(ic), label),
		),
	);
}
// Canvas without a project: what do you want to make?
let stylesAt = 0;
async function loadStyles() {
	stylesAt = Date.now();
	const was = JSON.stringify(S.canvasStyles);
	S.canvasStyles = await api("GET", "/api/styles").then((r) => r.styles, () => []);
	if (!S.canvasStyles.some((s) => s.id === S.canvasStyle)) S.canvasStyle = "";
	if (JSON.stringify(S.canvasStyles) !== was && S.space === "canvas" && !activeCs()) renderHero();
}
function renderCanvasStart() {
	$("#heroTitle").textContent = "What do you want to make?";
	const a = S.agents.get(S.config?.defaultAgent);
	const kind = CANVAS_KINDS.find((k) => k.id === S.canvasKind);
	$("#heroSub").textContent = a?.status === "missing" ? a.error : "You see it grow next to the chat. Click on anything to say what should change.";
	$("#chips").replaceChildren(
		h(
			"div",
			{ class: "cv-kinds", role: "radiogroup", "aria-label": "What to make" },
			...CANVAS_KINDS.map((k) =>
				h("button", { class: `cv-kind${k === kind ? " on" : ""}`, role: "radio", "aria-checked": String(k === kind), onclick: () => ((S.canvasKind = k.id), renderHero(), renderComposer(), $("#input").focus()) }, icon(k.icon), h("b", {}, k.name), h("small", {}, k.sub)),
			),
		),
		h("button", { class: "cv-sample", title: "Put this into the message box", onclick: () => (($("#input").value = kind.sample), autosize(), renderComposer(), $("#input").focus()) }, `Try: ${kind.sample}`),
		S.canvasStyles?.length
			? h("button", { class: "cv-look", title: "Start with a look you saved", onclick: (e) => popover(e.currentTarget, () => [pi("A new style", () => ((S.canvasStyle = ""), renderHero()), { check: !S.canvasStyle, sub: "The agent designs one that fits" }), h("hr"), ...S.canvasStyles.map((s) => pi(s.name, () => ((S.canvasStyle = s.id), renderHero()), { check: S.canvasStyle === s.id })), h("hr"), pi("Manage styles…", () => canvas.manageStyles(loadStyles), { icon: "gear" })]) }, icon("palette"), `Style: ${S.canvasStyles.find((s) => s.id === S.canvasStyle)?.name || "new"}`, icon("chev-down"))
			: null,
	);
	if (Date.now() - stylesAt > 3000) loadStyles();
}
function renderPlan() {
	const cs = activeCs();
	const panel = $("#planPanel");
	const plan = cs?.info.plan;
	if (!plan?.length) return panel.classList.add("hidden");
	const done = plan.filter((e) => e.status === "completed").length;
	const mark = { completed: "✓", in_progress: "▸", pending: "○" };
	panel.classList.remove("hidden");
	panel.replaceChildren(
		h("div", { class: "ph", onclick: () => panel.classList.toggle("collapsed") }, h("span", {}, `Tasks · ${done} of ${plan.length} done`), h("span", {}, "▾")),
		h("ul", {}, ...plan.map((e) => h("li", { class: e.status }, h("span", { class: "b" }, mark[e.status] || "○"), h("span", {}, e.content)))),
	);
}

function selectOptions(opt) {
	const flat = [];
	for (const o of opt.options || []) {
		if (Array.isArray(o.options)) for (const x of o.options) flat.push({ ...x, group: o.name || o.group });
		else flat.push(o);
	}
	return flat;
}
const optById = (cs, pred) => (cs ? cs.info.configOptions || [] : draftOptions()).find(pred);
// Before the first message there is no session yet: the composer shows the options a new session
// had last time (cached per space) and keeps your picks until the session is created.
const draftCfg = { code: {}, work: {}, canvas: {} };
// Vibe's slash commands (built-ins and skills) arrive with a session; the last list is remembered
// per space so the / menu works before the first message too.
function cacheAgentCommands(space, commands) {
	if (commands?.length) localStorage.setItem(`acp-cmds-${space}`, JSON.stringify(commands.map((c) => ({ name: c.name, description: c.description || "" }))));
}
function cachedAgentCommands(space) {
	try {
		const list = JSON.parse(localStorage.getItem(`acp-cmds-${space}`) || "[]");
		return Array.isArray(list) ? list : [];
	} catch {
		return [];
	}
}
// Skills installed in ~/.vibe/skills, ~/.agents/skills and the project, fetched once per project
// (again after Settings › Skills changes them). The menu redraws when they arrive.
const skillCache = new Map();
function diskSkills(cwd) {
	const key = cwd || "";
	const hit = skillCache.get(key);
	if (hit && Date.now() - hit.at < 60000) return hit.list;
	if (!hit?.loading) {
		skillCache.set(key, { at: hit?.at || 0, list: hit?.list || [], loading: true });
		api("GET", `/api/skills?cwd=${encodeURIComponent(cwd || "")}`)
			.then((r) => {
				skillCache.set(key, { at: Date.now(), list: r.skills.map((k) => ({ name: k.name, description: k.description })) });
				if (!$("#suggest").classList.contains("hidden") && sug.kind === "cmd") updateSuggest();
			})
			.catch(() => skillCache.set(key, { at: Date.now(), list: [] }));
	}
	return hit?.list || [];
}
function cacheOptions(space, options, force) {
	const key = `acp-opts-${space}`;
	if (options?.length && (force || !localStorage.getItem(key))) localStorage.setItem(key, JSON.stringify(options));
}
function draftOptions() {
	let cached = null;
	try {
		cached = JSON.parse(localStorage.getItem(`acp-opts-${S.space}`) || localStorage.getItem("acp-opts-code") || "null");
	} catch {}
	if (!Array.isArray(cached)) return [];
	const picks = draftCfg[S.space];
	const defaults = S.space === "work" ? S.settings?.newWorkSession : S.settings?.newSession;
	return withDefaults(cached, defaults).filter((o) => !(S.space === "work" && o.id === "agent")).map((o) => (picks[o.id] !== undefined ? { ...o, currentValue: picks[o.id] } : o));
}
function modeOption(cs) {
	const co = optById(cs, (o) => o.category === "mode" || o.id === "mode");
	if (co) return { kind: "config", id: co.id, current: co.currentValue, options: selectOptions(co).map((o) => ({ id: o.value, name: o.name, description: o.description })) };
	if (cs?.info.modes?.availableModes?.length) return { kind: "mode", current: cs.info.modes.currentModeId, options: cs.info.modes.availableModes.map((m) => ({ id: m.id, name: m.name, description: m.description })) };
	return null;
}
// "Standing by": the agent is waiting on background work (a build, a subagent) or a long command, and has not stopped.
const isWaitTool = (d) => d.toolName === "self.wait" || /^Waiting for background work/.test(d.title || "");
const clock = (ms) => {
	const s = Math.max(0, Math.round(ms / 1000));
	return s >= 3600 ? `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
// "running mkdir …" for a shell command, "web_fetch is running" for any other tool, kept short.
function longStepText(d) {
	const short = (s, n) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);
	const title = String(d.title || "").split("\n")[0].trim().replace(/^Run\s+/, "");
	const cmd = title.match(/^(?:bash|shell|sh|zsh|cmd|powershell|pwsh|terminal|run_command|run_shell_command)\s*:?\s+(.+)$/i)?.[1] || (/^(bash|shell|run_command)$/i.test(d.toolName || "") ? title : "");
	if (cmd) return `running ${short(cmd.replace(/\s+/g, " "), 40)}`;
	return `${short(title || d.toolName || "a step", 40)} is running`;
}
function standbyText(cs) {
	const tools = cs?.view.turnTools || [];
	const now = Date.now();
	const wait = tools.find((t) => t.data.status === "in_progress" && isWaitTool(t.data));
	if (wait) {
		const started = tools.filter((t) => t.data.toolName === "process.start" || t.data.subagent);
		const names = started.map((t) => (t.data.subagent ? `subagent${t.data.subagent.agent && t.data.subagent.agent !== "generic" ? ` ${t.data.subagent.agent}` : ""}` : (t.data.title || "").replace(/^Starting\s+/, ""))).filter(Boolean);
		const what = names.length ? names.map((n) => (n.length > 50 ? `${n.slice(0, 50)}…` : n)).join(", ") : "background work";
		const waited = now - (wait.data.since || now);
		const ci = Number(S.settings?.autoContinue?.checkInMinutes ?? 10);
		const left = ci > 0 && S.settings?.autoContinue?.enabled !== false ? ci * 60000 - waited : 0;
		return `Standing by ${clock(waited)} · waiting for ${what}${left > 0 ? ` · checks in after ${clock(left)}` : ""} · Esc to stop`;
	}
	const long = tools.find((t) => t.data.status === "in_progress" && t.data.since && now - t.data.since > 15000);
	if (long) {
		return `Standing by ${clock(now - long.data.since)} · ${longStepText(long.data)} · Esc to stop`;
	}
	return "";
}
// Keeps the standby clock moving.
setInterval(() => {
	const cs = activeCs();
	if (cs?.info.busy && standbyText(cs)) renderComposer();
}, 1000);
function renderComposer() {
	const cs = activeCs();
	const a = cs ? agentOf(cs) : S.agents.get(S.config?.defaultAgent);
	const busy = cs?.info.busy;
	const empty = !$("#input").value.trim() && !cs?.attachments.length && !cs?.comments?.length;
	const sb = $("#sendBtn");
	sb.replaceChildren(icon(busy && empty ? "stop" : "arrow-up"));
	sb.classList.toggle("stop", !!busy && empty);
	sb.disabled = !busy && empty;
	sb.title = busy ? "Stop (Esc), or type to queue a message" : "Send (Enter)";
	$("#hint").textContent = cs && a?.status !== "ready" && a?.status !== "starting" ? "agent not running" : busy ? (cs.info.pending?.length ? "Waiting for you" : standbyText(cs) || "Working… Esc to stop") : "";
	$("#hint").classList.toggle("standby", !!(busy && !cs.info.pending?.length && standbyText(cs)));
	$("#hint").title = $("#hint").textContent.length > 60 ? $("#hint").textContent : "";
	$("#input").placeholder = cs ? (busy ? "Message the agent while it works…" : cs.shellContext?.length ? "Reply… (shell output is attached)" : "Reply…") : S.space === "work" ? "How can I help you today?" : S.space === "canvas" ? CANVAS_KINDS.find((k) => k.id === S.canvasKind).hint : "Describe a task, or type / for commands";
	const mode = modeOption(cs);
	const mb = $("#modeBtn");
	const planning = hasProject(S.space) && inPlanMode(cs);
	if (hasProject(S.space)) {
		const cur = mode?.options.find((o) => o.id === mode.current);
		mb.classList.remove("hidden");
		mb.className = `chip m-${planning ? "plan" : mode?.current || "none"}`;
		mb.replaceChildren(icon(planning ? "list" : "shield"), h("span", {}, planning ? "Plan" : cur?.name || mode?.current || "Permissions"));
	} else mb.classList.add("hidden");
	renderPlanBar(cs, planning);
	const model = optById(cs, (o) => o.category === "model" || o.id === "model");
	const think = optById(cs, (o) => o.category === "thought_level" || o.id === "thinking");
	const md = $("#modelBtn");
	if (model) {
		const cur = selectOptions(model).find((o) => o.value === model.currentValue);
		md.classList.remove("hidden");
		md.replaceChildren(h("span", {}, `${cur?.name || model.currentValue}${think && think.currentValue && think.currentValue !== "off" ? ` · ${cap(think.currentValue)}` : ""}${inOrchestratorMode(cs) ? " · Orchestrator" : ""}`), icon("chev-down"));
	} else if (!cs) {
		md.classList.remove("hidden");
		md.replaceChildren(h("span", {}, "Default model"), icon("chev-down"));
	} else md.classList.add("hidden");
	renderAttachments();
	renderQueue();
}
function renderQueue() {
	const cs = activeCs();
	const q = $("#queue");
	if (!cs?.queue.length && !cs?.held?.length) return q.classList.add("hidden");
	q.classList.remove("hidden");
	q.replaceChildren(
		...(cs.held?.length ? [h("span", {}, "Sent, the agent reads it at its next step:"), ...cs.held.map((t) => h("span", { class: "user-chip", title: t }, t.slice(0, 60)))] : []),
		...(cs.queue.length ? [h("span", {}, `Queued, sent when this turn ends:`), ...cs.queue.map((m, i) => h("span", { class: "user-chip", title: "Click to remove", style: "cursor:pointer", onclick: () => (cs.queue.splice(i, 1), renderQueue()) }, m.text.slice(0, 60) || "[image]"))] : []),
	);
}
function renderUnderbar() {
	const cs = activeCs();
	const fb = $("#folderBtn");
	const work = S.space !== "code"; // no folder to choose
	fb.classList.toggle("hidden", work);
	const cwd = cs ? cs.info.cwd : S.draftCwd;
	fb.replaceChildren(icon("folder"), h("span", {}, cwd ? basename(cs?.info.copy?.project || cwd) : "Choose folder"), cs ? null : icon("chev-down"));
	fb.title = cwd || "Choose a project folder";
	const u = cs?.info.usage;
	const ring = $("#ctxBtn");
	ring.classList.toggle("hidden", !cs);
	const pct = u?.size ? Math.min(100, (u.used / u.size) * 100) : 0;
	renderExtraDirs(cs, cwd, work);
	ring.style.setProperty("--p", pct.toFixed(1));
	ring.style.setProperty("--ring", pct > 80 ? "var(--warn)" : "var(--accent)");
	ring.title = u?.size ? `Context ${Math.round(pct)}% used` : "Context usage";
	$("#costChip").textContent = u?.cost?.amount ? money(u.cost.amount, u.cost.currency) : "";
}
// Extra folders: more workspace roots next to the main folder (Vibe: like --add-dir).
// Before a session starts they belong to the draft; in a session, changing them reopens it in Vibe.
function renderExtraDirs(cs, cwd, work) {
	const box = $("#extraDirs");
	const dirs = cs ? cs.info.dirs || [] : S.draftDirs;
	if (work || !cwd || (cs && spaceOf(cs.info) !== "code")) return box.replaceChildren();
	const busy = !!cs?.info.busy;
	const save = async (next) => {
		if (!cs) {
			S.draftDirs = next;
			return renderAll();
		}
		box.classList.add("saving");
		try {
			await api("POST", `/api/sessions/${sid(cs)}/dirs`, { dirs: next });
			toast(next.length > dirs.length ? "Folder added. The agent can now work in it." : "Folder removed.");
		} catch (e) {
			toast(e.message, "error");
		}
		box.classList.remove("saving");
	};
	const add = async () => {
		const d = await pickFolder();
		if (!d || samePath(d, cwd) || dirs.some((x) => samePath(x, d))) return;
		save([...dirs, d]);
	};
	box.replaceChildren(
		...copyChip(cs, cwd),
		...dirs.map((d) =>
			h("span", { class: "chip ghost dir-chip", title: `${d}\nAlso in this session` }, icon("folder"), h("span", {}, basename(d)), h("button", { class: "x", title: busy ? "Wait until the agent is done" : "Remove from this session", disabled: busy, onclick: () => save(dirs.filter((x) => x !== d)) }, "✕")),
		),
		h("button", { class: "chip ghost dir-add", title: busy ? "Wait until the agent is done" : "Add another folder the agent can work in", disabled: busy, onclick: add }, "+", dirs.length ? null : h("span", {}, " Folder")),
	);
}
// A session can work in its own copy of the project (a Git worktree): chosen before the first message.
const repos = new Map(); // folder → { ok, at }
function copyChip(cs, cwd) {
	if (cs) return cs.info.copy ? [h("button", { class: "chip ghost", title: `This chat works in its own copy:\n${cs.info.cwd}`, onclick: () => showGit() }, icon("branch"), h("span", {}, cs.info.copy.branch))] : [];
	const known = repos.get(cwd);
	if (!known || Date.now() - known.at > 20000) {
		repos.set(cwd, { ok: known?.ok, at: Date.now() });
		api("GET", `/api/git?cwd=${encodeURIComponent(cwd)}`).then((r) => {
			const ok = !!(r.repo && r.head);
			repos.set(cwd, { ok, at: Date.now() });
			if (ok !== !!known?.ok) renderUnderbar();
		}, () => {});
	}
	if (!known?.ok) return [];
	return [h("button", { class: `chip ghost copy-chip${S.draftCopy ? " on" : ""}`, role: "switch", "aria-checked": String(!!S.draftCopy), title: "The session gets its own copy of the project and its own branch, so several can work at the same time without getting in each other's way. It starts from the last commit. You bring the work back in Changes › Git.", onclick: () => ((S.draftCopy = !S.draftCopy), renderUnderbar()) }, icon(S.draftCopy ? "check" : "copy"), h("span", {}, "Own copy"))];
}
function showGit() {
	P.changesView = "git";
	openPanel("changes");
}
function renderBanner() {
	const cs = activeCs();
	const a = agentOf(cs) || S.agents.get(S.config?.defaultAgent);
	const b = $("#banner");
	if (a && (a.status === "exited" || a.status === "missing")) {
		b.classList.remove("hidden");
		b.replaceChildren(h("b", {}, `${a.name}: ${a.error || "not running"}`), a.status === "exited" ? h("button", { class: "btn", onclick: () => restartAgent(a.id) }, "Restart agent") : null, h("button", { class: "link", onclick: () => toggleLogs(true) }, "Show logs"));
	} else b.classList.add("hidden");
}
function renderAttachments() {
	const cs = activeCs();
	const list = cs ? cs.attachments : S.pendingAttachments || [];
	const drop = (i) => (list.splice(i, 1), renderAttachments(), renderComposer());
	$("#attachments").replaceChildren(
		...canvas.chips(cs),
		...list.map((a, i) =>
			a.kind === "file"
				? h("div", { class: `att att-file${a.busy ? " busy" : ""}`, title: a.note || a.name }, icon("file"), h("span", { class: "nm" }, a.name), h("small", {}, a.busy ? "reading…" : a.text === null ? "link only" : fmtSize(a.size)), h("button", { onclick: () => drop(i) }, "✕"))
				: h("div", { class: "att" }, h("img", { src: `data:${a.mimeType};base64,${a.data}` }), h("button", { onclick: () => drop(i) }, "✕")),
		),
	);
}

// ---------------- popovers ----------------
let popAnchor = null;
function popover(anchor, build, place = "auto") {
	const pop = $("#popover");
	if (popAnchor === anchor && !pop.classList.contains("hidden")) return closePopover();
	popAnchor = anchor;
	pop.replaceChildren(...[build()].flat());
	pop.classList.remove("hidden");
	const r = anchor.getBoundingClientRect();
	const pw = pop.offsetWidth;
	const ph = pop.offsetHeight;
	let left = Math.min(Math.max(8, r.left), window.innerWidth - pw - 8);
	if (place === "right") left = Math.max(8, r.right - pw);
	const above = place === "up" || (place === "auto" && r.bottom + ph + 8 > window.innerHeight);
	pop.style.left = `${left}px`;
	pop.style.top = `${above ? Math.max(8, r.top - ph - 6) : r.bottom + 6}px`;
}
function closePopover() {
	$("#popover").classList.add("hidden");
	popAnchor = null;
}
document.addEventListener("mousedown", (e) => {
	if (!$("#popover").contains(e.target) && !(popAnchor && popAnchor.contains(e.target))) closePopover();
});
const pi = (label, onclick, opts = {}) =>
	h(
		"button",
		{ class: `pi${opts.danger ? " danger" : ""}`, disabled: !!opts.disabled, onclick: (e) => (opts.keep || closePopover(), onclick(e)) },
		opts.check !== undefined ? h("span", { class: "check" }, opts.check ? icon("check") : null) : opts.icon ? icon(opts.icon) : null,
		h("span", { class: "grow" }, label, opts.sub ? h("span", { class: "sub" }, opts.sub) : null),
		opts.right || null,
	);

function sessionMenu(anchor, it) {
	popover(anchor, () => {
		const cs = S.sessions.get(it.sessionId);
		return [
			cs ? pi("Rename…", () => renameSession(cs), { icon: "file" }) : null,
			cs ? pi("Export as Markdown", () => exportSession(cs), { icon: "arrow-right" }) : null,
			cs ? pi("Branch this chat", () => branchChat(cs), { icon: "branch" }) : null,
			pi("Copy session ID", () => navigator.clipboard.writeText(it.sessionId).then(() => toast("Session ID copied")), { icon: "copy" }),
			cs ? pi("Close", () => closeSession(cs.id), { icon: "x" }) : null,
			h("hr"),
			pi("Delete…", () => deleteHistory(it), { icon: "trash", danger: true }),
		];
	});
}
function accountMenu(anchor) {
	const id = currentAgentId();
	const a = S.agents.get(id);
	popover(
		anchor,
		() => [
			h("div", { class: "ph" }, a?.agentInfo?.title || a?.name || id),
			...allowanceRows(),
			a?.authMethods?.length ? pi("Sign in…", () => showSignIn(id), { icon: "shield" }) : null,
			pi("Restart agent", () => restartAgent(id), { icon: "refresh" }),
			pi("Agent logs", () => toggleLogs(true), { icon: "terminal" }),
			pi("Connectors", () => showConnectors(), { icon: "plug" }),
			h("hr"),
			pi("Settings", () => showSettings(), { icon: "gear", right: h("kbd", {}, "Ctrl ,") }),
			pi("Keyboard shortcuts", () => showHelp(), { icon: "slash" }),
			pi(document.documentElement.classList.contains("light") ? "Dark theme" : "Light theme", () => toggleTheme(), { icon: "sun" }),
		],
		"up",
	);
}
function topMenu(anchor) {
	const cs = activeCs();
	popover(
		anchor,
		() => [
			cs ? pi("Rename…", () => renameSession(cs), { icon: "file" }) : null,
			cs ? pi("Export as Markdown", () => exportSession(cs), { icon: "arrow-right" }) : null,
			cs ? pi("Copy session ID", () => navigator.clipboard.writeText(cs.id).then(() => toast("Session ID copied")), { icon: "copy" }) : null,
			cs ? pi("Branch this chat", () => branchChat(cs), { icon: "branch", sub: "Try something else without losing this one" }) : null,
			cs && spaceOf(cs.info) !== "canvas" ? pi(cs.info.canvas ? "Back to chat" : "Open in canvas", () => (cs.info.canvas ? canvas.close(cs) : canvas.open(cs)), { icon: "monitor" }) : null,
			pi("Settings", () => showSettings(), { icon: "gear", right: h("kbd", {}, "Ctrl ,") }),
			pi("Agent logs", () => toggleLogs(true), { icon: "terminal" }),
			pi("Restart agent", () => restartAgent(currentAgentId()), { icon: "refresh" }),
			cs ? h("hr") : null,
			cs ? pi("Close session", () => closeSession(cs.id), { icon: "x" }) : null,
			cs ? pi("Delete session…", () => deleteHistory({ sessionId: cs.id, title: cs.info.title }), { icon: "trash", danger: true }) : null,
		],
		"right",
	);
}
function modeMenu(anchor) {
	const cs = activeCs();
	const m = modeOption(cs);
	const planning = inPlanMode(cs);
	popover(
		anchor,
		() => [
			h("div", { class: "ph" }, "Permissions · Shift+Tab to cycle"),
			...(m?.options || []).map((o) => pi(o.name, () => setModeTo(cs, m, o), { check: !planning && o.id === m.current, sub: o.description })),
			m ? null : h("div", { class: "muted", style: "padding:4px 10px;font-size:12.5px;max-width:280px" }, "The agent's permission modes show up once it has opened a session."),
			h("hr"),
			pi("Plan", () => setPlanMode(cs, true), { icon: "list", check: planning, sub: "Read-only: researches the task and proposes a plan. Nothing is changed until you approve it." }),
			pi("Orchestrator", () => setOrchestrator(cs, !inOrchestratorMode(cs)), { icon: "cpu", check: inOrchestratorMode(cs), sub: "The conversation's model plans and reviews; tasks go to subagents on their own models (Settings › Orchestrator)." }),
		],
		"up",
	);
}
function modelMenu(anchor) {
	const cs = activeCs();
	popover(
		anchor,
		() => {
			const out = [];
			const opts = cs ? cs.info.configOptions || [] : draftOptions();
			if (!opts.length)
				return [h("div", { class: "muted", style: "padding:6px 10px;font-size:12.5px;max-width:280px" }, "No model list yet. Refresh asks the agent for its current models."), pi("Refresh models", () => refreshModels(false), { icon: "refresh" })];
			if (!cs) out.push(h("div", { class: "muted", style: "padding:4px 10px 2px;font-size:12px" }, "For the session your next message starts"));
			const model = opts.find((o) => o.category === "model" || o.id === "model");
			if (model) {
				out.push(h("div", { class: "ph" }, "Model · price per 1M tokens"));
				// The curated picker (Settings › Models) lists only the included models; the session's current one always stays.
				const all = selectOptions(model);
				const shown = pickerModels(all, model.currentValue, S.settings?.modelPicker);
				for (const o of shown) out.push(pi(o.name || o.value, () => setConfig(cs, model.id, o.value), { check: o.value === model.currentValue, sub: priceLine(o.price) }));
				const hidden = all.length - shown.length;
				if (hidden > 0) out.push(pi(`${hidden} more model${hidden === 1 ? "" : "s"} hidden`, () => showSettings("models"), { sub: "Choose which ones show in Settings › Models" }));
			}
			for (const opt of opts) {
				if (opt === model || opt.category === "mode" || opt.id === "mode") continue;
				out.push(h("hr"), h("div", { class: "ph" }, opt.name));
				if (opt.type === "boolean") out.push(pi(opt.name, () => setConfig(cs, opt.id, !opt.currentValue), { right: h("span", { class: `switch${opt.currentValue ? " on" : ""}` }) }));
				else for (const o of isThinkingOpt(opt) ? thinkingChoices(opt, model?.currentValue, !cs) : selectOptions(opt)) out.push(pi(cap(o.name || o.value), () => setConfig(cs, opt.id, o.value), { check: sameLevel(o.value, opt.currentValue), sub: o.description }));
			}
			out.push(h("hr"), pi("Refresh models", () => refreshModels(false), { icon: "refresh", sub: "Ask the agent for its current model list" }));
			return out;
		},
		"up",
	);
}
function priceLine(p) {
	if (!p) return "Price unknown · add it under \"prices\" in config.json";
	const f = (x) => (x === null || x === undefined ? "–" : `$${x >= 0.1 ? Number(x).toFixed(2) : Number(Number(x).toFixed(3))}`);
	return `In ${f(p.input)} · Cached ${f(p.cached)} · Out ${f(p.output)}`;
}
function plusMenu(anchor) {
	const cs = activeCs();
	const a = cs ? agentOf(cs) : S.agents.get(S.config?.defaultAgent);
	const imgOk = a?.capabilities?.promptCapabilities?.image !== false;
	popover(
		anchor,
		() => [
			pi(imgOk ? "Add files or images" : "Add files", () => $("#fileInput").click(), { icon: "image", sub: "Text, code, PDF, Word, Excel, PowerPoint…" }),
			hasProject(S.space) ? pi("Mention a file", () => insertAtCursor("@"), { icon: "at", sub: "Type @ in the message" }) : null,
			pi("Commands", () => insertAtCursor("/"), { icon: "slash", sub: "Type / at the start of a message" }),
			h("hr"),
			pi("Connectors", () => showConnectors(), { icon: "plug", sub: "Le Chat, mail, docs… as tools for the agent" }),
		],
		"up",
	);
}
function contextMenu(anchor) {
	const cs = activeCs();
	if (!cs) return;
	const a = agentOf(cs);
	popover(
		anchor,
		() => {
			const u = cs.info.usage || {};
			const m = u.meta || {};
			const pct = u.size ? (u.used / u.size) * 100 : 0;
			const kv = (k, v) => (v === undefined || v === null || v === "" ? null : h("div", { class: "kv" }, h("span", {}, k), h("span", { title: String(v) }, v)));
			return [
				h("div", { class: "ph" }, "Context"),
				kv("Used", u.size ? `${fmtK(u.used)} / ${fmtK(u.size)} (${pct.toFixed(1)}%)` : "not reported yet"),
				u.size ? h("div", { class: "bar" }, h("i", { style: `width:${pct}%` })) : null,
				kv("Prompt tokens", m.promptTokens !== undefined ? fmtK(m.promptTokens) : null),
				kv("Cached tokens", m.cachedTokens !== undefined ? fmtK(m.cachedTokens) : null),
				kv("Output tokens", m.completionTokens !== undefined ? fmtK(m.completionTokens) : null),
				kv("Session tokens", m.totalTokens !== undefined ? fmtK(m.totalTokens) : null),
				kv("Cost", u.cost?.amount ? money(u.cost.amount, u.cost.currency) : null),
				kv("Speed", m.tokensPerSecond ? `${Math.round(m.tokensPerSecond)} tok/s` : null),
				h("hr"),
				h("div", { class: "ph" }, "Environment"),
				kv("Space", { work: "Work (chat)", canvas: "Canvas" }[spaceOf(cs.info)] || "Code"),
				kv("Folder", cs.info.cwd),
				kv("Agent", `${a?.agentInfo?.title || a?.name || cs.info.agent}${a?.agentInfo?.version ? ` v${a.agentInfo.version}` : ""}`),
				h("div", { class: "muted", style: "padding:4px 10px 6px;font-size:12px" }, "Vibe compacts the conversation automatically when the context fills up."),
			];
		},
		"up",
	);
}

// ---------------- actions ----------------
async function refreshHistory() {
	const id = S.config?.defaultAgent;
	if (!id) return;
	try {
		const r = await api("GET", `/api/agents/${id}/history`);
		S.history = r.sessions || [];
		S.hiddenChats = r.hiddenChats || 0;
	} catch (e) {
		S.history = [];
		S.hiddenChats = 0;
		if (e.authRequired) showSignIn(id);
	}
	renderSidebar();
}
async function createSession(opts) {
	const body = { agent: opts.agent || S.config.defaultAgent, space: opts.space || S.space };
	if (body.space === "code") body.cwd = opts.cwd;
	if (body.space === "code" && S.draftDirs.length) body.dirs = S.draftDirs.filter((d) => !samePath(d, opts.cwd));
	if (body.space === "code" && S.draftCopy && repos.get(opts.cwd)?.ok) Object.assign(body, { copy: true, name: opts.name });
	if (body.space === "canvas") Object.assign(body, { kind: S.canvasKind, name: opts.name, style: S.canvasStyle || undefined });
	if (Object.keys(draftCfg[body.space]).length) body.config = { ...draftCfg[body.space] };
	if (hasProject(body.space) && draftPlan) body.plan = true;
	if (hasProject(body.space) && draftOrch !== null) body.orchestrator = draftOrch;
	const r = await api("POST", "/api/sessions", body);
	if (body.dirs) S.draftDirs = [];
	S.draftCopy = false;
	draftCfg[body.space] = {};
	draftPlan = false;
	draftOrch = null;
	cacheOptions(body.space, r.baseOptions, true);
	const cs = clientSession(r.session);
	cs.el.replaceChildren();
	if (body.space === "code" && opts.cwd && !S.config.recentProjects.some((p) => samePath(p, opts.cwd))) S.config.recentProjects.unshift(opts.cwd);
	if (body.space === "code" && opts.cwd) S.config.hiddenProjects = (S.config.hiddenProjects || []).filter((p) => !samePath(p, opts.cwd));
	setActive(cs.id);
	refreshHistory();
	if (!S.account) refreshAccount();
	return cs;
}
// "New session": show the empty composer. Code sessions need a folder; one is asked for on send if missing.
function newSession(cwd) {
	if (cwd) S.draftCwd = cwd;
	else if (S.space === "code" && !S.draftCwd) S.draftCwd = activeCs()?.info.copy?.project || activeCs()?.info.cwd || S.config?.recentProjects?.[0] || null;
	if (cwd && S.space !== "code") S.space = "code";
	setActive(null);
}
async function openHistory(it) {
	if (S.sessions.has(it.sessionId)) return setActive(it.sessionId);
	try {
		toast("Opening session…");
		const r = await api("POST", "/api/sessions", { agent: S.config.defaultAgent, sessionId: it.sessionId, cwd: it.cwd, title: it.title, space: spaceOf(it) });
		const cs = clientSession(r.session);
		await loadLog(cs);
		setActive(cs.id);
		refreshAccount(cs.info.agent); // a session restored from history never finishes a turn, so refresh the account here
	} catch (e) {
		if (e.authRequired) return showSignIn(S.config.defaultAgent, () => openHistory(it));
		toast(e.message, "error");
	}
}
async function deleteHistory(it) {
	const ok = await confirmDialog("Delete session?", `“${it.title || it.sessionId}” will be deleted by the agent. This cannot be undone.`, "Delete", true);
	if (!ok) return;
	try {
		await api("POST", `/api/agents/${S.config.defaultAgent}/delete-session`, { sessionId: it.sessionId });
		dropSession(it.sessionId);
		refreshHistory();
	} catch (e) {
		toast(e.message, "error");
	}
}
async function closeSession(id) {
	try {
		await api("DELETE", `/api/sessions/${encodeURIComponent(id)}`);
	} catch {}
	dropSession(id);
}
function dropSession(id) {
	const cs = S.sessions.get(id);
	if (!cs) return;
	cs.el.remove();
	canvas.forget(id);
	S.sessions.delete(id);
	S.order = S.order.filter((x) => x !== id);
	if (S.active === id) S.active = null;
	renderAll();
}
// ---------- thinking levels per model ----------
// Each model has its own thinking levels (Large 4: low/medium/high, Medium 3.5: none/high, …), from Vibe's
// model catalog. Menus offer only the selected model's levels.
let modelCatalog = [];
api("GET", "/api/models").then((r) => (modelCatalog = r.models || []), () => {});
// The config options a fresh session reported at the last catalog refresh; feeds the draft model
// list and the Settings dropdowns before any session is open.
let freshOptions = [];
// Asks the agent for its current model catalog (it refreshes its cache when a session starts) and
// puts the answer into the draft caches, so new models show without starting a conversation.
async function refreshModels(quiet = true) {
	try {
		const r = await api("POST", "/api/models/refresh");
		if (r.options?.length) {
			freshOptions = r.options;
			// The draft cache is per space; a refreshed session's options approximate both (the Work
			// draft filters the agent option out itself).
			cacheOptions("code", r.options, true);
			cacheOptions("work", r.options, true);
			cacheOptions("canvas", r.options, true);
		}
		if (r.models) modelCatalog = r.models;
		renderAll();
		if (!quiet) toast(`Models refreshed · ${r.models?.length || 0} known`);
		return true;
	} catch (e) {
		if (!quiet) toast(e.message, "error");
		return false;
	}
}
const sameLevel = (a, b) => a === b || (["none", "off"].includes(a) && ["none", "off"].includes(b));
function levelsFor(modelValue) {
	if (!modelValue) return null;
	const m = modelCatalog.find((x) => x.id === modelValue || x.aliases?.includes(modelValue));
	return m?.reasoning?.length ? m.reasoning : null;
}
const isThinkingOpt = (o) => o.category === "thought_level" || o.id === "thinking";
// The thinking choices to show: the agent's options narrowed to the model's levels. Before the first
// message the catalog's levels are shown as they are (the agent checks them when the session starts).
function thinkingChoices(opt, modelValue, draft) {
	const reported = selectOptions(opt);
	const levels = levelsFor(modelValue);
	if (!levels) return reported;
	const fit = reported.filter((o) => levels.some((l) => sameLevel(l, o.value)));
	if (draft) return levels.map((l) => reported.find((o) => sameLevel(l, o.value)) || { value: l, name: cap(l) });
	return fit.length ? fit : reported;
}
async function setConfig(cs, configId, value) {
	if (!cs) {
		draftCfg[S.space][configId] = value;
		// A new model may not have the thinking level picked for the old one.
		const opts = draftOptions();
		const model = opts.find((o) => o.category === "model" || o.id === "model");
		const think = opts.find(isThinkingOpt);
		if (model && configId === model.id && think && draftCfg[S.space][think.id]) {
			const levels = levelsFor(value);
			if (levels && !levels.some((l) => sameLevel(l, draftCfg[S.space][think.id]))) delete draftCfg[S.space][think.id];
		}
		renderComposer();
		return;
	}
	try {
		await api("POST", `/api/sessions/${sid(cs)}/config`, { configId, value });
	} catch (e) {
		toast(e.message, "error");
	}
}
// ---------- plan mode ----------
// Read-only planning: the server switches the session to the Giverny (plan) profile and refuses
// edits and commands. Before the first message it is a draft pick, sent along when the session starts.
let draftPlan = false;
const inPlanMode = (cs) => (cs ? !!cs.info.planMode : draftPlan);
// Orchestrator mode: the conversation's model plans and reviews, tasks go to subagents on their own
// models. Before the first message it is a draft pick (null = follow the global default).
let draftOrch = null;
const inOrchestratorMode = (cs) => (cs ? !!cs.info.orchestratorMode : (draftOrch ?? !!S.settings?.orchestrator?.enabled));
async function setOrchestrator(cs, on) {
	if (!cs) {
		draftOrch = !!on;
		renderComposer();
		return;
	}
	try {
		const r = await api("POST", `/api/sessions/${sid(cs)}/orchestrator`, { on: !!on });
		if (r.session) cs.info = { ...cs.info, ...r.session };
		renderComposer();
	} catch (e) {
		toast(e.message, "error");
	}
}
async function setPlanMode(cs, on) {
	if (!cs) {
		draftPlan = !!on;
		renderComposer();
		return;
	}
	try {
		const r = await api("POST", `/api/sessions/${sid(cs)}/plan`, { on: !!on });
		if (r.session) cs.info = { ...cs.info, ...r.session };
		cs.planReady = false;
		renderComposer();
	} catch (e) {
		toast(e.message, "error");
	}
}
function renderPlanBar(cs, planning) {
	const bar = $("#planBar");
	if (!planning) return bar.classList.add("hidden");
	const busy = cs?.info.busy;
	const hasReply = !!cs?.planReady;
	bar.classList.remove("hidden");
	bar.replaceChildren(
		icon("list"),
		h("div", { class: "grow" }, h("b", {}, "Plan mode"), h("span", { class: "muted" }, busy ? " · researching, nothing is changed" : hasReply ? " · review the plan, then approve it or ask for changes" : " · read-only: describe the task and get a plan first")),
		cs && hasReply && !busy ? h("button", { class: "btn", onclick: () => $("#input").focus(), title: "Type what to change in the plan" }, "Keep planning") : null,
		cs && hasReply && !busy ? h("button", { class: "btn primary", onclick: () => approvePlan(cs) }, "Approve and start") : null,
		h("button", { class: "icon-btn", title: "Leave plan mode", onclick: () => setPlanMode(cs, false) }, icon("x")),
	);
}
async function approvePlan(cs) {
	await setPlanMode(cs, false);
	if (cs.info.planMode) return;
	const msg = { text: "The plan is approved. Go ahead and carry it out, keeping the todo list current as you work.", attachments: [] };
	if (cs.info.busy || cs.view.turnPending) cs.queue.push(msg), renderComposer();
	else await deliver(cs, msg);
}
async function setModeTo(cs, m, next) {
	if (inPlanMode(cs)) await setPlanMode(cs, false);
	if (!cs) {
		if (m.kind === "config") draftCfg[S.space][m.id] = next.id;
		renderComposer();
		return;
	}
	try {
		if (m.kind === "config") await api("POST", `/api/sessions/${sid(cs)}/config`, { configId: m.id, value: next.id });
		else await api("POST", `/api/sessions/${sid(cs)}/mode`, { modeId: next.id });
	} catch (e) {
		toast(e.message, "error");
	}
}
async function cycleMode() {
	const cs = activeCs();
	const m = modeOption(cs);
	if (!hasProject(S.space)) return;
	// The modes in order, then Plan, then back to the first mode.
	if (!inPlanMode(cs) && (!m?.options.length || m.current === m.options[m.options.length - 1].id)) {
		await setPlanMode(cs, true);
		return toast("Plan mode: read-only, proposes a plan first");
	}
	if (!m?.options.length) return setPlanMode(cs, false);
	const i = inPlanMode(cs) ? -1 : m.options.findIndex((o) => o.id === m.current);
	const next = m.options[(i + 1) % m.options.length];
	await setModeTo(cs, m, next);
	toast(`Permissions: ${next.name}`);
}
async function restartAgent(id) {
	try {
		toast("Restarting agent…");
		await api("POST", `/api/agents/${id}/restart`);
		for (const cs of S.sessions.values()) if (cs.info.agent === id) await loadLog(cs).catch(() => {});
		refreshHistory();
	} catch (e) {
		toast(e.message, "error");
	}
}

async function sendPrompt() {
	let cs = activeCs();
	const input = $("#input");
	let text = input.value.trim();
	const pendingAtt = cs ? cs.attachments : S.pendingAttachments || [];
	if (pendingAtt.some((x) => x.busy)) return toast("Still reading the attached files…");
	if (!text && !pendingAtt.length && !cs?.comments?.length) {
		if (cs?.info.busy) cancelTurn();
		return;
	}
	if (text.startsWith("/") && handleLocalCommand(cs, text)) {
		input.value = "";
		if (cs) cs.draft = "";
		autosize();
		return;
	}
	// "# note": save a line to AGENTS.md memory instead of sending it.
	if (/^#\s+\S/.test(text) && !pendingAtt.length) {
		if (await rememberFromComposer(text.replace(/^#\s+/, ""))) {
			input.value = "";
			if (cs) cs.draft = "";
			autosize();
		}
		return;
	}
	const expanded = text.startsWith("/") ? expandCustomCommand(text) : null;
	if (expanded !== null) text = expanded;
	if (!cs) {
		// first message of a new session
		if (S.space === "code" && !S.draftCwd) {
			const cwd = await pickFolder();
			if (!cwd) return;
			S.draftCwd = cwd;
		}
		try {
			$("#sendBtn").disabled = true;
			cs = await createSession({ space: S.space, cwd: S.draftCwd, name: text.split(/\s+/).slice(0, 6).join(" ") });
		} catch (e) {
			$("#sendBtn").disabled = false;
			if (e.authRequired) return showSignIn(S.config.defaultAgent, () => sendPrompt());
			return toast(e.message, "error");
		}
		cs.attachments.push(...pendingAtt.splice(0));
		input.value = text;
	}
	// "!command": run it in the project folder; its output is attached to the next message.
	if (/^!\S/.test(text) && hasProject(spaceOf(cs.info))) {
		input.value = "";
		cs.draft = "";
		autosize();
		return runBang(cs, text.slice(1).trim());
	}
	const notes = text.startsWith("/") ? { list: [], text: "" } : canvas.takeComments(cs);
	if (notes.text) text = [text, notes.text].filter(Boolean).join("\n\n");
	const msg = { text, attachments: cs.attachments.splice(0), comments: notes.list };
	input.value = "";
	cs.draft = "";
	autosize();
	askNotificationPermission();
	const skillName = /^\/([a-z0-9][a-z0-9-]*)(\s|$)/.exec(text)?.[1];
	if (skillName && hasProject(spaceOf(cs.info)) && cs.info.commands?.length && !cs.info.commands.some((c) => c.name === skillName) && diskSkills(cs.info.cwd).some((k) => k.name === skillName)) {
		toast(`Loading new skills with /reload first`);
		cs.queue.unshift(msg);
		if (cs.info.busy || cs.view.turnPending) cs.queue.unshift({ text: "/reload", attachments: [] });
		else await deliver(cs, { text: "/reload", attachments: [] });
		renderComposer();
		return;
	}
	if (cs.info.busy || cs.view.turnPending) {
		// Plain text goes to the agent mid-turn (at its next step) where the agent supports it; the rest waits for the turn to end.
		if (!msg.attachments.length && !msg.comments.length && text.trim() && !text.startsWith("/") && !text.startsWith("!") && cs.info.busy) {
			try {
				await api("POST", `/api/sessions/${encodeURIComponent(cs.id)}/inbox`, { text });
				(cs.held ||= []).push(text);
				renderComposer();
				return;
			} catch {}
		}
		cs.queue.push(msg);
		renderComposer();
		return;
	}
	await deliver(cs, msg);
}
async function deliver(cs, msg) {
	const blocks = [];
	if (cs.shellContext?.length) {
		blocks.push({ type: "text", text: `Output of shell commands I ran in the project folder:\n\n\`\`\`\n${cs.shellContext.join("\n\n")}\n\`\`\`` });
		cs.shellContext = [];
	}
	if (msg.text) blocks.push({ type: "text", text: msg.text });
	// @path mentions become resource links the agent can read itself.
	if (hasProject(spaceOf(cs.info)))
		for (const m of msg.text.matchAll(/(^|\s)@([^\s@]+)/g)) {
			const rel = m[2].replace(/[.,;:!?)]+$/, "");
			blocks.push({ type: "resource_link", uri: fileUri(joinPath(cs.info.cwd, rel)), name: rel });
		}
	for (const a of msg.attachments) if (a.kind !== "file") blocks.push({ type: "image", data: a.data, mimeType: a.mimeType });
	const files = msg.attachments.filter((a) => a.kind === "file").map((a) => ({ name: a.name, mimeType: a.mimeType, data: a.data, text: a.text, extracted: a.extracted }));
	cs.view.turnPending = true;
	if (cs.id === S.active) followNewest();
	try {
		await api("POST", `/api/sessions/${sid(cs)}/prompt`, { prompt: blocks, text: msg.text, files, comments: msg.comments });
	} catch (e) {
		cs.view.turnPending = false;
		toast(e.message, "error");
		$("#input").value = msg.text;
	}
	renderComposer();
}
function drainQueue(cs) {
	if (cs.info.busy || cs.view.turnPending || !cs.queue.length) return;
	deliver(cs, cs.queue.shift());
	if (cs.id === S.active) renderQueue();
}
async function cancelTurn() {
	const cs = activeCs();
	if (!cs?.info.busy) return;
	if (cs.queue.length) {
		$("#input").value = [cs.queue.map((q) => q.text).join("\n"), $("#input").value].filter(Boolean).join("\n");
		cs.queue = [];
		autosize();
	}
	try {
		await api("POST", `/api/sessions/${sid(cs)}/cancel`);
	} catch (e) {
		toast(e.message, "error");
	}
}

const LOCAL_COMMANDS = [
	{ name: "new", description: "Start a new session" },
	{ name: "clear", description: "Same as /new" },
	{ name: "close", description: "Close this session" },
	{ name: "rename", description: "Rename this session (/rename title)" },
	{ name: "export", description: "Download this session as Markdown" },
	{ name: "settings", description: "Open settings" },
	{ name: "config", description: "Same as /settings" },
	{ name: "memory", description: "Notes the agent keeps across chats" },
	{ name: "instructions", description: "Edit AGENTS.md instructions" },
	{ name: "search", description: "Search titles and messages of all chats" },
	{ name: "find", description: "Find words in this chat" },
	{ name: "permissions", description: "Permission rules" },
	{ name: "hooks", description: "Edit hooks" },
	{ name: "skills", description: "Manage skills" },
	{ name: "agents", description: "Create and edit agents" },
	{ name: "plan", description: "Plan mode on or off: read-only, proposes a plan first" },
	{ name: "mcp-servers", description: "Configure MCP servers" },
	{ name: "terminal", description: "Open the terminal panel" },
	{ name: "files", description: "Open the files panel" },
	{ name: "browser", description: "Open the browser panel" },
	{ name: "canvas", description: "Open this chat in the canvas: large preview, comments, versions" },
	{ name: "connectors", description: "Manage connectors" },
	{ name: "help", description: "Keyboard shortcuts and commands" },
];
function handleLocalCommand(cs, text) {
	const [cmd, ...rest] = text.slice(1).split(/\s+/);
	const arg = rest.join(" ").trim();
	const section = { settings: "general", config: "general", memory: "memory", instructions: "instructions", permissions: "permissions", hooks: "hooks", skills: "skills", agents: "agents", "mcp-servers": "mcp" }[cmd];
	if (section) return showSettings(section), true;
	if (cmd === "plan" && hasProject(S.space)) return setPlanMode(cs, !inPlanMode(cs)).then(() => toast(inPlanMode(cs) ? "Plan mode on" : "Plan mode off")), true;
	if (cmd === "help") return showHelp(), true;
	if (cmd === "connectors") return showConnectors(), true;
	if (cmd === "terminal" || cmd === "files" || cmd === "browser") return openPanel(cmd), true;
	if (!cs && cmd === "canvas") return setSpace("canvas"), newSession(), true;
	if (!cs) return cmd === "new" || cmd === "clear";
	if (cmd === "new" || cmd === "clear") return newSession(spaceOf(cs.info) === "code" ? cs.info.cwd : null), true;
	if (cmd === "canvas") return canvas.open(cs), true;
	if (cmd === "close") return closeSession(cs.id), true;
	if (cmd === "search") return showSearch(rest.join(" ")), true;
	if (cmd === "find") return setTimeout(() => openFind(rest.join(" ") || undefined)), true;
	if (cmd === "export") return exportSession(cs), true;
	if (cmd === "rename") {
		if (!arg) return renameSession(cs), true;
		api("POST", `/api/sessions/${sid(cs)}/rename`, { title: arg }).then(refreshHistory, (e) => toast(e.message, "error"));
		return true;
	}
	return false; // agent or custom command: sent as a prompt
}

// ---------------- suggestions (/ and @) ----------------
const sug = { items: [], sel: 0, kind: null, start: 0 };
let fileTimer = null;
function updateSuggest() {
	const cs = activeCs();
	const input = $("#input");
	const pos = input.selectionStart;
	const before = input.value.slice(0, pos);
	const slash = /^\/(\S*)$/.exec(before);
	const at = /(^|\s)@([^\s@]*)$/.exec(before);
	if (slash) {
		const q = slash[1].toLowerCase();
		const seen = new Set();
		const agentCmds = cs?.info.commands?.length ? cs.info.commands : cachedAgentCommands(cs ? spaceOf(cs.info) : S.space);
		const skills = (cs ? spaceOf(cs.info) : S.space) !== "work" ? diskSkills(cs?.info.cwd || S.draftCwd) : [];
		const cmds = [
			...LOCAL_COMMANDS,
			...(S.commands || []).map((c) => ({ name: c.name, description: c.description || "Custom command" })),
			...agentCmds,
			// Installed after this session started: Vibe reloads its skills first when you send it.
			...skills.map((k) => ({ name: k.name, description: cs && !agentCmds.some((c) => c.name === k.name) ? `New skill, loads with /reload first · ${k.description}` : k.description || "Skill" })),
		].filter((c) => !seen.has(c.name) && seen.add(c.name));
		showSuggest("cmd", 0, cmds.filter((c) => c.name.toLowerCase().includes(q)).map((c) => ({ key: `/${c.name}`, desc: c.description || "", insert: `/${c.name} ` })));
	} else if (at && hasProject(S.space) && (cs?.info.cwd || (S.space === "code" && S.draftCwd))) {
		const q = at[2];
		const start = pos - q.length - 1;
		const cwd = cs?.info.cwd || S.draftCwd;
		clearTimeout(fileTimer);
		fileTimer = setTimeout(async () => {
			const r = await api("GET", `/api/files?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(q)}`).catch(() => ({ files: [] }));
			showSuggest("file", start, r.files.map((f) => ({ key: f, desc: "", insert: `@${f} ` })));
		}, 80);
	} else hideSuggest();
}
function showSuggest(kind, start, items) {
	sug.kind = kind;
	sug.start = start;
	sug.items = items.slice(0, 40);
	sug.sel = 0;
	const box = $("#suggest");
	if (!sug.items.length) return hideSuggest();
	box.classList.remove("hidden");
	box.replaceChildren(...sug.items.map((it, i) => h("div", { class: `opt${i === 0 ? " sel" : ""}`, onmousedown: (e) => (e.preventDefault(), pickSuggest(i)) }, h("span", { class: "k" }, it.key), h("span", { class: "d" }, it.desc))));
}
function hideSuggest() {
	sug.items = [];
	$("#suggest").classList.add("hidden");
}
function moveSuggest(d) {
	sug.sel = (sug.sel + d + sug.items.length) % sug.items.length;
	[...$("#suggest").children].forEach((el, i) => el.classList.toggle("sel", i === sug.sel));
	$("#suggest").children[sug.sel]?.scrollIntoView({ block: "nearest" });
}
function pickSuggest(i) {
	const it = sug.items[i];
	const input = $("#input");
	const pos = input.selectionStart;
	if (sug.kind === "cmd") {
		input.value = it.insert + input.value.slice(pos);
		input.selectionStart = input.selectionEnd = it.insert.length;
	} else {
		input.value = input.value.slice(0, sug.start) + it.insert + input.value.slice(pos);
		input.selectionStart = input.selectionEnd = sug.start + it.insert.length;
	}
	hideSuggest();
	autosize();
	input.focus();
}
function insertAtCursor(s) {
	const input = $("#input");
	const pos = input.selectionStart ?? input.value.length;
	const pre = input.value.slice(0, pos);
	const glue = s === "/" ? "" : pre && !/\s$/.test(pre) ? " " : "";
	if (s === "/") {
		input.value = `/${input.value}`;
		input.setSelectionRange(1, 1);
	} else {
		input.value = pre + glue + s + input.value.slice(pos);
		input.setSelectionRange(pos + glue.length + 1, pos + glue.length + 1);
	}
	input.focus();
	updateSuggest();
}

// ---------------- input wiring ----------------
function autosize() {
	const i = $("#input");
	i.style.height = "auto";
	i.style.height = `${Math.min(i.scrollHeight, window.innerHeight * 0.4)}px`;
}
$("#input").addEventListener("input", () => {
	const cs = activeCs();
	if (cs) cs.draft = $("#input").value;
	autosize();
	updateSuggest();
	renderComposer();
});
$("#input").addEventListener("keydown", (e) => {
	if (sug.items.length) {
		if (e.key === "ArrowDown") return e.preventDefault(), moveSuggest(1);
		if (e.key === "ArrowUp") return e.preventDefault(), moveSuggest(-1);
		if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) return e.preventDefault(), pickSuggest(sug.sel);
		if (e.key === "Escape") return e.preventDefault(), hideSuggest();
	}
	if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
		const ctrl = e.ctrlKey || e.metaKey;
		if (S.settings?.sendKey === "ctrl-enter" && !ctrl) return; // plain Enter = new line
		e.preventDefault();
		sendPrompt();
	}
});
$("#sendBtn").addEventListener("click", () => sendPrompt());
$("#modeBtn").addEventListener("click", (e) => modeMenu(e.currentTarget));
$("#modelBtn").addEventListener("click", (e) => modelMenu(e.currentTarget));
$("#plusBtn").addEventListener("click", (e) => plusMenu(e.currentTarget));
$("#ctxBtn").addEventListener("click", (e) => contextMenu(e.currentTarget));
$("#menuBtn").addEventListener("click", (e) => topMenu(e.currentTarget));
$("#sessionTitle").addEventListener("click", (e) => topMenu(e.currentTarget));
$("#sessionTitle").addEventListener("dblclick", () => renameSession(activeCs()));
$("#settingsNav").addEventListener("click", () => showSettings());
$("#folderBtn").addEventListener("click", async () => {
	if (activeCs()) return;
	const cwd = await pickFolder();
	if (cwd) {
		S.draftCwd = cwd;
		renderAll();
	}
});
for (const b of $("#spaceSwitch").children) b.addEventListener("click", () => setSpace(b.dataset.space));
$("#newBtn").addEventListener("click", () => newSession());
$("#searchBtn").addEventListener("click", () => showSearch());
$("#connectorsNav").addEventListener("click", () => showConnectors());
$("#logsNav").addEventListener("click", () => toggleLogs($("#logs").classList.contains("hidden")));
$("#closeLogs").addEventListener("click", () => toggleLogs(false));
$("#themeBtn").addEventListener("click", () => toggleTheme());
$("#collapseBtn").addEventListener("click", () => ($("#app").classList.add("collapsed"), renderTop()));
$("#expandBtn").addEventListener("click", () => (canvas.userUnfolded(), $("#app").classList.remove("collapsed"), renderTop()));
function toggleTheme() {
	const light = !document.documentElement.classList.contains("light");
	document.documentElement.classList.toggle("light", light);
	localStorage.setItem("giverny.theme", light ? "light" : "dark");
	DESKTOP?.setTheme(light ? "light" : "dark");
	saveSettings({ theme: light ? "light" : "dark" });
	canvas.render(); // an open PDF follows
}
if (localStorage.getItem("giverny.theme") === "light") document.documentElement.classList.add("light");

document.addEventListener("keydown", (e) => {
	if (!$("#modal").classList.contains("hidden")) {
		if (e.key === "Escape") closeModal();
		return;
	}
	if (e.key === "Escape" && !$("#popover").classList.contains("hidden")) return closePopover();
	const cs = activeCs();
	if (e.key === "Tab" && e.shiftKey) {
		e.preventDefault();
		cycleMode();
		return;
	}
	if (e.key === "Escape" && !$("#findBar").classList.contains("hidden")) {
		e.preventDefault();
		closeFind();
		return $("#input").focus();
	}
	const mod = e.ctrlKey || e.metaKey;
	if (mod && e.key.toLowerCase() === "f" && cs) return e.preventDefault(), openFind();
	if (mod && e.key.toLowerCase() === "n") return e.preventDefault(), newSession();
	if (mod && e.key.toLowerCase() === "k") return e.preventDefault(), showSearch();
	if (mod && e.key === ",") return e.preventDefault(), showSettings();
	if (mod && e.key === "`") return e.preventDefault(), openPanel("terminal");
	if (mod && e.key === "\\") return e.preventDefault(), $("#app").classList.toggle("collapsed"), renderTop();
	if (mod && e.key.toLowerCase() === "b") return e.preventDefault(), P.open ? closePanel() : openPanel();
	// number keys answer an open permission prompt when the composer is empty
	const open = cs && [...cs.view.asks.values()].find((a) => !a.done && a.p.method === "session/request_permission");
	if (open && /^[1-9]$/.test(e.key) && !mod && (document.activeElement !== $("#input") || !$("#input").value)) {
		const opt = open.p.params.options[Number(e.key) - 1];
		if (opt) {
			e.preventDefault();
			answerPermission(cs, open.p, opt);
		}
		return;
	}
	if (e.key === "Escape" && cs?.info.busy && !sug.items.length) {
		e.preventDefault();
		cancelTurn();
	}
});

// Attachments: paste, drop, file picker. Images go to the model as pictures; other files as their text
// (documents have it extracted here), and the files are saved so the agent can open them too.
const MAX_FILE = 25 * 1024 * 1024;
const b64 = (buf) => {
	let s = "";
	const u = new Uint8Array(buf);
	for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
	return btoa(s);
};
async function readAttachment(f, a) {
	const buf = await f.arrayBuffer();
	const bytes = new Uint8Array(buf);
	if (isTextFile(f.name, bytes)) {
		a.text = new TextDecoder().decode(bytes);
		return;
	}
	a.data = b64(buf);
	if (kindOf(f.name) && kindOf(f.name) !== "image") {
		try {
			a.text = joinPages(await extractText(buf, f.name));
			a.extracted = true;
		} catch (e) {
			a.text = null;
			a.note = `${e.message} The agent gets the file's location instead.`;
		}
	} else {
		a.text = null;
		a.note = "Binary file: the agent gets its location, not its content.";
	}
}
function addImageFiles(files) {
	const cs = activeCs();
	const list = cs ? cs.attachments : (S.pendingAttachments ||= []);
	for (const f of files) {
		if (!f.type.startsWith("image/") || f.type === "image/svg+xml") {
			if (f.size > MAX_FILE) {
				toast(`${f.name} is larger than 25 MB`, "error");
				continue;
			}
			const a = { kind: "file", name: f.name, mimeType: f.type || "application/octet-stream", size: f.size, busy: true };
			list.push(a);
			readAttachment(f, a)
				.catch((e) => ((a.text = null), (a.note = e.message)))
				.finally(() => {
					a.busy = false;
					renderAttachments();
					renderComposer();
				});
			continue;
		}
		const r = new FileReader();
		r.onload = () => {
			list.push({ mimeType: f.type, data: String(r.result).split(",")[1] });
			renderAttachments();
			renderComposer();
		};
		r.readAsDataURL(f);
	}
}
$("#input").addEventListener("paste", (e) => {
	const files = [...(e.clipboardData?.files || [])];
	if (files.length) {
		e.preventDefault();
		addImageFiles(files);
	}
});
$("#composer").addEventListener("dragover", (e) => e.preventDefault());
$("#composer").addEventListener("drop", (e) => {
	e.preventDefault();
	addImageFiles([...(e.dataTransfer?.files || [])]);
});
$("#fileInput").addEventListener("change", (e) => {
	addImageFiles([...e.target.files]);
	e.target.value = "";
});
document.addEventListener("click", (e) => {
	const b = e.target.closest("[data-copy]");
	if (!b) return;
	const code = b.closest(".codeblock")?.querySelector("code")?.textContent || "";
	navigator.clipboard.writeText(code).then(() => {
		b.textContent = "Copied";
		setTimeout(() => (b.textContent = "Copy"), 1200);
	});
});
function toggleLogs(show) {
	$("#logs").classList.toggle("hidden", !show);
	if (show) {
		$("#logsBody").textContent = S.logs.join("\n");
		$("#logsBody").scrollTop = 1e9;
	}
}

// ---------------- dialogs ----------------
function openModal(...children) {
	closePopover();
	$("#modalCard").className = "modal-card";
	$("#modalCard").replaceChildren(...children);
	$("#modal").classList.remove("hidden");
}
function closeModal() {
	$("#modal").classList.add("hidden");
	if (S.modalClosed) {
		const f = S.modalClosed;
		S.modalClosed = null;
		f();
	}
}
$("#modal").addEventListener("mousedown", (e) => {
	if (e.target.id === "modal") closeModal();
});
function confirmDialog(title, text, okLabel = "OK", danger = false) {
	return new Promise((resolve) => {
		let settled = false;
		const done = (v) => {
			if (settled) return;
			settled = true;
			S.modalClosed = null;
			closeModal();
			resolve(v);
		};
		openModal(h("h2", {}, title), h("p", { class: "muted", style: "margin:0;white-space:pre-wrap" }, text), h("div", { class: "modal-foot" }, h("button", { class: "secondary", onclick: () => done(false) }, "Cancel"), h("button", { class: danger ? "danger-btn" : "btn primary", onclick: () => done(true) }, okLabel)));
		S.modalClosed = () => done(false);
	});
}
function pickFolder() {
	// Desktop app: the Windows Explorer folder dialog. In a browser: the app's own folder list.
	if (DESKTOP?.pickFolder) return DESKTOP.pickFolder(S.draftCwd || activeCs()?.info.cwd || S.config?.recentProjects?.[0] || S.config?.home).catch(() => null);
	return pickFolderInApp();
}
function pickFolderInApp() {
	return new Promise((resolve) => {
		let settled = false;
		const done = (v) => {
			if (settled) return;
			settled = true;
			S.modalClosed = null;
			closeModal();
			resolve(v);
		};
		const recent = S.config?.recentProjects || [];
		const pathInput = h("input", { type: "text", class: "mono", value: S.draftCwd || recent[0] || S.config?.defaultCwd || "", spellcheck: "false" });
		const list = h("div", { class: "dirlist" });
		const browse = async (p) => {
			const r = await api("GET", `/api/dirs?path=${encodeURIComponent(p)}`).catch((e) => ({ dirs: [], error: e.message }));
			if (r.path) pathInput.value = r.path;
			list.replaceChildren(
				r.parent !== null && r.parent !== undefined ? h("button", { class: "row", onclick: () => browse(r.parent) }, h("span", { class: "t" }, "↰ ..")) : null,
				...r.dirs.map((d) => h("button", { class: "row", ondblclick: () => done(d.path), onclick: () => browse(d.path) }, icon("folder"), h("span", { class: "t" }, d.name))),
				r.error ? h("div", { class: "note err" }, r.error) : null,
			);
		};
		pathInput.addEventListener("keydown", (e) => {
			if (e.key === "Enter") done(pathInput.value);
		});
		openModal(
			h("h2", {}, "Open a project folder"),
			h("div", { class: "row-f" }, pathInput, h("button", { class: "secondary", onclick: () => browse(pathInput.value) }, "Go")),
			recent.length ? h("div", { class: "row-f", style: "flex-wrap:wrap;gap:6px" }, ...recent.slice(0, 8).map((p) => h("button", { class: "chip", title: p, onclick: () => browse(p) }, icon("folder"), h("span", {}, basename(p))))) : null,
			list,
			h("div", { class: "modal-foot" }, h("button", { class: "secondary", onclick: () => done(null) }, "Cancel"), h("button", { class: "btn primary", onclick: () => done(pathInput.value) }, "Open folder")),
		);
		S.modalClosed = () => done(null);
		browse(pathInput.value);
		setTimeout(() => pathInput.focus(), 20);
	});
}
function showSearch(start = "") {
	const input = h("input", { type: "text", placeholder: "Search titles and messages…", value: start });
	const results = h("div", { class: "search-results" });
	let sel = 0;
	let rows = []; // what Enter opens
	let found = { q: "", chats: [] };
	let timer = null;
	const all = () => {
		const m = new Map();
		for (const it of S.history) m.set(it.sessionId, it);
		for (const id of S.order) {
			const cs = S.sessions.get(id);
			if (!m.has(id)) m.set(id, { sessionId: id, title: cs.info.title, cwd: cs.info.cwd, space: spaceOf(cs.info), updatedAt: Date.now() });
		}
		return m;
	};
	const open = async (row) => {
		closeModal();
		await openHistory(row.it);
		if (row.hit && S.active === row.it.sessionId) openFind(found.q, row.hit.back);
	};
	const where = (it) => (spaceOf(it) === "work" ? "Work" : spaceOf(it) === "canvas" ? "Canvas" : basename(it.cwd));
	const draw = () => {
		const q = input.value.trim().toLowerCase();
		const known = all();
		const titles = [...known.values()].filter((it) => !q || `${it.title || ""} ${it.cwd || ""}`.toLowerCase().includes(q)).slice(0, q ? 8 : 60);
		const chats = q && found.q ? found.chats.filter((c) => known.has(c.sessionId)) : [];
		rows = [...titles.map((it) => ({ it })), ...chats.flatMap((c) => c.hits.map((hit) => ({ it: known.get(c.sessionId), hit })))];
		sel = Math.min(sel, Math.max(0, rows.length - 1));
		const row = (r, ...kids) => {
			const i = rows.indexOf(r);
			return h("button", { class: `row${i === sel ? " active" : ""}${r.hit ? " hit" : ""}`, onclick: () => open(r) }, ...kids);
		};
		const kids = rows.filter((r) => !r.hit).map((r) => row(r, h("span", { class: "t" }, r.it.title || "New session"), h("span", { class: "proj-n" }, where(r.it)), h("span", { class: "when" }, ago(r.it.updatedAt))));
		if (chats.length) kids.push(h("div", { class: "side-label" }, "In messages"));
		for (const c of chats) {
			const it = known.get(c.sessionId);
			kids.push(h("div", { class: "hit-chat" }, h("b", {}, it.title || "New session"), h("span", {}, `${where(it)} · ${ago(it.updatedAt)} · ${c.total} message${c.total === 1 ? "" : "s"}`)));
			for (const r of rows.filter((x) => x.hit && x.it === it)) kids.push(row(r, h("span", { class: "who" }, r.hit.role === "user" ? "You" : "Agent"), h("span", { class: "t" }, r.hit.before, h("mark", {}, r.hit.hit), r.hit.after)));
		}
		if (!rows.length) kids.push(h("div", { class: "empty-side" }, q.length > 1 && found.q !== q ? "Searching…" : "Nothing found"));
		results.replaceChildren(...kids);
	};
	const look = () => {
		clearTimeout(timer);
		const q = input.value.trim().toLowerCase();
		if (q.length < 2) return (found = { q: "", chats: [] });
		timer = setTimeout(async () => {
			const r = await api("GET", `/api/chat-search?q=${encodeURIComponent(q)}`).catch(() => ({ chats: [] }));
			if (input.value.trim().toLowerCase() !== q) return;
			found = { q, chats: r.chats };
			draw();
		}, 180);
	};
	input.addEventListener("input", () => ((sel = 0), look(), draw()));
	input.addEventListener("keydown", (e) => {
		if (e.key === "ArrowDown") (sel = Math.min(rows.length - 1, sel + 1)), draw(), e.preventDefault();
		if (e.key === "ArrowUp") (sel = Math.max(0, sel - 1)), draw(), e.preventDefault();
		if (e.key.startsWith("Arrow")) results.querySelector(".active")?.scrollIntoView({ block: "nearest" });
		if (e.key === "Enter" && rows[sel]) open(rows[sel]);
	});
	openModal(input, results);
	$("#modalCard").classList.add("search-card");
	look();
	draw();
	input.focus();
	input.select();
}
// ---------- find in the open chat (Ctrl+F) ----------
const F = { id: null, list: [], at: -1, timer: null };
/** Opens the find bar; back: start at this matching message, counted from the end. */
function openFind(q, back = 0) {
	const cs = activeCs();
	if (!cs) return;
	F.id = cs.id;
	$("#findBar").classList.remove("hidden");
	if (q !== undefined) $("#findInput").value = q;
	runFind(back);
	$("#findInput").focus();
	$("#findInput").select();
}
function closeFind() {
	if ($("#findBar").classList.contains("hidden")) return;
	clearTimeout(F.timer);
	F.list = [];
	$("#findBar").classList.add("hidden");
	CSS.highlights?.delete("find");
	CSS.highlights?.delete("find-now");
}
function runFind(back = 0) {
	flushRender(); // drawing later would drop the marks
	const cs = activeCs();
	const found = cs ? findMessages(cs.el, wordsOf($("#findInput").value)) : [];
	F.list = found.flatMap((m) => m.ranges);
	if (window.Highlight) CSS.highlights.set("find", new Highlight(...F.list));
	const start = found[Math.max(0, found.length - 1 - back)];
	F.at = start ? F.list.indexOf(start.ranges[0]) : -1;
	showFind();
}
function showFind() {
	$("#findCount").textContent = F.list.length ? `${F.at + 1} of ${F.list.length}` : $("#findInput").value.trim() ? "Not found" : "";
	const r = F.list[F.at];
	if (!r) return CSS.highlights?.delete("find-now");
	if (window.Highlight) CSS.highlights.set("find-now", new Highlight(r));
	following = stick = false;
	const t = $("#transcript");
	t.scrollTop += r.getBoundingClientRect().top - t.getBoundingClientRect().top - t.clientHeight / 3;
	lastTop = t.scrollTop;
}
function stepFind(d) {
	// A message that was redrawn since (the agent is still writing) took its marks with it.
	if (F.list.some((r) => !r.startContainer.isConnected || r.collapsed)) return runFind();
	if (F.list.length) (F.at = (F.at + d + F.list.length) % F.list.length), showFind();
}
$("#findInput").addEventListener("input", () => (clearTimeout(F.timer), (F.timer = setTimeout(() => runFind(), 120))));
$("#findInput").addEventListener("keydown", (e) => {
	if (e.key === "Enter") e.preventDefault(), stepFind(e.shiftKey ? 1 : -1); // upwards: the newest match comes first
	if (e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault(), stepFind(e.key === "ArrowUp" ? -1 : 1);
});
$("#findUp").addEventListener("click", () => stepFind(-1));
$("#findDown").addEventListener("click", () => stepFind(1));
$("#findClose").addEventListener("click", closeFind);

async function showConnectors() {
	const cs = activeCs() || S.order.map((id) => S.sessions.get(id))[0];
	const body = h("div", { class: "search-results" }, h("div", { class: "muted" }, "Loading…"));
	openModal(h("h2", {}, "Connectors"), h("p", { class: "muted", style: "margin:0" }, "Connectors from your Mistral account. The agent can use connected ones as tools, for example to look up your Le Chat conversations. Manage the list itself in Le Chat."), body, h("div", { class: "modal-foot" }, h("button", { class: "btn primary", onclick: closeModal }, "Done")));
	if (!cs) return body.replaceChildren(h("div", { class: "muted" }, "Start a session first: connectors are read through an open session."));
	const call = async (action, params) => {
		try {
			const r = await api("POST", `/api/sessions/${sid(cs)}/connectors`, { action, params });
			if (action !== "authUrl") draw(r);
			return r;
		} catch (e) {
			body.replaceChildren(h("div", { class: "note err" }, e.message));
		}
	};
	const label = { connected: "Connected", needs_auth: "Needs sign-in", needs_setup: "Needs setup in Le Chat", needs_connect: "Not connected", unavailable: "Unavailable", unknown: "Off" };
	const draw = (r) => {
		if (r.unsupported) return body.replaceChildren(h("div", { class: "muted" }, "This agent does not offer connectors."));
		const list = r.connectors || [];
		body.replaceChildren(
			r.error ? h("div", { class: "note err" }, r.error) : null,
			...list.map((c) => {
				const action =
					c.reachability === "needs_connect"
						? h("button", { class: "btn", onclick: () => call("connect", { name: c.name }) }, "Connect")
						: c.reachability === "needs_auth"
							? h("button", { class: "btn", onclick: async () => (await call("authUrl", { name: c.name }), toast("Finish signing in in your browser, then press Refresh")) }, "Sign in")
							: null;
				return h(
					"div",
					{ class: "conn" },
					icon("plug"),
					h("div", { class: "n" }, h("b", {}, prettyName(c.name)), h("span", {}, `${c.enabled ? label[c.reachability] || c.reachability : "Off"}${c.tools?.length ? ` · ${c.tools.length} tool${c.tools.length > 1 ? "s" : ""}` : ""}${c.error ? ` · ${c.error}` : ""}`)),
					action,
					h("button", { class: `switch${c.enabled ? " on" : ""}`, style: "border:0;padding:0", title: c.enabled ? "Turn off" : "Turn on", onclick: () => call("toggle", { name: c.name, disabled: c.enabled }) }),
				);
			}),
			list.length ? null : h("div", { class: "muted" }, "No connectors on this account yet. Add them in Le Chat, then press Refresh."),
			h("div", {}, h("button", { class: "btn", onclick: () => call("refresh", { names: list.map((c) => c.name) }).then((x) => x || call("list", {})) }, icon("refresh"), " Refresh")),
		);
	};
	call("list", {});
}
async function showSignIn(agentId, then) {
	let a = S.agents.get(agentId);
	if (!a?.authMethods?.length) {
		try {
			a = await api("POST", `/api/agents/${agentId}/start`);
		} catch {}
	}
	const methods = a?.authMethods || [];
	const status = h("p", { class: "muted", style: "margin:0" }, methods.length ? "Your browser will open to finish signing in." : "This agent did not offer a sign-in method. Sign in with its own app or CLI, then restart the agent.");
	openModal(
		h("h2", {}, `Sign in to ${a?.agentInfo?.title || a?.name || agentId}`),
		status,
		...methods.map((m) =>
			h(
				"button",
				{
					class: "btn primary",
					onclick: async () => {
						status.textContent = "Waiting for sign-in to finish in your browser…";
						try {
							await api("POST", `/api/agents/${agentId}/auth`, { methodId: m.id });
							closeModal();
							toast("Signed in");
							then?.();
						} catch (e) {
							status.textContent = `Sign-in failed: ${e.message}`;
						}
					},
				},
				m.name || m.id,
			),
		),
		h("div", { class: "modal-foot" }, h("button", { class: "secondary", onclick: closeModal }, "Close")),
	);
}
const HELP_ROWS = [
		["Enter", "Send (while the agent works, it reads your message at its next step)"],
		["Shift+Enter", "New line"],
		["Esc", "Stop the agent"],
		["Shift+Tab", "Cycle permission mode"],
		["1–9", "Answer an approval"],
		["Ctrl+N", "New session"],
		["Ctrl+K", "Search titles and messages of all chats"],
		["Ctrl+F", "Find in this chat"],
		["Ctrl+\\", "Toggle sidebar"],
		["Ctrl+B", "Toggle side panel"],
		["Ctrl+`", "Terminal"],
		["Ctrl+,", "Settings"],
		["@", "Mention a file (Code)"],
		["/", "Commands, including your own"],
		["# note", "Save a line to AGENTS.md memory"],
		["!command", "Run a shell command; output goes with your next message"],
	];
function showHelp() {
	openModal(h("h2", {}, "Keyboard shortcuts"), h("table", { class: "md" }, ...HELP_ROWS.map(([k, v]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, v)))), h("div", { class: "modal-foot" }, h("button", { class: "btn primary", onclick: closeModal }, "Close")));
}

// ---------------- toasts & notifications ----------------
function toast(text, type = "info") {
	const t = h("div", { class: `toast ${type}` }, text);
	$("#toasts").append(t);
	setTimeout(() => t.remove(), type === "error" ? 7000 : 2600);
}
function askNotificationPermission() {
	if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
}
function notify(title, body) {
	if ((!document.hidden && document.hasFocus()) || S.settings?.notifications === false) return;
	if ("Notification" in window && Notification.permission === "granted") {
		const n = new Notification(title, { body, icon: "/logo.png" });
		n.onclick = () => (DESKTOP ? DESKTOP.focus() : window.focus());
	}
}
// Taskbar button state in the desktop app: working / waiting for you / idle.
function updateActivity() {
	if (!DESKTOP) return;
	let busy = false;
	let attention = false;
	for (const cs of S.sessions.values()) {
		busy ||= !!cs.info.busy;
		attention ||= !!cs.info.pending?.length;
	}
	DESKTOP.setActivity(busy, attention);
}
DESKTOP?.onAction((a) => {
	if (a === "new-code" || a === "new-work") {
		closeModal();
		setSpace(a === "new-code" ? "code" : "work");
		newSession();
		$("#input").focus();
	} else if (a === "settings") showSettings();
});

// ---------------- utils ----------------
function basename(p) {
	return (p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop();
}
function joinPath(base, rel) {
	if (/^([a-zA-Z]:[\\/]|\/)/.test(rel)) return rel;
	const sep = base.includes("\\") ? "\\" : "/";
	return `${base.replace(/[\\/]+$/, "")}${sep}${rel.replace(/\//g, sep)}`;
}
function fileUri(p) {
	const n = p.replace(/\\/g, "/");
	return `file://${n.startsWith("/") ? "" : "/"}${encodeURI(n)}`;
}
function ago(iso) {
	if (!iso) return "";
	const s = (Date.now() - new Date(iso).getTime()) / 1000;
	if (s < 60) return "now";
	if (s < 3600) return `${Math.round(s / 60)}m`;
	if (s < 86400) return `${Math.round(s / 3600)}h`;
	return `${Math.round(s / 86400)}d`;
}
function fmtK(n) {
	return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
}
function money(amount, currency) {
	const sym = { USD: "$", EUR: "€" }[currency] ?? "";
	return `${sym}${amount.toFixed(amount < 1 ? 3 : 2)}${sym ? "" : ` ${currency || ""}`}`;
}
const cap = (s) => String(s || "").replace(/^./, (c) => c.toUpperCase());
const prettyName = (s) => String(s || "").replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

// ---------------- account & allowance ----------------
let accountTimer = null;
function refreshAccount(id) {
	clearTimeout(accountTimer);
	accountTimer = setTimeout(async () => {
		id = id || S.config?.defaultAgent; // callers may pass the active session's agent
		if (!id || S.agents.get(id)?.status !== "ready") return;
		try {
			const r = await api("GET", `/api/agents/${id}/account`);
			if (r.error) {
				S.account = null;
				S.accountError = r.error;
			} else if (r.needsSession) {
				S.account = null;
				S.accountError = null;
			} else {
				S.account = r;
				S.accountError = null;
			}
			renderFoot();
		} catch (e) {
			S.account = null;
			S.accountError = e.message;
			renderFoot();
		}
	}, 300);
}
function quotaBar(b) {
	const pct = Math.max(0, Math.min(100, b.usagePercentage));
	return h("div", { class: "quota", title: allowanceText(b) }, h("div", { class: "qbar" }, h("i", { class: pct >= 100 ? "full" : pct > 80 ? "hi" : "", style: `width:${pct}%` })));
}
function allowanceText(b) {
	const reset = b.resetAt ? new Date(b.resetAt) : null;
	return `${b.usagePercentage.toFixed(1)}% of this month's allowance used${reset ? `, resets ${reset.toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}${b.paygEnabled ? " · pay-as-you-go after 100%" : ""}`;
}
function allowanceRows() {
	if (S.accountError) return [h("div", { class: "muted", style: "padding:2px 10px 6px;font-size:12px" }, `Allowance unavailable: ${S.accountError}`)];
	const acc = S.account?.account;
	if (!acc) return [h("div", { class: "muted", style: "padding:2px 10px 6px;font-size:12px" }, "Allowance shows once a session is open.")];
	const b = acc.budget;
	const out = [];
	if (acc.plan) out.push(h("div", { class: "kv" }, h("span", {}, "Plan"), h("span", {}, acc.plan.title || cap(acc.plan.name))));
	if (S.account.identity?.workspace) out.push(h("div", { class: "kv" }, h("span", {}, "Workspace"), h("span", {}, S.account.identity.workspace)));
	if (b) {
		out.push(h("div", { class: "kv" }, h("span", {}, "Monthly allowance"), h("span", {}, `${b.usagePercentage.toFixed(1)}% used`)));
		out.push(h("div", { class: "bar" }, h("i", { style: `width:${Math.min(100, b.usagePercentage)}%` })));
		if (b.resetAt) out.push(h("div", { class: "kv" }, h("span", {}, "Resets"), h("span", {}, new Date(b.resetAt).toLocaleDateString(undefined, { day: "numeric", month: "long" }))));
		out.push(h("div", { class: "kv" }, h("span", {}, "After 100%"), h("span", {}, b.paygEnabled ? "Pay-as-you-go" : "Paused")));
	} else if (acc.status && acc.status !== "ready") out.push(h("div", { class: "kv" }, h("span", {}, "Account"), h("span", {}, acc.status.replace(/_/g, " "))));
	const link = acc.rateLimitAction || acc.planOffer;
	if (link?.url && /^https:\/\//.test(link.url)) out.push(pi(link.kind === "upgrade_to_pro" ? "Upgrade plan…" : "Manage usage…", () => window.open(link.url, "_blank", "noopener"), { icon: "globe" }));
	out.push(h("hr"));
	return out;
}

// ---------------- side panel: Files, Changes, Browser ----------------
const P = { tab: localStorage.getItem("acp-panel-tab") || "files", open: false, filesFor: null, expanded: new Set(), viewing: null, changeSel: null, changesView: localStorage.getItem("acp-changes-view") || "chat", stream: null, binfo: null };
function openPanel(tab, arg) {
	P.open = true;
	if (tab) P.tab = tab;
	if (tab === "changes" && arg) (P.changeSel = arg), (P.changesView = "chat");
	if (tab === "files" && arg) P.viewing = arg;
	localStorage.setItem("acp-panel-tab", P.tab);
	$("#panel").classList.remove("hidden");
	$("#app").classList.toggle("panel-over", canvas.active()); // in the canvas the panel takes the preview's place until it is closed
	renderPanel(true);
}
function closePanel() {
	P.open = false;
	$("#app").classList.remove("panel-over");
	$("#panel").classList.add("hidden");
	stopStream();
}
let panelTimer = null;
function schedulePanel() {
	clearTimeout(panelTimer);
	panelTimer = setTimeout(() => P.open && P.tab !== "browser" && renderPanel(), 250);
}
function panelSessionChanged() {
	if (!P.open) return;
	const cwd = panelCwd();
	if (cwd !== P.filesFor) {
		P.filesFor = cwd;
		P.expanded = new Set();
		if (!P.viewing?.abs) P.viewing = null;
	}
	P.changeSel = null;
	renderPanel();
}
// The Files panel and terminal show one folder at a time: the main one or an extra one (P.root).
function panelRoots() {
	if (!hasProject(S.space)) return [];
	const cs = activeCs();
	const main = cs?.info.cwd || (S.space === "code" ? S.draftCwd : null);
	return main ? [main, ...(cs ? cs.info.dirs || [] : S.draftDirs)] : [];
}
const panelCwd = () => {
	const roots = panelRoots();
	return roots.find((r) => samePath(r, P.root)) || roots[0] || null;
};
function renderPanel(focus) {
	if (!P.open) return;
	for (const b of $("#panelTabs").children) {
		b.classList.toggle("on", b.dataset.tab === P.tab);
		if (b.dataset.tab === "changes") {
			const n = sessionChanges().size;
			b.replaceChildren("Changes", n ? h("span", { class: "badge" }, String(n)) : null);
		}
	}
	for (const [tab, id] of [["files", "#panelFiles"], ["changes", "#panelChanges"], ["browser", "#panelBrowser"], ["terminal", "#panelTerminal"]]) $(id).classList.toggle("on", tab === P.tab);
	if (P.tab === "terminal") terminal.render(focus);
	if (P.tab === "browser") startStream();
	else stopStream();
	if (P.tab === "files") renderFiles();
	if (P.tab === "changes") renderChangesPanel();
}
// --- files ---
async function renderFiles() {
	const box = $("#panelFiles");
	const cwd = panelCwd();
	P.filesFor = cwd;
	if (P.viewing?.abs) return renderViewer(box, cwd, P.viewing);
	if (!cwd) return box.replaceChildren(h("div", { class: "empty-side" }, S.space === "work" ? "Work chats have no project folder." : "Choose a project folder first."));
	if (P.viewing) return renderViewer(box, cwd, P.viewing);
	const changed = new Set([...sessionChanges().keys()].map((p) => p.toLowerCase()));
	const tree = h("div", { class: "tree" });
	const roots = panelRoots();
	const crumb =
		roots.length > 1
			? h(
					"select",
					{
						class: "crumb root-pick",
						title: "Folder to show",
						onchange: (e) => {
							P.root = e.target.value;
							P.expanded = new Set();
							renderFiles();
						},
					},
					...roots.map((r, i) => h("option", { value: r, selected: samePath(r, cwd) }, `${r}${i ? "" : "  (main)"}`)),
				)
			: h("span", { class: "crumb", title: cwd }, cwd);
	box.replaceChildren(h("div", { class: "ptool" }, crumb, h("button", { class: "icon-btn", title: "Refresh", onclick: () => renderFiles() }, icon("refresh"))), tree);
	const level = async (dir, into) => {
		let entries = [];
		try {
			entries = (await api("GET", `/api/tree?cwd=${encodeURIComponent(cwd)}&dir=${encodeURIComponent(dir)}`)).entries;
		} catch (e) {
			into.append(h("div", { class: "note err" }, e.message));
			return;
		}
		for (const e of entries) {
			const abs = joinPath(cwd, e.path).toLowerCase();
			if (e.dir) {
				const kids = h("div", { class: "kids" });
				const open = P.expanded.has(e.path);
				const row = h("button", { class: `row${open ? " open" : ""}` }, h("span", { class: "chev" }, icon("chev")), icon("folder"), h("span", { class: "t" }, e.name));
				row.addEventListener("click", async () => {
					if (P.expanded.has(e.path)) {
						P.expanded.delete(e.path);
						row.classList.remove("open");
						kids.replaceChildren();
					} else {
						P.expanded.add(e.path);
						row.classList.add("open");
						await level(e.path, kids);
					}
				});
				into.append(row, kids);
				if (open) await level(e.path, kids);
			} else into.append(h("button", { class: `row${changed.has(abs) ? " changed" : ""}`, title: e.path, onclick: () => ((P.viewing = e.path), renderFiles()) }, h("span", { class: "chev" }), icon("file"), h("span", { class: "t" }, e.name)));
		}
	};
	await level("", tree);
}
// A document (PDF, Office, image) in the side panel, at an absolute path.
function openDoc(file, page = 1) {
	openPanel("files", { abs: file, page });
}
function docFrame(file, page) {
	const dark = !document.documentElement.classList.contains("light");
	return h("iframe", { class: "doc-frame", "data-file": file, src: `/viewer.html?file=${encodeURIComponent(file)}&page=${page || 1}${dark ? "&theme=dark" : ""}` });
}
async function renderViewer(box, cwd, rel) {
	if (rel?.abs || kindOf(rel)) {
		const abs = rel.abs || joinPath(cwd, rel);
		const name = abs.split(/[\\/]/).pop();
		const inProject = cwd && !rel.abs;
		// Already showing: left alone, as it follows the file by itself and would lose its place.
		const open = box.querySelector("iframe.doc-frame");
		if (open?.dataset.file === abs && open.src.includes("&theme=dark") === !document.documentElement.classList.contains("light")) return;
		return box.replaceChildren(
			h("div", { class: "ptool" }, h("button", { class: "icon-btn", title: cwd ? "Back to files" : "Close", onclick: () => ((P.viewing = null), cwd ? renderFiles() : closePanel()) }, icon("arrow-left")), h("span", { class: "crumb", title: abs }, inProject ? rel : name), inProject ? h("button", { class: "icon-btn", title: "Mention in message", onclick: () => mentionFile(rel) }, icon("at")) : null),
			docFrame(abs, rel.page),
		);
	}
	const view = h("div", { class: "viewer" }, h("div", { class: "msg" }, "Loading…"));
	box.replaceChildren(
		h("div", { class: "ptool" }, h("button", { class: "icon-btn", title: "Back to files", onclick: () => ((P.viewing = null), renderFiles()) }, icon("arrow-left")), h("span", { class: "crumb", title: rel }, rel), h("button", { class: "icon-btn", title: "Mention in message", onclick: () => mentionFile(rel) }, icon("at"))),
		view,
	);
	try {
		const f = await api("GET", `/api/file?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(rel)}`);
		if (f.binary) return view.replaceChildren(h("div", { class: "msg" }, `Binary file, ${fmtK(f.size)} bytes`));
		const lines = f.text.split("\n");
		view.replaceChildren(h("table", {}, ...lines.map((l, i) => h("tr", {}, h("td", { class: "n" }, String(i + 1)), h("td", {}, l)))), f.truncated ? h("div", { class: "msg" }, "Showing the first 1 MB.") : null);
	} catch (e) {
		view.replaceChildren(h("div", { class: "msg" }, e.message));
	}
}
function mentionFile(rel) {
	const input = $("#input");
	input.value += `${input.value && !/\s$/.test(input.value) ? " " : ""}@${rel.replace(/\\/g, "/")} `;
	autosize();
	input.focus();
}
// --- changes (whole session) ---
function sessionChanges() {
	const cs = activeCs();
	const m = new Map();
	if (!cs) return m;
	for (const t of cs.view.tools.values())
		if (t.data.status === "completed")
			for (const df of t.data.diffs) {
				if (!m.has(df.path)) m.set(df.path, []);
				m.get(df.path).push(df);
			}
	return m;
}
// Two views: what this chat's agent edited, and everything since the last commit (public/git.js).
const gitView = setupGit({
	api, h, icon, toast, popover, pi, ago,
	ask: (title, text, yes) => confirmDialog(title, text, yes, /^(Throw|Remove|Commit anyway)/.test(yes)),
	choose: choiceDialog,
	say: (text) => (($("#input").value = text), autosize(), renderComposer(), $("#input").focus()),
	copyRemoved: (cwd) => {
		for (const cs of [...S.sessions.values()]) if (samePath(cs.info.cwd, cwd)) dropSession(cs.id);
		refreshHistory();
	},
});
document.addEventListener("close-popover", closePopover);
window.addEventListener("focus", () => P.open && P.tab === "changes" && P.changesView === "git" && gitView.refresh());
function renderChangesPanel() {
	const panel = $("#panelChanges");
	const seg = (id, label) => h("button", { class: P.changesView === id ? "on" : "", role: "tab", "aria-selected": String(P.changesView === id), onclick: () => ((P.changesView = id), localStorage.setItem("acp-changes-view", id), renderChangesPanel()) }, label);
	let box = panel.querySelector(".chg-body");
	if (!box) panel.replaceChildren(h("div", { class: "chg-tabs", role: "tablist" }), (box = h("div", { class: "chg-body" })));
	panel.firstChild.replaceChildren(seg("chat", "This chat"), seg("git", "Git"));
	if (P.changesView === "git") return gitView.render(box, panelCwd());
	const cs = activeCs();
	const ch = sessionChanges();
	if (!cs || !ch.size) return box.replaceChildren(h("div", { class: "empty-side" }, "No file changes in this session yet."));
	if (!P.changeSel || !ch.has(P.changeSel)) P.changeSel = [...ch.keys()][0];
	const rel = (p) => (cs.info.cwd && p.toLowerCase().startsWith(cs.info.cwd.toLowerCase()) ? p.slice(cs.info.cwd.length).replace(/^[\\/]/, "") : p);
	const list = [...ch.entries()].map(([p, dfs]) => {
		const st = dfs.map(diffStat).reduce((x, y) => ({ a: x.a + y.a, d: x.d + y.d }), { a: 0, d: 0 });
		return h("div", { class: `chg-file${p === P.changeSel ? " on" : ""}`, title: p, onclick: () => ((P.changeSel = p), renderChangesPanel()) }, h("span", { class: "p" }, rel(p)), h("span", { class: "a" }, `+${st.a}`), h("span", { class: "d" }, `-${st.d}`));
	});
	box.replaceChildren(h("div", {}, ...list), h("hr", { style: "border:0;border-top:1px solid var(--border);margin:8px 0" }), ...ch.get(P.changeSel).map(renderDiff));
}
// --- browser ---
function startStream() {
	if (P.stream) return;
	api("POST", "/api/browser/start").then(updateBrowserInfo).catch((e) => ($("#bEmpty").textContent = e.message));
	P.stream = new EventSource("/api/browser/stream");
	P.stream.onmessage = (m) => {
		const f = JSON.parse(m.data);
		$("#bImg").src = `data:image/jpeg;base64,${f.data}`;
		P.frame = f;
		$("#bEmpty").classList.toggle("hidden", !!P.binfo && P.binfo.url !== "about:blank");
	};
	sendViewport();
}
function stopStream() {
	if (!P.stream) return;
	P.stream.close();
	P.stream = null;
}
function updateBrowserInfo(info) {
	P.binfo = info;
	// Device emulation: the picker follows changes the agent makes (browser_resize).
	const dev = info.device?.name || "desktop";
	const sel = $("#bDevice");
	if (document.activeElement !== sel) sel.value = dev;
	sel.querySelector('[value="custom"]').hidden = dev !== "custom";
	sel.querySelector('[value="custom"]').textContent = dev === "custom" ? info.device.label : "Custom";
	sel.title = info.device ? `Showing the page as ${info.device.label}. Choose Desktop to end it.` : "Show the page as a phone, tablet or desktop";
	$("#bView").classList.toggle("device", !!info.device);
	// A confirm or prompt box the page opened: the page waits until it is answered, here or by the agent.
	const dlg = info.dialog;
	$("#bDialog").classList.toggle("hidden", !dlg);
	if (dlg) {
		$("#bDialogText").textContent = dlg.type === "beforeunload" ? "Leave this page? Changes may not be saved." : dlg.message;
		const inp = $("#bDialogInput");
		if (inp.classList.contains("hidden") || inp.dataset.msg !== dlg.message) inp.value = dlg.defaultPrompt || "";
		inp.dataset.msg = dlg.message;
		inp.classList.toggle("hidden", dlg.type !== "prompt");
	}
	if (document.activeElement !== $("#bUrl")) $("#bUrl").value = info.url === "about:blank" ? "" : info.url;
	$("#bEmpty").classList.toggle("hidden", info.url !== "about:blank" && !!$("#bImg").getAttribute("src"));
}
let vpTimer = null;
function sendViewport() {
	clearTimeout(vpTimer);
	vpTimer = setTimeout(() => {
		const r = $("#bView").getBoundingClientRect();
		if (r.width > 50 && r.height > 50) api("POST", "/api/browser/viewport", { width: r.width, height: r.height }).catch(() => {});
	}, 200);
}
new ResizeObserver(() => P.open && P.tab === "browser" && sendViewport()).observe($("#bView"));
function pagePoint(e) {
	const img = $("#bImg");
	const r = img.getBoundingClientRect();
	const nw = img.naturalWidth || r.width;
	const nh = img.naturalHeight || r.height;
	const scale = Math.min(r.width / nw, r.height / nh);
	const vw = P.binfo?.viewport?.width || nw;
	// An emulated device is drawn centred (see .bview.device); the desktop view is drawn at the top left.
	const offX = P.binfo?.device ? (r.width - nw * scale) / 2 : 0;
	return { x: ((e.clientX - r.left - offX) / scale) * (vw / nw), y: ((e.clientY - r.top) / scale) * (vw / nw) };
}
const binput = (body) => api("POST", "/api/browser/input", body).catch((e) => toast(e.message, "error"));
$("#bImg").addEventListener("mousedown", (e) => {
	e.preventDefault();
	$("#bImg").focus();
	binput({ type: "click", ...pagePoint(e) });
});
$("#bImg").addEventListener("wheel", (e) => {
	e.preventDefault();
	binput({ type: "wheel", ...pagePoint(e), dx: e.deltaX, dy: e.deltaY });
}, { passive: false });
$("#bImg").addEventListener("keydown", (e) => {
	if (e.ctrlKey || e.metaKey || e.altKey) return;
	e.preventDefault();
	if (e.key.length === 1) binput({ type: "text", text: e.key });
	else binput({ type: "key", key: e.key });
});
$("#bImg").addEventListener("paste", (e) => {
	const t = e.clipboardData?.getData("text");
	if (t) binput({ type: "text", text: t });
});
$("#bUrl").addEventListener("keydown", (e) => {
	if (e.key !== "Enter") return;
	api("POST", "/api/browser/navigate", { url: $("#bUrl").value }).then(updateBrowserInfo).catch((err) => toast(err.message, "error"));
	$("#bImg").focus();
});
const answerDialog = (accept) => api("POST", "/api/browser/dialog", { accept, text: $("#bDialogInput").value }).then(updateBrowserInfo).catch((e) => toast(e.message, "error"));
$("#bDialogOk").addEventListener("click", () => answerDialog(true));
$("#bDialogCancel").addEventListener("click", () => answerDialog(false));
$("#bDevice").addEventListener("change", (e) => {
	api("POST", "/api/browser/device", { device: e.target.value }).then(updateBrowserInfo).catch((err) => toast(err.message, "error"));
	$("#bImg").focus();
});
$("#bBack").addEventListener("click", () => api("POST", "/api/browser/back").catch(() => {}));
$("#bFwd").addEventListener("click", () => api("POST", "/api/browser/forward").catch(() => {}));
$("#bReload").addEventListener("click", () => api("POST", "/api/browser/reload").catch(() => {}));
for (const b of $("#panelTabs").children) b.addEventListener("click", () => openPanel(b.dataset.tab));
$("#panelBtn").addEventListener("click", () => (P.open ? closePanel() : openPanel()));
$("#panelClose").addEventListener("click", () => closePanel());
{
	const saved = Number(localStorage.getItem("acp-panel-w"));
	if (saved) document.documentElement.style.setProperty("--panel-w", `${saved}px`);
	const handle = $("#panelResize");
	handle.addEventListener("mousedown", (e) => {
		e.preventDefault();
		handle.classList.add("drag");
		const move = (ev) => {
			const w = Math.max(320, Math.min(window.innerWidth * 0.75, window.innerWidth - ev.clientX));
			document.documentElement.style.setProperty("--panel-w", `${w}px`);
			localStorage.setItem("acp-panel-w", String(Math.round(w)));
		};
		const up = () => (handle.classList.remove("drag"), removeEventListener("mousemove", move), removeEventListener("mouseup", up));
		addEventListener("mousemove", move);
		addEventListener("mouseup", up);
	});
}

// ---------------- settings ----------------
const themeQuery = matchMedia("(prefers-color-scheme: light)");
async function loadSettings() {
	try {
		const r = await api("GET", "/api/settings");
		S.settings = r.settings;
		S.settingsMeta = r;
	} catch {
		S.settings = S.settings || {};
	}
	applySettings();
	refreshCommands();
}
function refreshCommands() {
	return api("GET", "/api/commands")
		.then((r) => (S.commands = r.commands || []))
		.catch(() => {});
}
function applySettings() {
	const theme = S.settings?.theme || localStorage.getItem("giverny.theme") || "dark";
	const light = theme === "light" || (theme === "system" && themeQuery.matches);
	document.documentElement.classList.toggle("light", light);
	localStorage.setItem("giverny.theme", light ? "light" : "dark");
	DESKTOP?.setTheme(light ? "light" : "dark");
}
themeQuery.addEventListener("change", applySettings);
async function saveSettings(patch, quiet = true) {
	try {
		const r = await api("POST", "/api/settings", patch);
		S.settings = r.settings;
		if (S.settingsMeta && r.compactPlan) S.settingsMeta.compactPlan = r.compactPlan;
		if (r.compactChanged) toast("Saved to Vibe's config. New sessions use it; for open ones, restart the agent (account menu › Restart agent).");
		applySettings();
		if (!quiet) toast("Saved");
		return true;
	} catch (e) {
		toast(e.message, "error");
		return false;
	}
}
function chime() {
	try {
		const ctx = new AudioContext();
		const o = ctx.createOscillator();
		const g = ctx.createGain();
		o.frequency.value = 880;
		g.gain.setValueAtTime(0.06, ctx.currentTime);
		g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
		o.connect(g).connect(ctx.destination);
		o.start();
		o.stop(ctx.currentTime + 0.36);
	} catch {}
}

// Small form helpers for the settings dialog.
const setRow = (label, desc, control) => h("div", { class: "set-row" }, h("div", { class: "set-l" }, h("div", { class: "set-label" }, label), desc ? h("div", { class: "set-desc" }, desc) : null), h("div", { class: "set-c" }, control));
function toggleCtl(on, onchange) {
	const b = h("button", { class: `switch-btn`, role: "switch", "aria-checked": String(!!on) }, h("span", { class: `switch${on ? " on" : ""}` }));
	b.addEventListener("click", () => {
		on = !on;
		b.firstChild.classList.toggle("on", on);
		b.setAttribute("aria-checked", String(on));
		onchange(on);
	});
	return b;
}
function selectCtl(value, options, onchange) {
	const s = h("select", { class: "set-in" }, ...options.map(([v, label]) => h("option", { value: v, selected: v === value }, label)));
	s.addEventListener("change", () => onchange(s.value));
	return s;
}
const textCtl = (value, attrs = {}) => h("input", { type: "text", class: `set-in${attrs.mono ? " mono" : ""}`, value: value ?? "", placeholder: attrs.placeholder || "", spellcheck: "false" });
const areaCtl = (value, rows = 8, attrs = {}) => {
	const t = h("textarea", { class: "set-area", rows: String(rows), spellcheck: "false", placeholder: attrs.placeholder || "" });
	t.value = value ?? "";
	return t;
};
// Two-step delete button: first click arms it, second click within 3 s runs it.
function armedBtn(label, run) {
	const b = h("button", { class: "btn" }, label);
	let armed = null;
	b.addEventListener("click", () => {
		if (armed) {
			clearTimeout(armed);
			armed = null;
			b.textContent = label;
			b.classList.remove("danger-txt");
			return run();
		}
		b.textContent = "Click to confirm";
		b.classList.add("danger-txt");
		armed = setTimeout(() => ((armed = null), (b.textContent = label), b.classList.remove("danger-txt")), 3000);
	});
	return b;
}
const setHead = (title, desc) => [h("h3", { class: "set-h" }, title), desc ? h("p", { class: "set-p" }, desc) : null];

// Options the agent reported for open sessions (models, thinking levels, modes), merged, plus the
// options a fresh session reported at the last catalog refresh.
function knownOptions(cat) {
	const map = new Map();
	const sources = [...[...S.sessions.values()].map((cs) => cs.info.configOptions || []), freshOptions];
	for (const options of sources)
		for (const o of options) {
			const hit = cat === "agent" ? o.id === "agent" : cat === "model" ? o.category === "model" || o.id === "model" : cat === "mode" ? o.category === "mode" || o.id === "mode" : o.category === "thought_level" || o.id === "thinking";
			if (hit) for (const v of selectOptions(o)) if (!map.has(v.value)) map.set(v.value, v);
		}
	return [...map.values()];
}

// Every model Giverny knows: session options, the refreshed options and the catalog (custom
// providers included). Used by the Settings dropdowns and the picker curation list.
function allModelOptions() {
	const map = new Map();
	for (const o of knownOptions("model")) map.set(o.value, o);
	for (const m of modelCatalog) if (!map.has(m.id)) map.set(m.id, { value: m.id, name: m.label || m.id, price: m.price });
	return [...map.values()];
}

// Model lists for the Settings dropdowns. They follow the curated picker when it is on, so an
// aggregator's thousands of models do not flood them; a dropdown appends its own current value when
// it is missing, and "Show all models in Settings dropdowns" (Settings › Models) bypasses the filter.
function settingsModels(base) {
	const all = base || allModelOptions();
	const p = S.settings?.modelPicker;
	if (!p?.curated || p?.showAllInSettings) return all;
	return pickerModels(all, null, p);
}

// Tool groups in the agent editor; a group is off when any of its tools is in disabled_tools.
const AGENT_TOOL_GROUPS = [
	{ label: "Read and search files", desc: "read_file, grep", tools: ["read_file", "grep"] },
	{ label: "Edit and write files", desc: "edit, write_file", tools: ["edit", "write_file"] },
	{ label: "Run commands", desc: "The shell tools: bash, windows_shell, git_bash and their output/input helpers", tools: ["bash", "windows_shell", "git_bash", "experimental_bash", "bash_output", "bash_stdin"] },
	{ label: "Web search", desc: "web_search, web_fetch", tools: ["web_search", "web_fetch"] },
	{ label: "Subagents", desc: "task: hands parts of the work to helper agents", tools: ["task"] },
	{ label: "Skills", desc: "skill: loads skills from the skills folders", tools: ["skill"] },
	{ label: "Ask you questions", desc: "ask_user_question: multiple-choice questions when unsure", tools: ["ask_user_question"] },
	{ label: "Todo list", desc: "todo: the task list shown above the composer", tools: ["todo"] },
];
const SETTINGS_SECTIONS = [
	["general", "General"],
	["models", "Models"],
	["orchestrator", "Orchestrator"],
	["providers", "Providers"],
	["sync", "Sync"],
	["backup", "Backup"],
	["agents", "Agents"],
	["projects", "Projects"],
	["permissions", "Permissions"],
	["context", "Context"],
	["instructions", "Instructions"],
	["memory", "Memory"],
	["skills", "Skills"],
	["commands", "Commands"],
	["hooks", "Hooks"],
	["mcp", "MCP servers"],
	["browser", "Browser"],
	["computer", "Computer use"],
	["prices", "Prices"],
	["account", "Account"],
	["shortcuts", "Shortcuts"],
	["about", "About"],
];
async function showSettings(section = "general") {
	if (!S.settings || !S.settingsMeta) await loadSettings();
	const nav = h("nav", { class: "set-nav" });
	const body = h("div", { class: "set-body" });
	const show = async (key) => {
		S.settingsSection = key;
		S.syncStatusView = null;
		for (const b of nav.children) b.classList.toggle("on", b.dataset.k === key);
		body.replaceChildren(h("div", { class: "muted" }, "Loading…"));
		try {
			const parts = await SETTINGS_RENDER[key]();
			if (S.settingsSection === key) body.replaceChildren(...parts);
		} catch (e) {
			body.replaceChildren(h("div", { class: "note err" }, e.message));
		}
		body.scrollTop = 0;
	};
	for (const [k, label] of SETTINGS_SECTIONS) nav.append(h("button", { "data-k": k, onclick: () => show(k) }, label));
	openModal(h("div", { class: "set-top" }, h("h2", {}, "Settings"), h("button", { class: "icon-btn", title: "Close (Esc)", onclick: closeModal }, icon("x"))), h("div", { class: "set-wrap" }, nav, body));
	$("#modalCard").classList.add("wide");
	show(SETTINGS_SECTIONS.some(([k]) => k === section) ? section : "general");
}
// Signs in again to a server in Vibe's config: Vibe gives a link, the browser does the rest.
async function vibeSignIn(name, btn) {
	if (btn) btn.disabled = true;
	try {
		const r = await api("POST", "/api/vibe-mcp/login", { name });
		if (r.error) toast(r.error, "error");
		else if (r.authUrl) {
			window.open(r.authUrl, "_blank", "noopener");
			toast(`Finish signing in to ${name} in your browser`);
		} else if (r.ok) toast(`${name} is signed in`);
	} catch (e) {
		toast(e.message, "error");
	} finally {
		if (btn) btn.disabled = false;
	}
}
// ---------- MCP catalog (the official MCP Registry) ----------
const RUNTIME_NAMES = { node: ["Node.js", "https://nodejs.org"], uv: ["uv (Python)", "https://docs.astral.sh/uv/"], docker: ["Docker", "https://www.docker.com/products/docker-desktop/"] };
async function mcpCatalog(body) {
	const back = () => document.querySelector('.set-nav [data-k="mcp"]')?.click();
	const search = h("input", { type: "search", class: "set-in", placeholder: "Search servers, e.g. github, postgres, notion…", spellcheck: "false" });
	const list = h("div", { class: "cat-list" });
	const more = h("button", { class: "btn", hidden: true }, "More results");
	const count = h("div", { class: "cat-count muted" });
	let cursor = null;
	let seq = 0;
	const runtimes = api("GET", "/api/mcp-registry/runtimes").catch(() => ({}));
	const load = async (append) => {
		const my = ++seq;
		if (!append) list.replaceChildren(h("div", { class: "muted" }, "Searching…"));
		more.hidden = true;
		try {
			const r = await api("GET", `/api/mcp-registry?q=${encodeURIComponent(search.value.trim())}${append && cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
			if (my !== seq) return;
			if (!append) list.replaceChildren();
			cursor = r.nextCursor;
			more.hidden = !cursor;
			const installed = new Set((S.settings.mcpServers || []).map((m) => m.name));
			const q = search.value.trim().toLowerCase();
			if (!append) count.textContent = r.servers.length ? `${r.servers.length}${cursor ? "+" : ""} server${r.servers.length === 1 ? "" : "s"}${q ? ` matching “${search.value.trim()}”` : ""}` : "";
			for (const s of r.servers) list.append(catCard(s, installed.has(s.name), q && s.owner.toLowerCase() === q, () => mcpInstallForm(body, s, back, runtimes)));
			if (!list.children.length) list.append(h("div", { class: "muted cat-empty" }, "No servers found."));
		} catch (e) {
			list.replaceChildren(h("div", { class: "note err" }, e.message));
		}
	};
	let t = null;
	search.addEventListener("input", () => (clearTimeout(t), (t = setTimeout(() => load(false), 350))));
	more.addEventListener("click", () => load(true));
	body.replaceChildren(
		h("div", { class: "cat-head" }, h("button", { class: "icon-btn", title: "Back to MCP servers", onclick: back }, icon("arrow-left")), h("h3", { class: "set-h" }, "MCP catalog")),
		h("p", { class: "muted" }, "Servers from the official MCP Registry (registry.modelcontextprotocol.io). They are published by third parties: local ones run on your computer with your permissions, hosted ones receive what the agent sends them. Add only servers you trust. For browsing with reviews, see ", h("a", { href: "https://mcpservers.org/", target: "_blank", rel: "noopener" }, "mcpservers.org"), "."),
		h("div", { class: "cat-search" }, icon("search"), search),
		h("div", { class: "cat-chips" }, ...CATALOG_PICKS.map((p) => h("button", { class: "cat-chip", onclick: () => ((search.value = p.toLowerCase()), load(false)) }, p))),
		count,
		list,
		h("div", { class: "set-actions" }, more),
	);
	search.focus();
	load(false);
}
const CATALOG_PICKS = ["GitHub", "Vercel", "Notion", "Linear", "Stripe", "Supabase", "Sentry", "Figma", "Playwright", "Postgres", "Slack", "Context7"];
const KIND_LABEL = { npm: "npm", pypi: "Python", docker: "Docker", remote: "Hosted" };
function catCard(s, added, official, onclick) {
	const letter = h("span", { class: "cat-ico letter" }, (s.title.match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase());
	let ico = letter;
	if (s.icon) {
		ico = h("img", { class: "cat-ico", src: s.icon, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
		ico.onerror = () => ico.replaceWith(letter);
	}
	return h(
		"button",
		{ class: `cat-item${official ? " official" : ""}`, title: s.id, onclick },
		h(
			"div",
			{ class: "cat-top" },
			ico,
			h("div", { class: "cat-name" }, h("b", {}, s.title), h("span", { class: "cat-pub" }, s.publisher, official ? h("span", { class: "cat-badge", title: "Published under this company's own verified namespace" }, "Official") : null)),
		),
		h("div", { class: "cat-desc" }, s.description || "No description."),
		h("div", { class: "cat-foot" }, ...[...new Set(s.options.map((o) => o.kind))].map((k) => h("span", { class: `pill k-${k}` }, KIND_LABEL[k])), s.version ? h("span", { class: "cat-ver" }, `v${s.version}`) : null, added ? h("span", { class: "pill added" }, "✓ Added") : null),
	);
}
function mcpInstallForm(body, s, back, runtimesP) {
	let opt = s.options.find((o) => o.kind !== "docker") || s.options[0];
	const name = textCtl(s.name, { mono: true });
	const spaces = new Set(["code"]);
	const optBox = h("div");
	const values = {};
	// Hosted servers with no key to fill in usually sign in with OAuth; those go into Vibe's own config.
	let oauth = null;
	const draw = async () => {
		if (oauth === null || opt.kind !== "remote") oauth = opt.kind === "remote" && !opt.fields.length;
		syncButtons();
		const rt = await runtimesP;
		const missing = opt.needs && rt[opt.needs] === false ? RUNTIME_NAMES[opt.needs] : null;
		const fields = opt.fields.map((f) => {
			const input = f.choices ? selectCtl(values[f.key] ?? f.default ?? "", [["", "—"], ...f.choices.map((c) => [c, c])], (v) => (values[f.key] = v)) : textCtl(values[f.key] ?? f.default ?? "", { mono: true, placeholder: f.required ? "required" : "optional" });
			if (!f.choices) {
				if (f.secret) input.type = "password";
				input.addEventListener("input", () => (values[f.key] = input.value));
			}
			return setRow(`${f.label}${f.required ? " *" : ""}`, f.description || null, input);
		});
		optBox.replaceChildren(
			s.options.length > 1 ? setRow("Install from", null, selectCtl(String(s.options.indexOf(opt)), s.options.map((o, i) => [String(i), o.label]), (v) => ((opt = s.options[Number(v)]), draw()))) : h("div", { class: "muted" }, opt.label),
			missing ? h("div", { class: "note warn" }, `Needs ${missing[0]}, which was not found on this computer. `, h("a", { href: missing[1], target: "_blank", rel: "noopener" }, "Get it"), " , then restart the app.") : null,
			opt.kind === "remote"
				? setRow(
						"Browser sign-in",
						"For servers that log you in to your account (OAuth), like Vercel's, Notion's or Linear's. The server is added to Vibe's own config and your browser opens to sign in; every new Vibe session gets its tools. Turn it off for servers that need no sign-in or take a key.",
						toggleCtl(oauth, (v) => ((oauth = v), draw())),
					)
				: null,
			...fields,
			h("div", { class: "cat-cmd" }, h("div", { class: "muted" }, opt.template.type === "http" ? "Connects to" : "Will run"), h("code", {}, opt.template.type === "http" ? opt.template.url : [opt.template.command, ...opt.template.args].join(" "))),
		);
	};
	const sp = (k, label) => {
		const cb = h("input", { type: "checkbox", checked: spaces.has(k) });
		cb.addEventListener("change", () => (cb.checked ? spaces.add(k) : spaces.delete(k)));
		return h("label", { class: "chk" }, cb, label);
	};
	const useIn = h("div", { class: "set-inline" }, h("span", { class: "muted" }, "Use in"), sp("code", "Code and Canvas"), sp("work", "Work"));
	const addBtn = h("button", { class: "btn primary", onclick: () => add() }, "Add server");
	const syncButtons = () => {
		addBtn.textContent = oauth ? "Add and sign in" : "Add server";
		useIn.style.display = oauth ? "none" : "";
	};
	const add = async () => {
		const n = name.value.trim();
		if (oauth) {
			addBtn.disabled = true;
			addBtn.textContent = "Opening sign-in…";
			try {
				const r = await api("POST", "/api/vibe-mcp", { name: n, url: opt.template.url });
				if (r.error) toast(r.error, "error");
				else {
					if (r.authUrl) {
						window.open(r.authUrl, "_blank", "noopener");
						toast(`Finish signing in to ${r.name} in your browser`);
					} else if (r.ok) toast(`${r.name} is signed in. New sessions get its tools.`);
					else toast(`Added ${r.name} to Vibe. Sign in from Settings › MCP servers.`);
					return back();
				}
			} catch (e) {
				toast(e.message, "error");
			}
			addBtn.disabled = false;
			syncButtons();
			return;
		}
		if (!/^[A-Za-z0-9_-]+$/.test(n)) return toast("Use letters, digits, - or _ for the name", "error");
		if ((S.settings.mcpServers || []).some((m) => m.name === n)) return toast(`There is already a server called ${n}`, "error");
		const missing = opt.fields.filter((f) => f.required && !String(values[f.key] ?? f.default ?? "").trim());
		if (missing.length) return toast(`Fill in ${missing.map((f) => f.label).join(", ")}`, "error");
		const val = (k) => String(values[k] ?? opt.fields.find((f) => f.key === k)?.default ?? "").trim();
		// Fill each {{field}}. A value with fields that were all left empty (an optional key or header) is dropped.
		const fill = (text) => {
			let fields = 0;
			let filled = 0;
			const out = String(text).replace(/\{\{([^}]+)\}\}/g, (_, k) => {
				fields++;
				const v = val(k);
				if (v) filled++;
				return v;
			});
			return fields && !filled ? null : out;
		};
		const obj = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, fill(v)]).filter(([, v]) => v !== null && v !== ""));
		const tpl = opt.template;
		const server = tpl.type === "http" ? { name: n, type: "http", url: fill(tpl.url), headers: obj(tpl.headers), enabled: true, spaces: [...spaces] } : { name: n, type: "stdio", command: tpl.command, args: tpl.args.map(fill).filter((a) => a !== null && a !== ""), env: obj(tpl.env), enabled: true, spaces: [...spaces] };
		if (await saveSettings({ mcpServers: [...(S.settings.mcpServers || []), server] }, true)) {
			toast(`Added ${n}. New sessions get its tools.`);
			back();
		}
	};
	body.replaceChildren(
		h("div", { class: "cat-head" }, h("button", { class: "icon-btn", title: "Back to the catalog", onclick: () => mcpCatalog(body) }, icon("arrow-left")), h("h3", { class: "set-h" }, s.title)),
		h("p", { class: "muted" }, s.description),
		h("div", { class: "cat-links" }, h("span", { class: "cat-id" }, `${s.id} · v${s.version}`), s.repo ? h("a", { href: s.repo, target: "_blank", rel: "noopener" }, "Source") : null, s.website ? h("a", { href: s.website, target: "_blank", rel: "noopener" }, "Website") : null),
		setRow("Name", "How the agent refers to its tools.", name),
		optBox,
		useIn,
		h("div", { class: "set-actions" }, h("button", { class: "btn", onclick: back }, "Cancel"), addBtn),
	);
	draw();
}
const projectCwd = () => (S.space === "code" ? activeCs()?.info.cwd || S.draftCwd : activeCs() && spaceOf(activeCs().info) === "code" ? activeCs().info.cwd : null) || S.config?.recentProjects?.[0] || null;

// The built-in orchestrator tasks, mirroring DEFAULT_SETTINGS.orchestrator.tasks in server/settings.js.
const ORCH_BUILTINS = [
	{ id: "code", name: "Coding", description: "Implementing features and fixing bugs in code", model: "" },
	{ id: "test", name: "Testing", description: "Writing and running tests, reproducing and debugging behavior", model: "" },
	{ id: "write", name: "Writing & docs", description: "Prose, documentation, READMEs and comments", model: "" },
	{ id: "research", name: "Research", description: "Reading codebases and the web to gather facts", model: "" },
];

// Settings › Models › Chat model picker: choose which models the composer's model menu lists.
// Curated off: everything shows. Curated on: only the ticked models (plus a session's current one);
// new models stay hidden until ticked. Settings dropdowns always list every model.
function pickerCuration() {
	const st = S.settings.modelPicker || { curated: false, included: [] };
	const included = new Set(st.included || []);
	const models = allModelOptions();
	const catalogById = new Map(modelCatalog.map((m) => [m.id, m])); // the /api/models entries, for "Vibe's own"
	const save = (patch) => saveSettings({ modelPicker: { ...st, ...patch } }, false);
	const count = h("span", { class: "muted" }, `${included.size} selected`);
	const rows = h("div", { class: "set-list", style: "max-height:320px;overflow:auto" });
	const matching = (q) => {
		const query = q.trim().toLowerCase();
		return models.filter((m) => !query || `${m.name} ${m.value}`.toLowerCase().includes(query));
	};
	const draw = (q = "") => {
		// Ticked first, then Vibe's own models, then the rest: the 300-row cap never hides them.
		const shown = orderCurationRows(matching(q), included, catalogById);
		const cap = 300;
		rows.replaceChildren(
			...shown.slice(0, cap).map((m) => {
				const cb = h("input", { type: "checkbox", checked: included.has(m.value) });
				cb.addEventListener("change", () => {
					if (cb.checked) included.add(m.value);
					else included.delete(m.value);
					count.textContent = `${included.size} selected`;
				});
				return h("label", { class: "chk", title: m.value }, cb, h("span", {}, m.name), h("span", { class: "muted mono" }, m.value));
			}),
			shown.length > cap ? h("div", { class: "muted" }, `Showing ${cap} of ${shown.length} — refine the search.`) : null,
			shown.length ? null : h("div", { class: "muted" }, "No models match."),
		);
	};
	const search = h("input", { type: "search", class: "set-in", placeholder: "Search models…", spellcheck: "false" });
	search.addEventListener("input", () => draw(search.value));
	draw();
	// Select all / Clear act on the models matching the current search (all of them when it is empty).
	const selectMatching = (on) => {
		for (const m of matching(search.value)) if (on) included.add(m.value);
		else included.delete(m.value);
		draw(search.value);
		count.textContent = `${included.size} selected`;
	};
	return [
		setRow("Curated picker", "On: the chat model menu lists only the ticked models (a session's current model always stays). Off: every model shows.", toggleCtl(!!st.curated, (v) => {
			// Turning it on with nothing ticked ticks all of Vibe's own models.
			if (v && included.size === 0) for (const id of ownModelIds(models, catalogById)) included.add(id);
			return save({ curated: v, included: [...included] }).then((ok) => ok && showSettings("models"));
		})),
		st.curated
			? setRow("Settings dropdowns", "Off: the Settings model dropdowns (orchestrator tasks, default models, subagents) list only your ticked models too. On: they list every known model.", toggleCtl(!!st.showAllInSettings, (v) => save({ showAllInSettings: v }).then((ok) => ok && showSettings("models"))))
			: null,
		st.curated
			? h(
					"div",
					{},
					h(
						"div",
						{ class: "set-inline" },
						search,
						count,
						h("button", { class: "btn", onclick: () => selectMatching(true) }, "Select all"),
						h("button", { class: "btn", onclick: () => selectMatching(false) }, "Clear"),
					),
					rows,
					h("div", { class: "set-actions" }, h("button", { class: "btn primary", onclick: () => save({ included: [...included] }).then((ok) => ok && toast("Picker saved")) }, "Save picker")),
				)
			: null,
	];
}

const SETTINGS_RENDER = {
	general() {
		const st = S.settings;
		return [
			...setHead("General"),
			setRow("Theme", null, selectCtl(st.theme || "dark", [["dark", "Dark"], ["light", "Light"], ["system", "Match system"]], (v) => saveSettings({ theme: v }))),
			setRow("Send messages with", "The other key combination inserts a new line.", selectCtl(st.sendKey || "enter", [["enter", "Enter"], ["ctrl-enter", "Ctrl+Enter"]], (v) => saveSettings({ sendKey: v }))),
			setRow("Start in", "Which space opens first.", selectCtl(st.defaultSpace || "code", [["code", "Code"], ["work", "Work"], ["canvas", "Canvas"]], (v) => saveSettings({ defaultSpace: v }))),
			setRow("Desktop notifications", "When a turn finishes or the agent needs approval while this window is in the background.", toggleCtl(st.notifications !== false, (v) => (v && askNotificationPermission(), saveSettings({ notifications: v })))),
			setRow("Sound when done", "A short chime when a turn finishes.", toggleCtl(!!st.sound, (v) => (v && chime(), saveSettings({ sound: v })))),
			setRow("Ask when unsure", "Tell the agent, at the start of each new session, to ask you a multiple-choice question before ambiguous or risky decisions instead of guessing.", toggleCtl(st.askWhenUnsure !== false, (v) => saveSettings({ askWhenUnsure: v }))),
			setRow("Keep thinking expanded", "Otherwise the thinking block folds when the answer starts.", toggleCtl(!!st.expandThinking, (v) => saveSettings({ expandThinking: v }))),
			setRow(
				"Shell timeout",
				"Seconds before a ! command is stopped. The Terminal tab has no limit.",
				(() => {
					const i = h("input", { type: "number", class: "set-in num", min: "5", max: "3600", value: String(st.shellTimeout || 120) });
					i.addEventListener("change", () => saveSettings({ shellTimeout: Math.max(5, Math.min(3600, Number(i.value) || 120)) }));
					return i;
				})(),
			),
		];
	},
	models() {
		const st = S.settings;
		const models = settingsModels();
		const thinkingFor = (model) => {
			const levels = levelsFor(model);
			const known = knownOptions("thinking");
			return levels ? levels.map((l) => known.find((o) => sameLevel(l, o.value)) || { value: l, name: cap(l) }) : known;
		};
		// Saving a model whose levels don't include the saved thinking level resets that level to the agent's default.
		const saveModel = async (key, v) => {
			const cur = S.settings[key]?.thinking;
			const levels = levelsFor(v);
			await saveSettings({ [key]: { model: v, ...(cur && levels && !levels.some((l) => sameLevel(l, cur)) ? { thinking: "" } : {}) } });
			showSettings("models");
		};
		const modes = knownOptions("mode");
		const pick = (list, value, onchange) => {
			if (!list.length) {
				const i = textCtl(value, { placeholder: "Agent default", mono: true });
				i.addEventListener("change", () => onchange(i.value.trim()));
				return i;
			}
			const opts = [["", "Agent default"], ...list.map((o) => [o.value, o.name || o.value])];
			if (value && !list.some((o) => o.value === value)) opts.push([value, value]);
			return selectCtl(value || "", opts, onchange);
		};
		return [
			...setHead("Models", "Defaults applied to every new session. Change them per session from the model menu in the composer."),
			!models.length ? h("div", { class: "note" }, "No models known yet: press Refresh models in the composer's model menu, or open a session once.") : null,
			h("h4", { class: "set-sub" }, "Code sessions"),
			setRow("Agent", "The Vibe agent profile. Giverny reads before it edits, plans with a task list, keeps changes small, verifies its work and asks when a decision is unclear.", pick(knownOptions("agent").filter((o) => o.value !== "giverny-work"), st.newSession?.agent, (v) => saveSettings({ newSession: { agent: v } }))),
			setRow("Model", null, pick(models, st.newSession?.model, (v) => saveModel("newSession", v))),
			setRow("Thinking", levelsFor(st.newSession?.model) ? "The levels this model offers." : null, pick(thinkingFor(st.newSession?.model), st.newSession?.thinking, (v) => saveSettings({ newSession: { thinking: v } }))),
			setRow("Permission mode", "Shift+Tab cycles it in a session.", pick(modes, st.newSession?.mode, (v) => saveSettings({ newSession: { mode: v } }))),
			h("h4", { class: "set-sub" }, "Subagents"),
			setRow("Model", "The model helper agents run on when the agent hands off part of the work. Session's model: they run on whatever the session uses.", (() => {
				const v = st.subagents?.model || "";
				if (!models.length) {
					const i = textCtl(v, { placeholder: "Session's model", mono: true });
					i.addEventListener("change", () => saveSettings({ subagents: { model: i.value.trim() } }, false));
					return i;
				}
				const opts = [["", "Session's model"], ...models.map((o) => [o.value, o.name || o.value])];
				if (v && !models.some((o) => o.value === v)) opts.push([v, v]);
				return selectCtl(v, opts, (x) => saveSettings({ subagents: { model: x } }, false));
			})()),
			h("h4", { class: "set-sub" }, "Work sessions"),
			setRow("Model", null, pick(models, st.newWorkSession?.model, (v) => saveModel("newWorkSession", v))),
			setRow("Thinking", levelsFor(st.newWorkSession?.model) ? "The levels this model offers." : null, pick(thinkingFor(st.newWorkSession?.model), st.newWorkSession?.thinking, (v) => saveSettings({ newWorkSession: { thinking: v } }))),
			h("h4", { class: "set-sub" }, "Chat model picker"),
			...pickerCuration(),
			models.length ? h("h4", { class: "set-sub" }, "Prices per 1M tokens") : null,
			...models.map((o) => h("div", { class: "kv" }, h("span", {}, o.name || o.value), h("span", {}, priceLine(o.price)))),
		];
	},
	orchestrator() {
		const st = S.settings.orchestrator || { enabled: false, tasks: [] };
		const models = settingsModels();
		const tasks = structuredClone(st.tasks || []);
		const list = h("div", { class: "set-list" });
		const modelPick = (value, onchange) => {
			const opts = [["", "Orchestrator (session model)"], ...models.map((o) => [o.value, o.name || o.value])];
			if (value && !models.some((o) => o.value === value)) opts.push([value, value]);
			return selectCtl(value || "", opts, onchange);
		};
		const draw = () => {
			list.replaceChildren(
				...tasks.map((t, i) =>
					h(
						"div",
						{ class: "set-form" },
						h("div", { class: "rule" }, h("b", {}, t.name || t.id), h("span", { class: "muted mono" }, t.id), h("button", { class: "icon-btn", title: "Remove task", onclick: () => (tasks.splice(i, 1), draw()) }, icon("trash"))),
						setRow("When to use", "Told to the orchestrator, so it knows when to hand this off.", (() => {
							const inp = textCtl(t.description || "");
							inp.addEventListener("input", () => (t.description = inp.value));
							return inp;
						})()),
						setRow("Model", "Empty: the orchestrator does this task itself (or bare-spawns, on its own model).", modelPick(t.model || "", (v) => (t.model = v))),
					),
				),
				tasks.length ? null : h("div", { class: "muted set-empty" }, "No tasks. Add one below."),
			);
		};
		draw();
		const name = textCtl("", { placeholder: "Review" });
		const desc = textCtl("", { placeholder: "Reviewing another agent's work" });
		const add = () => {
			const n = name.value.trim();
			if (!n) return toast("Give the task a name", "error");
			let id = n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "task";
			for (let i = 2; tasks.some((t) => t.id === id); i++) id = `${id}-${i}`.slice(0, 32);
			tasks.push({ id, name: n, description: desc.value.trim(), model: "" });
			name.value = desc.value = "";
			draw();
		};
		const save = () => saveSettings({ orchestrator: { enabled: !!S.settings.orchestrator?.enabled, tasks } }, false).then((ok) => ok && toast("Orchestrator saved. New sessions and the per-session toggle use it."));
		return [
			...setHead("Orchestrator", "The model picked in a conversation is the orchestrator: it plans, delegates the tasks below to subagents running on their own model, and reviews what comes back. A task with no model set stays with the orchestrator."),
			setRow("On for new sessions", "New Code sessions start in orchestrator mode. Any session can toggle it from the permission menu, next to Plan.", toggleCtl(!!st.enabled, (v) => saveSettings({ orchestrator: { enabled: v } }))),
			list,
			h("div", { class: "set-inline" }, name, desc, h("button", { class: "btn", onclick: add }, "Add task")),
			h(
				"div",
				{ class: "set-actions" },
				h("button", { class: "btn", onclick: () => (tasks.splice(0, tasks.length, ...structuredClone(ORCH_BUILTINS)), draw()) }, "Reset tasks"),
				h("button", { class: "btn primary", onclick: save }, "Save tasks"),
			),
		];
	},
	sync() {
		const st = S.settings.sync || {};
		const statusEl = h("div", { class: "set-desc" });
		const drawStatus = (s) => {
			if (!s) statusEl.textContent = "No sync yet on this computer.";
			else {
				const when = s.at ? new Date(s.at).toLocaleString() : "";
				statusEl.textContent = `${s.ok ? s.message : `Sync failed: ${s.error}`}${when ? ` · ${when}` : ""}`;
			}
		};
		S.syncStatusView = drawStatus;
		drawStatus(S.syncStatus);
		api("GET", "/api/sync")
			.then((r) => {
				S.syncStatus = r.status;
				if (S.settingsSection === "sync") drawStatus(r.status);
			})
			.catch(() => {});
		const save = (patch) => saveSettings({ sync: { ...S.settings.sync, ...patch } });
		const url = textCtl(st.url || "", { mono: true, placeholder: "https://cloud.example.com" });
		url.addEventListener("change", () => save({ url: url.value.trim() }));
		const user = textCtl(st.username || "", { mono: true });
		user.addEventListener("change", () => save({ username: user.value.trim() }));
		const pass = h("input", { type: "password", class: "set-in mono", value: st.appPassword || "", placeholder: "App password", spellcheck: "false" });
		pass.addEventListener("change", () => save({ appPassword: pass.value }));
		const remote = textCtl(st.remotePath || "giverny-sync.json", { mono: true });
		remote.addEventListener("change", () => save({ remotePath: remote.value.trim() || "giverny-sync.json" }));
		const nowBtn = h("button", { class: "btn primary" }, "Sync now");
		nowBtn.addEventListener("click", async () => {
			nowBtn.disabled = true;
			try {
				const r = await api("POST", "/api/sync/now");
				S.syncStatus = r;
				drawStatus(r);
				if (!r.ok) toast(r.error, "error");
			} catch (e) {
				toast(e.message, "error");
			} finally {
				nowBtn.disabled = false;
			}
		});
		return [
			...setHead("Sync", "Keeps this computer's settings in sync with your other computers through your Nextcloud server (WebDAV — no sync folder needed). One JSON file on your Nextcloud holds the settings and the provider definitions; the newer one wins."),
			setRow("Nextcloud URL", "The base URL of your Nextcloud. If yours lives in a subfolder, include it: https://example.com/nextcloud", url),
			setRow("Username", null, user),
			setRow("App password", "Create one in the Nextcloud web interface → Settings → Security → App passwords. It stays on this computer and is never part of the synced file.", pass),
			setRow("Remote file", "The file the settings are kept in on your Nextcloud.", remote),
			setRow("Include API keys", "Off: enter your provider keys on each computer. On: they travel too, and anyone who can read the file on your Nextcloud can read them.", toggleCtl(!!st.keys, (v) => save({ keys: v }))),
			setRow("Automatic sync", "Syncs once at startup and shortly after settings or providers change. “Sync now” works any time.", toggleCtl(!!st.enabled, (v) => save({ enabled: v }))),
			setRow("Last sync", null, statusEl),
			h("div", { class: "set-actions" }, nowBtn),
		];
	},
	async backup() {
		const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
		const n = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
		const first = await api("GET", "/api/backup?sizes=1");
		const pathRow = (kind, input) => h("div", { class: "set-inline" }, input, DESKTOP?.pickPath ? h("button", { class: "btn", onclick: async () => {
			const p = await DESKTOP.pickPath(kind, input.value).catch(() => null);
			if (!p) return;
			input.value = p;
			input.dispatchEvent(new Event("change"));
		} }, "Choose…") : null);
		const secretCtl = (label) => h("input", { type: "password", class: "set-in", "aria-label": label, placeholder: label, autocomplete: "new-password", spellcheck: "false" });

		const status = h("div", { "aria-live": "polite" });
		const buttons = [];
		const drawJob = (job) => {
			for (const b of buttons) b.disabled = !!job?.running;
			if (!job) return status.replaceChildren();
			if (job.running) return status.replaceChildren(h("div", { class: "note" }, `${job.step}… ${job.total ? `${Math.floor((job.done / job.total) * 100)}%` : ""}`));
			if (job.error) return status.replaceChildren(h("div", { class: "note err" }, job.kind === "create" ? `No backup was made. ${job.error}` : `The restore stopped. ${job.error}`));
			const r = job.result;
			if (job.kind === "create")
				return status.replaceChildren(
					h("div", { class: "note" }, `Backup saved and checked: ${r.chats === null ? "no chats" : n(r.chats, "chat")}, ${n(r.files, "file")}, ${mb(r.bytes)}.`, h("div", { class: "set-path" }, r.file)),
					r.left.length ? h("div", { class: "note err" }, `Not in this backup, because it has no password: ${r.left.join(", ")}.`) : "",
				);
			status.replaceChildren(
				h("div", { class: "note" }, `Restored: ${n(r.chatsAdded, "chat")} added${r.chatsKept ? `, ${r.chatsKept} already here and left alone` : ""}, ${n(r.written, "other file")} written.${r.secrets ? "" : " API keys, passwords and MCP servers were not restored."} Sync is switched off; turn it on again under Sync if you use it. Quit and reopen the app to load everything.`, h("div", { class: "set-path" }, `What was replaced is kept in ${r.undo}`)),
				r.failed.length ? h("div", { class: "note err" }, `${n(r.failed.length, "file")} could not be written: ${r.failed.slice(0, 8).join(", ")}${r.failed.length > 8 ? ", …" : ""}`) : "",
			);
		};
		const watch = async () => {
			while (S.settingsSection === "backup" && status.isConnected) {
				const { job } = await api("GET", "/api/backup").catch(() => ({ job: null }));
				drawJob(job);
				if (!job?.running) return;
				await new Promise((r) => setTimeout(r, 500));
			}
		};
		const run = async (body) => {
			try {
				drawJob((await api("POST", "/api/backup", body)).job);
				watch();
			} catch (e) {
				status.replaceChildren(h("div", { class: "note err" }, e.message));
			}
			status.scrollIntoView({ block: "center" }); // it sits at the top, the Restore button at the bottom
		};

		// Back up
		const folder = textCtl(first.folder || "", { mono: true });
		const pass = secretCtl("Password");
		const again = secretCtl("Repeat password");
		let chats = true;
		const create = h("button", { class: "btn primary", onclick: () => {
			if (pass.value !== again.value) return toast("The two passwords are not the same.", "error");
			run({ action: "create", folder: folder.value.trim(), password: pass.value, chats });
		} }, "Back up now");

		// Restore
		const file = textCtl("", { mono: true, placeholder: "vibe-app-backup-….zip" });
		const found = h("div", {});
		const look = async () => {
			if (!file.value.trim()) return found.replaceChildren();
			try {
				const b = await api("POST", "/api/backup", { action: "inspect", file: file.value.trim() });
				const pw = b.secrets ? secretCtl("The backup's password") : null;
				const go = armedBtn("Restore", () => run({ action: "restore", file: file.value.trim(), password: pw?.value || "" }));
				buttons[1] = go;
				found.replaceChildren(
					h("div", { class: "note" }, `Made ${new Date(b.created).toLocaleString()}${b.appVersion ? ` with version ${b.appVersion}` : ""}: ${b.chats === null ? "no chats" : n(b.chats, "chat")}, ${n(b.files, "file")}, ${mb(b.bytes)} unpacked.${b.secrets ? "" : " It has no API keys or passwords in it."}`),
					b.sameComputer ? "" : h("div", { class: "note" }, "This backup comes from another computer or user account. Chats remember the folder they were started in, so they only show up under a project whose folder has the same path here. You will also have to sign in to Vibe here."),
					pw ? setRow("Password", "Leave it empty to restore everything except API keys, passwords and MCP servers.", pw) : "",
					h("div", { class: "set-actions" }, go),
				);
			} catch (e) {
				found.replaceChildren(h("div", { class: "note err" }, e.message));
			}
		};
		file.addEventListener("change", look);
		buttons[0] = create;
		if (first.job) drawJob(first.job);
		if (first.job?.running) setTimeout(watch, 300);
		const s = first.sizes;
		return [
			...setHead("Backup", "Saves your settings, chats, attachments, Work folder, commands, skills, agents, hooks and instructions into one file. Your project folders are not in it."),
			status,
			setRow("Save to", null, pathRow("folder", folder)),
			setRow("Include chats", `${n(s.chats, "chat")}, ${mb(s.chatBytes)}. Everything else is ${mb(s.otherBytes)}.`, toggleCtl(true, (v) => (chats = v))),
			setRow("Password", "Encrypts your API keys, passwords and MCP servers. Without one they are left out. It cannot be recovered. Chats and files are not encrypted either way, so keep the backup somewhere private.", h("div", { class: "set-stack" }, pass, again)),
			h("div", { class: "set-actions" }, create),
			h("h4", { class: "set-sub" }, "Restore"),
			h("p", { class: "set-p" }, "Adds the chats that are missing here and brings back settings and files. Chats you already have are never changed, and a copy of every replaced file is kept. Only restore backups you made yourself: skills and hooks can run commands."),
			setRow("Backup file", null, pathRow("file", file)),
			found,
		];
	},
	async providers() {
		const r = await api("GET", "/api/vibe-providers");
		const locked = S.settingsMeta?.secretsLocked
			? h("div", { class: "set-card" }, h("div", { class: "grow" }, h("div", { class: "set-label" }, "Saved keys are locked"), h("div", { class: "set-desc" }, "Giverny could not open your saved API keys, sync password and MCP servers. Restart it and allow access to the keychain. They are still stored; forget them only if they cannot be opened any more.")), armedBtn("Forget them", async () => {
					await api("POST", "/api/settings/forget-secrets");
					await loadSettings();
					showSettings("providers");
				}))
			: null;
		const wrap = h("div", {});
		const draw = (data) => {
			wrap.replaceChildren(
				...data.providers.map((p) => {
					// Edit and Remove work for every provider the user asks for, marked or not; the
					// "added by Giverny" tag stays ours-only. For a provider Giverny did not add, the
					// armed Remove says in its title that the entry and its models leave Vibe's config.
					const removeBtn = armedBtn("Remove", async () => {
						try {
							draw(await api("DELETE", `/api/vibe-providers?name=${encodeURIComponent(p.name)}`));
							if (S.settings.modelPicker?.curated) {
								const drop = new Set(modelPickerIds(p.models));
								const st = S.settings.modelPicker;
								await saveSettings({ modelPicker: { ...st, included: (st.included || []).filter((id) => !drop.has(id)) } });
							}
							toast("Removed. Restart the agent so Vibe drops it.");
						} catch (e) {
							toast(e.message, "error");
						}
					});
					if (!p.ours) removeBtn.title = "Not added by Giverny: this deletes the entry and its models from Vibe's config.";
					const modelNames = p.models.map((m) => m.alias || m.name);
					return h(
						"div",
						{ class: "set-card" },
						h(
							"div",
							{ class: "grow" },
							h("div", { class: "set-label" }, p.name, p.ours ? h("span", { class: "tag" }, "added by Giverny") : null),
							h("div", { class: "set-desc" }, `${p.apiBase} · key: ${p.apiKeyEnvVar ? (S.settings.providerKeys?.[p.apiKeyEnvVar] ? "set" : "not set") : "none"} · ${p.models.length} model${p.models.length === 1 ? "" : "s"}`),
							h("div", { class: "set-path" }, `${modelNames.slice(0, 30).join(", ")}${modelNames.length > 30 ? ` and ${modelNames.length - 30} more` : ""}`),
						),
						h(
							"div",
							{ class: "set-inline" },
							h("button", { class: "btn", onclick: () => startEdit(p) }, "Edit"),
							removeBtn,
						),
					);
				}),
				data.providers.length ? null : h("div", { class: "muted set-empty" }, "No providers in Vibe's config yet."),
			);
		};
		draw(r);
		const name = textCtl("", { placeholder: "openrouter", mono: true });
		const base = textCtl("https://api.openai.com/v1", { mono: true });
		const envVar = textCtl("", { placeholder: "OPENAI_API_KEY", mono: true });
		const key = h("input", { type: "password", class: "set-in mono", placeholder: "API key (optional)", spellcheck: "false" });
		const modelsText = areaCtl("", 4, { placeholder: "one model per line: model-id | alias\nmistralai/mistral-large-4-0 | ml4" });
		name.addEventListener("input", () => {
			if (!envVar.value) envVar.value = `${name.value.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")}_API_KEY`;
		});
		// Models to keep: the tick list is what gets saved with the provider. Editing shows the
		// provider's current models (all ticked) right away; Fetch adds the models the provider
		// offers in addition. The textarea holds the lines the aliases live in: a listed model is
		// saved while ticked and its line is here, other lines are extra models.
		let tickRows = []; // [{ name, alias, ticked }]
		let editingRows = []; // the provider's models when Edit was clicked (for the picker include diff)
		const pickRows = h("div", { class: "set-list", style: "max-height:220px;overflow:auto" });
		const pickCount = h("span", { class: "muted" }, "0 to keep");
		const pickSearch = h("input", { type: "search", class: "set-in", placeholder: "Search models…", spellcheck: "false" });
		const matchingRows = (q) => {
			const query = q.trim().toLowerCase();
			return tickRows.filter((r) => !query || r.name.toLowerCase().includes(query) || (r.alias || "").toLowerCase().includes(query));
		};
		const updatePickCount = () => (pickCount.textContent = `${tickRows.filter((r) => r.ticked).length} to keep`);
		const drawPick = (q = "") => {
			const shown = orderTickRows(matchingRows(q)); // ticked first, so the 300-row cap never hides them
			const cap = 300;
			pickRows.replaceChildren(
				...shown.slice(0, cap).map((r) => {
					const cb = h("input", { type: "checkbox", checked: r.ticked });
					cb.addEventListener("change", () => {
						r.ticked = cb.checked;
						updatePickCount();
					});
					return h("label", { class: "chk", title: r.name }, cb, h("span", { class: "mono" }, r.name), r.alias ? h("span", { class: "muted mono" }, `| ${r.alias}`) : null);
				}),
				shown.length > cap ? h("div", { class: "muted" }, `Showing ${cap} of ${shown.length} — refine the search.`) : null,
				shown.length ? null : h("div", { class: "muted" }, "No models match."),
			);
		};
		pickSearch.addEventListener("input", () => drawPick(pickSearch.value));
		const pickBox = h(
			"div",
			{ class: "hidden" },
			h("div", { class: "set-label" }, "Models to keep"),
			h("div", { class: "set-desc" }, "Ticked models are saved with the provider. Extra models and aliases go in the Models field above."),
			h(
				"div",
				{ class: "set-inline" },
				pickSearch,
				pickCount,
				h("button", { class: "btn", onclick: () => {
					for (const r of matchingRows(pickSearch.value)) r.ticked = true;
					drawPick(pickSearch.value);
					updatePickCount();
				} }, "Select all"),
				h("button", { class: "btn", onclick: () => {
					for (const r of matchingRows(pickSearch.value)) r.ticked = false;
					drawPick(pickSearch.value);
					updatePickCount();
				} }, "Clear"),
			),
			pickRows,
		);
		const fetchBtn = h(
			"button",
			{
				class: "btn",
				onclick: async () => {
					fetchBtn.disabled = true;
					try {
						const res = await api("POST", "/api/vibe-providers/fetch-models", { apiBase: base.value.trim(), apiKeyEnvVar: envVar.value.trim(), apiKey: key.value });
						const ids = res.models || [];
						// A fresh provider ticks all when there are 50 or fewer fetched models, none when
						// there are more; while editing, the saved models stay ticked and new ones start unticked.
						tickRows = mergeTickRows(tickRows, ids, !editing && ids.length <= 50);
						// Every fetched model gets a line in the textarea, so a tick can save it.
						const lineNames = new Set(modelsText.value.split(/\r?\n/).map((l) => l.split("|")[0].trim()).filter(Boolean));
						const missing = ids.filter((id) => !lineNames.has(id));
						if (missing.length) modelsText.value = `${modelsText.value.replace(/\s+$/, "")}${modelsText.value.trim() ? "\n" : ""}${missing.join("\n")}`;
						pickBox.classList.remove("hidden");
						drawPick(pickSearch.value);
						updatePickCount();
						toast(`Fetched ${ids.length} models. Tick the ones to keep with the provider.`);
					} catch (e) {
						toast(e.message, "error");
					} finally {
						fetchBtn.disabled = false;
					}
				},
			},
			"Fetch models",
		);
		let editing = "";
		const add = async () => {
			const lines = modelsText.value
				.split(/\r?\n/)
				.map((l) => l.trim())
				.filter(Boolean)
				.map((l) => {
					const [m, alias] = l.split("|").map((x) => x.trim());
					return { name: m, alias: alias || "" };
				});
			const models = modelsToSave(lines, tickRows);
			if (!models.length) return toast("Tick at least one model.", "error"); // nothing to save: send nothing
			const replacing = editing || undefined;
			try {
				const res = await api("POST", "/api/vibe-providers", { name: name.value.trim(), apiBase: base.value.trim(), apiKeyEnvVar: envVar.value.trim(), apiKey: key.value, models, replace: replacing });
				draw(res);
				// The curated picker, when it is already on: if this save changed the provider's set of
				// model ids, all saved ids are included and the taken-out ones removed (ids are alias ||
				// name); an unchanged set (only the key or URL edited) leaves included exactly as it is.
				const st = S.settings.modelPicker || { curated: false, included: [] };
				if (st.curated) {
					const included = applyPickerDiff(st.included, diffPickerIds(editing ? editingRows : [], models));
					await saveSettings({ modelPicker: { ...st, included } });
				}
				resetForm();
				restartRow.classList.remove("hidden");
				toast(`${replacing ? "Provider updated." : "Provider added."} Use the "Restart agent & refresh models" button below to apply.`);
			} catch (e) {
				toast(e.message, "error");
			}
		};
		const resetForm = () => {
			editing = "";
			editingRows = [];
			tickRows = [];
			name.value = "";
			base.value = "https://api.openai.com/v1";
			envVar.value = "";
			key.value = "";
			key.placeholder = "API key (optional)";
			modelsText.value = "";
			pickBox.classList.add("hidden");
			submitBtn.textContent = "Add provider";
			cancelBtn.classList.add("hidden");
		};
		const startEdit = (p) => {
			editing = p.name;
			editingRows = p.models.map((m) => ({ name: m.name, alias: m.alias || "" }));
			tickRows = p.models.map((m) => ({ name: m.name, alias: m.alias || "", ticked: true })); // the current models, all ticked
			name.value = p.name;
			base.value = p.apiBase;
			envVar.value = p.apiKeyEnvVar || "";
			modelsText.value = p.models.map((m) => (m.alias ? `${m.name} | ${m.alias}` : m.name)).join("\n");
			key.value = "";
			key.placeholder = "Leave empty to keep the stored key";
			pickBox.classList.remove("hidden"); // the tick list shows right away, no fetch needed
			drawPick(pickSearch.value);
			updatePickCount();
			submitBtn.textContent = "Save changes";
			cancelBtn.classList.remove("hidden");
			// The form sits below the provider cards, which can be very long: bring it into view and focus the name field.
			name.scrollIntoView({ behavior: "smooth", block: "nearest" });
			name.focus({ preventScroll: true });
		};
		const submitBtn = h("button", { class: "btn primary", onclick: add }, "Add provider");
		const cancelBtn = h("button", { class: "btn hidden", onclick: resetForm }, "Cancel");
		const restartRow = h(
			"div",
			{ class: "set-actions hidden" },
			h("button", {
				class: "btn",
				onclick: async () => {
					await restartAgent(currentAgentId());
					await refreshModels(false);
				},
			}, "Restart agent & refresh models"),
		);
		return [
			...setHead("Providers", "OpenAI-compatible providers (OpenAI, aggregators like OpenRouter, local servers) written into Vibe's config, so their models appear in the model picker like any other. Fetch models pulls the list from the provider's /models endpoint; tick the models to keep with the provider. Vibe reads the API key from its environment; Giverny keeps it encrypted in ~/.giverny/settings.json and passes it to the agent process."),
			locked,
			wrap,
			h("h4", { class: "set-sub" }, "Add provider"),
			setRow("Name", "Letters, digits, - and _.", name),
			setRow("Base URL", "The OpenAI-compatible endpoint.", base),
			setRow("Key env var", "The environment variable Vibe reads the key from.", envVar),
			setRow("API key", "Stored in the app's settings and passed to the agent process. Leave empty if the server needs none.", key),
			setRow("Models", "One per line: model-id, optionally | alias. Lines here are kept as this provider's models; the ticked list below chooses which fetched models are saved.", modelsText),
			h("div", { class: "set-actions" }, fetchBtn),
			pickBox,
			h("div", { class: "set-actions" }, submitBtn, cancelBtn),
			restartRow,
			h("p", { class: "set-p" }, `Vibe's config: ${r.file}. Changes apply after restarting the agent; the old config is kept as config.toml.bak.`),
		];
	},
	projects() {
		const list = h("div", { class: "set-list" });
		const draw = () => {
			const recent = S.config?.recentProjects || [];
			const hidden = S.config?.hiddenProjects || [];
			const card = (cwd, btn) => h("div", { class: "set-card" }, h("div", { class: "grow" }, h("div", { class: "set-label" }, basename(cwd) || cwd), h("div", { class: "set-path" }, cwd)), btn);
			const update = (r) => ((S.config.recentProjects = r.recentProjects), (S.config.hiddenProjects = r.hiddenProjects), renderAll(), draw());
			list.replaceChildren(
				h("h4", { class: "set-sub" }, "Hidden"),
				...hidden.map((cwd) => card(cwd, h("button", { class: "btn primary", onclick: () => api("POST", "/api/projects/show", { cwd }).then(update, (e) => toast(e.message, "error")) }, "Show again"))),
				hidden.length ? null : h("div", { class: "muted set-empty" }, "No hidden projects."),
				h("h4", { class: "set-sub" }, "In the sidebar"),
				...recent.map((cwd) => card(cwd, h("button", { class: "btn", onclick: () => removeProject(cwd).then(draw) }, "Hide"))),
				recent.length ? null : h("div", { class: "muted set-empty" }, "No projects yet."),
			);
		};
		draw();
		const claudeDesc = `Chats the mistral-acp plugin for Claude Code starts in the background. Off: they stay out of the sidebar and the search. Nothing is deleted.${S.hiddenChats ? ` ${S.hiddenChats} hidden right now.` : ""}`;
		return [
			...setHead("Projects", "Hiding a project removes it and its sessions from the sidebar. Nothing is deleted: the sessions stay in Vibe, and Ctrl+K still finds them. The background chats the Claude Code plugin starts are hidden too, unless you show them below."),
			setRow("Show chats started by Claude Code", claudeDesc, toggleCtl(!!S.settings.showClaudeCodeChats, (v) => {
				saveSettings({ showClaudeCodeChats: v }).then((ok) => ok && refreshHistory().then(() => showSettings("projects")));
			})),
			list,
		];
	},
	permissions() {
		const rules = structuredClone(S.settings.permissionRules || []);
		const list = h("div", { class: "set-list" });
		const KINDS = [["any", "Any tool"], ["execute", "Commands"], ["edit", "Edits"], ["read", "Reads"], ["fetch", "Web fetch"], ["search", "Search"], ["delete", "Deletes"], ["other", "Other"]];
		const draw = () => {
			list.replaceChildren(
				...rules.map((r, i) => {
					const pat = textCtl(r.pattern, { placeholder: "npm test*", mono: true });
					pat.addEventListener("input", () => (r.pattern = pat.value));
					return h(
						"div",
						{ class: "rule" },
						selectCtl(r.decision || "allow", [["allow", "Allow"], ["deny", "Deny"]], (v) => (r.decision = v)),
						selectCtl(r.kind || "any", KINDS, (v) => (r.kind = v)),
						pat,
						h("button", { class: "icon-btn", title: "Remove rule", onclick: () => (rules.splice(i, 1), draw()) }, icon("trash")),
					);
				}),
			);
			if (!rules.length) list.append(h("div", { class: "muted set-empty" }, "No rules. Every tool call asks for approval as set by the permission mode."));
		};
		draw();
		return [
			...setHead("Permissions", "Rules answer approval prompts for you. A pattern matches the command, file path, URL or tool title; * is a wildcard. Deny rules win over allow rules. They apply to all sessions."),
			list,
			h(
				"div",
				{ class: "set-actions" },
				h("button", { class: "btn", onclick: () => (rules.push({ decision: "allow", kind: "execute", pattern: "" }), draw(), list.querySelector(".rule:last-child input")?.focus()) }, "Add rule"),
				h("button", { class: "btn primary", onclick: () => saveSettings({ permissionRules: rules.filter((r) => r.pattern?.trim()) }, false) }, "Save rules"),
			),
			h("div", { class: "set-p" }, "Examples: Allow · Commands · git status*   Deny · Commands · *rm -rf*   Allow · Reads · *"),
		];
	},
	context() {
		const ac = S.settings.autoCompact || { enabled: false, tokens: 280000 };
		const kOf = (t) => Math.round((Number(t) || 280000) / 1000);
		const pct = h("input", { type: "range", min: "50", max: "1000", step: "10", value: String(kOf(ac.tokens)), class: "set-range" });
		const pctLabel = h("span", { class: "set-val" }, `${kOf(ac.tokens)}k`);
		// Per model: where Vibe compacts now, in tokens of its window.
		const kTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace(/\.?0+$/, "")}M` : `${Math.round(n / 1000)}k`);
		const planBox = h("div", { class: "compact-plan" });
		const drawPlan = () => {
			const plan = S.settingsMeta?.compactPlan || [];
			planBox.replaceChildren(
				...plan.map((m) => {
					const at = m.threshold || m.vibeDefault;
					return h(
						"div",
						{ class: "kv" },
						h("span", {}, m.label),
						h("span", {}, `compacts at ${kTok(at)} of ${kTok(m.window)} tokens (${Math.round((at / m.window) * 100)}%)${m.threshold ? `${m.threshold < (S.settings.autoCompact?.tokens || 280000) ? " · the most its window allows" : ""} · Vibe's default ${kTok(m.vibeDefault)}` : m.userEntry ? " · set in your Vibe config" : " · Vibe's default"}`),
					);
				}),
				plan.length ? null : h("div", { class: "set-desc" }, "Vibe's model list isn't cached yet: start a session once."),
			);
		};
		drawPlan();
		pct.addEventListener("input", () => (pctLabel.textContent = `${pct.value}k`));
		pct.addEventListener("change", () => saveSettings({ autoCompact: { tokens: Number(pct.value) * 1000 } }).then(drawPlan));
		const cs = activeCs();
		const u = cs?.info.usage;
		return [
			...setHead("Context", "Long conversations fill the model's context window. Compacting replaces older turns with a summary so the session can go on."),
			setRow("Own compact threshold", "Vibe compacts by itself once the context passes a model's threshold, also in the middle of a turn. Off: Vibe's own thresholds (Mistral Large 4 at 400k of its 1M tokens). On: every model compacts at the token count below, written to Vibe's config.", toggleCtl(ac.enabled === true, (v) => saveSettings({ autoCompact: { enabled: v } }).then(drawPlan))),
			setRow("Threshold", "Tokens of context before Vibe summarises. Models with a smaller window compact at the most theirs allows. Higher keeps more history, but every step then sends more tokens: slower and costlier.", h("div", { class: "set-inline" }, pct, pctLabel)),
			planBox,
			setRow("Continue when the agent stalls", "Some models end a turn right after announcing a step (\"Clicking it:\") without taking it. Giverny then tells it to go on, at most twice per message you send.", toggleCtl(S.settings.autoContinue?.enabled !== false, (v) => saveSettings({ autoContinue: { enabled: v } }))),
			setRow("Check in on long waits", "When the agent waits for background work (a build, a subagent), Giverny interrupts the wait after this long, or sooner: when its subagents have finished or gone quiet for 5 minutes, or when a background command has printed nothing for 3 minutes (it may be done but held open). The agent then checks on the work. Nothing it started is stopped. 0 turns this off.", (() => {
				const i = textCtl(String(S.settings.autoContinue?.checkInMinutes ?? 10), { placeholder: "10" });
				i.style.width = "70px";
				i.addEventListener("change", () => {
					const n = Math.max(0, Math.min(240, Math.round(Number(i.value) || 0)));
					i.value = String(n);
					saveSettings({ autoContinue: { checkInMinutes: n } });
				});
				return h("div", { class: "set-inline" }, i, h("span", { class: "set-unit" }, "minutes"));
			})()),
			u?.size ? h("div", { class: "kv" }, h("span", {}, "This session"), h("span", {}, `${fmtK(u.used)} / ${fmtK(u.size)} (${((u.used / u.size) * 100).toFixed(1)}%)`)) : null,
			cs?.info.commands?.some((c) => c.name === "compact") ? h("div", { class: "set-actions" }, h("button", { class: "btn", onclick: () => (closeModal(), deliver(cs, { text: "/compact", attachments: [] })) }, "Compact this session now")) : null,
			h("p", { class: "set-p" }, "Vibe also compacts on its own when a model's limit is reached; this setting compacts earlier, while you still have room."),
		];
	},
	async instructions() {
		const cwd = projectCwd();
		const editor = async (scope, title, desc) => {
			const r = await api("GET", `/api/instructions?scope=${scope}&cwd=${encodeURIComponent(cwd || "")}`);
			const t = areaCtl(r.text, 10, { placeholder: "# Instructions\n\n- Use pnpm, not npm\n- Run the tests before finishing" });
			return [h("h4", { class: "set-sub" }, title), h("div", { class: "set-path" }, r.path), desc ? h("p", { class: "set-p" }, desc) : null, t, h("div", { class: "set-actions" }, h("button", { class: "btn primary", onclick: () => api("POST", `/api/instructions?scope=${scope}&cwd=${encodeURIComponent(cwd || "")}`, { text: t.value }).then(() => toast("Saved"), (e) => toast(e.message, "error")) }, "Save"))];
		};
		return [
			...setHead("Instructions", "Vibe reads these AGENTS.md files at the start of every session. Start a message with # to add a line quickly."),
			...(await editor("user", "User instructions", "Apply to every session.")),
			...(cwd ? await editor("project", `Project instructions · ${basename(cwd)}`, "Apply to sessions in this folder. Commit it to share with others.") : [h("div", { class: "muted" }, "Open a Code session to edit project instructions.")]),
		];
	},
	async agents() {
		let r = await api("GET", "/api/agent-profiles");
		const wrap = h("div", {});
		const defaultAgent = () => S.settings.newSession?.agent || "giverny";
		const post = async (body, msg) => {
			try {
				r = await api("POST", "/api/agent-profiles", body);
				toast(msg);
				show();
				return true;
			} catch (e) {
				toast(e.message, "error");
				return false;
			}
		};
		const form = (p) => {
			const creating = !p;
			p ||= { name: "", displayName: "", description: "", instructions: "", disabledTools: [] };
			const name = textCtl(p.name, { placeholder: "reviewer", mono: true });
			if (!creating) name.disabled = true;
			const display = textCtl(p.displayName, { placeholder: "Code reviewer" });
			const desc = textCtl(p.description, { placeholder: "What this agent is for" });
			const instr = areaCtl(p.instructions, 14, { placeholder: "How the agent should work: its role, what to do first, what to avoid, how to report back…" });
			const off = new Set(p.disabledTools);
			const known = new Set(AGENT_TOOL_GROUPS.flatMap((g) => g.tools));
			const extra = textCtl([...off].filter((t) => !known.has(t)).join(", "), { placeholder: "other tool names, comma-separated", mono: true });
			const groupRows = AGENT_TOOL_GROUPS.map((g) =>
				setRow(
					g.label,
					g.desc,
					toggleCtl(!g.tools.some((t) => off.has(t)), (on) => g.tools.forEach((t) => (on ? off.delete(t) : off.add(t)))),
				),
			);
			// Giverny's default instructions changed since this copy was edited: show what changed, and offer to
			// take the new defaults over with the user's own lines kept.
			let baseVersion;
			const up = p.defaultsUpdate;
			const updateBox = () => {
				if (!up) return null;
				const diff = h(
					"pre",
					{ class: "agent-diff", hidden: true },
					// Changed lines with one line around them; longer unchanged stretches fold into "…".
					...up.changes.flatMap((c, i, all) => {
						const near = [-1, 0, 1].some((d) => all[i + d] && all[i + d].t !== " ");
						if (near) return [h("div", { class: c.t === "+" ? "add" : c.t === "-" ? "del" : "same" }, `${c.t} ${c.line}`)];
						const prevNear = i > 0 && [-1, 0, 1].some((d) => all[i - 1 + d] && all[i - 1 + d].t !== " ");
						return i === 0 || prevNear ? [h("div", { class: "same" }, "  …")] : [];
					}),
				);
				const box = h(
					"div",
					{ class: "note agent-update" },
					h("div", {}, h("b", {}, "Giverny's default instructions for this agent changed"), ` (v${up.from} → v${up.to}). Your copy still has the old ones; your own lines are kept either way.`),
					h(
						"div",
						{ class: "set-actions" },
						h("button", { class: "btn", onclick: (e) => ((diff.hidden = !diff.hidden), (e.target.textContent = diff.hidden ? "Show what changed" : "Hide changes")) }, "Show what changed"),
						h(
							"button",
							{
								class: "btn primary",
								onclick: () => {
									instr.value = up.merged;
									baseVersion = up.to;
									box.replaceChildren(
										h("div", {}, h("b", {}, "New defaults put into the instructions below, with your own lines."), up.unplaced ? ` ${up.unplaced} of your passages went at the end, because the default text they followed is gone: check where they belong.` : "", " Look it over, then Save agent."),
									);
									instr.focus();
								},
							},
							"Use the new defaults + my lines",
						),
						armedBtn("Keep mine", () => post({ action: "keep-mine", name: p.name, version: up.to }, "Kept your instructions. You won't be asked about this version again.")),
					),
					diff,
				);
				return box;
			};
			const save = async () => {
				const tools = [...[...off].filter((t) => known.has(t)), ...extra.value.split(/[\s,]+/).filter(Boolean)];
				const profile = { name: name.value.trim(), displayName: display.value, description: desc.value, instructions: instr.value, disabledTools: tools, baseVersion };
				if (await post({ action: creating ? "create" : "save", profile }, creating ? "Agent created. Pick it in a new session's model menu, under Agent." : "Agent saved. New sessions use the change.")) return;
			};
			return h(
				"div",
				{ class: "set-form" },
				h("h4", { class: "set-sub" }, creating ? "New agent" : `Edit ${p.displayName || p.name}`),
				p.ours ? h("div", { class: "note" }, "This is Giverny's own agent. Saving makes it your copy: app updates will no longer change it, and Reset brings Giverny's version back. If its default instructions change later, this editor shows you the changes and can add them to your copy.") : null,
				updateBox(),
				setRow("Name", creating ? "Letters, digits, - and _. It becomes the file name and can't be changed later." : "The file name; it can't be changed.", name),
				setRow("Display name", "Shown in the agent menu.", display),
				setRow("Description", null, desc),
				h("div", { class: "set-label", style: "margin:14px 0 6px" }, "Instructions"),
				h("div", { class: "set-desc", style: "margin-bottom:6px" }, "Added to Vibe's system prompt for sessions that use this agent."),
				instr,
				h("h4", { class: "set-sub" }, "Tools it may use"),
				...groupRows,
				setRow("Also switched off", "Tool names from the Vibe docs or another agent file.", extra),
				p.otherSettings?.length ? h("div", { class: "set-desc", style: "margin-top:8px" }, `Kept as they are in the file: ${p.otherSettings.join(", ")}.`) : null,
				h("div", { class: "set-actions" }, h("button", { class: "btn", onclick: () => show() }, "Cancel"), h("button", { class: "btn primary", onclick: save }, creating ? "Create agent" : "Save agent")),
			);
		};
		const card = (p) => {
			const isDefault = p.name === defaultAgent();
			const special = p.name === "giverny-work" ? "Work space" : p.name === "giverny-plan" ? "Plan mode" : null;
			const off = p.disabledTools?.length ? `${p.disabledTools.length} tool${p.disabledTools.length === 1 ? "" : "s"} off` : "all tools";
			return h(
				"div",
				{ class: "set-card" },
				h(
					"div",
					{ class: "grow" },
					h("div", { class: "set-label" }, p.displayName || p.name, isDefault ? h("span", { class: "tag" }, "default") : null, special ? h("span", { class: "tag" }, special) : null, p.managed && !p.ours ? h("span", { class: "tag" }, "edited") : null, p.defaultsUpdate ? h("span", { class: "tag accent", title: "Giverny's default instructions for this agent changed. Edit it to see the changes." }, "new defaults") : null),
					h("div", { class: "set-desc" }, p.error ? `Can't read this file: ${p.error}` : `${p.description || "No description"} · ${off}`),
					h("div", { class: "set-path" }, p.file),
				),
				!isDefault && !special && !p.error ? h("button", { class: "btn", title: "Use this agent for new Code sessions", onclick: () => saveSettings({ newSession: { agent: p.name } }).then(() => show()) }, "Make default") : null,
				p.error ? null : h("button", { class: "btn", onclick: () => show(p) }, "Edit"),
				p.managed ? (p.ours ? null : armedBtn("Reset", () => post({ action: "reset", name: p.name }, "Giverny's version is back."))) : armedBtn("Delete", async () => {
							if (isDefault) await saveSettings({ newSession: { agent: "giverny" } });
							post({ action: "delete", name: p.name }, "Agent deleted. A copy is in ~/.giverny/agent-backups.");
						}),
			);
		};
		const show = (edit) => {
			if (edit) return wrap.replaceChildren(form(edit === true ? null : edit));
			wrap.replaceChildren(
				...r.profiles.map(card),
				r.profiles.length ? null : h("div", { class: "muted set-empty" }, "No agent files yet."),
				h("div", { class: "set-desc", style: "margin-top:10px" }, `Vibe's built-in "default" agent has no file and isn't listed. Agents live in ${r.dir}. If a new agent is missing from the agent menu, restart the agent (account menu › Restart agent).`),
				h("div", { class: "set-actions" }, h("button", { class: "btn primary", onclick: () => show(true) }, "New agent")),
			);
		};
		show();
		return [...setHead("Agents", "Vibe agent profiles: each one has its own instructions and set of tools. Pick one for a session from the model menu in the composer, or make it the default for new Code sessions."), wrap];
	},
	async skills() {
		const cwd = projectCwd();
		const r = await api("GET", `/api/skills?cwd=${encodeURIComponent(cwd || "")}`);
		skillCache.clear();
		const wrap = h("div", {});
		const form = (sk = {}) => {
			const scope = selectCtl(sk.scope || "user", [["user", "User (all projects)"], ...(cwd ? [["project", `Project · ${basename(cwd)}`]] : [])], () => {});
			const name = textCtl(sk.name, { placeholder: "release-notes", mono: true });
			const desc = textCtl(sk.description, { placeholder: "When to use it, e.g. Write release notes from the git log" });
			const body = areaCtl(sk.body, 12, { placeholder: "Step-by-step instructions for the agent…" });
			return h(
				"div",
				{ class: "set-form" },
				h("h4", { class: "set-sub" }, sk.name ? `Edit ${sk.name}` : "New skill"),
				setRow("Where", null, scope),
				setRow("Name", "Lowercase letters, digits and dashes.", name),
				setRow("Description", "The agent decides from this when to load the skill.", desc),
				body,
				h(
					"div",
					{ class: "set-actions" },
					h("button", { class: "btn", onclick: () => show() }, "Cancel"),
					h(
						"button",
						{
							class: "btn primary",
							onclick: async () => {
								try {
									await api("POST", "/api/skills", { scope: scope.value, cwd, name: name.value.trim(), description: desc.value, body: body.value });
									toast("Skill saved. New sessions pick it up.");
									showSettings("skills");
								} catch (e) {
									toast(e.message, "error");
								}
							},
						},
						"Save skill",
					),
				),
			);
		};
		// Import a packaged skill (.skill / .zip): preview first, then install.
		const fileIn = h("input", { type: "file", accept: ".skill,.zip", hidden: true });
		const readB64 = (file) =>
			new Promise((resolve, reject) => {
				const fr = new FileReader();
				fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ""));
				fr.onerror = () => reject(fr.error || new Error("Could not read the file"));
				fr.readAsDataURL(file);
			});
		const importFile = async (file) => {
			if (!file) return;
			if (!/\.(skill|zip)$/i.test(file.name)) return toast("Pick a .skill or .zip file", "error");
			if (file.size > 40 * 1024 * 1024) return toast("That file is larger than 40 MB", "error");
			let data;
			let info;
			try {
				data = await readB64(file);
				info = await api("POST", "/api/skills/import", { action: "inspect", data, fileName: file.name, cwd });
			} catch (e) {
				return toast(e.message, "error");
			}
			wrap.replaceChildren(importForm(file.name, data, info));
		};
		fileIn.addEventListener("change", () => (importFile(fileIn.files[0]), (fileIn.value = "")));
		wrap.addEventListener("dragover", (e) => (e.preventDefault(), wrap.classList.add("drop-on")));
		wrap.addEventListener("dragleave", () => wrap.classList.remove("drop-on"));
		wrap.addEventListener("drop", (e) => {
			e.preventDefault();
			wrap.classList.remove("drop-on");
			importFile(e.dataTransfer.files[0]);
		});
		const kb = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
		const importForm = (fileName, data, info) => {
			const scope = selectCtl("user", [["user", "User (all projects)"], ...(cwd ? [["project", `Project · ${basename(cwd)}`]] : [])], () => update());
			const name = textCtl(info.name, { mono: true });
			const clash = h("div", { class: "note warn" });
			const installBtn = h("button", { class: "btn primary" }, "Install skill");
			const update = () => {
				const same = name.value.trim() === info.name;
				const exists = same && info.exists[scope.value];
				clash.textContent = exists ? `A skill named ${info.name} is already installed there. Installing replaces it; the current one is copied to ~/.giverny/skill-backups first.` : "";
				installBtn.textContent = exists ? "Replace skill" : "Install skill";
			};
			name.addEventListener("input", update);
			installBtn.addEventListener("click", async () => {
				const body = { action: "install", data, fileName, cwd, scope: scope.value, name: name.value.trim() };
				try {
					let r;
					try {
						r = await api("POST", "/api/skills/import", { ...body, replace: installBtn.textContent === "Replace skill" });
					} catch (e) {
						// Another skill of the typed name exists: confirm before replacing it.
						if (!/already installed/.test(e.message) || !(await confirmDialog("Replace skill?", `${e.message} Replace it? The current one is backed up to ~/.giverny/skill-backups.`, "Replace"))) throw e;
						r = await api("POST", "/api/skills/import", { ...body, replace: true });
					}
					toast(`${r.replaced ? "Replaced" : "Installed"} ${r.name}. New sessions pick it up.`);
					showSettings("skills");
				} catch (e) {
					toast(e.message, "error");
				}
			});
			update();
			return h(
				"div",
				{ class: "set-form" },
				h("h4", { class: "set-sub" }, `Import ${fileName}`),
				h("div", { class: "set-desc" }, info.description || "This skill has no description, so the agent can't tell when to use it. Add one to its SKILL.md."),
				setRow("Where", null, scope),
				setRow("Name", "The skill's folder name. Change it to install a second copy.", name),
				clash,
				info.scripts.length
					? h("div", { class: "note warn" }, `Contains ${info.scripts.length === 1 ? "a file" : `${info.scripts.length} files`} the agent can run: ${info.scripts.slice(0, 12).join(", ")}${info.scripts.length > 12 ? ` and ${info.scripts.length - 12} more (all files are listed below)` : ""}. Only install skills from people you trust; the agent still asks before running commands unless your permission mode or rules allow them.`)
					: null,
				h("div", { class: "set-label", style: "margin-top:6px" }, `${info.files.length} file${info.files.length === 1 ? "" : "s"} · ${kb(info.totalSize)}`),
				h("div", { class: "skill-files" }, ...info.files.map((f) => h("div", {}, h("span", { class: "mono" }, f.path), h("span", { class: "muted" }, kb(f.size))))),
				h("details", {}, h("summary", { class: "set-desc" }, "SKILL.md"), h("pre", { class: "skill-preview" }, info.preview || "(empty)")),
				h("div", { class: "set-actions" }, h("button", { class: "btn", onclick: () => show() }, "Cancel"), installBtn),
			);
		};
		const show = (edit) => {
			if (edit) return wrap.replaceChildren(form(edit === true ? {} : edit));
			wrap.replaceChildren(
				...r.skills.map((sk) =>
					h(
						"div",
						{ class: "set-card" },
						h("div", { class: "grow" }, h("div", { class: "set-label" }, sk.name, h("span", { class: "tag" }, sk.scope)), h("div", { class: "set-desc" }, sk.description || "No description"), h("div", { class: "set-path" }, sk.file)),
						h("button", { class: "btn", onclick: () => show(sk) }, "Edit"),
						armedBtn("Delete", () => api("POST", "/api/skills", { delete: sk.file }).then(() => showSettings("skills"), (e) => toast(e.message, "error"))),
					),
				),
				r.skills.length ? null : h("div", { class: "muted set-empty" }, "No skills yet."),
				h("div", { class: "set-desc", style: "margin-top:8px" }, "Drop a .skill or .zip file here to import it."),
				h("div", { class: "set-actions" }, fileIn, h("button", { class: "btn", onclick: () => fileIn.click() }, "Import .skill…"), h("button", { class: "btn primary", onclick: () => show(true) }, "New skill")),
			);
		};
		show();
		return [...setHead("Skills", "Skills are folders with a SKILL.md the agent loads when a task matches its description. Vibe looks in ~/.vibe/skills, ~/.agents/skills and the project's .vibe/skills."), wrap];
	},
	async memory() {
		const wrap = h("div", {});
		const post = async (body, done) => {
			try {
				show((await api("POST", "/api/memory", body)).notes);
				toast(done);
			} catch (e) {
				toast(e.message, "error");
			}
		};
		const cwd = projectCwd();
		const form = (n, notes) => {
			const name = textCtl(n?.name, { placeholder: "prefers-tabs", mono: true });
			if (n) name.disabled = true;
			const body = areaCtl(n?.text, 6, { placeholder: "Uses tabs, not spaces, in every project." });
			let scope = n?.scope || "user";
			const folder = n?.folder || cwd;
			wrap.replaceChildren(
				h("h4", { class: "set-sub" }, n ? "Edit note" : "New note"),
				setRow("Name", null, name),
				n || !cwd ? null : setRow("Used in", null, selectCtl(scope, [["user", "Every chat"], ["project", `Chats in ${basename(cwd)}`]], (v) => (scope = v))),
				body,
				h("div", { class: "set-actions" }, h("button", { class: "btn", onclick: () => show(notes) }, "Cancel"), h("button", { class: "btn primary", onclick: () => post({ scope, name: name.value, text: body.value, folder: scope === "project" ? folder : undefined }, "Note saved") }, "Save note")),
			);
		};
		const show = (notes) => {
			const group = (title, list) => (list.length ? [h("h4", { class: "set-sub" }, title), ...list.map((n) => h("div", { class: "set-card" }, h("div", { class: "grow" }, h("div", { class: "set-label mono" }, n.name), h("div", { class: "set-desc" }, n.text)), h("button", { class: "btn", onclick: () => form(n, notes) }, "Edit"), armedBtn("Delete", () => post({ delete: n.name, scope: n.scope, folder: n.folder }, "Note deleted"))))] : []);
			const folders = [...new Set(notes.filter((n) => n.scope === "project").map((n) => n.folder))];
			wrap.replaceChildren(
				...group("Every chat", notes.filter((n) => n.scope === "user")),
				...folders.flatMap((f) => group(basename(f), notes.filter((n) => n.folder === f))),
				...(notes.length ? [] : [h("div", { class: "muted set-empty" }, "Nothing saved yet. The agent adds notes as you work, or when you say “remember that…”.")]),
				h("div", { class: "set-actions" }, h("button", { class: "btn primary", onclick: () => form(null, notes) }, "New note")),
			);
		};
		show((await api("GET", "/api/memory")).notes);
		return [
			...setHead("Memory", "Short notes the agent keeps across chats: how you like to work, and what you decided about a project. New chats start with them."),
			setRow("Remember across chats", "Lets the agent save notes and search your earlier chats in the same project. What it reads goes to the model you use. Applies to new sessions.", toggleCtl(S.settings.memory !== false, (v) => saveSettings({ memory: v }))),
			wrap,
			h("p", { class: "set-p" }, "Stored in ~/.giverny/memory. Passwords and keys are refused."),
		];
	},
	async commands() {
		await refreshCommands();
		const wrap = h("div", {});
		const form = (c = {}) => {
			const name = textCtl(c.name, { placeholder: "review", mono: true });
			const desc = textCtl(c.description, { placeholder: "Review the current changes" });
			const body = areaCtl(c.body, 10, { placeholder: "Review the uncommitted changes in this project. Focus on $ARGUMENTS." });
			return h(
				"div",
				{ class: "set-form" },
				h("h4", { class: "set-sub" }, c.name ? `Edit /${c.name}` : "New command"),
				setRow("Name", "Typed as /name.", name),
				setRow("Description", null, desc),
				body,
				h("div", { class: "set-p" }, "$ARGUMENTS is replaced by whatever you type after the command."),
				h(
					"div",
					{ class: "set-actions" },
					h("button", { class: "btn", onclick: () => show() }, "Cancel"),
					h("button", { class: "btn primary", onclick: () => api("POST", "/api/commands", { name: name.value.trim(), description: desc.value, body: body.value, previous: c.name }).then(() => (toast("Command saved"), showSettings("commands")), (e) => toast(e.message, "error")) }, "Save command"),
				),
			);
		};
		const show = (edit) => {
			if (edit) return wrap.replaceChildren(form(edit === true ? {} : edit));
			wrap.replaceChildren(
				...S.commands.map((c) => h("div", { class: "set-card" }, h("div", { class: "grow" }, h("div", { class: "set-label mono" }, `/${c.name}`), h("div", { class: "set-desc" }, c.description || c.body.slice(0, 120))), h("button", { class: "btn", onclick: () => show(c) }, "Edit"), armedBtn("Delete", () => api("POST", "/api/commands", { delete: c.name }).then(() => showSettings("commands"), (e) => toast(e.message, "error"))))),
				S.commands.length ? null : h("div", { class: "muted set-empty" }, "No custom commands yet."),
				h("div", { class: "set-actions" }, h("button", { class: "btn primary", onclick: () => show(true) }, "New command")),
			);
		};
		show();
		return [...setHead("Commands", "Saved prompts you run with /name in any session. Stored in ~/.giverny/commands."), wrap];
	},
	async hooks() {
		const r = await api("GET", "/api/hooks");
		const types = S.settingsMeta?.hookTypes || ["pre_tool", "post_tool"];
		const hooks = structuredClone(r.hooks || []);
		const list = h("div", { class: "set-list" });
		const field = (obj, key, ph, mono) => {
			const i = textCtl(obj[key], { placeholder: ph, mono });
			i.addEventListener("input", () => (obj[key] = i.value));
			return i;
		};
		const draw = () => {
			list.replaceChildren(
				...hooks.map((hk, i) =>
					h(
						"div",
						{ class: "set-form hook" },
						h("div", { class: "rule" }, field(hk, "name", "name"), selectCtl(hk.type || "post_tool", types.map((t) => [t, t]), (v) => (hk.type = v)), h("button", { class: "icon-btn", title: "Remove hook", onclick: () => (hooks.splice(i, 1), draw()) }, icon("trash"))),
						field(hk, "command", "command, e.g. npx prettier --write .", true),
						h("div", { class: "rule" }, field(hk, "match", "match (tool name pattern, optional)", true), field(hk, "timeout", "timeout s"), field(hk, "description", "description")),
					),
				),
			);
			if (!hooks.length) list.append(h("div", { class: "muted set-empty" }, "No hooks."));
		};
		draw();
		return [
			...setHead("Hooks", "Shell commands Vibe runs at points in a session, e.g. a formatter after every edit (post_tool) or a check before a tool runs (pre_tool)."),
			h("div", { class: "set-path" }, r.path),
			r.otherTables ? h("div", { class: "note warn" }, "This hooks.toml has other tables, so it can only be edited by hand.") : null,
			list,
			r.otherTables
				? null
				: h(
						"div",
						{ class: "set-actions" },
						h("button", { class: "btn", onclick: () => (hooks.push({ name: "", type: "post_tool", command: "" }), draw()) }, "Add hook"),
						h(
							"button",
							{
								class: "btn primary",
								onclick: () =>
									api("POST", "/api/hooks", { hooks: hooks.map((x) => ({ ...x, timeout: x.timeout ? Number(x.timeout) : undefined })) }).then(
										() => toast("Hooks saved. Restart the agent to apply them."),
										(e) => toast(e.message, "error"),
									),
							},
							"Save hooks",
						),
					),
		];
	},
	mcp() {
		const servers = structuredClone(S.settings.mcpServers || []);
		const list = h("div", { class: "set-list" });
		const kv = (obj, sep) =>
			Object.entries(obj || {})
				.map(([k, v]) => `${k}${sep}${v}`)
				.join("\n");
		const parseKv = (text, sep) => Object.fromEntries(text.split(/\r?\n/).map((l) => l.split(sep)).filter((p) => p.length > 1 && p[0].trim()).map(([k, ...v]) => [k.trim(), v.join(sep).trim()]));
		const draw = () => {
			list.replaceChildren(
				...servers.map((m, i) => {
					const name = textCtl(m.name, { placeholder: "name", mono: true });
					name.addEventListener("input", () => (m.name = name.value.trim()));
					const typeSel = selectCtl(m.type || "stdio", [["stdio", "Local command (stdio)"], ["http", "Remote (HTTP)"]], (v) => ((m.type = v), draw()));
					const canSignIn = m.type === "http" && /^https:///.test(m.url || "") && !Object.keys(m.headers || {}).length && m.name;
					const signIn = canSignIn
						? h(
								"button",
								{
									class: "btn",
									title: "For servers that log you in to your account (OAuth). Moves it to Vibe's own config, where it can sign in, and opens the sign-in page.",
									onclick: async (e) => {
										const b = e.currentTarget;
										b.disabled = true;
										try {
											const r = await api("POST", "/api/vibe-mcp", { name: m.name, url: m.url });
											servers.splice(servers.indexOf(m), 1);
											await saveSettings({ mcpServers: servers.filter((x) => x.name) }, true);
											draw();
											loadVibe();
											if (r.error) toast(`Moved ${r.name} to Vibe, but signing in failed: ${r.error}`, "error");
											else if (r.authUrl) {
												window.open(r.authUrl, "_blank", "noopener");
												toast(`Finish signing in to ${r.name} in your browser`);
											}
										} catch (err) {
											toast(err.message, "error");
											b.disabled = false;
										}
									},
								},
								"Sign in",
							)
						: null;
					const parts = [h("div", { class: "rule" }, toggleCtl(m.enabled !== false, (v) => (m.enabled = v)), name, typeSel, signIn, h("button", { class: "icon-btn", title: "Remove server", onclick: () => (servers.splice(i, 1), draw()) }, icon("trash")))];
					if (m.type === "http") {
						const url = textCtl(m.url, { placeholder: "https://example.com/mcp", mono: true });
						url.addEventListener("input", () => (m.url = url.value.trim()));
						const hd = areaCtl(kv(m.headers, ": "), 2, { placeholder: "Authorization: Bearer …" });
						hd.addEventListener("input", () => (m.headers = parseKv(hd.value, ":")));
						parts.push(url, hd);
					} else {
						const cmd = textCtl(m.command, { placeholder: "command, e.g. npx", mono: true });
						cmd.addEventListener("input", () => (m.command = cmd.value.trim()));
						const args = areaCtl((m.args || []).join("\n"), 2, { placeholder: "arguments, one per line\n-y\n@modelcontextprotocol/server-filesystem" });
						args.addEventListener("input", () => (m.args = args.value.split(/\r?\n/).filter((x) => x.trim())));
						const env = areaCtl(kv(m.env, "="), 2, { placeholder: "environment, KEY=value per line" });
						env.addEventListener("input", () => (m.env = parseKv(env.value, "=")));
						parts.push(cmd, args, env);
					}
					const spaces = new Set(m.spaces || ["code"]);
					const sp = (k, label) => {
						const cb = h("input", { type: "checkbox", checked: spaces.has(k) });
						cb.addEventListener("change", () => (cb.checked ? spaces.add(k) : spaces.delete(k), (m.spaces = [...spaces])));
						return h("label", { class: "chk" }, cb, label);
					};
					parts.push(h("div", { class: "set-inline" }, h("span", { class: "muted" }, "Use in"), sp("code", "Code and Canvas"), sp("work", "Work")));
					return h("div", { class: "set-form" }, ...parts);
				}),
			);
			if (!servers.length) list.append(h("div", { class: "muted set-empty" }, "No MCP servers. Connectors from your Mistral account are under Account › Connectors."));
		};
		draw();
		const vibeBox = h("div", { class: "set-list" });
		const STATUS = { connected: ["Signed in", "ok"], enabled: ["Ready", "ok"], needs_auth: ["Needs sign-in", "warn"], needs_setup: ["Needs setup", "warn"], needs_connect: ["Needs sign-in", "warn"], unavailable: ["Unavailable", "err"], disabled: ["Off", ""] };
		let vibeStatus = null;
		let vibeData = null;
		const loadVibe = async () => {
			try {
				vibeData = await api("GET", "/api/vibe-mcp");
				vibeStatus = null;
				drawVibe(vibeData);
				if (!vibeData.servers?.length) return;
				vibeStatus = (await api("GET", "/api/vibe-mcp/status")).status || {};
				drawVibe(vibeData);
			} catch {
				vibeStatus = vibeStatus || {};
				if (vibeData) drawVibe(vibeData);
			}
		};
		S.refreshVibeMcp = () => vibeBox.isConnected && loadVibe();
		const drawVibe = (r) => {
			vibeData = r;
			const oauthOnes = (r.servers || []).filter((m) => m.oauth || m.url);
			vibeBox.replaceChildren(
				...(oauthOnes.length ? [h("h4", { class: "set-sub" }, "Signed in through Vibe"), h("p", { class: "set-p" }, `Hosted servers kept in Vibe's own config (${r.file}), for all Vibe sessions.`)] : []),
				...oauthOnes.map((m) =>
					h(
						"div",
						{ class: "rule vibe-mcp" },
						h("div", { class: "vibe-mcp-id" }, h("b", { class: "mono" }, m.name), h("span", { class: "muted vibe-mcp-url" }, m.url)),
						(() => {
							const st = vibeStatus?.[m.name];
							if (!vibeStatus) return h("span", { class: "pill" }, "checking…");
							const [label, cls] = STATUS[st] || [st ? st.replace(/_/g, " ") : "unknown", ""];
							return h("span", { class: `pill st-${cls}` }, label);
						})(),
						m.oauth ? h("button", { class: vibeStatus?.[m.name] === "needs_auth" ? "btn primary" : "btn", onclick: (e) => vibeSignIn(m.name, e.currentTarget) }, vibeStatus?.[m.name] === "connected" ? "Sign in again" : "Sign in") : null,
						h(
							"button",
							{
								class: "btn",
								title: "Remove from Vibe's config (the old config is kept as config.toml.bak)",
								onclick: async (e) => {
									// Two clicks: a dialog here would close Settings.
									const b = e.currentTarget;
									if (!b.dataset.armed) {
										b.dataset.armed = "1";
										b.textContent = "Confirm remove";
										b.classList.add("danger-btn");
										setTimeout(() => {
											delete b.dataset.armed;
											b.textContent = "Remove";
											b.classList.remove("danger-btn");
										}, 4000);
										return;
									}
									try {
										drawVibe(await api("DELETE", `/api/vibe-mcp?name=${encodeURIComponent(m.name)}`));
									} catch (e) {
										toast(e.message, "error");
									}
								},
							},
							"Remove",
						),
					),
				),
			);
		};
		loadVibe();
		return [
			...setHead("MCP servers", "Extra tools for the agent from MCP servers. They are passed to new sessions; reopen a session to pick up changes."),
			list,
			vibeBox,
			h(
				"div",
				{ class: "set-actions" },
				h("button", { class: "btn", onclick: (e) => mcpCatalog(e.target.closest(".set-body")) }, "Browse catalog…"),
				h("button", { class: "btn", onclick: () => (servers.push({ name: "", type: "stdio", command: "", args: [], env: {}, enabled: true, spaces: ["code"] }), draw()) }, "Add server"),
				h("button", { class: "btn primary", onclick: () => saveSettings({ mcpServers: servers.filter((m) => m.name) }, false) }, "Save servers"),
			),
		];
	},
	computer() {
		const st = S.settings.computer || {};
		const head = setHead("Computer use", "Lets the agent open and use desktop apps on this computer, to test programs it builds: it takes screenshots, clicks and types. It asks you the first time it wants each app.");
		if (S.desktop?.supported === false) return [...head, h("div", { class: "note" }, "Computer use works on Windows and macOS.")];
		const listKey = S.settingsMeta?.desktopBlockedKey || "blocked";
		const mac = listKey === "blockedMac";
		const models = settingsModels(knownOptions("model"));
		const modelCtl = models.length ? selectCtl(st.locatorModel || "", [["", "Session's model"], ...models.map((o) => [o.value, o.name || o.value]), ...(st.locatorModel && !models.some((o) => o.value === st.locatorModel) ? [[st.locatorModel, st.locatorModel]] : [])], (v) => saveSettings({ computer: { locatorModel: v } })) : textCtl(st.locatorModel || "", { placeholder: "zai-glm-5-3-flash", mono: true });
		if (!models.length) modelCtl.addEventListener("change", () => saveSettings({ computer: { locatorModel: modelCtl.value.trim() } }));
		const blocked = areaCtl((st[listKey] || []).join("\n"), 6, { placeholder: mac ? "one app per line: its name or bundle id, e.g. com.google.chrome" : "one app per line, e.g. chrome" });
		const allowed = h("div", { class: "set-list" });
		const drawAllowed = () => {
			const apps = S.desktop?.apps || [];
			allowed.replaceChildren(
				...(apps.length
					? apps.map((a) =>
							h(
								"div",
								{ class: "rule vibe-mcp" },
								h("div", { class: "vibe-mcp-id" }, h("b", { class: "mono" }, a.key), h("span", { class: "muted vibe-mcp-url" }, a.label)),
								h("button", { class: "btn", onclick: async () => onDesktopState(await api("POST", "/api/desktop/revoke", { app: a.key })) }, "Take back"),
							),
						)
					: [h("div", { class: "muted set-empty" }, "No apps allowed right now. The agent asks the first time it wants one.")]),
			);
		};
		S.refreshDesktopSettings = () => allowed.isConnected && drawAllowed();
		drawAllowed();
		return [
			...head,
			...(mac ? [macPermissions()] : []),
			setRow("In Code sessions", null, toggleCtl(!!st.code, (v) => saveSettings({ computer: { code: v } }))),
			setRow("In Work sessions", null, toggleCtl(!!st.work, (v) => saveSettings({ computer: { work: v } }))),
			setRow("Click finder", "The model that finds what the agent describes in words (\u201cthe Save button\u201d) on a screenshot. GLM 5.3 Flash was the most accurate and the fastest in testing.", modelCtl),
			h("h4", { class: "set-sub" }, "Allowed apps"),
			h("p", { class: "set-p" }, "Apps you allowed since Giverny started. Stop takes them all back; so does quitting."),
			allowed,
			h("div", { class: "set-actions" }, h("button", { class: "btn danger-btn", onclick: () => api("POST", "/api/desktop/stop").catch((e) => toast(e.message, "error")) }, "Stop and take back all")),
			h("h4", { class: "set-sub" }, "Never control"),
			h("p", { class: "set-p" }, `Apps the agent can't control at all, by ${mac ? "name or bundle id" : "program name"}. Terminals can run anything and browsers hold your signed-in accounts (the agent has its own browser for web pages).${mac ? " Password and permission questions of macOS are always off limits." : ""}`),
			blocked,
			h(
				"div",
				{ class: "set-actions" },
				h("button", { class: "btn", onclick: async () => (await saveSettings({ computer: { [listKey]: S.settingsMeta?.desktopBlocked || [] } }), showSettings("computer")) }, "Reset list"),
				h("button", { class: "btn primary", onclick: () => saveSettings({ computer: { [listKey]: blocked.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) } }, false) }, "Save list"),
			),
			h("p", { class: "set-p" }, `Applies to sessions opened after the change. Stop the agent at any time with the Stop button${DESKTOP ? ` or ${STOP_KEYS}` : ""}. Screenshots of the apps you allow are sent to Mistral (and to the click finder model) like any other message.`),
		];
	},
	browser() {
		const st = S.settings;
		return [
			...setHead("Browser", "A headless Edge, Chrome or Brave the agent can drive with browser tools (navigate, click, type, scroll, read, screenshot, run JavaScript) to check its work. You watch and take over in the Browser tab of the side panel."),
			S.settingsMeta?.browserAvailable ? null : h("div", { class: "note warn" }, "No Edge, Chrome or Brave was found, so the agent has no browser and document tools. Install one, or set browserPath in config.json."),
			setRow("In Code sessions", null, toggleCtl(st.browser?.code !== false, (v) => saveSettings({ browser: { code: v } }))),
			setRow("In Work sessions", null, toggleCtl(!!st.browser?.work, (v) => saveSettings({ browser: { work: v } }))),
			setRow("Document tools", "Let the agent read and look at PDF, Word, Excel and PowerPoint files (read_document, view_document), plot data straight from Excel and CSV files (data_info), save figures from them as images (find_figures, crop_figures), make and change PDFs (create_pdf from HTML, Markdown or LaTeX; edit_pdf for pages, forms, highlights and stamps), make PowerPoint, Word and Excel files (make_slides, make_document, make_sheet) and pictures of figures (make_image), and use the styles you saved (saved_style). LaTeX needs a TeX installation. Uses the same browser, and Microsoft Office or LibreOffice for exact layouts when installed. Applies to new sessions.", toggleCtl(st.docTools !== false, (v) => saveSettings({ docTools: v }))),
			h("p", { class: "set-p" }, "Applies to sessions opened after the change. The browser keeps its own profile in ~/.giverny/browser-profile."),
			h("div", { class: "set-actions" }, h("button", { class: "btn", onclick: () => (closeModal(), openPanel("browser")) }, "Open browser tab")),
		];
	},
	prices() {
		const models = knownOptions("model");
		const over = structuredClone(S.settings.prices || {});
		const rows = models.map((o) => {
			const cur = over[o.value] || {};
			const num = (k) => {
				const i = h("input", { type: "number", step: "0.01", min: "0", class: "set-in num", placeholder: o.price?.[k] ?? "–", value: cur[k] ?? "" });
				i.addEventListener("input", () => {
					over[o.value] = { ...(over[o.value] || {}), [k]: i.value === "" ? undefined : Number(i.value) };
				});
				return i;
			};
			return h("tr", {}, h("td", {}, o.name || o.value), h("td", {}, num("input")), h("td", {}, num("cached")), h("td", {}, num("output")));
		});
		return [
			...setHead("Prices", "USD per 1M tokens, shown in the model menu and used for cost estimates. Leave a field empty to use the built-in price (shown greyed)."),
			models.length ? h("table", { class: "set-table" }, h("tr", {}, h("th", {}, "Model"), h("th", {}, "Input"), h("th", {}, "Cached"), h("th", {}, "Output")), ...rows) : h("div", { class: "note" }, "Open a session once to list models."),
			models.length ? h("div", { class: "set-actions" }, h("button", { class: "btn primary", onclick: () => saveSettings({ prices: JSON.parse(JSON.stringify(over)) }, false) }, "Save prices")) : null,
		];
	},
	account() {
		const id = currentAgentId();
		const a = S.agents.get(id);
		refreshAccount();
		return [
			...setHead("Account", a?.agentInfo?.title || a?.name || id),
			h("div", { class: "set-acc" }, ...allowanceRows().filter((x) => x.tagName !== "HR")),
			h(
				"div",
				{ class: "set-actions left" },
				h("button", { class: "btn", onclick: () => showConnectors() }, "Connectors…"),
				a?.authMethods?.length ? h("button", { class: "btn", onclick: () => showSignIn(id) }, "Sign in…") : null,
				h("button", { class: "btn", onclick: () => restartAgent(id) }, "Restart agent"),
				h("button", { class: "btn", onclick: () => (closeModal(), toggleLogs(true)) }, "Agent logs"),
			),
		];
	},
	shortcuts() {
		return [...setHead("Keyboard shortcuts"), h("table", { class: "md" }, ...HELP_ROWS.map(([k, v]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, v))))];
	},
	about() {
		const a = S.agents.get(currentAgentId());
		return [
			...setHead("About"),
			h("div", { class: "kv" }, h("span", {}, "App"), h("span", {}, "Giverny")),
			h("div", { class: "kv" }, h("span", {}, "Agent"), h("span", {}, `${a?.agentInfo?.title || a?.name || "–"}${a?.agentInfo?.version ? ` v${a.agentInfo.version}` : ""}`)),
			h("div", { class: "kv" }, h("span", {}, "Protocol"), h("span", {}, `ACP v${a?.protocolVersion ?? "1"}`)),
			h("div", { class: "kv" }, h("span", {}, "App settings"), h("span", { class: "mono" }, "~/.giverny/settings.json")),
			h("div", { class: "kv" }, h("span", {}, "Vibe home"), h("span", { class: "mono" }, S.settingsMeta?.vibeHome || "~/.vibe")),
			h("div", { class: "kv" }, h("span", {}, "Work folder"), h("span", { class: "mono" }, S.settingsMeta?.workDir || "–")),
			h("div", { class: "kv" }, h("span", {}, "Version"), h("span", { id: "aboutVersion" }, S.update?.current || "–")),
			h("h4", { class: "set-sub" }, "Updates"),
			updateBox(),
			h("h4", { class: "set-sub" }, "Vibe CLI"),
			vibeUpdateBox(),
			h("p", { class: "set-p" }, "Runs on your computer. The agent sends its work to its provider; Giverny itself only asks GitHub and PyPI for updates, and your Nextcloud if you set up sync. Free software under the AGPL-3.0, not affiliated with Mistral AI."),
		];
	},
};

// ---------------- app updates ----------------
// Checked once per start (quietly) and from Settings › About. Read from Giverny's public GitHub releases.
async function checkForUpdate(force = false) {
	try {
		S.update = { ...(await api("GET", `/api/update${force ? "?force=1" : ""}`)), state: "" };
	} catch (e) {
		S.update = { error: e.message };
	}
	return S.update;
}
// Downloads and runs the update; the banner and Settings › About both use this.
async function installUpdate() {
	const mac = window.desktop?.platform === "darwin";
	S.update = { ...(S.update || {}), state: "installing", error: "" };
	refreshUpdateViews();
	try {
		const r = await api("POST", "/api/update");
		if (r.error) throw new Error(r.error);
		if (!window.desktop?.installUpdate) throw new Error(`Downloaded to ${r.file}. Run it to update.`);
		const done = await window.desktop.installUpdate(r.file);
		if (done?.error) throw new Error(done.error);
		S.update = { ...S.update, state: done?.restarting ? "restarting" : mac ? "opened" : "restarting" };
	} catch (e) {
		S.update = { ...S.update, state: "", error: e.message };
	}
	refreshUpdateViews();
}
function refreshUpdateViews() {
	S.updateDraw?.();
	renderUpdateBanner();
}
// The banner under the top bar: stays until you install, or until you dismiss this version.
function renderUpdateBanner() {
	let el = $("#updateBanner");
	const u = S.update || {};
	const dismissed = localStorage.getItem("giverny.updateDismissed") === u.latest;
	if (!u.newer || (dismissed && !u.state)) return el?.remove();
	if (!el) {
		el = h("div", { id: "updateBanner", class: "update-banner" });
		$("#topbar").after(el);
	}
	const mac = window.desktop?.platform === "darwin";
	const status = u.state === "installing" ? (mac ? "Downloading…" : "Downloading… Giverny restarts when the update is installed.") : u.state === "restarting" ? "Installing. Giverny restarts in a moment." : u.state === "opened" ? "Drag Giverny into Applications (replace the old one), then restart it." : u.error ? `Update failed: ${u.error}` : "";
	el.classList.toggle("err", !!u.error && !u.state);
	el.replaceChildren(
		icon("download"),
		h("span", { class: "ub-text" }, h("b", {}, `Giverny ${u.latest} is available`), status ? ` · ${status}` : ` · you have ${u.current}`),
		!u.state ? h("button", { class: "btn primary", onclick: installUpdate }, mac ? "Download and open" : "Install and restart") : null,
		!u.state ? h("button", { class: "btn secondary", onclick: () => showSettings("about") }, "What's new") : null,
		!u.state ? h("button", { class: "icon-btn", title: "Not now (hides this until the next version)", onclick: () => { localStorage.setItem("giverny.updateDismissed", u.latest); renderUpdateBanner(); } }, icon("x")) : null,
	);
}
// Vibe CLI: installed version vs the newest on PyPI; updating restarts Vibe and reopens open sessions.
function vibeUpdateBox() {
	const box = h("div", { class: "update-box" });
	let v = S.vibeUpdate || null;
	let state = "";
	let msg = "";
	const load = async (force) => {
		state = "checking";
		draw();
		try {
			v = S.vibeUpdate = await api("GET", `/api/vibe-update${force ? "?force=1" : ""}`);
			msg = v.error ? `Could not check: ${v.error}` : "";
		} catch (e) {
			msg = `Could not check: ${e.message}`;
		}
		state = "";
		draw();
	};
	const upgrade = async () => {
		state = "updating";
		msg = "";
		draw();
		try {
			const r = await api("POST", "/api/vibe-update");
			if (r.error) throw new Error(r.error);
			msg = `Vibe updated to ${r.installed || r.running || "the newest version"} and restarted. Open sessions were reopened.`;
			v = S.vibeUpdate = { ...(v || {}), installed: r.installed || r.running, newer: false };
		} catch (e) {
			msg = `Update failed: ${e.message}`;
		}
		state = "";
		draw();
	};
	const draw = () => {
		const check = h("button", { class: "btn", onclick: () => load(true) }, state === "checking" ? "Checking…" : "Check for updates");
		check.disabled = !!state;
		box.replaceChildren(
			h("p", { class: "set-p" }, `Installed: ${v?.installed || "–"}${v?.latest ? ` · newest: ${v.latest}` : ""}`),
			state === "updating" ? h("p", { class: "set-p" }, "Updating Vibe… It is stopped while uv installs the new version, then starts again. This can take a minute.") : null,
			msg ? h("p", { class: `set-p${/failed|Could not/.test(msg) ? " err" : ""}` }, msg) : null,
			!state && v && !v.newer && v.latest && !msg ? h("p", { class: "set-p" }, "Vibe is up to date.") : null,
			v && !v.viaUv && v.installed ? h("p", { class: "set-p" }, "Vibe was not installed with uv, so update it the way you installed it.") : null,
			h("div", { class: "set-inline" }, v?.newer && v.viaUv && !state ? h("button", { class: "btn primary", onclick: upgrade }, `Update Vibe to ${v.latest}`) : null, check),
		);
	};
	draw();
	if (!v) load(false);
	return box;
}
function updateBox() {
	const box = h("div", { class: "update-box" });
	const draw = () => {
		const u = S.update || {};
		const btn = (label, fn, cls = "btn") => h("button", { class: cls, onclick: fn }, label);
		const check = btn(u.state === "checking" ? "Checking…" : "Check for updates", async () => {
			S.update = { ...(S.update || {}), state: "checking" };
			draw();
			await checkForUpdate(true);
			refreshUpdateViews();
		});
		check.disabled = u.state === "checking" || u.state === "installing";
		const install = installUpdate;
		if (u.current && $("#aboutVersion")) $("#aboutVersion").textContent = u.current;
		const mac = window.desktop?.platform === "darwin";
		box.replaceChildren(
			u.error ? h("p", { class: "set-p err" }, `Could not check for updates: ${u.error}`) : null,
			!u.error && u.latest && !u.newer ? h("p", { class: "set-p" }, `You have the latest version (${u.current}).`) : null,
			u.newer
				? h(
						"div",
						{ class: "update-new" },
						h("div", {}, h("b", {}, `Version ${u.latest} is available`), h("span", { class: "muted" }, ` · you have ${u.current}`)),
						u.notes ? h("div", { class: "update-notes" }, u.notes) : null,
						u.state === "installing" ? h("p", { class: "set-p" }, mac ? "Downloading…" : "Downloading… Giverny closes, installs the update and starts again.") : null,
						u.state === "restarting" ? h("p", { class: "set-p" }, "Installing. Giverny restarts in a moment.") : null,
						u.state === "opened" ? h("p", { class: "set-p" }, "The new version is open in Finder: drag Giverny into Applications (replace the old one), then restart Giverny.") : null,
						!u.state ? btn(mac ? "Download and open" : "Install and restart", install, "btn primary") : null,
					)
				: null,
			h("div", { class: "set-inline" }, check, u.url ? btn("Release page", () => window.open(u.url, "_blank")) : null),
		);
	};
	S.updateDraw = () => box.isConnected && draw();
	draw();
	if (!S.update) checkForUpdate().then(refreshUpdateViews);
	return box;
}
// A banner for a new Vibe CLI version, like the app's own; dismissing it hides that version.
let vibeBannerState = "";
async function checkVibeBanner(force = false) {
	try {
		S.vibeUpdate = await api("GET", `/api/vibe-update${force ? "?force=1" : ""}`);
	} catch {}
	renderVibeBanner();
}
function renderVibeBanner(msg = "") {
	let el = $("#vibeBanner");
	const v = S.vibeUpdate || {};
	const show = msg || vibeBannerState || (v.newer && v.viaUv && localStorage.getItem("giverny.vibeDismissed") !== v.latest);
	if (!show) return el?.remove();
	if (!el) {
		el = h("div", { id: "vibeBanner", class: "update-banner" });
		($("#updateBanner") || $("#topbar")).after(el);
	}
	const busy = [...S.sessions.values()].some((c) => c.info.busy && c.info.agent === "vibe");
	const update = async () => {
		vibeBannerState = "updating";
		renderVibeBanner();
		let text;
		try {
			const r = await api("POST", "/api/vibe-update");
			if (r.error) throw new Error(r.error);
			S.vibeUpdate = { ...v, installed: r.installed || r.running, newer: false };
			text = `Vibe updated to ${r.installed || r.running || v.latest} and restarted. Open sessions were reopened.`;
		} catch (e) {
			text = `Vibe update failed: ${e.message}`;
		}
		vibeBannerState = "";
		renderVibeBanner(text);
		if (!/failed/.test(text)) setTimeout(() => renderVibeBanner(), 8000);
	};
	el.classList.toggle("err", /failed/.test(msg));
	el.replaceChildren(
		icon("download"),
		h("span", { class: "ub-text" }, msg || (vibeBannerState === "updating" ? "Updating Vibe… It stops while the new version installs, then starts again." : [h("b", {}, `Vibe ${v.latest} is available`), ` · you have ${v.installed}${busy ? " · update when the agent is done" : ""}`])),
		!msg && !vibeBannerState ? h("button", { class: "btn primary", disabled: busy, title: busy ? "Vibe is working on a task" : "Stops Vibe, installs the new version with uv, starts it again", onclick: update }, "Update Vibe") : null,
		!vibeBannerState ? h("button", { class: "icon-btn", title: msg ? "Close" : "Not now (hides this until the next version)", onclick: () => { if (!msg) localStorage.setItem("giverny.vibeDismissed", v.latest); renderVibeBanner(); } }, icon("x")) : null,
	);
}
setTimeout(async () => {
	await checkForUpdate();
	renderUpdateBanner();
	checkVibeBanner();
}, 4000);
// Looks again every 6 hours, for an app left open for days.
setInterval(() => {
	checkForUpdate(true).then(renderUpdateBanner);
	checkVibeBanner(true);
}, 6 * 3600000);

// ---------------- composer extras: # memory, ! shell, custom commands ----------------
function choiceDialog(title, text, choices) {
	return new Promise((resolve) => {
		let settled = false;
		const done = (v) => {
			if (settled) return;
			settled = true;
			S.modalClosed = null;
			closeModal();
			resolve(v);
		};
		openModal(h("h2", {}, title), text ? h("p", { class: "muted", style: "margin:0;white-space:pre-wrap" }, text) : null, h("div", { class: "modal-foot" }, ...choices.filter(Boolean).map((c) => h("button", { class: c.cls || "btn", title: c.title || "", onclick: () => done(c.value) }, c.label))));
		S.modalClosed = () => done(null);
		setTimeout(() => $("#modalCard .modal-foot button:last-child")?.focus(), 30);
	});
}
async function rememberFromComposer(line) {
	const cs = activeCs();
	const cwd = cs ? (spaceOf(cs.info) === "code" ? cs.info.cwd : null) : S.space === "code" ? S.draftCwd : null;
	const scope = await choiceDialog("Save to memory", line, [{ label: "Cancel", value: null, cls: "secondary" }, { label: "User memory", value: "user", title: "~/.vibe/AGENTS.md, all sessions" }, cwd ? { label: `Project memory · ${basename(cwd)}`, value: "project", cls: "btn primary", title: `${cwd}/AGENTS.md` } : null]);
	if (!scope) return false;
	try {
		const r = await api("POST", `/api/instructions?scope=${scope}&cwd=${encodeURIComponent(cwd || "")}`, { append: line });
		toast(`Saved to ${basename(r.path)} (${scope}). Applies to new sessions.`);
		return true;
	} catch (e) {
		toast(e.message, "error");
		return false;
	}
}
function expandCustomCommand(text) {
	const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text);
	const c = m && (S.commands || []).find((x) => x.name === m[1]);
	if (!c) return null;
	const args = m[2].trim();
	return c.body.includes("$ARGUMENTS") ? c.body.replace(/\$ARGUMENTS/g, args) : args ? `${c.body}\n\n${args}` : c.body;
}

// Shell jobs: "!" commands. Output arrives as "shell" server events.
const shellJobs = new Map();
const shellEarly = new Map();
function watchShell(id, handlers) {
	shellJobs.set(id, handlers);
	for (const ev of shellEarly.get(id) || []) onShellEvent(ev);
	shellEarly.delete(id);
}
function onShellEvent(ev) {
	const j = shellJobs.get(ev.id);
	if (!j) {
		if (!shellEarly.has(ev.id)) shellEarly.set(ev.id, []);
		shellEarly.get(ev.id).push(ev);
		if (shellEarly.size > 50) shellEarly.delete(shellEarly.keys().next().value);
		return;
	}
	if (ev.type === "data") j.data(ev.text, ev.stream);
	else {
		shellJobs.delete(ev.id);
		j.exit(ev.code, ev.error);
	}
}
async function runBang(cs, command) {
	endBlock(cs);
	const out = h("pre", { class: "shell-out" });
	const st = h("span", { class: "shell-st" }, "running…");
	const kill = h("button", { class: "icon-btn", title: "Stop" }, icon("stop"));
	const card = h("div", { class: "shell-card" }, h("div", { class: "shell-head" }, h("span", { class: "mono grow" }, `! ${command}`), st, kill), out);
	cs.el.append(card);
	autoscroll(true);
	let buf = "";
	try {
		const { id } = await api("POST", "/api/shell", { cwd: cs.info.cwd, command });
		kill.onclick = () => api("POST", "/api/shell/kill", { id }).catch(() => {});
		watchShell(id, {
			data: (t) => {
				buf += t;
				out.textContent = buf.length > 30000 ? `…${buf.slice(-30000)}` : buf;
				scheduleRender(() => {});
			},
			exit: (code, err) => {
				st.textContent = err || (code === 0 ? "done" : `exit ${code}`);
				card.classList.add(code === 0 ? "ok" : "fail");
				kill.remove();
				if (!buf) out.textContent = "(no output)";
				(cs.shellContext ||= []).push(`$ ${command}\n${buf.length > 8000 ? `…${buf.slice(-8000)}` : buf}\n(exit code ${code})`);
				if (cs.id === S.active) renderComposer();
			},
		});
	} catch (e) {
		st.textContent = e.message;
		card.classList.add("fail");
		kill.remove();
	}
}

// ---------------- rename, export, rewind ----------------
async function renameSession(cs) {
	if (!cs) return;
	const input = h("input", { type: "text", value: cs.info.title || "", placeholder: "Session title" });
	const save = async () => {
		try {
			await api("POST", `/api/sessions/${sid(cs)}/rename`, { title: input.value.trim() });
			closeModal();
			refreshHistory();
		} catch (e) {
			toast(e.message, "error");
		}
	};
	input.addEventListener("keydown", (e) => e.key === "Enter" && save());
	openModal(h("h2", {}, "Rename session"), h("div", { class: "row-f" }, input), h("div", { class: "modal-foot" }, h("button", { class: "secondary", onclick: closeModal }, "Cancel"), h("button", { class: "btn primary", onclick: save }, "Rename")));
	setTimeout(() => (input.focus(), input.select()), 30);
}
async function exportSession(cs) {
	if (!cs) return;
	try {
		const r = await api("GET", `/api/sessions/${sid(cs)}/log`);
		let md = `# ${cs.info.title || "Session"}\n\n_${new Date().toLocaleString()} · ${cs.info.cwd || ""}_\n`;
		let role = null;
		const say = (who, text) => {
			if (role !== who) md += `\n\n## ${who === "user" ? "You" : "Assistant"}\n\n`;
			role = who;
			md += text;
		};
		for (const ev of r.log) {
			if (ev.kind === "user") {
				role = null;
				say("user", ev.text || "");
			} else if (ev.kind === "update") {
				const u = ev.update;
				if (u.sessionUpdate === "user_message_chunk" && !isGuidance(u.content)) say("user", contentText(u.content));
				else if (u.sessionUpdate === "agent_message_chunk") say("assistant", contentText(u.content));
				else if (u.sessionUpdate === "tool_call") say("assistant", `\n\n> ${VERB[u.kind] || "Tool"}: ${u.title || u.toolCallId}\n\n`);
			} else if (ev.kind === "note") md += `\n\n> ${ev.text}\n`;
		}
		const a = h("a", { href: URL.createObjectURL(new Blob([`${md.trim()}\n`], { type: "text/markdown" })), download: `${(cs.info.title || "session").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "session"}.md` });
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(a.href), 5000);
	} catch (e) {
		toast(e.message, "error");
	}
}
function bubbleText(b) {
	return [...b.childNodes]
		.filter((n) => !(n.classList && (n.classList.contains("user-acts") || n.classList.contains("user-chip") || n.classList.contains("user-pics"))))
		.map((n) => n.textContent)
		.join("");
}
/** The agent's id of a message; those sent since the chat was opened are looked up first. */
async function messageIdOf(cs, b) {
	if (!b.dataset.mid) {
		const { ids } = await api("POST", `/api/sessions/${sid(cs)}/message-ids`, {});
		for (const x of cs.el.querySelectorAll(".msg-user[data-t]:not([data-mid])")) if (ids[x.dataset.t]) x.dataset.mid = ids[x.dataset.t];
	}
	if (!b.dataset.mid) throw new Error("The agent does not keep this message as one of its own, so you cannot go back to it. Take the one before or after it.");
	return b.dataset.mid;
}
async function rewindTo(cs, b) {
	if (cs.info.busy) return toast("Stop the agent first.", "error");
	let messageId;
	let preview = null;
	try {
		messageId = await messageIdOf(cs, b);
		preview = await api("POST", `/api/sessions/${sid(cs)}/rewind`, { messageId, preview: true });
	} catch (e) {
		return toast(e.message, "error");
	}
	const files = preview?.files || preview?.changedFiles || preview?.changes || [];
	const fileNote = Array.isArray(files) && files.length ? `\n\nFiles changed since then: ${files.map((f) => basename(f.path || f)).join(", ")}` : "";
	const choice = await choiceDialog("Rewind to this message?", `The conversation after this message is removed and its text goes back into the composer.${fileNote}`, [{ label: "Cancel", value: null, cls: "secondary" }, { label: "Conversation only", value: "conv" }, { label: "Conversation and code", value: "all", cls: "btn primary", title: "Also restore files the agent changed" }]);
	if (!choice) return;
	const fallback = bubbleText(b);
	try {
		const r = await api("POST", `/api/sessions/${sid(cs)}/rewind`, { messageId, restoreFiles: choice === "all" });
		const content = r?.messageContent || preview?.messageContent;
		const text = (Array.isArray(content) ? content : content ? [content] : [])
			.filter((c) => c?.type === "text" && !c.text.startsWith("Output of shell commands I ran") && !/^\[(Session guidance from [\w ]+|From the [\w ]+ canvas)\]/.test(c.text))
			.map((c) => c.text)
			.join("\n");
		$("#input").value = text || fallback;
		cs.draft = $("#input").value;
		autosize();
		$("#input").focus();
		toast("Rewound");
	} catch (e) {
		toast(e.message, "error");
	}
}
// A second chat with the same past. From a message: up to it, with its text in the composer to change. This chat stays.
async function branchChat(cs, b = null) {
	if (cs.info.busy) return toast("Stop the agent first, or wait until it is done.", "error");
	const text = b ? bubbleText(b) : "";
	try {
		toast("Branching…");
		const r = await api("POST", `/api/sessions/${sid(cs)}/fork`, b ? { messageId: await messageIdOf(cs, b) } : {});
		const next = clientSession(r.session);
		await loadLog(next);
		next.draft = text;
		setActive(next.id);
		$("#input").value = text;
		autosize();
		renderComposer();
		$("#input").focus();
		refreshHistory();
		toast("This is the branch. The first chat is unchanged; both work on the same files.");
	} catch (e) {
		toast(e.message, "error");
	}
}
function markBubble(cs, b, messageId) {
	if (!b || !messageId || b.dataset.mid) return;
	b.dataset.mid = messageId;
}

// ---------------- side panel: Terminal ----------------
const terminal = setupTerminal({
	api, h, icon, toast, samePath,
	folder: () => panelCwd(),
	ask: (title, text, yes) => confirmDialog(title, text, yes, true),
	addToChat: (text) => {
		const input = $("#input");
		const block = `\`\`\`\n${text}\n\`\`\`\n`;
		input.value = input.value.trim() ? `${input.value.trimEnd()}\n\n${block}` : block;
		input.dispatchEvent(new Event("input"));
		input.focus();
		input.setSelectionRange(input.value.length, input.value.length);
	},
});

// ---------------- computer use ----------------
const STOP_KEYS = window.desktop?.platform === "darwin" ? "Ctrl+Option+Esc" : "Ctrl+Alt+Esc";
// macOS lets an app see and operate others only when you switch it on in System Settings.
function macPermissions() {
	const box = h("div", {});
	const load = async (ask) => {
		let p;
		try {
			p = (await api("POST", "/api/desktop/permissions", ask ? { ask } : {})).permissions;
		} catch (e) {
			return box.replaceChildren(h("div", { class: "note warn" }, e.message));
		}
		const row = (name, what, id, ok) => setRow(name, what, ok ? h("span", { class: "ok-txt" }, "Allowed") : h("button", { class: "btn", onclick: () => load(id) }, "Allow…"));
		box.replaceChildren(
			h("h4", { class: "set-sub" }, "macOS permissions"),
			row("Screen recording", "To take screenshots of the apps you allow. macOS asks, or opens System Settings › Privacy & Security, where you switch Giverny on.", "screen", p.screen),
			row("Accessibility", "To click, type and read the names of buttons.", "ax", p.ax),
			p.ax && p.screen ? null : h("div", { class: "set-actions" }, h("button", { class: "btn", onclick: () => load() }, "Check again")),
			p.ax && p.screen ? null : h("p", { class: "set-p" }, "Giverny is not signed with an Apple certificate, so macOS forgets these after an update, even if the switch still looks on. Then remove Giverny from the list with the minus button and allow it again."),
		);
	};
	load();
	return box;
}
// The agent asks before it controls each app; while it acts, a bar (and in the desktop app a small
// always-on-top window plus Ctrl+Alt+Esc) lets you stop it.
function onDesktopState(st) {
	const before = new Set((S.desktop?.asking || []).map((a) => a.id));
	S.desktop = st;
	if ((st.asking || []).some((a) => !before.has(a.id))) window.desktop?.focus?.();
	drawDesktopAsk();
	drawDesktopBar();
	S.refreshDesktopSettings?.();
	const label = st.target ? `${st.target.app}${st.target.title ? ` \u2014 ${st.target.title}` : ""}` : "";
	window.desktop?.setControl?.({ active: !!st.active, label, armed: !!(st.apps || []).length });
}
function desktopStop() {
	api("POST", "/api/desktop/stop").then(() => toast("Stopped. The agent can't use your apps until you send a new message."), (e) => toast(e.message, "error"));
}
function drawDesktopAsk() {
	let box = document.getElementById("desktopAsk");
	const a = (S.desktop?.asking || [])[0];
	if (!a) return box?.remove();
	if (!box) document.body.append((box = h("div", { id: "desktopAsk", class: "desk-ask", role: "alertdialog", "aria-live": "assertive" })));
	const answer = (allow) => api("POST", "/api/desktop/answer", { id: a.id, allow }).catch((e) => toast(e.message, "error"));
	box.replaceChildren(
		h("div", { class: "desk-ask-title" }, a.why === "open" ? `Let the agent open and use ${a.app}?` : `Let the agent control ${a.app}?`),
		a.title ? h("div", { class: "muted desk-ask-sub" }, a.title) : null,
		h("p", { class: "desk-ask-p" }, `It sees this app's windows and can click and type in them until you press Stop${DESKTOP ? ` (${STOP_KEYS})` : ""} or quit Giverny.`),
		h("div", { class: "desk-ask-btns" }, h("button", { class: "btn", onclick: () => answer(false) }, "Deny"), h("button", { class: "btn primary", onclick: () => answer(true) }, "Allow")),
	);
}
function drawDesktopBar() {
	let bar = document.getElementById("desktopBar");
	const st = S.desktop;
	if (!st?.active) return bar?.remove();
	if (!bar) document.body.append((bar = h("div", { id: "desktopBar", class: "desk-bar" })));
	bar.replaceChildren(h("span", { class: "desk-dot" }), h("span", {}, `Agent is using ${st.target?.app || "your desktop"}`), h("button", { class: "btn danger-btn", onclick: desktopStop }, DESKTOP ? `Stop (${STOP_KEYS})` : "Stop"));
}

// ---------------- canvas ----------------
const canvas = setupCanvas({ $, h, icon, api, toast, popover, pi, closePopover, confirmDialog, activeCs, renderAll, renderComposer, sendPrompt, ago, basename, joinPath, openModal, closeModal });

// ---------------- server events ----------------
function connect() {
	const es = new EventSource("/api/events");
	es.onmessage = async (m) => {
		const msg = JSON.parse(m.data);
		switch (msg.kind) {
			case "hello": {
				terminal.reconnected();
				api("GET", "/api/desktop").then(onDesktopState, () => {});
				for (const a of msg.data.agents) S.agents.set(a.id, a);
				const live = new Set(msg.data.sessions.map((s) => s.sessionId));
				for (const id of [...S.sessions.keys()]) if (!live.has(id)) dropSession(id);
				for (const info of msg.data.sessions) {
					const cs = clientSession(info);
					await loadLog(cs).catch(() => {});
				}
				refreshAccount();
				const keep = activeCs() || S.order.map((id) => S.sessions.get(id)).find((c) => spaceOf(c.info) === S.space);
				setActive(keep ? keep.id : null);
				break;
			}
			case "agent":
				S.agents.set(msg.data.id, msg.data);
				if (msg.data.id === S.config?.defaultAgent && msg.data.status === "ready" && !S.history.length) refreshHistory();
				renderAll();
				break;
			case "session": {
				const cs = clientSession(msg.data);
				updateActivity();
				if (!cs.info.busy && !cs.view.turnPending) drainQueue(cs);
				if (cs.id === S.active) {
					renderTop();
					renderPlan();
					renderComposer();
					renderUnderbar();
				}
				renderSidebar();
				break;
			}
			case "event": {
				const cs = S.sessions.get(msg.sessionId);
				if (cs) applyEvent(cs, msg.data, true);
				if (msg.data.kind === "turn_end") refreshHistory(), schedulePanel();
				break;
			}
			case "reset": {
				const cs = S.sessions.get(msg.sessionId);
				if (cs) {
					cs.el.replaceChildren();
					cs.view = freshView();
					if (cs.id === S.active) followNewest(); // the chat is replayed (a folder was added, …)
				}
				break;
			}
			case "pending_resolved": {
				const cs = S.sessions.get(msg.sessionId);
				if (cs) resolveAsk(cs, msg.rpcId, msg.label || "Answered");
				break;
			}
			case "closed":
				dropSession(msg.sessionId);
				updateActivity();
				break;
			case "stderr":
				S.logs.push(`[${msg.agent}] ${msg.data}`);
				if (S.logs.length > 2000) S.logs.shift();
				if (!$("#logs").classList.contains("hidden")) {
					$("#logsBody").textContent += `\n[${msg.agent}] ${msg.data}`;
					$("#logsBody").scrollTop = 1e9;
				}
				break;
			case "agent_exit":
				toast(`Agent ${msg.agent} stopped`, "error");
				break;
			case "browser":
				updateBrowserInfo(msg.data);
				break;
			case "sync":
				S.syncStatus = msg.data;
				if (msg.data?.ok && msg.data.action === "download") loadSettings(); // a sync download replaced the settings
				S.syncStatusView?.(msg.data);
				break;
			case "desktopState":
				onDesktopState(msg);
				break;
			case "vibeMcp":
				S.refreshVibeMcp?.();
				toast(msg.ok ? `Signed in to ${msg.name}. New sessions get its tools.` : `Signing in to ${msg.name} failed: ${msg.message || "no answer from Vibe"}`, msg.ok ? "info" : "error");
				break;
			case "docView": {
				// The agent looked at a document: show it to you as well.
				// One it made comes to the front; one it only reads does not take over from the browser tab.
				// A document that is already open stays (the viewer redraws it by itself) and moves to the page.
				const frame = P.open && P.tab === "files" ? document.querySelector("#panelFiles iframe.doc-frame") : null;
				if (canvas.active()) break; // the canvas shows what the agent makes
				if (frame?.dataset.file === msg.file) frame.contentWindow.postMessage({ docPage: msg.page }, location.origin);
				else if (msg.made || !P.open || P.tab !== "browser") openDoc(msg.file, msg.page);
				break;
			}
			case "canvas":
				canvas.onEvent(msg);
				break;
			case "term":
				terminal.event(msg.data);
				break;
			case "shell":
				onShellEvent(msg.data);
				break;
			case "message_id": {
				const cs = S.sessions.get(msg.sessionId);
				const b = cs && [...cs.el.querySelectorAll(".msg-user:not([data-mid])")].pop();
				if (b) markBubble(cs, b, msg.data.messageId);
				break;
			}
		}
	};
}

(async function main() {
	S.config = await api("GET", "/api/config");
	await loadSettings();
	if (!localStorage.getItem("acp-space") && S.settings?.defaultSpace) S.space = ["work", "canvas"].includes(S.settings.defaultSpace) ? S.settings.defaultSpace : "code";
	for (const a of S.config.agents) S.agents.set(a.id, a);
	S.draftCwd = S.config.recentProjects?.[0] || null;
	renderAll();
	connect();
	// Start the default agent in the background so history and sign-in state are ready.
	api("POST", `/api/agents/${S.config.defaultAgent}/start`)
		.then((a) => {
			S.agents.set(a.id, a);
			refreshHistory();
			refreshAccount();
			renderAll();
			refreshModels(); // new models show without starting a conversation
		})
		.catch(() => renderAll());
})();
