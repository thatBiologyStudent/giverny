// OpenAI-compatible providers (OpenAI itself, aggregators like OpenRouter, local servers) live in
// Vibe's own config: [[providers]] entries plus [[models]] presets that reference them. Vibe merges
// those models into its model list, so they show up in Giverny's picker like any other model.
// This module adds, lists and removes the entries Giverny wrote (marked with a comment line);
// entries without the marker are the user's own and are left alone.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isProviderMark } from "./legacy.js";

const vibeHome = () => process.env.VIBE_HOME || path.join(os.homedir(), ".vibe");
export const configFile = () => path.join(vibeHome(), "config.toml");
export const PROVIDER_MARK = "# Added by Giverny (provider)";

const read = () => {
	try {
		return fs.readFileSync(configFile(), "utf8");
	} catch {
		return "";
	}
};
const tomlStr = (s) => JSON.stringify(String(s)); // a TOML basic string is a JSON string for this text
const unquote = (v) => {
	v = String(v ?? "").trim();
	if (v.startsWith('"')) {
		try {
			return JSON.parse(v);
		} catch {}
	}
	return v.replace(/^'|'$/g, "");
};

// The [[table]] blocks: where each starts and ends in the file's lines, with its fields raw.
function tableBlocks(text, table) {
	const lines = text.split(/\r?\n/);
	const out = [];
	let cur = null;
	lines.forEach((line, i) => {
		const t = line.trim();
		if (/^\[\[?[^\]]+\]\]?$/.test(t)) {
			if (cur) (cur.end = i), out.push(cur);
			cur = t === `[[${table}]]` ? { start: i, fields: {} } : null;
			return;
		}
		const m = cur && /^([A-Za-z_][\w-]*)\s*=\s*(.+)$/.exec(t);
		if (m) cur.fields[m[1]] = m[2];
	});
	if (cur) (cur.end = lines.length), out.push(cur);
	return { lines, list: out };
}
const marked = (lines, b) => isProviderMark(lines[b.start - 1]);

const num = (v) => {
	if (v === undefined || v === null || String(v).trim() === "") return undefined;
	const n = Number(unquote(v));
	return Number.isFinite(n) ? n : undefined;
};

/** Every [[providers]] entry in Vibe's config, with the [[models]] presets that reference it. */
export function listProviders() {
	const text = read();
	const providers = tableBlocks(text, "providers");
	const models = tableBlocks(text, "models");
	return providers.list.map((p) => {
		const name = unquote(p.fields.name || "");
		return {
			name,
			apiBase: unquote(p.fields.api_base || ""),
			apiKeyEnvVar: unquote(p.fields.api_key_env_var || ""),
			apiStyle: unquote(p.fields.api_style || ""),
			backend: unquote(p.fields.backend || ""),
			ours: marked(providers.lines, p),
			models: models.list
				.filter((m) => unquote(m.fields.provider || "") === name)
				.map((m) => ({ name: unquote(m.fields.name || ""), alias: unquote(m.fields.alias || ""), maxContextLength: num(m.fields.max_context_length), ours: marked(models.lines, m) })),
		};
	});
}

/** The [[models]] presets in Vibe's config, as picker-shaped entries (alias wins as the id). */
export function listProviderModels() {
	const { lines, list } = tableBlocks(read(), "models");
	return list
		.filter((m) => unquote(m.fields.name || ""))
		.map((m) => {
			const name = unquote(m.fields.name);
			const alias = unquote(m.fields.alias || "");
			return { id: alias || name, label: name, provider: unquote(m.fields.provider || ""), aliases: alias ? [name] : [], ours: marked(lines, m) };
		});
}

const cleanName = (n) =>
	String(n)
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);

/**
 * Adds a provider and its model presets to Vibe's config. Returns { name, created }.
 * body: { name, apiBase, apiKeyEnvVar?, models: [{ name, alias?, maxContextLength? }], replace? }
 * replace is the previous name when editing: its marked blocks are removed before the new ones are
 * appended, so an edit is a single write (the .bak copy still holds the config as it was).
 */
export function addProvider(body) {
	const name = cleanName(body?.name || "");
	if (!name) throw new Error("Use letters, digits, - and _ for the provider name.");
	const replacing = String(body.replace || "");
	let u;
	try {
		u = new URL(String(body.apiBase || ""));
	} catch {
		throw new Error("That is not a valid base URL.");
	}
	if (!/^https?:$/.test(u.protocol)) throw new Error("The base URL must be http or https.");
	const envVar = String(body.apiKeyEnvVar || "").trim();
	if (envVar && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envVar)) throw new Error("The environment variable name uses letters, digits and _.");
	const models = (Array.isArray(body.models) ? body.models : [])
		.map((m) => ({ name: String(m?.name || "").trim(), alias: String(m?.alias || "").trim(), maxContextLength: Number(m?.maxContextLength) || undefined }))
		.filter((m) => m.name);
	if (!models.length) throw new Error("Add at least one model (one per line).");
	if (listProviders().some((p) => p.name === name && p.name !== replacing)) throw new Error(`A provider called ${name} is already in Vibe's config.`);

	const out = [PROVIDER_MARK, "[[providers]]", `name = ${tomlStr(name)}`, `api_base = ${tomlStr(u.href.replace(/\/+$/, ""))}`];
	if (envVar) out.push(`api_key_env_var = ${tomlStr(envVar)}`);
	out.push('api_style = "openai"', 'backend = "generic"', "");
	for (const m of models) {
		out.push(PROVIDER_MARK, "[[models]]", `name = ${tomlStr(m.name)}`, `provider = ${tomlStr(name)}`);
		if (m.alias) out.push(`alias = ${tomlStr(m.alias)}`);
		if (m.maxContextLength) out.push(`max_context_length = ${m.maxContextLength}`);
		out.push("");
	}
	let text = read();
	if (replacing) text = removeFromText(text, replacing);
	fs.mkdirSync(vibeHome(), { recursive: true });
	if (text) fs.copyFileSync(configFile(), `${configFile()}.bak`);
	fs.writeFileSync(configFile(), `${text}${text && !text.endsWith("\n") ? "\n" : ""}${text ? "\n" : ""}${out.join("\n")}`);
	return { name, created: true };
}

/**
 * Pulls the model list from an OpenAI-compatible provider: GET {apiBase}/models with the API key as a
 * bearer token. Accepts the usual shapes ({ data: [{ id }] } or a plain [{ id }] array) and returns
 * the unique model ids, sorted. Throws a readable error when the endpoint cannot be read.
 */
export async function fetchProviderModels(apiBase, apiKey) {
	let u;
	try {
		u = new URL(String(apiBase || ""));
	} catch {
		throw new Error("That is not a valid base URL.");
	}
	if (!/^https?:$/.test(u.protocol)) throw new Error("The base URL must be http or https.");
	const endpoint = `${u.href.replace(/\/+$/, "")}/models`;
	let res;
	try {
		res = await fetch(endpoint, {
			headers: { Accept: "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
			signal: AbortSignal.timeout(20000),
		});
	} catch (e) {
		throw new Error(`Could not reach ${endpoint}: ${e.message}`);
	}
	if (!res.ok) throw new Error(`${endpoint} answered HTTP ${res.status}${res.status === 401 ? " (check the API key)" : ""}.`);
	let body;
	try {
		body = await res.json();
	} catch {
		throw new Error(`${endpoint} did not return JSON.`);
	}
	const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : null;
	if (!list) throw new Error(`${endpoint} returned no model list (expected { data: [{ id }] }).`);
	const ids = [...new Set(list.map((m) => String(m?.id || "").trim()).filter(Boolean))].sort();
	if (!ids.length) throw new Error(`${endpoint} returned an empty model list.`);
	return ids;
}

/** Removes the marked blocks of one of our providers from config text; returns the new text. */
export function removeFromText(text, name) {
	const providers = tableBlocks(text, "providers");
	const models = tableBlocks(text, "models");
	const p = providers.list.find((x) => unquote(x.fields.name || "") === name && marked(providers.lines, x));
	if (!p) throw new Error(`No provider called ${name} that Giverny added. Remove it from Vibe's config by hand.`);
	const lines = providers.lines;
	// A block runs up to the next table header; when the block that follows is ours too, the line
	// just before that header is its marker — back the span off it so the follower keeps its
	// marker. The spans never overlap, so the descending splices cannot shift each other.
	const spans = [{ start: p.start - 1, end: p.end }]; // the marker line goes too
	for (const m of models.list) if (unquote(m.fields.provider || "") === name && marked(models.lines, m)) spans.push({ start: m.start - 1, end: m.end });
	for (const s of spans) if (isProviderMark(lines[s.end - 1])) s.end--;
	spans.sort((a, b) => b.start - a.start);
	for (const s of spans) lines.splice(s.start, s.end - s.start);
	return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Removes one of Giverny's own providers and its model presets. The user's own entries stay. */
export function removeProvider(name) {
	const next = removeFromText(read(), name);
	fs.copyFileSync(configFile(), `${configFile()}.bak`);
	fs.writeFileSync(configFile(), next);
}
