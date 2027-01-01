// Search inside chats and the memory notes.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { places, wordsOf } from "../public/chat-find.js";
import { chatFromLog, searchChats } from "../server/chats.js";
import { handleMcp } from "../server/mcp.js";
import { Memory } from "../server/memory.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "giverny-chats-"));
const msg = (id, role, text, createdAt = 1) => ({ type: "message", id, role, content: [{ type: "text", text }], createdAt });
function saveChat(home, id, entries, later = [], updatedAt = 5) {
	const d = path.join(home, "logs", "session", "unified", id);
	for (const x of ["generations/g1", "chunks", "journal"]) fs.mkdirSync(path.join(d, x), { recursive: true });
	fs.writeFileSync(path.join(d, "CURRENT"), JSON.stringify({ generation: "g1" }));
	fs.writeFileSync(path.join(d, "generations/g1/manifest.json"), JSON.stringify({ projection_state: { chunks: ["c1", "gone"] }, recovery_journal_segment: { first_sequence: 10 } }));
	fs.writeFileSync(path.join(d, "chunks/c1.json"), JSON.stringify(entries));
	const line = (e) => JSON.stringify({ type: "projection_delta", payload: { delta: [{ op: "upsert", entry: e }] } });
	fs.writeFileSync(path.join(d, "journal/0000000000000001.jsonl"), line(msg("old", "user", "stale walrus")));
	fs.writeFileSync(path.join(d, "journal/0000000000000010.jsonl"), `${later.map(line).join("\n")}\n{"type":"projection_delta","pay`);
	fs.writeFileSync(path.join(d, "listing-summary.json"), JSON.stringify({ entry: { session: { title: `Chat ${id}`, updatedAt } } }));
}

test("chat search: reads saved chats, newer messages and open chats", () => {
	const home = tmp();
	try {
		saveChat(home, "a", [msg("1", "user", "[Session guidance from X settings] walrus"), msg("2", "user", "Where is the **walrus** pond?"), msg("3", "assistant", "The walrus pond is north."), { type: "reasoning", id: "4", text: "walrus" }], [msg("5", "assistant", "One more walrus.")]);
		saveChat(home, "child-1", [msg("1", "user", "walrus")]);
		saveChat(home, "b", [msg("1", "user", "a walrus")], [], 9);
		const r = searchChats(home, "Walrus");
		assert.deepEqual(r.map((c) => [c.sessionId, c.title, c.total]), [["b", "Chat b", 1], ["a", "Chat a", 3]]);
		assert.equal(r[1].hits[0].after, ".");
		assert.equal(r[1].hits[0].back, 0);
		const p = searchChats(home, "walrus pond").find((c) => c.sessionId === "a");
		assert.deepEqual([p.total, p.hits.at(-1).hit, p.hits.at(-1).back], [2, "walrus pond", 1]);
		assert.equal(searchChats(home, "stale walrus").length, 0, "an old journal segment is already in the chunks");
		const log = [{ kind: "user", text: "live zebra", t: 20 }, { kind: "update", t: 21, update: { sessionUpdate: "agent_message_chunk", messageId: "m", content: { type: "text", text: "ze" } } }, { kind: "update", t: 22, update: { sessionUpdate: "agent_message_chunk", messageId: "m", content: { type: "text", text: "bra too" } } }];
		const open = [chatFromLog("a", "Open", log)];
		assert.equal(searchChats(home, "zebra", { open })[0].total, 2);
		assert.equal(searchChats(home, "zebra", { open, only: new Set(["b"]) }).length, 0);
		assert.deepEqual(searchChats(home, " "), []);
	} finally {
		fs.rmSync(home, { recursive: true, force: true });
	}
});

test("find in the open chat: the phrase, or each word", () => {
	assert.deepEqual(places("One two\nthree two", wordsOf("two three")), [[4, 13]]);
	assert.deepEqual(places("three and two", wordsOf("Two three")), [[0, 5], [10, 13]]);
	assert.deepEqual(places("only two", wordsOf("two three")), []);
});

test("memory: user and project notes, limits, and what a new session is told", async () => {
	const root = tmp();
	try {
		const m = new Memory(root, (c) => c === "/work");
		m.save({ scope: "user", name: "Prefers Tabs!", text: "Uses tabs, not spaces." });
		m.save({ scope: "project", name: "db", text: "Postgres stays.", cwd: "/x/app" });
		assert.equal(m.save({ scope: "project", name: "db", text: "Postgres 17 stays.", cwd: "/x/app" }).existed, true);
		assert.deepEqual(m.list("/x/app").map((n) => n.name), ["prefers-tabs", "db"]);
		assert.deepEqual(m.list("/x/other").map((n) => n.name), ["prefers-tabs"], "a project's notes stay in the project");
		assert.deepEqual(m.all().map((n) => n.folder), [undefined, path.resolve("/x/app")]);
		const g = m.guidance("/x/app", "[P]");
		assert.match(g, /^\[P\]/);
		assert.match(g, /\[project\] db: Postgres 17 stays\./);
		assert.doesNotMatch(m.guidance("/x/other", ""), /Postgres/);
		assert.throws(() => m.save({ scope: "user", name: "k", text: "api_key = abcdef123456" }), /never saved/);
		assert.throws(() => m.save({ scope: "project", name: "k", text: "x", cwd: "/work" }), /no project/);
		assert.throws(() => m.save({ scope: "user", name: "../..", text: "x" }), /short name/);
		assert.throws(() => m.remove({ scope: "user", name: "nope" }), /No note/);
		const call = async (name, args) => (await handleMcp(null, { id: 1, method: "tools/call", params: { name, arguments: args } }, { memory: m, cwd: "/x/app", chats: async () => ({ vibeHome: root, open: [{ id: "s", title: "", updatedAt: 1e12, messages: [{ role: "user", text: "the heron", at: 1 }] }], sessions: new Map([["s", { title: "Birds", cwd: "/x/app" }]]) }) })).result;
		assert.match((await call("save_memory", { scope: "project", name: "n", text: "note" })).content[0].text, /Saved n \(for this project\)/);
		assert.match((await call("read_memory", {})).content[0].text, /Postgres 17[\s\S]*note/);
		assert.match((await call("search_chats", { query: "heron" })).content[0].text, /## Birds.*\n- User: the heron/);
		assert.equal((await call("delete_memory", { scope: "project", name: "zz" })).isError, true);
		for (let i = 0; i < 60; i++) m.save({ scope: "user", name: `n${i}`, text: "x".repeat(390) });
		assert.match(m.guidance("/x/app", ""), /older notes/);
		assert.ok(m.guidance("/x/app", "").length < 10500);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("chat search: skip leaves chats out before the limit", () => {
	const home = tmp();
	try {
		saveChat(home, "a", [msg("1", "user", "walrus")]);
		saveChat(home, "b", [msg("1", "user", "walrus")], [], 9);
		saveChat(home, "c", [msg("1", "user", "walrus")], [], 7);
		assert.deepEqual(searchChats(home, "walrus").map((c) => c.sessionId), ["b", "c", "a"]);
		assert.deepEqual(searchChats(home, "walrus", { skip: new Set(["b"]) }).map((c) => c.sessionId), ["c", "a"]);
		assert.deepEqual(searchChats(home, "walrus", { skip: new Set(["b", "c"]) }).map((c) => c.sessionId), ["a"]);
		// a skipped chat does not use up the limit
		assert.deepEqual(searchChats(home, "walrus", { skip: new Set(["b"]), limit: 1 }).map((c) => c.sessionId), ["c"]);
		assert.deepEqual(searchChats(home, "walrus", { skip: new Set(["a", "b", "c"]) }), []);
	} finally {
		fs.rmSync(home, { recursive: true, force: true });
	}
});
