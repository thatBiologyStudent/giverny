// Orchestrator mode: the task subagent profiles and the orchestrator agent profile (temp folder).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ORCH_AGENT, syncOrchestrator } from "../server/profiles.js";
import { orchGuidance } from "../server/settings.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-orch-"));
const dir = () => path.join(home, "agents");
const read = (f) => fs.readFileSync(path.join(dir(), f), "utf8");
const tasks = (model) => [
	{ id: "code", name: "Coding", description: "Implementing features", model },
	{ id: "test", name: "Testing", description: "Running tests", model: "" },
];

test("task profiles are written for mapped tasks only, plus the orchestrator agent", () => {
	syncOrchestrator(home, { enabled: true, tasks: tasks("nano-model") });
	const code = read("task-code.toml");
	assert.match(code, /^# Written by Giverny for its orchestrator mode\./);
	assert.match(code, /agent_type = "subagent"/);
	assert.match(code, /active_model = "nano-model"/);
	assert.match(code, /display_name = "Orchestrator: Coding"/);
	assert.ok(!fs.existsSync(path.join(dir(), "task-test.toml"))); // no model: no profile

	const agent = read(`${ORCH_AGENT}.toml`);
	assert.match(agent, /display_name = "Giverny \(orchestrator\)"/);
	assert.match(agent, /You are the orchestrator/);
	assert.match(agent, /config_name "task-code"/); // the orchestrator is told the subagent type
	assert.match(agent, /agents\.spawn/); // the delegation tool is named, not "the task tool"
	assert.match(agent, /Review everything a subagent hands back/);
	assert.doesNotMatch(agent, /task-test/); // unmapped tasks are not advertised
});

test("changing the table rewrites ours, removes stale profiles, leaves the user's files", () => {
	// The user edits a profile: the header goes, and we must not touch it again.
	fs.writeFileSync(path.join(dir(), "task-code.toml"), 'display_name = "My code agent"\nactive_model = "mine"\n');
	syncOrchestrator(home, { enabled: true, tasks: [{ id: "test", name: "Testing", description: "Running tests", model: "glm" }] });
	assert.equal(read("task-code.toml"), 'display_name = "My code agent"\nactive_model = "mine"\n'); // untouched
	assert.match(read("task-test.toml"), /active_model = "glm"/);
	const agent = read(`${ORCH_AGENT}.toml`);
	assert.match(agent, /config_name "task-test"/);
	assert.doesNotMatch(agent, /task-code/);

	// Emptying the table removes our task profiles but keeps the agent profile (per-session toggle).
	syncOrchestrator(home, { enabled: false, tasks: [] });
	assert.ok(!fs.existsSync(path.join(dir(), "task-test.toml")));
	assert.ok(fs.existsSync(path.join(dir(), `${ORCH_AGENT}.toml`)));
	assert.match(read(`${ORCH_AGENT}.toml`), /no tasks are mapped to a model right now/);
	assert.equal(read("task-code.toml"), 'display_name = "My code agent"\nactive_model = "mine"\n'); // still untouched
});

test("bad task ids are skipped", () => {
	syncOrchestrator(home, { enabled: true, tasks: [{ id: "../evil", name: "Evil", model: "m" }, { id: "ok-1", name: "Ok", model: "m" }] });
	assert.ok(!fs.existsSync(path.join(dir(), "task-..evil.toml")));
	assert.ok(fs.existsSync(path.join(dir(), "task-ok-1.toml")));
});

test("orchGuidance lists every mapped task with its config name and model", () => {
	const text = orchGuidance({ enabled: true, tasks: [
		{ id: "code", name: "Coding", description: "Implementing features and fixing bugs in code", model: "mistral-5-0-nano" },
		{ id: "test", name: "Testing", description: "Writing and running tests", model: "" }, // no model: no line
		{ id: "research", name: "Research", description: "Reading codebases and the web", model: "glm-4" },
		{ id: "../evil", name: "Evil", description: "no profile for this id", model: "m" }, // no profile: no line
	] });
	// The framing sentences stay.
	assert.match(text, /Orchestrator mode is on: you are the orchestrator/);
	assert.match(text, /delegate it right away with agents\.spawn instead of doing it yourself/);
	assert.match(text, /one-line edits, quick lookups, or work that matches no row/);
	assert.match(text, /when you hand something off\s+and when it comes back/);
	// One line per mapped row, with the config name and the model.
	assert.match(text, /Coding: agents\.spawn config_name "task-code" \(model mistral-5-0-nano\)\. Implementing features and fixing bugs in code/);
	assert.match(text, /Research: agents\.spawn config_name "task-research" \(model glm-4\)\. Reading codebases and the web/);
	assert.doesNotMatch(text, /task-test/); // unmapped rows are not advertised
	assert.doesNotMatch(text, /task-\.\./);
});

test("orchGuidance says so when no task has a model", () => {
	const text = orchGuidance({ enabled: true, tasks: [{ id: "code", name: "Coding", description: "x", model: "" }] });
	assert.match(text, /No task is mapped to a model right now/);
	assert.doesNotMatch(text, /config_name "task-/);
	assert.match(orchGuidance({}), /No task is mapped to a model right now/); // no table at all
});
