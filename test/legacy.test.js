// Data another build of the app left in Vibe's folder or in a backup.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { findAttachment, isAppProfile, isCompactMark, isInboxHook, isProviderMark, isServerMark, isWorkFolder } from "../server/legacy.js";
import { syncSubagents } from "../server/profiles.js";
import { removeFromText } from "../server/vibe-providers.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-legtest-"));
after(() => fs.rmSync(home, { recursive: true, force: true }));

test("marks are recognised by shape, the user's own comments are not", () => {
	assert.ok(isProviderMark("# Added by Otherapp (provider)") && !isProviderMark("# Added by me for the lab, provider"));
	assert.ok(isServerMark("# Added by Otherapp") && !isServerMark("# My server"));
	assert.ok(isCompactMark("# Otherapp: auto-compact threshold (Settings)") && !isCompactMark("# auto-compact"));
	assert.ok(isAppProfile("# Written by Otherapp (profile v3). Delete this line") && isAppProfile("# Written by Otherapp for its orchestrator mode."));
	assert.ok(!isAppProfile("# Written by me") && !isAppProfile('display_name = "Mine"'));
	assert.ok(isInboxHook({ name: "otherapp-inbox", command: `curl http://127.0.0.1:1/hook/${"a".repeat(32)}/inbox` }) && !isInboxHook({ name: "my-inbox", command: "mail" }));
});

test("work folders of any build", () => {
	assert.ok(isWorkFolder(path.join(home, ".otherapp", "work"), home));
	for (const p of [path.join(home, "work"), path.join(home, ".otherapp"), path.join(home, "code", ".x", "work"), "", null]) assert.ok(!isWorkFolder(p, home), String(p));
});

test("attachments that moved are found in this app's folder", () => {
	const dir = path.join(home, ".giverny", "attachments");
	fs.mkdirSync(path.join(dir, "2026", "ab"), { recursive: true });
	const here = path.join(dir, "2026", "ab", "a.pdf");
	fs.writeFileSync(here, "x");
	const old = path.join(home, ".otherapp", "attachments", "2026", "ab", "a.pdf");
	assert.equal(findAttachment(old, dir), here);
	assert.equal(findAttachment(old.replace("a.pdf", "b.pdf"), dir), old.replace("a.pdf", "b.pdf"));
	fs.mkdirSync(path.dirname(old), { recursive: true });
	fs.writeFileSync(old, "y");
	assert.equal(findAttachment(old, dir), old); // still there: the original wins
});

test("another build's subagent file is taken over only when there is a model to write", () => {
	const file = path.join(home, "agents", "explore.toml");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, "# Written by Otherapp for its subagent model setting.\n");
	syncSubagents(home, "");
	assert.ok(fs.existsSync(file));
	syncSubagents(home, "m1");
	assert.match(fs.readFileSync(file, "utf8"), /^# Written by Giverny[\s\S]*m1/);
});

test("a provider another build added can be removed", () => {
	const text = '# Added by Otherapp (provider)\n[[providers]]\nname = "p"\n\n# Added by Otherapp (provider)\n[[models]]\nname = "m"\nprovider = "p"\n\n[[models]]\nname = "mine"\n';
	assert.equal(removeFromText(text, "p").trim(), '[[models]]\nname = "mine"');
});
