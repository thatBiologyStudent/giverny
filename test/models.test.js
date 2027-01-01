// The model list: catalog cache, fresh session options, merging.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { catalogCacheModels, freshSessionModels, mergeModels } from "../server/models.js";

test("catalog cache: newest snapshot, thinking levels and vision", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-models-"));
	fs.writeFileSync(
		path.join(home, "model_catalog_cache.json"),
		JSON.stringify({
			old: { stored_at_timestamp: 1, payload: { models: [{ id: "old-model", label: "Old" }] } },
			new: {
				stored_at_timestamp: 2,
				payload: { models: [{ id: "m1", label: "Model One", aliases: ["m1-alias"], parameters: { reasoning: ["low", "high"] }, capabilities: { vision: true } }] },
			},
		}),
	);
	const models = catalogCacheModels(home);
	assert.equal(models.length, 1);
	assert.deepEqual(models[0], { id: "m1", label: "Model One", aliases: ["m1-alias"], reasoning: ["low", "high"], vision: true });
	assert.deepEqual(catalogCacheModels(path.join(home, "nope")), []);
});

test("fresh session options: model entries flattened, groups included", () => {
	const options = [
		{ id: "agent", category: "agent", options: [{ value: "giverny", name: "Giverny" }] },
		{
			id: "model",
			category: "model",
			options: [
				{ value: "m1", name: "Model One" },
				{ name: "Group", options: [{ value: "m2", name: "Model Two" }] },
			],
		},
	];
	assert.deepEqual(
		freshSessionModels(options).map((m) => [m.id, m.label]),
		[
			["m1", "Model One"],
			["m2", "Model Two"],
		],
	);
	assert.deepEqual(freshSessionModels([]), []);
});

test("mergeModels: first source wins per id, price added", () => {
	const merged = mergeModels(
		[
			[
				{ id: "a", label: "A", reasoning: ["high"] },
				{ id: "b", label: "B" },
			],
			[{ id: "b", label: "B2" }, { id: "c", label: "C" }],
		],
		(id) => ({ input: 1 }),
	);
	assert.deepEqual(
		merged.map((m) => [m.id, m.label, m.price?.input]),
		[
			["a", "A", 1],
			["b", "B", 1],
			["c", "C", 1],
		],
	);
	assert.equal(merged.find((m) => m.id === "a").reasoning[0], "high"); // the cache's levels survive
});

test("mergeModels: a later source fills in the provider the winning entry lacks", () => {
	const merged = mergeModels([
		[{ id: "m1", label: "One" }],
		[{ id: "m1", label: "One again", provider: "openrouter" }, { id: "m2", label: "Two", provider: "big" }],
	]);
	const m1 = merged.find((m) => m.id === "m1");
	assert.equal(m1.label, "One"); // first source still wins
	assert.equal(m1.provider, "openrouter"); // ... but its provider is filled in from the later source
	assert.equal(merged.find((m) => m.id === "m2").provider, "big");
});
