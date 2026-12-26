import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { _setDefaults, agentModel, deleteProfile, ensureProfiles, lineDiff, listProfiles, markDefaults, rebaseInstructions, resetProfile, saveProfile } from "../server/profiles.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-profiles-"));
process.env.HOME = process.env.USERPROFILE = home; // backups go under the temp folder too

test("Giverny's own profiles are written and read back", () => {
	ensureProfiles(home);
	const { profiles } = listProfiles(home);
	const names = profiles.map((p) => p.name);
	for (const n of ["giverny", "giverny-plan", "giverny-work"]) assert.ok(names.includes(n), n);
	const plan = profiles.find((p) => p.name === "giverny-plan");
	assert.ok(plan.ours && plan.managed);
	assert.ok(plan.disabledTools.includes("write_file"));
	assert.match(plan.instructions, /plan mode/);
});

test("create, edit and delete keep unknown keys and tables", () => {
	const dir = path.join(home, "agents");
	fs.writeFileSync(path.join(dir, "mine.toml"), `# my notes\ndisplay_name = "Mine"\nactive_model = "x"\ninstructions = '''\nraw \ text'''\n\n[tools.bash]\npermission = "always"\n`);
	const saved = saveProfile(home, { name: "mine", displayName: "Mine 2", description: 'Says "hi"', instructions: 'Line one\nends with a quote"', disabledTools: ["bash", "edit", "bad name"] });
	assert.equal(saved.displayName, "Mine 2");
	assert.equal(saved.description, 'Says "hi"');
	assert.equal(saved.instructions, 'Line one\nends with a quote"');
	assert.deepEqual(saved.disabledTools, ["bash", "edit"]);
	const text = fs.readFileSync(path.join(dir, "mine.toml"), "utf8");
	assert.match(text, /# my notes/);
	assert.match(text, /active_model = "x"/);
	assert.match(text, /\[tools\.bash\]\npermission = "always"/);
	assert.deepEqual(saved.otherSettings, ["active_model", "[tools.bash]"]);

	assert.throws(() => saveProfile(home, { name: "mine" }, true), /already exists/);
	assert.throws(() => saveProfile(home, { name: "../evil" }, true), /letters/);
	const made = saveProfile(home, { name: "reviewer", displayName: "Reviewer", instructions: "Review only.", disabledTools: [] }, true);
	assert.equal(made.instructions, "Review only.");
	deleteProfile(home, "reviewer");
	assert.ok(!fs.existsSync(path.join(dir, "reviewer.toml")));
	assert.throws(() => deleteProfile(home, "giverny"), /reset it/);
});

test("editing one of ours makes it the user's; reset brings ours back", () => {
	const edited = saveProfile(home, { name: "giverny", displayName: "My Giverny", instructions: "Custom." });
	assert.equal(edited.ours, false);
	ensureProfiles(home); // an app update must not overwrite the user's copy
	assert.equal(listProfiles(home).profiles.find((p) => p.name === "giverny").instructions, "Custom.");
	resetProfile(home, "giverny");
	const back = listProfiles(home).profiles.find((p) => p.name === "giverny");
	assert.ok(back.ours);
	assert.equal(back.displayName, "Giverny");
});

test("the user's edits move onto new default instructions", () => {
	const v1 = "Role line.\nRule A.\nRule B.\nRule C.";
	const v2 = "Role line.\nRule A, sharper.\nRule B.\nRule C.\nRule D.";
	const mine = "My intro.\nRole line.\nRule A.\nMy rule after A.\nRule C.\nMy rule after C.";
	const r = rebaseInstructions(mine, v1, v2);
	// Rule B stays removed, A's new wording comes in, D is added, and every one of my lines is in its place.
	assert.equal(r.text, "My intro.\nRole line.\nRule A, sharper.\nRule C.\nMy rule after C.\nRule D.\n\nMy rule after A.");
	assert.equal(r.unplaced, 1); // "Rule A." itself changed, so the line after it goes at the end
	const same = rebaseInstructions("Role line.\nRule A.\nMine.\nRule B.\nRule C.", v1, "Role line.\nRule A.\nRule B.\nRule C.\nRule D.");
	assert.equal(same.text, "Role line.\nRule A.\nMine.\nRule B.\nRule C.\nRule D.");
	assert.equal(same.unplaced, 0);
	assert.deepEqual(lineDiff("a\nb", "a\nc").map((d) => d.t + d.line), [" a", "-b", "+c"]);
});

test("an edited copy is told when the defaults change, and can take them over or keep its own", () => {
	const h2 = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-defaults-"));
	const was = _setDefaults({ giverny: ["One.\nTwo."], "giverny-plan": ["P."], "giverny-work": ["W."] });
	try {
		ensureProfiles(h2);
		saveProfile(h2, { name: "giverny", displayName: "Giverny", instructions: "One.\nTwo.\nMine." });
		let p = listProfiles(h2).profiles.find((x) => x.name === "giverny");
		assert.equal(p.baseVersion, 1);
		assert.equal(p.defaultsUpdate, undefined);
		assert.match(fs.readFileSync(p.file, "utf8"), /^# Your copy of Giverny's agent, based on its default instructions v1\./);

		_setDefaults({ giverny: ["One.\nTwo.", "One.\nTwo.\nThree."], "giverny-plan": ["P."], "giverny-work": ["W."] });
		p = listProfiles(h2).profiles.find((x) => x.name === "giverny");
		assert.deepEqual([p.defaultsUpdate.from, p.defaultsUpdate.to], [1, 2]);
		assert.equal(p.defaultsUpdate.merged, "One.\nTwo.\nMine.\nThree.");
		assert.equal(p.instructions, "One.\nTwo.\nMine."); // nothing changes until the user saves

		// Keep mine: the notice goes, the text stays.
		markDefaults(h2, "giverny", 2);
		p = listProfiles(h2).profiles.find((x) => x.name === "giverny");
		assert.equal(p.defaultsUpdate, undefined);
		assert.equal(p.instructions, "One.\nTwo.\nMine.");
		assert.equal((fs.readFileSync(p.file, "utf8").match(/based on its default/g) || []).length, 1);

		// Take them over: saving with the new base records it.
		_setDefaults({ giverny: ["One.\nTwo.", "One.\nTwo.\nThree.", "One.\nTwo.\nThree.\nFour."], "giverny-plan": ["P."], "giverny-work": ["W."] });
		p = listProfiles(h2).profiles.find((x) => x.name === "giverny");
		saveProfile(h2, { ...p, instructions: p.defaultsUpdate.merged, baseVersion: 3 });
		p = listProfiles(h2).profiles.find((x) => x.name === "giverny");
		assert.equal(p.instructions, "One.\nTwo.\nMine.\nFour."); // "Three." was turned down with Keep mine, so it stays out
		assert.equal(p.baseVersion, 3);
		// A plain save afterwards keeps the base it had.
		saveProfile(h2, { ...p, description: "changed" });
		assert.equal(listProfiles(h2).profiles.find((x) => x.name === "giverny").baseVersion, 3);
		// An edited copy from before this notice existed (no comment) counts as based on v1.
		fs.writeFileSync(p.file, fs.readFileSync(p.file, "utf8").replace(/^# Your copy.*\n/, ""));
		assert.equal(listProfiles(h2).profiles.find((x) => x.name === "giverny").defaultsUpdate.from, 1);
	} finally {
		_setDefaults(was);
	}
});

test("agentModel resolves the model: profile file, then settings, else null", () => {
	const dir = path.join(home, "agents");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "task-code.toml"), 'active_model = "profile-model"\n');
	const orch = { orchestrator: { tasks: [{ id: "code", model: "settings-model" }, { id: "test", model: "settings-model" }] }, subagents: { model: "sub-model" } };
	// The profile's active_model wins over the settings table.
	assert.deepEqual(agentModel(home, "task-code", orch), { agent: "task-code", model: "profile-model", source: "profile" });
	// No profile file: the task-<id> task row's model from the settings table.
	assert.deepEqual(agentModel(home, "task-test", orch), { agent: "task-test", model: "settings-model", source: "settings" });
	// The explore/helper subagent types fall back to the subagents model setting.
	assert.deepEqual(agentModel(home, "explore", orch), { agent: "explore", model: "sub-model", source: "settings" });
	assert.deepEqual(agentModel(home, "helper", { subagents: { model: "" } }), { agent: "helper", model: null });
	// A bare spawn ("generic") or an unknown agent: no model of its own (the session's model).
	assert.deepEqual(agentModel(home, "generic", orch), { agent: "generic", model: null });
	assert.deepEqual(agentModel(home, "task-write", orch), { agent: "task-write", model: null });
	// Invalid names are rejected (the name becomes a file path).
	assert.throws(() => agentModel(home, "../etc/passwd", orch), /Not an agent name/);
	assert.throws(() => agentModel(home, "Bad_Name", orch), /Not an agent name/);
	assert.throws(() => agentModel(home, "", orch), /Not an agent name/);
});
