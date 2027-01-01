// The chat model picker's curation filter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickerModels, withDefaults, vibeOwn, orderCurationRows, ownModelIds, orderTickRows, mergeTickRows, modelsToSave, modelPickerIds, diffPickerIds, applyPickerDiff } from "../public/picker-filter.js";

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

test("vibeOwn: a model is Vibe's own unless its catalog entry names a non-mistral provider", () => {
	assert.equal(vibeOwn(undefined), true); // not in the catalog at all
	assert.equal(vibeOwn({}), true); // Vibe's own cache entries carry no provider
	assert.equal(vibeOwn({ provider: "" }), true);
	assert.equal(vibeOwn({ provider: "mistral" }), true);
	assert.equal(vibeOwn({ provider: "openrouter" }), false);
	assert.equal(vibeOwn({ provider: "big" }), false);
});

test("orderCurationRows: ticked first, then Vibe's own, then the rest", () => {
	const models = [{ value: "a" }, { value: "b" }, { value: "c" }, { value: "d" }];
	const catalog = new Map([
		["a", { provider: "mistral" }],
		["b", { provider: "openrouter" }],
		["c", {}],
		["d", { provider: "openrouter" }],
	]);
	const order = orderCurationRows(models, new Set(["b"]), catalog).map((m) => m.value);
	assert.deepEqual(order, ["b", "a", "c", "d"]); // b ticked; a, c Vibe's own; d custom
});

test("ownModelIds: the ids of Vibe's own models in an options list", () => {
	const models = [{ value: "a" }, { value: "b" }, { value: "c" }];
	const catalog = new Map([["a", {}], ["b", { provider: "openrouter" }]]);
	assert.deepEqual(ownModelIds(models, catalog), ["a", "c"]); // c is not in the catalog: own
});

test("orderTickRows: ticked rows first, stable within each group", () => {
	const rows = [
		{ name: "x", ticked: false },
		{ name: "y", ticked: true },
		{ name: "z", ticked: false },
		{ name: "w", ticked: true },
	];
	assert.deepEqual(orderTickRows(rows).map((r) => r.name), ["y", "w", "x", "z"]);
});

test("mergeTickRows: editing keeps saved models ticked, new ones start unticked", () => {
	const merged = mergeTickRows([{ name: "a", alias: "A", ticked: true }], ["a", "b", "c"], false);
	assert.deepEqual(merged, [
		{ name: "a", alias: "A", ticked: true },
		{ name: "b", alias: "", ticked: false },
		{ name: "c", alias: "", ticked: false },
	]);
});

test("mergeTickRows: a fresh provider ticks all when tickNew, existing rows keep their state", () => {
	assert.deepEqual(mergeTickRows([], ["a", "b"], true), [
		{ name: "a", alias: "", ticked: true },
		{ name: "b", alias: "", ticked: true },
	]);
	assert.deepEqual(mergeTickRows([{ name: "a", ticked: false }], ["a", "b"], true), [
		{ name: "a", alias: "", ticked: false },
		{ name: "b", alias: "", ticked: true },
	]);
});

test("modelsToSave: only ticked listed models are saved, extra lines are kept, aliases come from the textarea", () => {
	const lines = [
		{ name: "a", alias: "line-alias" },
		{ name: "b", alias: "" },
		{ name: "extra", alias: "E" },
	];
	const rows = [
		{ name: "a", alias: "row-alias", ticked: true },
		{ name: "b", alias: "", ticked: false },
	];
	assert.deepEqual(modelsToSave(lines, rows), [
		{ name: "a", alias: "line-alias" }, // the textarea's alias wins
		{ name: "extra", alias: "E" }, // not listed: kept
	]);
});

test("modelsToSave: a listed model whose line was deleted is not saved; nothing left means save nothing", () => {
	assert.deepEqual(modelsToSave([{ name: "extra", alias: "" }], [{ name: "a", ticked: true }]), [{ name: "extra", alias: "" }]);
	assert.deepEqual(modelsToSave([{ name: "b", alias: "" }], [{ name: "b", ticked: false }]), []);
	assert.deepEqual(modelsToSave([], []), []);
});

test("modelPickerIds and diffPickerIds: ids are alias || name, an alias change moves the id", () => {
	assert.deepEqual(modelPickerIds([{ name: "a", alias: "A" }, { name: "b" }]), ["A", "b"]);
	const diff = diffPickerIds([{ name: "a", alias: "A" }, { name: "b" }], [{ name: "a", alias: "A2" }, { name: "c" }]);
	assert.deepEqual(diff, { added: ["A2", "c"], removed: ["A", "b"] });
	assert.deepEqual(applyPickerDiff(["A", "b", "other"], diff), ["other", "A2", "c"]);
	assert.deepEqual(applyPickerDiff(undefined, { added: ["x"], removed: [] }), ["x"]);
});

test("diffPickerIds: trimming a provider down adds ALL saved ids, so a kept model that was not included shows up", () => {
	const before = [{ name: "a", alias: "A" }, { name: "b" }, { name: "c" }];
	const after = [{ name: "a", alias: "A" }, { name: "b" }]; // c taken out, a and b kept
	const diff = diffPickerIds(before, after);
	assert.deepEqual(diff, { added: ["A", "b"], removed: ["c"] }); // all saved ids, not just the new ones
	assert.deepEqual(applyPickerDiff(["b"], diff), ["b", "A"]); // a was not included before: now it is; c is gone
});

test("diffPickerIds: an unchanged set of ids leaves included exactly as it is", () => {
	const before = [{ name: "a", alias: "A" }, { name: "b" }];
	const after = [{ name: "b" }, { name: "a", alias: "A" }]; // same ids, different order: only key/URL edited
	assert.deepEqual(diffPickerIds(before, after), { added: [], removed: [] });
	assert.deepEqual(applyPickerDiff(["b", "other"], diffPickerIds(before, after)), ["b", "other"]);
});

test("diffPickerIds: a new provider adds all its saved ids", () => {
	assert.deepEqual(diffPickerIds([], [{ name: "a" }, { name: "b", alias: "B" }]), { added: ["a", "B"], removed: [] });
});

test("diffPickerIds: an alias change is an id change (old id out, new id in)", () => {
	assert.deepEqual(diffPickerIds([{ name: "a", alias: "A" }], [{ name: "a", alias: "A2" }]), { added: ["A2"], removed: ["A"] });
});

test("modelsToSave: the same model name twice with different aliases ticks per name + alias", () => {
	const rows = [
		{ name: "m", alias: "x", ticked: true },
		{ name: "m", alias: "y", ticked: false },
	];
	assert.deepEqual(modelsToSave([{ name: "m", alias: "x" }, { name: "m", alias: "y" }], rows), [{ name: "m", alias: "x" }]);
});

test("modelsToSave: an exact name + alias row wins over the name fallback", () => {
	const rows = [
		{ name: "m", alias: "x", ticked: false },
		{ name: "m", alias: "y", ticked: true },
	];
	assert.deepEqual(modelsToSave([{ name: "m", alias: "x" }], rows), []); // exact row unticked, even though the other is ticked
	assert.deepEqual(modelsToSave([{ name: "m", alias: "y" }], rows), [{ name: "m", alias: "y" }]);
});

test("modelsToSave: a changed alias falls back to the name (one row: its tick; several: any ticked)", () => {
	// one row with that name: use its tick
	assert.deepEqual(modelsToSave([{ name: "m", alias: "z" }], [{ name: "m", alias: "x", ticked: true }]), [{ name: "m", alias: "z" }]);
	assert.deepEqual(modelsToSave([{ name: "m", alias: "z" }], [{ name: "m", alias: "x", ticked: false }]), []);
	// several rows with that name: save the line if any of them is ticked
	const some = [
		{ name: "m", alias: "x", ticked: true },
		{ name: "m", alias: "y", ticked: false },
	];
	assert.deepEqual(modelsToSave([{ name: "m", alias: "z" }], some), [{ name: "m", alias: "z" }]);
	const none = [
		{ name: "m", alias: "x", ticked: false },
		{ name: "m", alias: "y", ticked: false },
	];
	assert.deepEqual(modelsToSave([{ name: "m", alias: "z" }], none), []);
});
