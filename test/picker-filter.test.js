// The chat model picker's curation filter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickerModels, withDefaults } from "../public/picker-filter.js";

const options = [
	{ value: "large", name: "Large" },
	{ value: "nano", name: "Nano" },
	{ value: "glm", name: "GLM" },
];

test("curated off: everything shows", () => {
	assert.equal(pickerModels(options, "large", { curated: false, included: [] }).length, 3);
	assert.equal(pickerModels(options, "large", undefined).length, 3);
});

test("curated on: only included models, plus the session's current one", () => {
	const picker = { curated: true, included: ["nano"] };
	assert.deepEqual(
		pickerModels(options, "large", picker).map((o) => o.value),
		["large", "nano"],
	);
	assert.deepEqual(
		pickerModels(options, "glm", picker).map((o) => o.value),
		["nano", "glm"],
	);
	assert.deepEqual(pickerModels(options, "", { curated: true, included: [] }), []);
});

test("the new-session screen shows the defaults from Settings, not the agent's own", () => {
	const reported = [
		{ id: "agent", currentValue: "default", options: [{ value: "default" }, { value: "giverny" }, { value: "mine" }] },
		{ id: "m", category: "model", currentValue: "large", options: [{ name: "Group", options }] },
		{ id: "mode", currentValue: "ask", options: [{ value: "ask" }] },
	];
	const now = (d) => withDefaults(reported, d).map((o) => o.currentValue);
	assert.deepEqual(now({ agent: "giverny", model: "", mode: "" }), ["giverny", "large", "ask"]);
	assert.deepEqual(now({ agent: "mine", model: "nano", mode: "gone" }), ["mine", "nano", "ask"]);
	assert.deepEqual(now({ agent: "deleted" }), ["giverny", "large", "ask"]);
	assert.deepEqual(now(undefined), ["default", "large", "ask"]);
	assert.equal(reported[0].currentValue, "default");
});
