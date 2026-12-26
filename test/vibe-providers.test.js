// OpenAI-compatible providers in Vibe's config.toml (in a temporary VIBE_HOME).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.VIBE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-providers-"));
const lib = await import("../server/vibe-providers.js");
const file = () => path.join(process.env.VIBE_HOME, "config.toml");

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
	// A provider the user wrote by hand (no marker) is listed but not removed by us.
	fs.appendFileSync(file(), '\n[[providers]]\nname = "hand"\napi_base = "https://hand.example/v1"\n');
	const hand = lib.listProviders().find((p) => p.name === "hand");
	assert.equal(hand.ours, false);
	assert.throws(() => lib.removeProvider("hand"), /by hand/);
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
