// The model list Giverny shows: Vibe's cached catalog, the model presets in Vibe's config
// (custom providers), and the options a fresh session reported after a catalog refresh.
import fs from "node:fs";
import path from "node:path";

/** Models from Vibe's on-disk catalog cache (model_catalog_cache.json), newest snapshot. */
export function catalogCacheModels(vibeHome) {
	try {
		const cache = JSON.parse(fs.readFileSync(path.join(vibeHome, "model_catalog_cache.json"), "utf8"));
		const newest = Object.values(cache).sort((a, b) => (b.stored_at_timestamp || 0) - (a.stored_at_timestamp || 0))[0];
		return (newest?.payload?.models || []).map((m) => ({ id: m.id, label: m.label, aliases: m.aliases || [], reasoning: m.parameters?.reasoning || null, vision: m.capabilities?.vision ?? null }));
	} catch {
		return [];
	}
}

/** The model options a session reported (its configOptions), as picker-shaped entries. */
export function freshSessionModels(configOptions) {
	const out = [];
	for (const o of configOptions || []) {
		if (o.category !== "model" && o.id !== "model") continue;
		for (const x of (o.options || []).flatMap((g) => (Array.isArray(g.options) ? g.options : [g]))) out.push({ id: x.value, label: x.name || x.value, aliases: [], reasoning: null, vision: null });
	}
	return out;
}

/** Merges model lists, first source wins per id; optionally adds a price via priceFor(id, label).
 * A later source still supplies the provider when the winning entry has none, so a model preset of a
 * custom provider keeps its provider even when Vibe's own cache lists the same id first. */
export function mergeModels(sources, priceFor) {
	const out = new Map();
	for (const list of sources) for (const m of list || []) if (m?.id) {
		const cur = out.get(m.id);
		if (!cur) out.set(m.id, { ...m });
		else if (!cur.provider && m.provider) cur.provider = m.provider;
	}
	return [...out.values()].map((m) => (priceFor ? { ...m, price: priceFor(m.id, m.label) } : m));
}
