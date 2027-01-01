// The Claude Code plugin's background chats, in a temporary home — never the real ~/.claude.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { claudeChatIds } from "../server/claude-chats.js";

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), "giverny-claude-"));
const file = (h) => path.join(h, ".claude", "mistral-acp", "sessions.txt");

test("claudeChatIds: one id per line, duplicates collapse", () => {
	const h = home();
	try {
		fs.mkdirSync(path.dirname(file(h)), { recursive: true });
		fs.writeFileSync(file(h), "abc-123\nxyz_9\nabc-123\n");
		assert.deepEqual([...claudeChatIds(h)].sort(), ["abc-123", "xyz_9"]);
	} finally {
		fs.rmSync(h, { recursive: true, force: true });
	}
});

test("claudeChatIds: CRLF, blank lines and junk lines are skipped", () => {
	const h = home();
	try {
		fs.mkdirSync(path.dirname(file(h)), { recursive: true });
		fs.writeFileSync(file(h), "ok_1\r\n\r\n  padded  \r\nhas space\r\n# comment\r\nbad!char\r\nok-2\r\n");
		assert.deepEqual([...claudeChatIds(h)].sort(), ["ok-2", "ok_1", "padded"]);
	} finally {
		fs.rmSync(h, { recursive: true, force: true });
	}
});

test("claudeChatIds: a missing file or home is an empty set", () => {
	const h = home();
	try {
		assert.deepEqual([...claudeChatIds(h)], []);
		assert.deepEqual([...claudeChatIds(path.join(h, "nope"))], []);
	} finally {
		fs.rmSync(h, { recursive: true, force: true });
	}
});
