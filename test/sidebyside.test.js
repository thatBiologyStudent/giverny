// The running app: branching chats, sessions in their own copy of a project, and the Git view's routes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { matchMessages } from "../server/agents.js";

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "giverny-side-")));
const project = path.join(tmp, "herons");
let server;
let base;
const api = async (method, url, body) => {
	const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", "X-Giverny": "1" }, body: body && JSON.stringify(body) });
	const j = await r.json();
	if (!r.ok) throw new Error(j.error);
	return j;
};
const git = (action, more = {}) => api("POST", "/api/git", { cwd: project, action, ...more });
before(async () => {
	fs.mkdirSync(project);
	fs.writeFileSync(path.join(tmp, ".gitconfig"), "[user]\n\tname = Test\n\temail = test@example.invalid\n");
	const port = await new Promise((r) => {
		const s = net.createServer().listen(0, "127.0.0.1", () => {
			const { port } = s.address();
			s.close(() => r(port));
		});
	});
	base = `http://127.0.0.1:${port}`;
	server = spawn(process.execPath, [path.join(app, "server", "index.js"), "--mock", "--port", String(port), "--no-open"], { env: { ...process.env, HOME: tmp, USERPROFILE: tmp, VIBE_HOME: path.join(tmp, "vibe"), ACP_MOCK_DIR: path.join(tmp, "mock"), GIT_CONFIG_GLOBAL: path.join(tmp, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1" }, stdio: "ignore" });
	for (let i = 0; i < 100; i++) {
		if (await fetch(base).then(() => true, () => false)) return;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error("The server did not start.");
});
after(async () => {
	const gone = new Promise((r) => server.once("exit", r));
	server.kill();
	await gone;
	fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const log = (id) => api("GET", `/api/sessions/${id}/log`);
async function say(id, text) {
	await api("POST", `/api/sessions/${id}/prompt`, { text, prompt: [{ type: "text", text }], files: [] });
	for (let i = 0; i < 200; i++) {
		const { session } = await log(id);
		for (const p of session.pending) await api("POST", `/api/sessions/${id}/respond`, { rpcId: p.rpcId, result: { outcome: { outcome: "selected", optionId: "allow_once" } } }).catch(() => {});
		if (!session.busy) return;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error("The turn did not end.");
}
const user = async (id) => (await log(id)).log.filter((e) => e.kind === "user" || e.update?.sessionUpdate === "user_message_chunk").map((e) => e.text ?? e.update.content.text);

test("a branch knows the chat up to a message; the first chat stays", async () => {
	const { session: a } = await api("POST", "/api/sessions", { space: "code", cwd: project });
	await api("POST", `/api/sessions/${a.sessionId}/config`, { configId: "thinking", value: "high" });
	await say(a.sessionId, "first question");
	await say(a.sessionId, "second question");
	const { ids } = await api("POST", `/api/sessions/${a.sessionId}/message-ids`, {}); // looked up, as Vibe does not report them
	const before = Object.values(ids);
	const length = (await log(a.sessionId)).log.length;
	assert.equal(before.length, 2);
	await assert.rejects(api("POST", `/api/sessions/${a.sessionId}/fork`, { messageId: null }), /cannot be branched/);
	const { session: b } = await api("POST", `/api/sessions/${a.sessionId}/fork`, { messageId: before[1] });
	assert.notEqual(b.sessionId, a.sessionId);
	assert.match((await user(b.sessionId)).join("|"), /first question/);
	assert.doesNotMatch((await user(b.sessionId)).join("|"), /second question/);
	assert.equal(b.configOptions.find((o) => o.id === "thinking").currentValue, "high");
	assert.equal(b.branchOf.id, a.sessionId);
	assert.match(b.title, /\(branch\)$/);
	await say(b.sessionId, "another way");
	assert.equal((await log(a.sessionId)).log.length, length);
	const { session: z } = await api("POST", `/api/sessions/${a.sessionId}/fork`, { messageId: before[0] });
	assert.deepEqual(await user(z.sessionId), []); // nothing before the first message
	assert.equal(z.configOptions.find((o) => o.id === "thinking").currentValue, "high");
	const { session: c } = await api("POST", `/api/sessions/${b.sessionId}/fork`, {});
	assert.match((await user(c.sessionId)).join("|"), /first question.*another way/s);
	assert.match(c.title, /\(branch 3\)$/);
	assert.ok((await api("GET", "/api/agents/mock/history")).sessions.find((x) => x.sessionId === b.sessionId).branchOf);
});
test("a session in its own copy, from the first commit to bringing it back", async () => {
	await assert.rejects(api("POST", "/api/sessions", { space: "code", cwd: project, copy: true, name: "x" }), /not a Git repository/);
	fs.writeFileSync(path.join(project, "a.txt"), "one\n");
	assert.equal((await git("init")).info.repo, true);
	await git("stage", { paths: ["a.txt"] });
	assert.equal((await git("commit", { message: "First" })).info.files.length, 0);
	const { session: s } = await api("POST", "/api/sessions", { space: "code", cwd: project, copy: true, name: "Count the herons" });
	assert.equal(s.copy.branch, "giverny/count-the-herons");
	assert.equal(s.copy.project, project);
	assert.ok(s.cwd.startsWith(tmp) && s.cwd.includes(`${path.sep}worktrees${path.sep}`));
	assert.ok((await log(s.sessionId)).log.some((e) => e.kind === "note" && /its own copy of herons/.test(e.text)));
	const config = await api("GET", "/api/config");
	assert.ok(config.recentProjects.includes(project) && !config.recentProjects.includes(s.cwd));
	fs.writeFileSync(path.join(s.cwd, "b.txt"), "two\n");
	const there = (action, more = {}) => api("POST", "/api/git", { cwd: s.cwd, action, ...more });
	await assert.rejects(there("bring-back"), /Commit the changes in this copy first/);
	await assert.rejects(there("remove-copy"), /1 uncommitted file/);
	await there("stage", { paths: ["b.txt"] });
	const { info } = await there("commit", { message: "Add b" });
	assert.deepEqual([info.copy.commits, info.copy.base], [1, "main"]);
	const list = (await api("GET", `/api/git?cwd=${encodeURIComponent(project)}`)).copies;
	assert.deepEqual(list.map((c) => [c.cwd, c.commits, c.branch]), [[s.cwd, 1, "giverny/count-the-herons"]]);
	await there("bring-back");
	assert.equal(fs.readFileSync(path.join(project, "b.txt"), "utf8"), "two\n");
	await there("remove-copy");
	assert.equal(fs.existsSync(s.cwd), false);
	await assert.rejects(log(s.sessionId));
	await assert.rejects(api("POST", "/api/sessions", { sessionId: s.sessionId, cwd: s.cwd, space: "code" }), /copy of herons that has been removed/);
	await assert.rejects(git("bring-back"), /not a copy/);
});
test("files do not change under a working agent", async () => {
	const { session: s } = await api("POST", "/api/sessions", { space: "code", cwd: project });
	fs.writeFileSync(path.join(project, "a.txt"), "changed\n");
	await api("POST", `/api/sessions/${s.sessionId}/prompt`, { text: "run git status", prompt: [{ type: "text", text: "run git status" }], files: [] });
	await assert.rejects(git("discard", { paths: ["a.txt"] }), /agent is working/);
	await assert.rejects(git("switch", { name: "x", create: true }), /agent is working/);
	await api("POST", `/api/sessions/${s.sessionId}/cancel`, {});
	for (let i = 0; i < 50 && (await log(s.sessionId)).session.busy; i++) await new Promise((r) => setTimeout(r, 100));
	const r = await git("discard", { paths: ["a.txt"] });
	assert.equal(r.info.files.length, 0);
	assert.ok(r.kept.startsWith(tmp) && r.kept.includes(`${path.sep}discarded${path.sep}`));
});
test("messages find their ids by text, the last first", () => {
	const ev = [{ text: "yes" }, { text: "/compact" }, { text: "yes" }, { text: "Continue", auto: true }, { text: "look at this" }];
	matchMessages(ev, [{ id: "1", texts: ["guidance", "yes"] }, { id: "2", texts: ["yes"] }, { id: "3", texts: ["[Giverny] Your turn ended"] }, { id: "4", texts: ["look at this\n<file>"] }]);
	assert.deepEqual(ev.map((e) => e.messageId), ["1", undefined, "2", undefined, "4"]);
});
