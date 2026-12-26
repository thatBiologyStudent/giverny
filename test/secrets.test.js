// API keys on disk: sealed with the desktop app's key, readable only with it, and never lost.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-sectest-"));
after(() => fs.rmSync(home, { recursive: true, force: true }));
const file = path.join(home, ".giverny", "settings.json");
const text = () => fs.readFileSync(file, "utf8");
const KEY = randomBytes(32).toString("base64");
// Each step is a start of its own, as in real life. The key comes through stdin.
const run = (key, code) => {
	const env = { ...process.env, HOME: home, USERPROFILE: home };
	if (key !== null) env.GIVERNY_KEY_STDIN = "1";
	const src = `const s = await import(${JSON.stringify(new URL("../server/settings.js", import.meta.url).href)}); const out = await (async () => { ${code} })(); console.log(JSON.stringify(out ?? null));`;
	return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", src], { env, input: key ?? "", cwd: root, encoding: "utf8" }));
};
const read = "const g = s.getSettings(); return { keys: g.providerKeys, mcp: g.mcpServers, pass: g.sync.appPassword, theme: g.theme, locked: s.secretsLocked() };";

test("plain without a key, sealed at the first start with one, and never lost", () => {
	run(null, 's.saveSettings({ providerKeys: { A_KEY: "sk-one" }, mcpServers: [{ name: "db", args: ["tok-two"] }], sync: { appPassword: "pw-three" } }); s.replaceSettings({ ...s.getSettings(), theme: "light" });');
	assert.match(text(), /sk-one/);
	if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);

	const all = { keys: { A_KEY: "sk-one" }, mcp: [{ name: "db", args: ["tok-two"] }], pass: "pw-three", theme: "light", locked: false };
	assert.deepEqual(run(KEY, read), all);
	for (const f of [file, `${file}.bak`]) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /sk-one|tok-two|pw-three/, f);
	assert.deepEqual(run(KEY, read), all);

	// Without the key, or with another: other settings can change, the sealed part stays.
	for (const other of [null, "", randomBytes(32).toString("base64")]) {
		const r = run(other, `s.saveSettings({ theme: "dark" }); ${read}`);
		assert.deepEqual([r.locked, r.keys, r.theme], [true, {}, "dark"]);
		assert.match(run(other, 'try { s.saveSettings({ providerKeys: { B: "new" } }); } catch (e) { return e.message; }'), /locked/);
	}
	assert.deepEqual(run(KEY, read), { ...all, theme: "dark" });
});

test("sealed keys that cannot be opened any more can be given up", () => {
	const other = randomBytes(32).toString("base64");
	run(other, "s.getSettings(); s.forgetSecrets(); s.saveSettings({ providerKeys: { B: 'sk-new' } });");
	assert.deepEqual(run(other, read).keys, { B: "sk-new" });
	assert.doesNotMatch(text(), /sk-new/);
});
