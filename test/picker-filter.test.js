// The chat model picker's curation filter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickerModels } from "../public/picker-filter.js";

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
