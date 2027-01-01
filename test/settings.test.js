// Settings library: permission rules and the hooks.toml round-trip (in a temporary VIBE_HOME).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.VIBE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-vibe-"));
const lib = await import("../server/settings.js");

test("permission rules: allow by pattern, deny wins, kind filters", () => {
	const rules = [
		{ decision: "allow", kind: "execute", pattern: "git*" },
		{ decision: "deny", kind: "execute", pattern: "*push*" },
		{ decision: "allow", kind: "read", pattern: "*" },
	];
	assert.equal(lib.matchRules(rules, { kind: "execute", rawInput: { command: "git status" } }), "allow");
	assert.equal(lib.matchRules(rules, { kind: "execute", rawInput: { command: "git push" } }), "deny");
	assert.equal(lib.matchRules(rules, { kind: "execute", rawInput: { command: "rm -rf x" } }), null);
	assert.equal(lib.matchRules(rules, { kind: "edit", rawInput: { path: "a.js" } }), null);
	assert.equal(lib.matchRules(rules, { kind: "read", rawInput: { path: "a.js" } }), "allow");
});

test("hooks.toml round-trip keeps quotes and backslashes", () => {
	const hooks = [{ name: "fmt", type: "post_tool", command: 'npx prettier --write "C:\\temp\\x"', match: "edit*", timeout: 30 }];
	lib.writeHooks(hooks);
	const back = lib.readHooks().hooks;
	assert.deepEqual(back, hooks);
	assert.throws(() => lib.writeHooks([{ name: "x", type: "nope", command: "y" }]));
});

test("memory lines append to AGENTS.md", () => {
	lib.rememberLine("user", null, "Use tabs");
	lib.rememberLine("user", null, "Run tests");
	assert.match(lib.readInstructions("user").text, /- Use tabs\n- Run tests\n$/);
});

test("computer use is off by default and keeps the blocked list", () => {
	const st = lib.DEFAULT_SETTINGS;
	assert.equal(st.computer.code, false);
	assert.equal(st.computer.work, false);
	assert.equal(st.computer.locatorModel, "zai-glm-5-3-flash");
	assert.ok(st.computer.blocked.includes("powershell"));
});

test("showClaudeCodeChats is off by default", () => {
	assert.equal(lib.DEFAULT_SETTINGS.showClaudeCodeChats, false);
});
