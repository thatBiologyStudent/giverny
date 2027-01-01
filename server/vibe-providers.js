// OpenAI-compatible providers (OpenAI itself, aggregators like OpenRouter, local servers) live in
// Vibe's own config: [[providers]] entries plus [[models]] presets that reference them. Vibe merges
// those models into its model list, so they show up in Giverny's picker like any other model.
// Vibe rewrites config.toml by itself and drops every comment, markers included, so a marker line
// alone cannot tell our entries from the user's. The names Giverny added are therefore also kept in
// providers.json in the app's data folder: a provider is "ours" when its block carries the marker
// or its name is in that list (its models are ours too, matched by provider name). Editing and
// removing work for every provider the user asks for in the UI, marked or not — automatic sync
// still only ever touches the ones that are ours.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isProviderMark } from "./legacy.js";
import { APP_DIR } from "./settings.js";

const vibeHome = () => process.env.VIBE_HOME || path.join(os.homedir(), ".vibe");
export const configFile = () => path.join(vibeHome(), "config.toml");
export const PROVIDER_MARK = "# Added by Giverny (provider)";

// The names Giverny added, kept outside Vibe's config (which Vibe rewrites without comments).
// A missing or broken file means an empty list.
const registryFile = () => path.join(APP_DIR, "providers.json");
function ourNames() {
	try {
		const list = JSON.parse(fs.readFileSync(registryFile(), "utf8"));
		return new Set((Array.isArray(list) ? list : []).map(String));
	} catch {
		return new Set();
	}
}
function saveOurNames(names) {
	fs.mkdirSync(APP_DIR, { recursive: true });
	fs.writeFileSync(registryFile(), `${JSON.stringify([...names].sort(), null, 2)}\n`);
}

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

const num = (v) => {
	if (v === undefined || v === null || String(v).trim() === "") return undefined;
	const n = Number(unquote(v));
	return Number.isFinite(n) ? n : undefined;
};

const cleanName = (n) =>
	String(n)
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);

// A table header: [[providers]], [models], [providers.details], … (a trailing comment is allowed).
// Group 1 is the second "[" of an array-of-tables header, group 2 the dotted name.
const HEADER_RE = /^\[(\[)?([^\]]+?)\]\]?\s*(#.*)?$/;

// One pass over config.toml: every [[providers]] and [[models]] block with its line span (a block
// runs to the next table header of any kind) and whether a nested table belongs to it (a following
// header like [providers.details] or [[models.x]] attaches to the most recent block of that family).
function scanConfig(text) {
	const lines = text.split(/\r?\n/);
	const blocks = [];
	let open = null; // the block whose span is still open
	let lastP = null; // the most recent block of each family (nested headers attach to it)
	let lastM = null;
	lines.forEach((line, i) => {
		const hm = HEADER_RE.exec(line.trim());
		if (!hm) return;
		const name = hm[2].trim();
		if (name.startsWith("providers.")) {
			if (lastP) lastP.nested = true;
		} else if (name.startsWith("models.")) {
			if (lastM) lastM.nested = true;
		}
		if (open) (open.end = i), blocks.push(open), (open = null);
		if (!hm[1]) return; // a [table] header opens no block of ours
		if (name === "providers") open = lastP = { family: "providers", start: i, end: lines.length, nested: false };
		else if (name === "models") open = lastM = { family: "models", start: i, end: lines.length, nested: false };
	});
	if (open) (open.end = lines.length), blocks.push(open);
	return { lines, blocks };
}

// The fields of one block as raw line ranges. A value may span several lines (arrays, inline
// tables): a field continues while its brackets are unbalanced, and brackets inside strings or
// comments do not count. A blank, comment or stray line between fields ends the previous field.
const KEY_RE = /^("(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z_][\w.-]*)\s*=\s*(.*)$/;
function blockFields(lines, b) {
	const fields = [];
	let cur = null;
	let depth = 0;
	let str = null; // the quote character while inside a string
	const scan = (text) => {
		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (str) {
				if (ch === "\\" && str === '"') i++; // an escaped character in a basic string
				else if (ch === str) str = null;
			} else if (ch === '"' || ch === "'") str = ch;
			else if (ch === "#") return; // a comment runs to the end of the line
			else if (ch === "[" || ch === "{") depth++;
			else if (ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
		}
	};
	for (let i = b.start + 1; i < b.end; i++) {
		const line = lines[i];
		const m = depth === 0 && !str ? KEY_RE.exec(line.trim()) : null;
		if (m) {
			cur = { key: unquote(m[1]), from: i, to: i + 1, value: m[2].trim() };
			fields.push(cur);
			scan(m[2]);
		} else if (depth > 0 || str) {
			if (cur) cur.to = i + 1;
			scan(line);
		} else cur = null;
	}
	return fields;
}
const fieldMap = (lines, b) => {
	const map = new Map();
	for (const f of blockFields(lines, b)) map.set(f.key, f); // the last occurrence wins
	return map;
};
const fval = (fields, key) => (fields.has(key) ? unquote(fields.get(key).value) : undefined);

/** Every [[providers]] entry in Vibe's config, with the [[models]] presets that reference it. */
export function listProviders() {
	const { lines, blocks } = scanConfig(read());
	const names = ourNames();
	const byProvider = new Map(); // provider name -> its [[models]] blocks, built in one pass
	for (const b of blocks) {
		if (b.family !== "models") continue;
		const fields = fieldMap(lines, b);
		const provider = fval(fields, "provider");
		if (!provider) continue;
		if (!byProvider.has(provider)) byProvider.set(provider, []);
		byProvider.get(provider).push({ b, fields });
	}
	return blocks
		.filter((b) => b.family === "providers")
		.map((b) => {
			const fields = fieldMap(lines, b);
			const name = fval(fields, "name") || "";
			const ours = isProviderMark(lines[b.start - 1]) || names.has(name);
			return {
				name,
				apiBase: fval(fields, "api_base") || "",
				apiKeyEnvVar: fval(fields, "api_key_env_var") || "",
				apiStyle: fval(fields, "api_style") || "",
				backend: fval(fields, "backend") || "",
				ours,
				models: (byProvider.get(name) || []).map(({ b: m, fields: mf }) => ({
					name: fval(mf, "name") || "",
					alias: fval(mf, "alias") || "",
					maxContextLength: num(fval(mf, "max_context_length")),
					ours: isProviderMark(lines[m.start - 1]) || names.has(name),
				})),
			};
		});
}

/** The [[models]] presets in Vibe's config, as picker-shaped entries (alias wins as the id). */
export function listProviderModels() {
	const { lines, blocks } = scanConfig(read());
	const names = ourNames();
	const out = [];
	for (const b of blocks) {
		if (b.family !== "models") continue;
		const fields = fieldMap(lines, b);
		const name = fval(fields, "name");
		if (!name) continue;
		const alias = fval(fields, "alias") || "";
		const provider = fval(fields, "provider") || "";
		out.push({ id: alias || name, label: name, provider, aliases: alias ? [name] : [], ours: isProviderMark(lines[b.start - 1]) || names.has(provider) });
	}
	return out;
}

// The lines one block's removal covers: the block itself plus its marker line when there really is
// one (any other line above it stays), but never the comment lines directly above the next table
// header — those belong to the block that follows and must survive.
function removalSpan(lines, b) {
	let start = b.start;
	if (b.start > 0 && isProviderMark(lines[b.start - 1])) start = b.start - 1;
	let end = b.end;
	while (end > b.start + 1 && String(lines[end - 1].trim()).startsWith("#")) end--;
	return { start, end };
}

// The raw lines of a block's fields, except the excluded keys (the form controls those).
function keepFields(lines, b, exclude) {
	return blockFields(lines, b)
		.filter((f) => !exclude.has(f.key))
		.map((f) => ({ key: f.key, lines: lines.slice(f.from, f.to) }));
}

// Removes one provider's blocks from config text, marked or not: the [[providers]] entry and every
// [[models]] block that references it. Returns the new text plus the raw field lines of the removed
// blocks, so an edit can carry fields the form does not show over. Refuses when the provider does
// not exist or when a nested table belongs to it (nothing is changed then).
function removeDetailed(text, name) {
	const { lines, blocks } = scanConfig(text);
	const fmaps = new Map(blocks.map((b) => [b, fieldMap(lines, b)]));
	const p = blocks.find((b) => b.family === "providers" && fval(fmaps.get(b), "name") === name);
	if (!p) throw new Error(`No provider called ${name} in Vibe's config.`);
	const myModels = blocks.filter((b) => b.family === "models" && fval(fmaps.get(b), "provider") === name);
	if (p.nested || myModels.some((m) => m.nested)) throw new Error(`${name} has nested settings in Vibe's config. Change it there by hand.`);
	const carry = {
		providerFields: keepFields(lines, p, new Set(["name", "api_base", "api_key_env_var"])),
		models: myModels.map((m) => ({
			name: fval(fmaps.get(m), "name") || "",
			alias: fval(fmaps.get(m), "alias") || "",
			fields: keepFields(lines, m, new Set(["name", "provider", "alias"])),
		})),
	};
	// One pass over the lines, skipping the removal spans (they never overlap: a span's end is
	// backed off over the comments of the block that follows, so it cannot reach the next span).
	// A cut is a seam: where a span was cut, at most one blank line is kept between the lines on
	// either side. Everything else — blank lines inside strings or arrays of other tables — stays
	// byte-identical.
	const spans = [removalSpan(lines, p), ...myModels.map((m) => removalSpan(lines, m))].sort((a, b) => a.start - b.start);
	const out = [];
	const seams = []; // output indexes where a span was cut (the next kept line lands here)
	let si = 0;
	let skipping = false;
	for (let i = 0; i < lines.length; i++) {
		while (si < spans.length && i >= spans[si].end) si++;
		if (si < spans.length && i >= spans[si].start) {
			if (!skipping) (seams.push(out.length), (skipping = true));
			continue;
		}
		skipping = false;
		out.push(lines[i]);
	}
	// At a seam with a blank line on both sides, drop one of them.
	const drop = new Set();
	for (const seam of seams) if (seam > 0 && seam < out.length && !out[seam - 1].trim() && !out[seam].trim()) drop.add(seam - 1);
	const nl = text.includes("\r\n") ? "\r\n" : "\n";
	return { text: (drop.size ? out.filter((_, i) => !drop.has(i)) : out).join(nl), carry };
}

/** Removes one provider's blocks (marked or not) from config text; returns the new text. */
export function removeFromText(text, name) {
	return removeDetailed(text, name).text;
}

/**
 * Adds a provider and its model presets to Vibe's config. Returns { name, created }.
 * body: { name, apiBase, apiKeyEnvVar?, models: [{ name, alias?, maxContextLength? }], replace? }
 * replace is the previous name when editing: its blocks are removed before the new ones are
 * appended, so an edit is a single write (the .bak copy still holds the config as it was). Fields
 * the form does not show are carried over from the old blocks as raw lines; the name is remembered
 * in providers.json once the config was written successfully.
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

	let text = read();
	const original = text; // the config as it was, for the .bak copy below
	const nl = text.includes("\r\n") ? "\r\n" : "\n"; // the file's own line endings
	let carry = null;
	if (replacing) {
		const removed = removeDetailed(text, replacing); // throws when there is no such provider or it has nested settings
		text = removed.text;
		carry = removed.carry;
	}
	const out = [PROVIDER_MARK, "[[providers]]", `name = ${tomlStr(name)}`, `api_base = ${tomlStr(u.href.replace(/\/+$/, ""))}`];
	if (envVar) out.push(`api_key_env_var = ${tomlStr(envVar)}`);
	// Fields the form does not show keep their old raw value; the defaults only fill fields that are missing.
	const carriedProvider = carry ? carry.providerFields : [];
	const carriedKeys = new Set(carriedProvider.map((f) => f.key));
	for (const f of carriedProvider) out.push(...f.lines);
	if (!carriedKeys.has("api_style")) out.push('api_style = "openai"');
	if (!carriedKeys.has("backend")) out.push('backend = "generic"');
	out.push("");
	for (const m of models) {
		out.push(PROVIDER_MARK, "[[models]]", `name = ${tomlStr(m.name)}`, `provider = ${tomlStr(name)}`);
		if (m.alias) out.push(`alias = ${tomlStr(m.alias)}`);
		if (m.maxContextLength) out.push(`max_context_length = ${m.maxContextLength}`);
		// A model that existed before under the same name keeps its other fields as raw lines
		// (matched by name+alias first, then by name); a max_context_length from the body wins.
		const old = carry && (carry.models.find((o) => o.name === m.name && o.alias === m.alias) || carry.models.find((o) => o.name === m.name));
		if (old) for (const f of old.fields) if (!(m.maxContextLength && f.key === "max_context_length")) out.push(...f.lines);
		out.push("");
	}
	let next = text;
	if (next && !next.endsWith(nl)) next += nl;
	if (next) next += nl; // one blank line before the appended blocks
	next += out.join(nl); // out ends with a blank line, so the file ends with a newline
	fs.mkdirSync(vibeHome(), { recursive: true });
	if (original) fs.copyFileSync(configFile(), `${configFile()}.bak`);
	fs.writeFileSync(configFile(), next);
	// Remember the name outside Vibe's config, only after the config was written successfully.
	const names = ourNames();
	let changed = false;
	if (!names.has(name)) (names.add(name), (changed = true));
	if (replacing && replacing !== name && names.delete(replacing)) changed = true;
	if (changed) saveOurNames(names);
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

/** Removes a provider and its model presets from Vibe's config, at the user's explicit request. */
export function removeProvider(name) {
	const next = removeFromText(read(), name);
	fs.copyFileSync(configFile(), `${configFile()}.bak`);
	fs.writeFileSync(configFile(), next);
	const names = ourNames();
	if (names.delete(name)) saveOurNames(names);
}
