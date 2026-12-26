// The official MCP Registry (registry.modelcontextprotocol.io): search it, and turn an entry into the
// app's MCP server settings. What a server needs (API keys, paths…) becomes a list of fields to fill in;
// "{{field}}" marks where each value goes in the command, environment or headers.
import { execFile } from "node:child_process";

const API = "https://registry.modelcontextprotocol.io/v0/servers";
const win = process.platform === "win32";

async function fetchPage(q, cursor) {
	const u = new URL(API);
	u.searchParams.set("version", "latest");
	u.searchParams.set("limit", "100");
	if (q) u.searchParams.set("search", q);
	if (cursor) u.searchParams.set("cursor", cursor);
	const r = await fetch(u, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
	if (!r.ok) throw new Error(`The MCP registry answered ${r.status}.`);
	return r.json();
}
// Where a company or GitHub account publishes its own servers ("com.notion/mcp", "io.github.github/…").
const OWN_NAMESPACES = ["com", "io.github", "ai", "dev", "io", "app", "so", "co"];

export async function searchRegistry(q = "", cursor = "") {
	q = String(q).trim();
	const word = /^[a-z0-9-]{2,40}$/i.test(q) ? q.toLowerCase() : "";
	// A common word ("github") matches thousands of names, and the publisher's own server may be pages
	// away; on a new search, also look in the namespaces the publisher would use.
	const [main, ...own] = await Promise.all([fetchPage(q, cursor), ...(word && !cursor ? OWN_NAMESPACES.map((ns) => fetchPage(`${ns}.${word}/`).catch(() => ({ servers: [] }))) : [])]);
	const seen = new Set();
	const servers = [...own.flatMap((j) => j.servers || []), ...(main.servers || [])]
		.map((e) => e.server)
		.filter((s) => s && !seen.has(s.name) && seen.add(s.name))
		.map(toEntry)
		.filter((e) => e.options.length);
	return { servers: rank(servers, q), nextCursor: main.metadata?.nextCursor || null };
}

// The registry matches the query anywhere in the name and does not rank, so "vercel" lists dozens of
// apps hosted on *.vercel.app before Vercel's own server. Put the publisher's and exact matches first.
export function rank(servers, q) {
	const t = String(q || "").trim().toLowerCase();
	if (!t) return servers;
	const score = (s) => {
		const last = s.id.split("/").pop().toLowerCase();
		const title = s.title.toLowerCase();
		const words = (x) => x.split(/[^a-z0-9]+/).filter(Boolean);
		if (s.owner.toLowerCase() === t) return 0;
		if (last === t || title === t || words(last).includes(t) || words(title).includes(t)) return 1;
		if (last.includes(t) || title.includes(t)) return 2;
		if (s.description.toLowerCase().includes(t)) return 3;
		return 4;
	};
	return servers.map((s, i) => [score(s), i, s]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

// A readable name when the entry has no title: "com.vercel/vercel-mcp" → "Vercel", "com.notion/mcp" → "Notion".
export function titleOf(name) {
	const [ns = "", last = ""] = String(name).split("/");
	let base = last.replace(/(^|[-_])(mcp|server|mcp-server)(?=$|[-_])/gi, "$1").replace(/^[-_]+|[-_]+$/g, "").replace(/[-_]{2,}/g, "-");
	if (!base) base = ns.split(".").pop() || last;
	const SMALL = { ai: "AI", api: "API", mcp: "MCP", sdk: "SDK", ui: "UI", db: "DB", sql: "SQL", aws: "AWS", gcp: "GCP", pr: "PR", cli: "CLI" };
	return base
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((w) => SMALL[w.toLowerCase()] || (w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w))
		.join(" ");
}

// "com.vercel" → vercel.com, "io.github.vercel" → github.com/vercel. The registry verifies these
// namespaces (DNS or GitHub sign-in), so they say who published the server.
export function publisherOf(name) {
	const ns = String(name).split("/")[0].split(".");
	if (ns[0] === "io" && ns[1] === "github" && ns[2]) return { publisher: `github.com/${ns.slice(2).join(".")}`, owner: ns[ns.length - 1] };
	return { publisher: [...ns].reverse().join("."), owner: ns[ns.length - 1] || "" };
}

// "com.githubcard/mcp" → "githubcard": a generic last part gives way to the publisher's name.
const slug = (name) => {
	const [ns = "", last = ""] = String(name).split("/");
	const trimmed = last.replace(/(^|[-_])(mcp|server|mcp-server)(?=$|[-_])/gi, "$1").replace(/^[-_]+|[-_]+$/g, "");
	const pick = trimmed || ns.split(".").pop() || last;
	return clean(pick);
};
const clean = (name) => String(name).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "mcp";
// "{var}" placeholders in a value become fields, using the entry's variables block for descriptions.
function placeholders(value, variables, fields, prefix) {
	return String(value ?? "").replace(/\{([A-Za-z0-9_.-]+)\}/g, (_, v) => {
		const key = `${prefix}${v}`;
		const meta = variables?.[v] || {};
		if (!fields.some((f) => f.key === key)) fields.push({ key, label: v, description: meta.description || "", secret: !!meta.isSecret, required: meta.isRequired !== false, default: meta.default || "", choices: meta.choices || null });
		return `{{${key}}}`;
	});
}
function argList(list, fields, prefix) {
	const out = [];
	for (const a of list || []) {
		let value = a.value ?? a.default;
		if (value === undefined || value === null || value === "") {
			if (!a.isRequired) continue;
			const key = `${prefix}${a.name || a.valueHint || `arg${out.length}`}`;
			fields.push({ key, label: a.name || a.valueHint || "argument", description: a.description || "", secret: !!a.isSecret, required: true, default: "" });
			value = `{{${key}}}`;
		} else value = placeholders(value, a.variables, fields, prefix);
		if (a.type === "named") {
			if (a.name?.startsWith("-") && value !== "") out.push(a.name.includes("=") ? `${a.name}${value}` : a.name, value);
			else out.push(a.name);
		} else out.push(value);
	}
	return out.filter((x) => x !== undefined && x !== "");
}
function envFields(vars, fields) {
	const env = {};
	for (const v of vars || []) {
		if (!v.name) continue;
		if (v.value) env[v.name] = placeholders(v.value, v.variables, fields, "");
		else {
			fields.push({ key: v.name, label: v.name, description: v.description || "", secret: !!v.isSecret, required: !!v.isRequired, default: v.default || "", choices: v.choices || null });
			env[v.name] = `{{${v.name}}}`;
		}
	}
	return env;
}

export function toEntry(s) {
	const options = [];
	for (const p of s.packages || []) {
		if (p.transport && p.transport.type !== "stdio") continue;
		const fields = [];
		const env = envFields(p.environmentVariables, fields);
		const runtimeArgs = argList(p.runtimeArguments, fields, "rt.");
		const pkgArgs = argList(p.packageArguments, fields, "arg.");
		let o = null;
		if (p.registryType === "npm") {
			const spec = `${p.identifier}${p.version ? `@${p.version}` : ""}`;
			const args = ["-y", ...runtimeArgs.filter((a) => a !== "-y"), spec, ...pkgArgs];
			// npx is a .cmd script on Windows, which needs cmd to start it.
			o = { kind: "npm", label: `npm · ${spec}`, needs: "node", template: win ? { type: "stdio", command: "cmd", args: ["/c", "npx", ...args], env } : { type: "stdio", command: "npx", args, env } };
		} else if (p.registryType === "pypi") {
			const spec = `${p.identifier}${p.version ? `==${p.version}` : ""}`;
			o = { kind: "pypi", label: `PyPI · ${spec}`, needs: "uv", template: { type: "stdio", command: "uvx", args: [...runtimeArgs, spec, ...pkgArgs], env } };
		} else if (p.registryType === "oci") {
			const image = p.identifier.includes(":") || !p.version ? p.identifier : `${p.identifier}:${p.version}`;
			const forward = Object.keys(env).flatMap((k) => ["-e", k]);
			o = { kind: "docker", label: `Docker · ${image}`, needs: "docker", template: { type: "stdio", command: "docker", args: ["run", "-i", "--rm", ...forward, ...runtimeArgs, image, ...pkgArgs], env } };
		}
		if (o) options.push({ ...o, fields });
	}
	for (const r of s.remotes || []) {
		if (r.type !== "streamable-http") continue; // the agent takes HTTP MCP servers; SSE-only ones are left out
		const fields = [];
		const url = placeholders(r.url, r.variables, fields, "url.");
		const headers = {};
		for (const hd of r.headers || []) {
			if (!hd.name) continue;
			const before = fields.length;
			if (hd.value) headers[hd.name] = placeholders(hd.value, hd.variables, fields, `${hd.name}.`);
			else {
				fields.push({ key: `header.${hd.name}`, label: hd.name, description: "", secret: true, required: true, default: "" });
				headers[hd.name] = `{{header.${hd.name}}}`;
			}
			// The header's own description says what to paste; an optional header is left out when its field is empty.
			for (const f of fields.slice(before)) {
				f.description ||= hd.description || "";
				f.required = !!hd.isRequired;
				f.secret = f.secret || hd.isSecret !== false;
				f.header = hd.name;
			}
		}
		options.push({ kind: "remote", label: `Hosted · ${new URL(r.url.replace(/\{[^}]*\}/g, "x")).host}`, needs: null, template: { type: "http", url, headers }, fields });
	}
	return {
		id: s.name,
		name: slug(s.name),
		...publisherOf(s.name),
		icon: (s.icons || []).find((i) => String(i.src || "").startsWith("https://") && /png|jpe?g|svg|webp|ico/i.test(`${i.mimeType || ""} ${i.src}`))?.src || "",
		title: s.title || titleOf(s.name),
		description: s.description || "",
		version: s.version || "",
		repo: s.repository?.url || "",
		website: s.websiteUrl || "",
		options,
	};
}

// Which runtimes the local options need are installed: npx (Node), uvx (uv), docker.
let runtimes = null;
const has = (cmd) => new Promise((resolve) => execFile(win ? "where" : "which", [cmd], { windowsHide: true }, (err) => resolve(!err)));
export async function localRuntimes(fresh = false) {
	if (!runtimes || fresh) runtimes = { node: await has("npx"), uv: await has("uvx"), docker: await has("docker") };
	return runtimes;
}
