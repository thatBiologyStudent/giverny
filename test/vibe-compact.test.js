// The Auto-compact setting written into Vibe's config as per-model [[models]] threshold entries.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyCompactSetting, bounds, plan } from "../server/vibe-compact.js";

const catalog = { "oidc:v1:x": { payload: { models: [
	{ id: "big", label: "Big", max_context_length: 1048576, parameters: { auto_compact_threshold: 400000 } },
	{ id: "mid", label: "Mid", max_context_length: 262144, parameters: { auto_compact_threshold: null } },
	{ id: "mine", label: "Mine", max_context_length: 131072, parameters: {} },
] } } };
const USER = 'active_model = "big"\n\n[tools.bash]\npermission = "ask"\n\n[[models]]\nname = "mine"\nprovider = "llamacpp"\nalias = "mine"\nauto_compact_threshold = 90000\n';

test("Vibe's threshold range matches its bounds", () => {
	assert.deepEqual(bounds(1048576), { min: 50000, max: 1024576, default: 256000 });
	assert.deepEqual(bounds(262144), { min: 50000, max: 238144, default: 202144 });
});

test("on writes an entry per catalog model, off removes them, the user's own stay", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-compact-"));
	assert.equal(applyCompactSetting({ enabled: true, tokens: 280000 }, home), false); // no config yet: left for Vibe to create
	fs.writeFileSync(path.join(home, "model_catalog_cache.json"), JSON.stringify(catalog));
	fs.writeFileSync(path.join(home, "config.toml"), USER);
	const cfg = () => fs.readFileSync(path.join(home, "config.toml"), "utf8");

	assert.equal(applyCompactSetting({ enabled: true, tokens: 280000 }, home), true);
	assert.match(cfg(), /name = "big"\nauto_compact_threshold = 280000/);
	assert.match(cfg(), /name = "mid"\nauto_compact_threshold = 238144/);
	assert.equal(cfg().match(/name = "mine"/g).length, 1); // the user's own entry for "mine" is adopted, not repeated
	// the unmarked legacy entry for "mine" (name + provider + alias + threshold) is updated in place
	assert.match(cfg(), /# Giverny: auto-compact threshold[^\n]*\n\[\[models\]\]\nname = "mine"\nprovider = "llamacpp"\nalias = "mine"\nauto_compact_threshold = 107072/);
	assert.equal(applyCompactSetting({ enabled: true, tokens: 280000 }, home), false); // nothing to change

	assert.equal(applyCompactSetting({ enabled: true, tokens: 120000 }, home), true);
	assert.match(cfg(), /name = "big"\nauto_compact_threshold = 120000/);
	assert.match(cfg(), /name = "mid"\nauto_compact_threshold = 120000/);
	assert.equal(cfg().match(/\[\[models\]\]/g).length, 3);

	const p = plan({ enabled: true, tokens: 120000 }, home);
	assert.deepEqual(p.map((m) => [m.name, m.threshold, m.vibeDefault, m.userEntry]), [["big", 120000, 400000, false], ["mid", 120000, 202144, false], ["mine", 107072, 71072, false]]);

	assert.equal(applyCompactSetting({ enabled: false, tokens: 120000 }, home), true);
	// off removes our pure entries wholesale, but the adopted "mine" block keeps its other keys:
	// only the threshold line and the mark line are removed
	assert.equal(cfg(), USER.replace("auto_compact_threshold = 90000\n", ""));
	fs.rmSync(home, { recursive: true, force: true });
});

test("a legacy unmarked threshold entry is adopted in place and stripped on off", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-compact-"));
	fs.writeFileSync(path.join(home, "model_catalog_cache.json"), JSON.stringify(catalog));
	// legacy/Vibe-created entry: name + alias + threshold, no mark
	const LEGACY = '[[models]]\nname = "big"\nalias = "big-alias"\nauto_compact_threshold = 280000\n';
	fs.writeFileSync(path.join(home, "config.toml"), LEGACY);
	const cfg = () => fs.readFileSync(path.join(home, "config.toml"), "utf8");

	assert.equal(applyCompactSetting({ enabled: true, tokens: 120000 }, home), true);
	const on = cfg();
	assert.match(on, /# Giverny: auto-compact threshold[^\n]*\n\[\[models\]\]\nname = "big"\nalias = "big-alias"\nauto_compact_threshold = 120000/); // mark added, threshold updated in place
	assert.equal(on.match(/name = "big"/g).length, 1); // not duplicated
	assert.match(on, /name = "mid"\nauto_compact_threshold = 120000/); // models without a block get a fresh entry

	assert.equal(applyCompactSetting({ enabled: false, tokens: 120000 }, home), true);
	const off = cfg();
	assert.match(off, /\[\[models\]\]\nname = "big"\nalias = "big-alias"\n/); // the block and its alias survive
	assert.ok(!off.includes("auto_compact_threshold")); // only the threshold lines are gone (pure entries were removed wholesale)
	assert.ok(!off.includes("Giverny: auto-compact")); // no mark lines left
	fs.rmSync(home, { recursive: true, force: true });
});

test("provider-marked sections are never touched", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "vibe-compact-"));
	fs.writeFileSync(path.join(home, "model_catalog_cache.json"), JSON.stringify(catalog));
	const PROVIDED = '# Added by Giverny (provider)\n[[providers]]\nname = "openrouter"\napi_base = "https://openrouter.ai/api/v1"\n\n# Added by Giverny (provider)\n[[models]]\nname = "ml4-or"\nprovider = "openrouter"\nalias = "ml4"';
	const USER2 = '[[models]]\nname = "mid"\nalias = "mid-alias"\nauto_compact_threshold = 200000\n';
	const original = USER2 + "\n" + PROVIDED + "\n";
	fs.writeFileSync(path.join(home, "config.toml"), original);
	const cfg = () => fs.readFileSync(path.join(home, "config.toml"), "utf8");

	assert.equal(applyCompactSetting({ enabled: true, tokens: 120000 }, home), true);
	assert.ok(cfg().includes(PROVIDED)); // the provider section is byte-identical
	assert.equal(applyCompactSetting({ enabled: false, tokens: 120000 }, home), true);
	// off strips the adopted entry's threshold line and mark, keeping its other keys; the provider section survives untouched
	assert.equal(cfg(), original.replace("auto_compact_threshold = 200000\n", ""));
	fs.rmSync(home, { recursive: true, force: true });
});
