// Hosted MCP servers that sign in with OAuth (Vercel, Notion, Linear…) have to live in Vibe's own
// config: servers the app passes per session cannot sign in. This adds them to ~/.vibe/config.toml as
// [[mcp_servers]] entries with auth = { type = "oauth" }, the same entries Vibe's `/mcp add` writes,
// and lists or removes the ones in that file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isServerMark } from "./legacy.js";

const vibeHome = () => process.env.VIBE_HOME || path.join(os.homedir(), ".vibe");
export const configFile = () => path.join(vibeHome(), "config.toml");

const read = () => {
	try {
		return fs.readFileSync(configFile(), "utf8");
	} catch {
		return "";
	}
};
const tomlStr = (s) => JSON.stringify(String(s)); // a TOML basic string is a JSON string for this text
const unquote = (v) => {
	v = v.trim();
	if (v.startsWith('"')) {
		try {
			return JSON.parse(v);
		} catch {}
	}
	return v.replace(/^'|'$/g, "");
};

// The [[mcp_servers]] blocks: where each starts and ends in the file's lines, with name/url/transport.
function blocks(text) {
	const lines = text.split(/\r?\n/);
	const out = [];
	let cur = null;
	lines.forEach((line, i) => {
		const t = line.trim();
		if (/^\[\[?[^\]]+\]\]?$/.test(t)) {
			if (cur) (cur.end = i), out.push(cur);
			cur = t === "[[mcp_servers]]" ? { start: i, fields: {} } : null;
			return;
		}
		const m = cur && /^([A-Za-z_][\w-]*)\s*=\s*(.+)$/.exec(t);
		if (m) cur.fields[m[1]] = m[2];
	});
	if (cur) (cur.end = lines.length), out.push(cur);
	return { lines, list: out };
}

export function listVibeServers() {
	return blocks(read()).list.map((b) => ({
		name: unquote(b.fields.name || ""),
		url: b.fields.url ? unquote(b.fields.url) : "",
		transport: b.fields.transport ? unquote(b.fields.transport) : "",
		oauth: /type\s*=\s*["']oauth["']/.test(b.fields.auth || ""),
	}));
}

const cleanName = (n) =>
	String(n)
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);

// Returns { name, created }. An entry with the same URL is reused (signing in again is then enough).
export function addOAuthServer({ name, url }) {
	let u;
	try {
		u = new URL(url);
	} catch {
		throw new Error("That is not a valid URL.");
	}
	if (u.protocol !== "https:") throw new Error("Only https servers can be added this way.");
	const existing = listVibeServers();
	const same = existing.find((s) => s.url.replace(/\/+$/, "") === u.href.replace(/\/+$/, ""));
	if (same) return { name: same.name, created: false };
	let n = cleanName(name) || "mcp";
	const taken = new Set(existing.map((s) => s.name));
	for (let i = 2; taken.has(n); i++) n = `${cleanName(name) || "mcp"}-${i}`;
	const text = read();
	const block = ["[[mcp_servers]]", `name = ${tomlStr(n)}`, `transport = "streamable-http"`, `url = ${tomlStr(url)}`, `auth = { type = "oauth", scopes = [] }`, ""].join("\n");
	fs.mkdirSync(vibeHome(), { recursive: true });
	if (text) fs.copyFileSync(configFile(), `${configFile()}.bak`);
	fs.writeFileSync(configFile(), `${text}${text && !text.endsWith("\n") ? "\n" : ""}${text ? "\n" : ""}# Added by Giverny\n${block}`);
	return { name: n, created: true };
}

export function removeVibeServer(name) {
	const { lines, list } = blocks(read());
	const b = list.find((x) => unquote(x.fields.name || "") === name);
	if (!b) throw new Error(`No MCP server called ${name} in Vibe's config.`);
	let start = b.start;
	if (isServerMark(lines[start - 1])) start--;
	let end = b.end;
	// Keep the comments or blank lines that belong to the next table.
	while (end > b.start + 1 && /^\s*(#.*)?$/.test(lines[end - 1])) end--;
	fs.copyFileSync(configFile(), `${configFile()}.bak`);
	lines.splice(start, end - start);
	fs.writeFileSync(configFile(), lines.join("\n").replace(/\n{3,}/g, "\n\n"));
}
