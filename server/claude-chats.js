// The chats the Claude Code plugin "mistral-acp" starts in the background. The plugin appends their
// session ids to ~/.claude/mistral-acp/sessions.txt (plain text, one id per line, append-only,
// duplicates possible, may be missing). Giverny only ever reads this file: those chats stay out of
// the sidebar and the search unless Settings › Projects switches them on.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ID = /^[A-Za-z0-9_-]+$/;

/** The session ids listed in <home>/.claude/mistral-acp/sessions.txt. Missing or unreadable file: an empty Set. */
export function claudeChatIds(home = os.homedir()) {
	try {
		const text = fs.readFileSync(path.join(home, ".claude", "mistral-acp", "sessions.txt"), "utf8");
		const ids = new Set();
		for (const line of text.split(/\r?\n/)) {
			const id = line.trim();
			if (id && ID.test(id)) ids.add(id);
		}
		return ids;
	} catch {
		return new Set();
	}
}
