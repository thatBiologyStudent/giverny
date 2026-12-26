// Per-model token prices (USD per 1M tokens) shown in the model picker.
// Sources, lowest to highest priority:
//   1. the built-in table below (docs.mistral.ai/inference/pricing, Standard tier, and Vibe's defaults)
//   2. [[models]] entries in ~/.vibe/config.toml (input_price / output_price / cached_input_price)
//   3. "prices" in this app's config.json: { "<model id or alias>": { "input": 1, "cached": 0.1, "output": 2 } }
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// [pattern, input, cachedInput (null = not offered), output]
const BUILTIN = [
	[/mistral-large-4|large-4/, 0.7, 0.07, 2.1],
	[/mistral-medium-3[.-]5|mistral-vibe-cli/, 1.5, 0.15, 7.5],
	[/mistral-small-4/, 0.15, null, 0.6],
	[/ministral-3-14b/, 0.2, null, 0.2],
	[/ministral-3-8b/, 0.15, null, 0.15],
	[/ministral-3-3b/, 0.1, null, 0.1],
	[/magistral-medium/, 2, null, 5],
	[/magistral-small/, 0.5, null, 1.5],
	[/glm-?5[.-]3-flash/, 0.15, 0.03, 0.5],
	[/glm-?5[.-][34]/, 1.4, 0.14, 4.4],
	[/deepseek-v4[.-]?1?-flash/, 0.3, 0.007, 1.2],
];

const norm = (s) => String(s || "").toLowerCase().trim();

// Tiny reader for the [[models]] tables of a TOML file: enough for name/alias/prices.
function vibeModelPrices() {
	const file = path.join(process.env.VIBE_HOME || path.join(os.homedir(), ".vibe"), "config.toml");
	let text;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch {
		return {};
	}
	const out = {};
	let cur = null;
	const flush = () => {
		if (cur && (cur.input_price !== undefined || cur.output_price !== undefined)) {
			const p = { input: cur.input_price ?? null, cached: cur.cached_input_price ?? null, output: cur.output_price ?? null, source: "vibe config" };
			for (const k of [cur.name, cur.alias, cur.display_name]) if (k) out[norm(k)] = p;
		}
	};
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.replace(/\s+#.*$/, "").trim();
		if (/^\[\[models\]\]$/.test(line)) {
			flush();
			cur = {};
			continue;
		}
		if (/^\[/.test(line)) {
			flush();
			cur = null;
			continue;
		}
		if (!cur) continue;
		const m = /^([\w-]+)\s*=\s*(.+)$/.exec(line);
		if (!m) continue;
		const v = m[2].trim();
		cur[m[1]] = /^".*"$|^'.*'$/.test(v) ? v.slice(1, -1) : Number.isFinite(Number(v)) ? Number(v) : v;
	}
	flush();
	return out;
}

export function priceTable(configPrices = {}) {
	const table = { ...vibeModelPrices() };
	for (const [k, v] of Object.entries(configPrices || {})) table[norm(k)] = { input: v.input ?? null, cached: v.cached ?? null, output: v.output ?? null, source: "config.json" };
	return table;
}

// Look a model up by any of its identifiers (option value, alias, display name).
export function priceFor(table, ...ids) {
	for (const id of ids) if (id && table[norm(id)]) return table[norm(id)];
	for (const id of ids) {
		const n = norm(id);
		if (!n) continue;
		const hit = BUILTIN.find(([re]) => re.test(n));
		if (hit) return { input: hit[1], cached: hit[2], output: hit[3], source: "docs.mistral.ai" };
	}
	return null;
}
