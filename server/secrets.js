// Keeps API keys, the sync password and MCP server settings encrypted in settings.json.
// The desktop app holds a random data key, protected by the system (Keychain on macOS, DPAPI on Windows),
// and hands it over through stdin at the start: not in the environment, which other programs can read.
// Without the desktop app (node server/index.js) there is no key, and settings.json is only closed to other users.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";

let key = null;
export function useKey(b64) {
	const k = Buffer.from(String(b64 || ""), "base64");
	key = k.length === 32 ? k : null;
}
if (process.env.GIVERNY_KEY_STDIN) {
	delete process.env.GIVERNY_KEY_STDIN;
	try {
		useKey(fs.readFileSync(0, "utf8").trim());
	} catch {}
}
export const hasKey = () => !!key;

const PREFIX = "v1:";
export function seal(value) {
	const iv = randomBytes(12);
	const c = createCipheriv("aes-256-gcm", key, iv);
	const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
	return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
/** The value, or null when it cannot be opened (no key, another key, damaged). */
export function open(text) {
	try {
		if (!key || !String(text).startsWith(PREFIX)) return null;
		const b = Buffer.from(text.slice(PREFIX.length), "base64");
		const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
		d.setAuthTag(b.subarray(12, 28));
		return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
	} catch {
		return null;
	}
}
