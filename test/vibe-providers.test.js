// OpenAI-compatible providers in Vibe's config.toml (in a temporary VIBE_HOME), with the app's data
// folder (providers.json) in a temporary home too: nothing touches the real ~/.vibe or ~/.giverny.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-providers-home-"));
process.env.HOME = fakeHome; // os.homedir() follows these, so settings.js's APP_DIR (providers.json) lands in the temp home
process.env.USERPROFILE = fakeHome;
process.env.VIBE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-providers-"));
const lib = await import("../server/vibe-providers.js");
const file = () => path.join(process.env.VIBE_HOME, "config.toml");
const registry = () => path.join(fakeHome, ".giverny", "providers.json");
const registryNames = () => JSON.parse(fs.readFileSync(registry(), "utf8"));

test("add, list and remove a provider with its models", () => {
	fs.writeFileSync(file(), 'active_model = "mistral-large-latest"\n\n[[mcp_servers]]\nname = "mine"\nurl = "https://example.com/mcp"\n');
	const r = lib.addProvider({
		name: "OpenRouter",
		apiBase: "https://openrouter.ai/api/v1/",
		apiKeyEnvVar: "OPENROUTER_API_KEY",
		models: [
			{ name: "mistralai/mistral-large-4-0", alias: "ml4-or" },
			{ name: "zai/glm-5.3-flash", maxContextLength: 200000 },
		],
	});
	assert.equal(r.name, "openrouter");
	const text = fs.readFileSync(file(), "utf8");
	assert.match(text, /active_model = "mistral-large-latest"/); // kept above the tables
	assert.match(text, /\[\[mcp_servers\]\]/); // the user's own tables stay
	assert.match(text, /# Added by Giverny \(provider\)\n\[\[providers\]\]\nname = "openrouter"\napi_base = "https:\/\/openrouter\.ai\/api\/v1"\napi_key_env_var = "OPENROUTER_API_KEY"\napi_style = "openai"\nbackend = "generic"/);
	assert.match(text, /\[\[models\]\]\nname = "mistralai\/mistral-large-4-0"\nprovider = "openrouter"\nalias = "ml4-or"/);
	assert.match(text, /max_context_length = 200000/);
	assert.ok(fs.existsSync(`${file()}.bak`)); // the old config is backed up
	assert.deepEqual(registryNames(), ["openrouter"]); // remembered outside Vibe's config

	const list = lib.listProviders();
	const p = list.find((x) => x.name === "openrouter");
	assert.ok(p.ours);
	assert.equal(p.apiBase, "https://openrouter.ai/api/v1");
	assert.equal(p.apiKeyEnvVar, "OPENROUTER_API_KEY");
	assert.deepEqual(
		p.models.map((m) => [m.name, m.alias, m.maxContextLength]),
		[
			["mistralai/mistral-large-4-0", "ml4-or", undefined],
			["zai/glm-5.3-flash", "", 200000],
		],
	);

	const models = lib.listProviderModels();
	assert.deepEqual(
		models.map((m) => [m.id, m.label, m.provider, m.aliases]),
		[
			["ml4-or", "mistralai/mistral-large-4-0", "openrouter", ["mistralai/mistral-large-4-0"]],
			["zai/glm-5.3-flash", "zai/glm-5.3-flash", "openrouter", []],
		],
	);

	lib.removeProvider("openrouter");
	const after = fs.readFileSync(file(), "utf8");
	assert.doesNotMatch(after, /openrouter/);
	assert.match(after, /\[\[mcp_servers\]\]/); // the user's tables survive the removal
	assert.equal(lib.listProviders().length, 0);
	assert.deepEqual(registryNames(), []); // and forgotten in providers.json
});

test("fetchProviderModels pulls and parses the provider's model list", async () => {
	const calls = [];
	globalThis.fetch = async (url, opts) => {
		calls.push({ url, auth: opts?.headers?.Authorization });
		return { ok: true, json: async () => ({ data: [{ id: "b-model" }, { id: "a-model" }, { id: "a-model" }, {}] }) };
	};
	const ids = await lib.fetchProviderModels("https://api.example.com/v1/", "secret-key");
	assert.deepEqual(ids, ["a-model", "b-model"]); // unique, sorted, empty ids dropped
	assert.equal(calls[0].url, "https://api.example.com/v1/models");
	assert.equal(calls[0].auth, "Bearer secret-key");

	// Plain array shape, no key.
	globalThis.fetch = async () => ({ ok: true, json: async () => [{ id: "x" }] });
	assert.deepEqual(await lib.fetchProviderModels("https://api.example.com/v1"), ["x"]);

	// Errors are readable.
	globalThis.fetch = async () => ({ ok: false, status: 401 });
	await assert.rejects(() => lib.fetchProviderModels("https://api.example.com/v1", "bad"), /401/);
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ nope: 1 }) });
	await assert.rejects(() => lib.fetchProviderModels("https://api.example.com/v1"), /no model list/);
	globalThis.fetch = async () => {
		throw new Error("ECONNREFUSED");
	};
	await assert.rejects(() => lib.fetchProviderModels("https://api.example.com/v1"), /Could not reach/);
	await assert.rejects(() => lib.fetchProviderModels("not a url"), /valid base URL/);
	delete globalThis.fetch;
});

test("validation and the user's own entries", () => {
	assert.throws(() => lib.addProvider({ name: "x", apiBase: "not a url", models: [{ name: "m" }] }), /valid base URL/);
	assert.throws(() => lib.addProvider({ name: "x", apiBase: "https://example.com/v1", apiKeyEnvVar: "BAD NAME", models: [{ name: "m" }] }), /environment variable/);
	assert.throws(() => lib.addProvider({ name: "x", apiBase: "https://example.com/v1", models: [] }), /at least one model/);
	lib.addProvider({ name: "mine", apiBase: "https://example.com/v1", models: [{ name: "m" }] });
	assert.throws(() => lib.addProvider({ name: "mine", apiBase: "https://example.com/v1", models: [{ name: "m" }] }), /already in/);
	// A provider the user wrote by hand (no marker, not in providers.json) is listed but not ours;
	// removing it still works, because the UI asks for it explicitly.
	fs.appendFileSync(file(), '\n[[providers]]\nname = "hand"\napi_base = "https://hand.example/v1"\n');
	const hand = lib.listProviders().find((p) => p.name === "hand");
	assert.equal(hand.ours, false);
	lib.removeProvider("hand");
	assert.ok(!lib.listProviders().some((p) => p.name === "hand"));
	lib.removeProvider("mine");
});

test("replace with the same name swaps the provider's models in one write", () => {
	lib.addProvider({ name: "editme", apiBase: "https://example.com/v1", apiKeyEnvVar: "EDITME_KEY", models: [{ name: "old-model", alias: "old" }] });
	lib.addProvider({ name: "other", apiBase: "https://example.com/v3", models: [{ name: "other-model" }] }); // sits after editme in the config
	const r = lib.addProvider({ name: "editme", replace: "editme", apiBase: "https://example.com/v2", apiKeyEnvVar: "EDITME_KEY", models: [{ name: "new-model", alias: "new" }, { name: "second-new" }] });
	assert.equal(r.name, "editme");
	const mine = lib.listProviders().filter((p) => p.name === "editme");
	assert.equal(mine.length, 1); // exactly one entry remains
	assert.equal(mine[0].apiBase, "https://example.com/v2");
	assert.deepEqual(mine[0].models.map((m) => m.name), ["new-model", "second-new"]); // old models gone, new ones present
	const text = fs.readFileSync(file(), "utf8");
	assert.ok(!text.includes("old-model"));
	assert.equal(text.match(/name = "editme"/g).length, 1);
	// the provider that followed editme in the config keeps its marker and its models
	const other = lib.listProviders().find((p) => p.name === "other");
	assert.ok(other?.ours);
	assert.deepEqual(other.models.map((m) => m.name), ["other-model"]);
	lib.removeProvider("editme");
	lib.removeProvider("other");
});

test("replace with a different new name renames the provider", () => {
	lib.addProvider({ name: "before", apiBase: "https://example.com/v1", models: [{ name: "m1" }] });
	lib.addProvider({ name: "after", replace: "before", apiBase: "https://example.com/v2", models: [{ name: "m2" }] });
	const names = lib.listProviders().map((p) => p.name);
	assert.ok(!names.includes("before"));
	const p = lib.listProviders().find((x) => x.name === "after");
	assert.ok(p?.ours);
	assert.equal(p.apiBase, "https://example.com/v2");
	assert.deepEqual(p.models.map((m) => m.name), ["m2"]);
	assert.ok(!registryNames().includes("before") && registryNames().includes("after")); // the list follows the rename
	lib.removeProvider("after");
});

test("replace onto another existing provider's name still throws", () => {
	lib.addProvider({ name: "one", apiBase: "https://example.com/v1", models: [{ name: "m1" }] });
	lib.addProvider({ name: "two", apiBase: "https://example.com/v2", models: [{ name: "m2" }] });
	assert.throws(() => lib.addProvider({ name: "two", replace: "one", apiBase: "https://example.com/v3", models: [{ name: "m3" }] }), /already in/);
	// the failed edit changed nothing
	assert.deepEqual(lib.listProviders().find((p) => p.name === "one").models.map((m) => m.name), ["m1"]);
	assert.deepEqual(lib.listProviders().find((p) => p.name === "two").models.map((m) => m.name), ["m2"]);
	lib.removeProvider("one");
	lib.removeProvider("two");
});

test("Vibe rewrites config.toml without comments: the provider stays ours and remains editable", () => {
	lib.addProvider({ name: "stripped", apiBase: "https://example.com/v1", apiKeyEnvVar: "STRIPPED_KEY", models: [{ name: "m1", alias: "a1" }, { name: "m2" }] });
	assert.ok(registryNames().includes("stripped")); // remembered outside Vibe's config
	// Vibe rewrites the file and drops every comment line, markers included
	fs.writeFileSync(file(), fs.readFileSync(file(), "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("#")).join("\n"));
	const p = lib.listProviders().find((x) => x.name === "stripped");
	assert.ok(p.ours); // ours through providers.json, not the marker
	assert.deepEqual(p.models.map((m) => [m.name, m.ours]), [["m1", true], ["m2", true]]); // its models are ours too
	// editing still works: the models are swapped in one write
	lib.addProvider({ name: "stripped", replace: "stripped", apiBase: "https://example.com/v2", models: [{ name: "m3" }] });
	const p2 = lib.listProviders().find((x) => x.name === "stripped");
	assert.equal(p2.apiBase, "https://example.com/v2");
	assert.deepEqual(p2.models.map((m) => m.name), ["m3"]);
	// removing works too, and the file holds no leftovers
	lib.removeProvider("stripped");
	const after = fs.readFileSync(file(), "utf8");
	for (const leftover of ["stripped", "m1", "m2", "m3", "STRIPPED_KEY"]) assert.ok(!after.includes(leftover), leftover);
	assert.ok(!lib.listProviders().some((x) => x.name === "stripped"));
	assert.ok(!registryNames().includes("stripped"));
});

test("a hand-written provider keeps its extra fields when edited, and can be removed", () => {
	fs.writeFileSync(
		file(),
		[
			"# hand-written config",
			"[[providers]]",
			'name = "handmade"',
			'api_base = "https://hand.example/v1"',
			'api_style = "other"',
			"tags = [",
			'  "a",',
			'  "b",',
			"]",
			"",
			"[[models]]",
			'name = "hm"',
			'provider = "handmade"',
			"max_context_length = 100000",
			"temperature = 0.7",
			"",
			"# the other provider follows",
			"[[providers]]",
			'name = "other"',
			'api_base = "https://other.example/v1"',
			"",
			"[[models]]",
			'name = "om"',
			'provider = "other"',
			"",
		].join("\n"),
	);
	let p = lib.listProviders().find((x) => x.name === "handmade");
	assert.equal(p.ours, false); // no marker, not in providers.json
	// edit: the form's values win, the fields the form does not show are carried over as raw lines
	lib.addProvider({ name: "handmade", replace: "handmade", apiBase: "https://hand.example/v2", apiKeyEnvVar: "HAND_KEY", models: [{ name: "hm", alias: "hm-alias" }] });
	const text = fs.readFileSync(file(), "utf8");
	assert.match(text, /api_style = "other"/);
	assert.match(text, /tags = \[\n {2}"a",\n {2}"b",\n\]/); // the multi-line array survives whole
	assert.match(text, /max_context_length = 100000/); // the body gave none: the old value stays
	assert.match(text, /temperature = 0\.7/);
	assert.match(text, /api_base = "https:\/\/hand\.example\/v2"/);
	assert.doesNotMatch(text, /hand\.example\/v1/);
	assert.match(text, /alias = "hm-alias"/);
	assert.match(text, /backend = "generic"/); // missing before: the default fills it
	assert.match(text, /# hand-written config/); // a comment above the removed block is not a mark: it stays
	assert.match(text, /# the other provider follows/); // a comment above the following block stays
	// the edit remembered the name: it is ours now
	p = lib.listProviders().find((x) => x.name === "handmade");
	assert.ok(p.ours);
	assert.ok(registryNames().includes("handmade"));
	// remove deletes the provider and its models only; the other provider and the comments stay
	lib.removeProvider("handmade");
	const after = fs.readFileSync(file(), "utf8");
	assert.ok(!after.includes("handmade"));
	assert.match(after, /\[\[providers\]\]\nname = "other"/);
	assert.match(after, /\[\[models\]\]\nname = "om"\nprovider = "other"/);
	assert.match(after, /# hand-written config/);
	assert.match(after, /# the other provider follows/);
	lib.removeProvider("other");
});

test("a provider with nested settings is refused, and the file stays byte-identical", () => {
	fs.writeFileSync(
		file(),
		["[[providers]]", 'name = "nested"', 'api_base = "https://nested.example/v1"', "[providers.details]", "retries = 3", "", "[[models]]", 'name = "nm"', 'provider = "nested"', ""].join("\n"),
	);
	const before = fs.readFileSync(file(), "utf8");
	assert.throws(() => lib.removeProvider("nested"), /nested settings/);
	assert.throws(() => lib.addProvider({ name: "nested", replace: "nested", apiBase: "https://nested.example/v2", models: [{ name: "x" }] }), /nested settings/);
	assert.equal(fs.readFileSync(file(), "utf8"), before); // nothing changed

	// a nested table on one of its models refuses the removal too
	fs.writeFileSync(file(), ["[[providers]]", 'name = "nested2"', 'api_base = "https://nested.example/v1"', "", "[[models]]", 'name = "nm"', 'provider = "nested2"', "[models.nm]", "temperature = 0.5", ""].join("\n"));
	const before2 = fs.readFileSync(file(), "utf8");
	assert.throws(() => lib.removeProvider("nested2"), /nested settings/);
	assert.equal(fs.readFileSync(file(), "utf8"), before2);
});

test("the file's CRLF line endings are kept", () => {
	fs.writeFileSync(file(), '[[providers]]\r\nname = "crlf"\r\napi_base = "https://crlf.example/v1"\r\n\r\n[[models]]\r\nname = "cm"\r\nprovider = "crlf"\r\n');
	lib.addProvider({ name: "crlf", replace: "crlf", apiBase: "https://crlf.example/v2", models: [{ name: "cm2" }] });
	let text = fs.readFileSync(file(), "utf8");
	assert.ok(text.includes("\r\n"));
	assert.ok(!/[^\r]\n/.test(text), "no lone \\n"); // every newline is \r\n
	assert.match(text, /api_base = "https:\/\/crlf\.example\/v2"\r\n/);
	lib.removeProvider("crlf");
	text = fs.readFileSync(file(), "utf8");
	assert.ok(!/[^\r]\n/.test(text));
	assert.ok(!text.includes("crlf"));
});

test("editing a provider with 2,300 models stays fast", () => {
	const models = Array.from({ length: 2300 }, (_, i) => ({ name: `model-${i}` }));
	lib.addProvider({ name: "big", apiBase: "https://big.example/v1", models });
	const t0 = performance.now();
	lib.addProvider({ name: "big", replace: "big", apiBase: "https://big.example/v2", models: [{ name: "only-one" }] });
	const ms = performance.now() - t0;
	assert.ok(ms < 2000, `edit took ${ms} ms`);
	const p = lib.listProviders().find((x) => x.name === "big");
	assert.deepEqual(p.models.map((m) => m.name), ["only-one"]);
	lib.removeProvider("big");
});

test("a missing or broken providers.json means an empty list", () => {
	fs.mkdirSync(path.dirname(registry()), { recursive: true });
	fs.writeFileSync(registry(), "{broken");
	lib.addProvider({ name: "reg", apiBase: "https://reg.example/v1", models: [{ name: "rm" }] });
	const p = lib.listProviders().find((x) => x.name === "reg");
	assert.ok(p.ours); // ours through the marker; the broken file was replaced by a valid one
	assert.deepEqual(registryNames(), ["reg"]);
	lib.removeProvider("reg");
	assert.deepEqual(registryNames(), []);
});

test("blank lines inside another table's multi-line string survive an edit and a remove", () => {
	fs.writeFileSync(
		file(),
		["[notes]", 'text = """', "first", "", "", "third", '"""', "", "[[providers]]", 'name = "victim"', 'api_base = "https://victim.example/v1"', "", "[[models]]", 'name = "vm"', 'provider = "victim"', ""].join("\n"),
	);
	const stringBlock = 'text = """\nfirst\n\n\nthird\n"""'; // two blank lines inside the string
	lib.addProvider({ name: "victim", replace: "victim", apiBase: "https://victim.example/v2", models: [{ name: "vm2" }] });
	assert.ok(fs.readFileSync(file(), "utf8").includes(stringBlock), "the edit left the string byte-identical");
	lib.removeProvider("victim");
	const after = fs.readFileSync(file(), "utf8");
	assert.ok(after.includes(stringBlock), "the remove left the string byte-identical");
	assert.match(after, /\[notes\]/);
	assert.ok(!after.includes("victim"));
});

test("the .bak holds the original config when the replaced provider was the only content", () => {
	fs.writeFileSync(file(), '# Added by Giverny (provider)\n[[providers]]\nname = "solo"\napi_base = "https://solo.example/v1"\napi_style = "openai"\nbackend = "generic"\n\n# Added by Giverny (provider)\n[[models]]\nname = "sm"\nprovider = "solo"\n');
	lib.addProvider({ name: "solo", replace: "solo", apiBase: "https://solo.example/v2", models: [{ name: "sm2" }] });
	const bak = fs.readFileSync(`${file()}.bak`, "utf8");
	assert.match(bak, /name = "solo"/);
	assert.match(bak, /https:\/\/solo\.example\/v1/); // the original, before the edit
	assert.match(fs.readFileSync(file(), "utf8"), /https:\/\/solo\.example\/v2/);
	lib.removeProvider("solo");
});
