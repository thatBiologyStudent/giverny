// Search inside saved chats. Vibe keeps each chat in ~/.vibe/logs/session/unified/<id>: CURRENT names a generation,
// its manifest lists the chunks with the messages, and the journal holds what came after. Only read, never written.
import fs from "node:fs";
import path from "node:path";

const HIDDEN = /^\s*(\[Giverny\]|\[Session guidance from |\[\w+\] (Your turn ended right after|Check-in:|The workspace folders of this session changed))/;
const read = (f) => fs.readFileSync(f, "utf8");
const cache = new Map(); // id -> { stamp, chat }

const textOf = (content) =>
	(Array.isArray(content) ? content : [])
		.filter((c) => typeof c?.text === "string" && !HIDDEN.test(c.text))
		.map((c) => c.text)
		.join("\n")
		.trim();
/** One saved chat: { id, title, updatedAt, messages: [{ role, text, at }] }, or null. */
function readChat(root, id) {
	const dir = path.join(root, id);
	const cur = JSON.parse(read(path.join(dir, "CURRENT")));
	const jdir = path.join(dir, "journal");
	const files = fs.readdirSync(jdir).filter((f) => f.endsWith(".jsonl")).sort();
	const stamp = [cur.generation, ...files.map((f) => `${f}:${fs.statSync(path.join(jdir, f)).size}`)].join("|");
	const old = cache.get(id);
	if (old?.stamp === stamp) return old.chat;
	const man = JSON.parse(read(path.join(dir, "generations", cur.generation, "manifest.json")));
	const msgs = new Map();
	let title = "";
	let updatedAt = 0;
	const take = (e) => {
		if (e?.type !== "message" || !["user", "assistant"].includes(e.role) || !e.id) return;
		const text = textOf(e.content);
		if (text) msgs.set(e.id, { role: e.role, text, at: e.createdAt || 0 });
		else msgs.delete(e.id);
	};
	for (const c of man.projection_state?.chunks || []) {
		const f = path.join(dir, "chunks", `${c}.json`);
		if (!fs.existsSync(f)) continue;
		const list = JSON.parse(read(f));
		if (Array.isArray(list)) for (const e of list) take(e);
	}
	const from = Number(man.recovery_journal_segment?.first_sequence) || 0;
	for (const f of files.filter((x) => parseInt(x, 10) >= from))
		for (const line of read(path.join(jdir, f)).split("\n")) {
			if (!line.includes('"projection_delta"')) continue;
			let rec;
			try {
				rec = JSON.parse(line);
			} catch {
				continue; // a line still being written
			}
			for (const d of rec.payload?.delta || []) take(d.entry);
		}
	try {
		const s = JSON.parse(read(path.join(dir, "listing-summary.json"))).entry.session;
		title = s.title || s.preview || "";
		updatedAt = s.updatedAt || 0;
	} catch {}
	const messages = [...msgs.values()];
	const chat = { id, title: String(title).slice(0, 120), updatedAt: updatedAt || messages.at(-1)?.at || 0, messages };
	cache.set(id, { stamp, chat });
	return chat;
}
/** The messages of an open chat, from the app's own log. */
export function chatFromLog(id, title, log) {
	const messages = [];
	let last = null;
	const add = (role, text, key, at) => {
		if (last && last.key === key && last.role === role) last.text += text;
		else messages.push((last = { role, text, key, at }));
	};
	for (const ev of log) {
		const u = ev.update;
		if (ev.kind === "user") (last = null), !ev.auto && add("user", ev.text || "", ev, ev.t);
		else if (u?.sessionUpdate === "user_message_chunk" && u.content?.type === "text" && !HIDDEN.test(u.content.text)) add("user", u.content.text, u.messageId, ev.t);
		else if (u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") add("assistant", u.content.text, u.messageId, ev.t);
		else if (u) last = null;
	}
	return { id, title, updatedAt: log.at(-1)?.t || 0, messages: messages.filter((m) => m.text.trim() && !HIDDEN.test(m.text)).map(({ role, text, at }) => ({ role, text, at })) };
}

// As the chat shows it: without Markdown marks, one space between words.
const shown = (s) => s.replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1").replace(/[*`~|]+|^#{1,6}\s/gm, "").replace(/\s+/g, " ");
export const wordsOf = (q) => [...new Set(String(q || "").toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
/** Messages that contain every word: [{ role, at, before, hit, after, back }]; back counts matching messages from the end. */
export function findIn(chat, words) {
	const out = [];
	for (const m of chat.messages) {
		m.shown ??= shown(m.text);
		m.lower ??= m.shown.toLowerCase();
		if (!words.every((w) => m.lower.includes(w))) continue;
		const phrase = words.join(" ");
		const whole = m.lower.indexOf(phrase);
		const at = whole >= 0 ? whole : m.lower.indexOf(words.reduce((a, b) => (b.length > a.length ? b : a)));
		const len = whole >= 0 ? phrase.length : words.reduce((a, b) => (b.length > a.length ? b : a)).length;
		out.push({ role: m.role, at: m.at, phrase: whole >= 0, before: `${at > 60 ? "…" : ""}${m.shown.slice(Math.max(0, at - 60), at)}`, hit: m.shown.slice(at, at + len), after: m.shown.slice(at + len, at + len + 140) });
	}
	out.forEach((x, i) => (x.back = out.length - 1 - i));
	return out;
}
/**
 * Searches saved and open chats, newest first.
 * open: chats from chatFromLog, which replace the saved copy; only: limits the search to these ids;
 * skip: ids to leave out entirely (the Claude Code plugin's background chats), applied before the limit.
 */
export function searchChats(vibeHome, query, { open = [], only = null, skip = null, perChat = 3, limit = 40 } = {}) {
	const words = wordsOf(query);
	if (!words.length || words.join("").length < 2) return [];
	const root = path.join(vibeHome, "logs", "session", "unified");
	const live = new Map(open.map((c) => [c.id, c]));
	const ids = new Set(live.keys());
	try {
		for (const d of fs.readdirSync(root, { withFileTypes: true })) if (d.isDirectory() && !d.name.startsWith("child-")) ids.add(d.name);
	} catch {}
	const out = [];
	for (const id of ids) {
		if (only && !only.has(id)) continue;
		if (skip?.has(id)) continue;
		let chat = live.get(id);
		if (!chat)
			try {
				chat = readChat(root, id);
			} catch {
				continue; // another format, or being written right now
			}
		const hits = findIn(chat, words);
		if (hits.length) out.push({ sessionId: id, title: chat.title, updatedAt: chat.updatedAt, total: hits.length, hits: [...hits].reverse().sort((a, b) => Number(b.phrase) - Number(a.phrase)).slice(0, perChat) });
	}
	return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}
