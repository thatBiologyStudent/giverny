import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentHost, BUILTIN_AGENTS } from "../server/agents.js";

process.env.ACP_MOCK_DIR = path.join(os.tmpdir(), "giverny-test-sessions");

function collect() {
	const msgs = [];
	const fn = (m) => msgs.push(m);
	fn.msgs = msgs;
	fn.wait = (pred, ms = 15000) =>
		new Promise((resolve, reject) => {
			const t0 = Date.now();
			const tick = () => {
				const hit = msgs.find(pred);
				if (hit) return resolve(hit);
				if (Date.now() - t0 > ms) return reject(new Error("timeout"));
				setTimeout(tick, 20);
			};
			tick();
		});
	return fn;
}

test("ACP host: new session, prompt with permission, list, load replay", async () => {
	const bc = collect();
	const h = new AgentHost("mock", BUILTIN_AGENTS.mock, bc);
	await h.ensureStarted();
	assert.equal(h.status, "ready");
	assert.equal(h.init.agentCapabilities.loadSession, true);

	const s = await h.newSession(process.cwd());
	assert.ok(s.sessionId);
	assert.ok(s.configOptions.find((o) => o.id === "model"));
	await bc.wait((m) => m.kind === "session" && m.data.commands?.length);

	h.prompt(s.sessionId, [{ type: "text", text: "run git status and edit something" }], "run git status and edit something");
	// answer each permission request as it arrives
	const answered = new Set();
	const timer = setInterval(() => {
		for (const p of s.pending.values()) {
			if (answered.has(p.rpcId)) continue;
			answered.add(p.rpcId);
			h.respond(s.sessionId, p.rpcId, { outcome: { outcome: "selected", optionId: "allow_once" } });
		}
	}, 20);
	const end = await bc.wait((m) => m.kind === "event" && m.data.kind === "turn_end", 30000);
	clearInterval(timer);
	assert.equal(end.data.stopReason, "end_turn");
	assert.ok(answered.size >= 2, "expected two permission prompts");
	const kinds = new Set(s.log.map((e) => e.update?.sessionUpdate).filter(Boolean));
	for (const k of ["agent_thought_chunk", "agent_message_chunk", "tool_call", "tool_call_update"]) assert.ok(kinds.has(k), `missing ${k}`);
	// chunks are coalesced in the log
	assert.ok(s.log.filter((e) => e.update?.sessionUpdate === "agent_message_chunk").length < 10);

	const list = await h.listSessions(process.cwd());
	assert.ok(list.some((x) => x.sessionId === s.sessionId));

	await h.closeSession(s.sessionId);
	const re = await h.loadSession(s.sessionId, process.cwd());
	assert.ok(re.log.some((e) => e.update?.sessionUpdate === "user_message_chunk"), "replay contains the user prompt");
	assert.ok(re.log.some((e) => e.update?.sessionUpdate === "tool_call"));
	h.stop();
});

test("ACP host: cancel resolves pending permission and ends turn as cancelled", async () => {
	const bc = collect();
	const h = new AgentHost("mock", BUILTIN_AGENTS.mock, bc);
	const s = await h.newSession(process.cwd());
	h.prompt(s.sessionId, [{ type: "text", text: "run git status" }], "run git status");
	await bc.wait((m) => m.kind === "session" && m.data.pending?.length);
	h.cancel(s.sessionId);
	const end = await bc.wait((m) => m.kind === "event" && m.data.kind === "turn_end", 15000);
	assert.equal(end.data.stopReason, "cancelled");
	assert.equal(s.pending.size, 0);
	h.stop();
});

test("ACP host: account needs a session, uses the most recently opened one, and reports errors in the response", async () => {
	const bc = collect();
	const h = new AgentHost("mock", BUILTIN_AGENTS.mock, bc);
	await h.ensureStarted();
	assert.deepEqual(await h.account(), { needsSession: true }); // no session open yet

	await h.newSession(process.cwd());
	const second = await h.newSession(process.cwd());
	// spy which session account() asks the agent about
	const seen = [];
	const orig = h.conn.request.bind(h.conn);
	h.conn.request = (method, params) => {
		if (method === "_account/read") seen.push(params?.sessionId);
		return orig(method, params);
	};
	const r = await h.account();
	assert.deepEqual(seen, [second.sessionId]); // the most recently opened session, not the first
	assert.equal(r.account?.plan?.title, "Le Chat Pro");
	assert.equal(r.identity?.name, "Mock User");
	assert.equal(r.error, undefined);

	// a non-(-32601) failure comes back in the response instead of throwing
	h.conn.request = (method, params) => (method === "_account/read" ? Promise.reject(Object.assign(new Error("agent exploded"), { code: -32603 })) : orig(method, params));
	const r2 = await h.account();
	assert.equal(r2.account, null);
	assert.match(r2.error, /agent exploded/);

	// -32601 (extension not supported) still means "no account", not an error
	h.conn.request = (method, params) => (method === "_account/read" ? Promise.reject(Object.assign(new Error("unknown method"), { code: -32601 })) : orig(method, params));
	const r3 = await h.account();
	assert.equal(r3.account, null);
	assert.equal(r3.error, undefined);
	h.stop();
});

// Vibe 3.2.9 mixes up the tools of chats that open at the same moment: one then works in the other's folder.
test("chats open one after the other, also when one fails", async () => {
	const h = new AgentHost("mock", BUILTIN_AGENTS.mock, () => {});
	let open = 0;
	let most = 0;
	const order = [];
	h.ensureStarted = async () => {};
	h.conn = {
		request: async (method, { cwd }) => {
			most = Math.max(most, ++open);
			await new Promise((r) => setTimeout(r, 10));
			open--;
			order.push(cwd);
			if (cwd === "/b") throw new Error("refused");
			return { sessionId: cwd };
		},
	};
	const got = await Promise.allSettled(["/a", "/b", "/c"].map((cwd) => h.newSession(cwd)));
	assert.deepEqual(got.map((g) => g.status), ["fulfilled", "rejected", "fulfilled"]);
	assert.deepEqual([most, order], [1, ["/a", "/b", "/c"]]);
	assert.equal(got[2].value.cwd, "/c");
});
