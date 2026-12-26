import { test } from "node:test";
import assert from "node:assert/strict";
import { stalledTurn, waitState } from "../server/stall.js";

const user = { kind: "user", text: "go" };
const tool = (id = "c1", extra = {}) => ({ kind: "update", t: 1000, update: { sessionUpdate: "tool_call", toolCallId: id, status: "completed", ...extra } });
const say = (text) => ({ kind: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } });
const turn = (...evs) => [user, ...evs];

test("stalled: ends right after a tool call, or on an announced step", () => {
	assert.ok(stalledTurn(turn(say("Starting the build."), tool())));
	assert.ok(stalledTurn(turn(tool(), say("Build is alive. While it runs, the one thing I can't discover myself:"))));
	assert.ok(stalledTurn(turn(tool(), say("Found the Mezzanine signing folder — Android keys are there. Now checking whether the Windows build even uses an updater key, and what the release convention is."))));
	assert.ok(stalledTurn(turn(tool(), say("Committed. Let me start the Windows build in the background."))));
	assert.ok(stalledTurn(turn(tool(), say("Search is running in the background. Meanwhile, checking the build's progress."))));
});

test("not stalled: a finished answer, a question, or no tools at all", () => {
	assert.equal(stalledTurn(turn(tool(), say("**Merge finished.** All 19 conflicted files are resolved and the build passes."))), "");
	assert.equal(stalledTurn(turn(tool(), say("Where does the signing key live: a file, or an environment variable?"))), "");
	assert.equal(stalledTurn(turn(say("Let me know if you want more."))), "");
	assert.equal(stalledTurn(turn(tool(), say("Done. Let me know if you want the Android build too."))), "");
});

test("waitState finds a running wait and the subagents of this turn", () => {
	const log = turn(
		tool("s1", { _meta: { effect_kind: "subagent", child_session_id: "child-abc123" } }),
		{ kind: "update", t: 5000, update: { sessionUpdate: "tool_call", toolCallId: "w1", status: "in_progress", title: "Waiting for background work", _meta: { tool_name: "self.wait" } } },
	);
	assert.deepEqual(waitState(log), { waitingSince: 5000, children: ["child-abc123"] });
	log.push({ kind: "update", update: { sessionUpdate: "tool_call_update", toolCallId: "w1", status: "completed" } });
	assert.equal(waitState(log).waitingSince, 0);
});
