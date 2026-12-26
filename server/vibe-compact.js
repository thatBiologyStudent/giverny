// When Vibe compacts a session's context. Vibe does it by itself once the context passes a token threshold:
// per model from its model catalog (Mistral Large 4: 400k of its 1M window), else derived from the window.
// The "Own compact threshold" setting sets one token count for every model (smaller windows get the most they allow) by writing, per catalog
// model, the [[models]] entry Vibe's docs describe for this: just the model's name and auto_compact_threshold.
// Those entries carry a comment line so they can be updated or removed. A [[models]] block that already
// contains an auto_compact_threshold line (legacy or Vibe-created) is adopted: its threshold line is
// updated in place, its other lines (alias, provider, …) are kept, and the comment line is added.
// Blocks in '# Added by Giverny (provider)' sections belong to vibe-providers.js and are never touched.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isCompactMark, isProviderMark } from "./legacy.js";

const vibeHome = () => process.env.VIBE_HOME || path.join(os.homedir(), ".vibe");
const MARK = "# Giverny: auto-compact threshold (Settings › Context). Turn Auto-compact off there to remove.";

/** Models in Vibe's cached catalog: { name, label, window, threshold (catalog's own, or null) }. */
export function catalogModels(home = vibeHome()) {
	try {
		const cache = JSON.parse(fs.readFileSync(path.join(home, "model_catalog_cache.json"), "utf8"));
		const seen = new Map();
		for (const entry of Object.values(cache))
			for (const m of entry?.payload?.models || [])
				if (m?.id && Number(m.max_context_length) > 0 && !seen.has(m.id))
					seen.set(m.id, { name: m.id, label: m.label || m.id, window: Number(m.max_context_length), threshold: Number(m.parameters?.auto_compact_threshold) || null });
		return [...seen.values()];
	} catch {
		return [];
	}
}

// The range Vibe allows for a window, and what it uses when nothing sets one (its completion_profile bounds).
export function bounds(window) {
	const min = Math.max(Math.min(50000, Math.floor(window / 2)), 10000);
	const max = window - Math.min(24000, Math.ceil(window / 4));
	return { min, max, default: Math.max(min, Math.min(Math.min(256000, window - 60000), max)) };
}
export const DEFAULT_TOKENS = 280000;
export const thresholdFor = (window, tokens) => {
	const b = bounds(window);
	return Math.max(b.min, Math.min(b.max, Math.round(Number(tokens) || DEFAULT_TOKENS)));
};

// Splits config.toml into lines and finds [[models]] blocks: ours (marked), the user's, and the provider
// sections vibe-providers.js owns. A block is manageable when it is ours or already carries an
// auto_compact_threshold line (legacy/Vibe-created entries are adopted); provider sections are never touched.
function scan(text) {
	const lines = text.split(/\r?\n/);
	const blocks = [];
	let cur = null;
	lines.forEach((line, i) => {
		const t = line.trim();
		if (/^\[\[?[^\]]+\]\]?\s*(#.*)?$/.test(t)) {
			if (cur) (cur.end = i), blocks.push(cur);
			cur = /^\[\[models\]\]/.test(t) ? { start: i, end: lines.length, ours: lines[i - 1]?.trim() === MARK, provider: isProviderMark(lines[i - 1]), name: null, nameLine: -1, thresholdLine: -1 } : null;
			return;
		}
		if (!cur) return;
		const m = /^name\s*=\s*"([^"]*)"/.exec(t);
		if (m) (cur.name = m[1]), (cur.nameLine = i);
		if (/^auto_compact_threshold\s*=/.test(t)) cur.thresholdLine = i;
	});
	if (cur) blocks.push(cur);
	return { lines, blocks };
}

/** What Giverny's entries would be for this setting: [{ name, label, window, threshold, vibeDefault, userEntry }].
 * userEntry marks models whose only [[models]] block is not manageable (a hand-written entry without a
 * threshold line, or a provider section): those stay exempt. Every other catalog model gets the clamped
 * threshold, whether it needs a fresh entry or an existing block's threshold line updated in place. */
export function plan(ac, home = vibeHome(), text = readConfig(home)) {
	const blocks = scan(text).blocks;
	const manageable = (b) => !b.provider && b.name && (b.ours || b.thresholdLine >= 0);
	const managed = new Set(blocks.filter(manageable).map((b) => b.name));
	const own = new Set(blocks.filter((b) => b.name && !managed.has(b.name)).map((b) => b.name));
	return catalogModels(home).map((m) => ({
		...m,
		vibeDefault: m.threshold || bounds(m.window).default,
		userEntry: own.has(m.name),
		threshold: ac?.enabled && !own.has(m.name) ? thresholdFor(m.window, ac.tokens) : null,
	}));
}
const readConfig = (home) => {
	try {
		return fs.readFileSync(path.join(home, "config.toml"), "utf8");
	} catch {
		return "";
	}
};

// The lines a wholesale removal of block b covers: the mark line before it through its last line,
// without trailing blank lines or a following block's mark line (so the next block keeps its mark).
function blockSpan(b, lines) {
	let end = b.end;
	while (end > b.start + 1 && (!lines[end - 1].trim() || isCompactMark(lines[end - 1]) || isProviderMark(lines[end - 1]))) end--;
	return end - b.start + 1;
}
// A pure app-written block holds nothing but the header, the name and the threshold line (a following
// block's mark line does not count as its own content).
function isPure(b, lines) {
	const keys = lines.slice(b.start, b.end).map((l) => l.trim()).filter((l) => l && !isCompactMark(l) && !isProviderMark(l));
	return keys.length === 3 && /^name\s*=/.test(keys[1]) && /^auto_compact_threshold\s*=/.test(keys[2]);
}

/** Writes (or, when off, removes) the [[models]] threshold entries. Returns true if the file changed. */
export function applyCompactSetting(ac, home = vibeHome()) {
	const file = path.join(home, "config.toml");
	if (!fs.existsSync(file)) return false; // Vibe writes its config on first run; nothing to do before that
	const text = readConfig(home);
	const nl = text.includes("\r\n") ? "\r\n" : "\n";
	const { lines, blocks } = scan(text);
	const catalog = new Map(catalogModels(home).map((m) => [m.name, m]));
	const enabled = !!ac?.enabled;
	// Line edits, applied from the end so the indexes of the blocks still to process stay right.
	const edits = [];
	for (const b of blocks) {
		if (b.provider) continue; // provider sections belong to vibe-providers.js
		const m = b.name ? catalog.get(b.name) : null;
		if (enabled) {
			if (!b.ours && b.thresholdLine < 0) continue; // the user's own entry without a threshold: left alone
			if (!m) {
				if (b.ours) edits.push({ at: b.start - 1, remove: blockSpan(b, lines), insert: [] }); // ours, but no longer in the catalog
				continue;
			}
			const want = `auto_compact_threshold = ${thresholdFor(m.window, ac.tokens)}`;
			if (b.thresholdLine >= 0) {
				if (lines[b.thresholdLine].trim() !== want) edits.push({ at: b.thresholdLine, remove: 1, insert: [want] });
			} else edits.push({ at: b.nameLine + 1, remove: 0, insert: [want] }); // ours, but the threshold line was removed by hand
			if (lines[b.start - 1]?.trim() !== MARK) edits.push(isCompactMark(lines[b.start - 1]) ? { at: b.start - 1, remove: 1, insert: [MARK] } : { at: b.start, remove: 0, insert: [MARK] }); // adopt: mark the block
		} else if (b.ours) {
			if (isPure(b, lines)) edits.push({ at: b.start - 1, remove: blockSpan(b, lines), insert: [] });
			else {
				if (b.thresholdLine >= 0) edits.push({ at: b.thresholdLine, remove: 1, insert: [] }); // keep the block and its other keys
				edits.push({ at: b.start - 1, remove: 1, insert: [] }); // the mark line
			}
		}
	}
	const used = new Set();
	for (const e of edits.sort((a, b) => b.at - a.at)) {
		if (used.has(e.at)) continue; // pathological hand-edited configs: never edit the same line twice
		used.add(e.at);
		lines.splice(e.at, e.remove, ...e.insert);
	}
	let out = lines.join(nl).replace(/(\r?\n){3,}/g, nl + nl).trimEnd();
	// Catalog models with no [[models]] block at all get a fresh entry; the user's own and provider
	// blocks already cover their model, so those are not duplicated.
	const have = new Set(blocks.map((b) => b.name).filter(Boolean));
	const add = enabled ? catalogModels(home).filter((m) => !have.has(m.name)).map((m) => [MARK, "[[models]]", `name = ${JSON.stringify(m.name)}`, `auto_compact_threshold = ${thresholdFor(m.window, ac.tokens)}`].join(nl)).join(nl + nl) : "";
	if (add) out += nl + nl + add;
	out += nl;
	if (out === text) return false;
	fs.copyFileSync(file, `${file}.bak`); // same backup pattern as vibe-providers.js
	fs.writeFileSync(file, out);
	return true;
}
