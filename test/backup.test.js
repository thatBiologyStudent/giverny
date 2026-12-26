// Backup and restore (server/backup.js), in temporary folders only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createBackup, decrypt, encrypt, inspectBackup, listFiles, mergeState, restoreBackup, safeName } from "../server/backup.js";

const CHAT = "1230c66e-d255-4da9-b042-e15443059996";
const KEY = "sk-very-secret-key-123456";
const put = (root, files) => {
	for (const [rel, text] of Object.entries(files)) {
		const f = path.join(root, ...rel.split("/"));
		fs.mkdirSync(path.dirname(f), { recursive: true });
		fs.writeFileSync(f, text);
	}
};
const get = (...p) => fs.readFileSync(path.join(...p), "utf8");
const settings = { theme: "light", providerKeys: { OPENROUTER_API_KEY: KEY }, mcpServers: [{ name: "db", args: ["--token", KEY] }], sync: { url: "https://cloud.example.com", appPassword: `${KEY}-nc`, enabled: true }, syncState: { hasSynced: true } };
const state = { recentProjects: ["/a", "/b"], titles: { [CHAT]: "My chat" }, inboxToken: `${KEY}-hook`, defaultAgent: "vibe" };

function setup(t) {
	const base = fs.mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
	t.after(() => fs.rmSync(base, { recursive: true, force: true }));
	const dirsAt = (n) => ({ app: path.join(base, n, "app"), work: path.join(base, n, "app", "work"), vibe: path.join(base, n, "vibe"), agents: path.join(base, n, "agents") });
	const from = dirsAt("old");
	put(from.app, { "commands/fix.md": "Fix it", "attachments/s/m/ä b.txt": "attached", "settings.json": KEY, "settings.json.bak": KEY, "browser-profile/Cookies": "x", "restore-undo/x/settings.json": KEY });
	put(from.work, { "report.md": "work", "yarn.lock": "keep me", "old.bak": "keep me too" });
	put(from.vibe, {
		"config.toml": 'theme = "dark"\napi_key_env_var = "OPENROUTER_API_KEY"\n',
		"AGENTS.md": "Be brief",
		"skills/pdf/SKILL.md": "---\nname: pdf\n---",
		"model_catalog_cache.json": "{}",
		"auth_mechanism.json": "{}",
		".cache.toml.lock": "",
		"logs/vibe.log": "log",
		"logs/session/active/x.lock": "",
		"logs/session/unified/.vibe-meta-04.lock": "",
		[`logs/session/unified/${CHAT}/CURRENT`]: "1",
		[`logs/session/unified/${CHAT}/chunks/a.json`]: "chunk ".repeat(5000),
		"logs/session/unified/child-abc/CURRENT": "2",
	});
	put(from.vibe, { "skills/pdf/run.sh": "#!/bin/sh" });
	fs.chmodSync(path.join(from.vibe, "skills/pdf/run.sh"), 0o755);
	fs.chmodSync(path.join(from.vibe, "skills/pdf/SKILL.md"), 0o444);
	fs.utimesSync(path.join(from.vibe, "logs/session/unified", CHAT, "CURRENT"), 1.7e9, 1.7e9);
	put(from.agents, { "skills/x/SKILL.md": "x" });
	fs.mkdirSync(path.join(base, "out"));
	return { base, from, to: dirsAt("new"), toDir: path.join(base, "out") };
}
const restoreInto = async (file, dirs, password, now = { settings: { providerKeys: {}, mcpServers: [] }, state: { recentProjects: [], inboxToken: "local" } }) => {
	let saved = null;
	const r = await restoreBackup({ file, password, dirs, ...now, save: (x) => void (saved = x) });
	return { r, saved };
};

test("everything comes back in another app's folders, with a password", async (t) => {
	const { from, to, toDir } = setup(t);
	const b = await createBackup({ dirs: from, settings, state, toDir, password: "pw" });
	assert.equal(b.chats, 1); // subagents are part of a chat, not chats of their own
	assert.deepEqual(b.left, []);
	if (process.platform !== "win32") assert.equal(fs.statSync(b.file).mode & 0o777, 0o600);
	const info = await inspectBackup(b.file);
	assert.ok(info.secrets && info.sameComputer);

	const { r, saved } = await restoreInto(b.file, to, "pw");
	assert.equal(r.chatsAdded, 1);
	const rel = (dirs) => listFiles(dirs).map((f) => f.name).sort();
	assert.deepEqual(rel(to), rel(from));
	for (const f of listFiles(from)) assert.deepEqual(fs.readFileSync(path.join(to[f.name.split("/")[0]], ...f.name.split("/").slice(1))), fs.readFileSync(f.abs), f.name);
	assert.equal(fs.statSync(path.join(to.vibe, "logs/session/unified", CHAT, "CURRENT")).mtimeMs, 1.7e12);
	assert.equal(get(to.work, "yarn.lock"), "keep me");
	if (process.platform !== "win32") assert.deepEqual(["run.sh", "SKILL.md"].map((f) => fs.statSync(path.join(to.vibe, "skills/pdf", f)).mode & 0o777), [0o755, 0o444]);
	for (const f of ["auth_mechanism.json", "model_catalog_cache.json", "logs/vibe.log", "logs/session/active", "logs/session/unified/.vibe-meta-04.lock"]) assert.ok(!fs.existsSync(path.join(to.vibe, f)), f);
	assert.equal(saved.settings.theme, "light");
	assert.equal(saved.settings.providerKeys.OPENROUTER_API_KEY, KEY);
	assert.equal(saved.settings.mcpServers[0].name, "db");
	assert.equal(saved.settings.sync.appPassword, `${KEY}-nc`);
	assert.equal(saved.settings.sync.enabled, false); // an old cloud copy must not replace the restored settings
	assert.equal(saved.state.titles[CHAT], "My chat");
	assert.equal(saved.state.inboxToken, "local");
});

test("secrets never end up readable in the file", async (t) => {
	const { from, to, toDir } = setup(t);
	put(from.vibe, { "extra.toml": `[x]\napi_key = "${KEY}"\n`, "skills/pdf/.env": `A=${KEY}` });
	for (const password of ["", "pw"]) {
		const b = await createBackup({ dirs: from, settings, state, toDir, password });
		const out = path.join(toDir, `plain-${password}`);
		const dirs = { app: path.join(out, "app"), work: path.join(out, "work"), vibe: path.join(out, "vibe"), agents: path.join(out, "agents") };
		const { saved } = await restoreInto(b.file, dirs, ""); // what someone without the password gets
		const all = JSON.stringify(saved) + listFiles(dirs).map((f) => get(f.abs)).join("\n");
		assert.ok(!all.includes(KEY));
		assert.equal(b.left.length, password ? 0 : 5, b.left.join());
		fs.renameSync(b.file, path.join(toDir, `b-${password}.zip`));
	}
	await restoreInto(path.join(toDir, "b-pw.zip"), to, "pw");
	assert.equal(get(to.vibe, "skills/pdf/.env"), `A=${KEY}`);
	assert.match(get(to.vibe, "extra.toml"), /api_key/);
});

test("chats already here are left alone; replaced files are kept", async (t) => {
	const { from, to, toDir } = setup(t);
	const { file } = await createBackup({ dirs: from, settings, state, toDir, password: "" });
	put(to.vibe, { [`logs/session/unified/${CHAT}/CURRENT`]: "newer", "AGENTS.md": "Mine", "config.toml": get(from.vibe, "config.toml") });
	const now = { settings: { theme: "dark", providerKeys: { MINE: "k" }, mcpServers: [{ name: "local" }], sync: { appPassword: "here" } }, state: { recentProjects: ["/b", "/c"], titles: { [CHAT]: "Renamed" }, inboxToken: "local" } };
	const { r, saved } = await restoreInto(file, to, "", now);
	assert.deepEqual([r.chatsAdded, r.chatsKept, r.unchanged], [0, 1, 1]);
	assert.equal(get(to.vibe, "logs/session/unified", CHAT, "CURRENT"), "newer");
	assert.ok(!fs.existsSync(path.join(to.vibe, "logs/session/unified", CHAT, "chunks"))); // never mixed
	assert.equal(get(to.vibe, "AGENTS.md"), "Be brief");
	assert.equal(get(r.undo, "vibe/AGENTS.md"), "Mine");
	assert.equal(JSON.parse(get(r.undo, "app/settings.json")).theme, "dark");
	assert.deepEqual([saved.settings.providerKeys, saved.settings.mcpServers, saved.settings.sync.appPassword], [{ MINE: "k" }, [{ name: "local" }], "here"]);
	assert.deepEqual(saved.state.recentProjects, ["/b", "/c", "/a"]);
	assert.equal(saved.state.titles[CHAT], "Renamed");
});

test("one file that cannot be written is reported and does not stop the restore", async (t) => {
	const { from, to, toDir } = setup(t);
	const { file } = await createBackup({ dirs: from, settings, state, toDir, password: "" });
	fs.mkdirSync(path.join(to.vibe, "AGENTS.md"), { recursive: true }); // a folder where the file should go
	const { r, saved } = await restoreInto(file, to, "");
	assert.equal(r.failed.length, 1);
	assert.match(r.failed[0], /AGENTS\.md/);
	assert.ok(r.chatsAdded === 1 && saved && fs.existsSync(path.join(to.vibe, "config.toml")));
});

test("a wrong password, a damaged file or a foreign zip changes nothing", async (t) => {
	const { base, from, to, toDir } = setup(t);
	const { file } = await createBackup({ dirs: from, settings, state, toDir, password: "pw" });
	await assert.rejects(restoreInto(file, to, "nope"), /Wrong password/);
	const buf = fs.readFileSync(file);
	const bad = path.join(base, "bad.zip");
	const hit = Buffer.from(buf);
	const at = hit.indexOf("chunks/a.json") + 25;
	hit[at] ^= 0xff;
	fs.writeFileSync(bad, hit);
	await assert.rejects(restoreInto(bad, to, "pw"), /damaged/);
	fs.writeFileSync(bad, buf.subarray(0, buf.length - 500));
	await assert.rejects(restoreInto(bad, to, "pw"), /not a backup/);
	fs.writeFileSync(bad, "hello");
	await assert.rejects(inspectBackup(bad), /not a backup/);
	assert.ok(!fs.existsSync(to.vibe) && !fs.existsSync(to.app));
});

test("a backup cannot write outside its folders", async (t) => {
	for (const bad of ["vibe/../../x", "vibe/./x", "vibe//x", "/etc/x", "../x", "vibe", "other/x", "vibe/a\\..\\x", "app/settings.json", "app/browser-profile/x", "vibe/auth_mechanism.json", "app/restore-undo/x"]) assert.ok(!safeName(bad), bad);
	for (const good of ["vibe/AGENTS.md", "work/yarn.lock", "vibe/skills/a/b.bak", "app/commands/x.md"]) assert.ok(safeName(good), good);
	// The same through a whole archive whose list and checksums are otherwise right.
	const { from, to, toDir, base } = setup(t);
	const { file } = await createBackup({ dirs: from, settings, state, toDir, password: "" });
	const evil = path.join(base, "evil.zip");
	const script = `import sys, json, zipfile
a, b = sys.argv[1:]
with zipfile.ZipFile(a) as i, zipfile.ZipFile(b, "w") as o:
    for n in i.namelist():
        d = i.read(n)
        if n == "manifest.json": d = d.replace(b"vibe/AGENTS.md", b"vibe/../../evil.md")
        o.writestr("vibe/../../evil.md" if n == "vibe/AGENTS.md" else n, d)`;
	const py = spawnSync("python3", ["-c", script, file, evil]);
	if (py.status !== 0) return t.skip("needs python3");
	await assert.rejects(restoreInto(evil, to, ""), /does not belong/);
	assert.ok(!fs.existsSync(to.vibe));
});

test("the backup must go outside the app's folders, and leaves no partial file behind", async (t) => {
	const { from, toDir } = setup(t);
	await assert.rejects(createBackup({ dirs: from, settings, state, toDir: from.app }), /outside/);
	await assert.rejects(createBackup({ dirs: from, settings, state, toDir: path.join(toDir, "nope") }), /does not exist/);
	const chat = path.join(from.vibe, "logs/session/unified", CHAT, "CURRENT");
	await assert.rejects(createBackup({ dirs: from, settings, state, toDir, onProgress: () => fs.writeFileSync(chat, "changed meanwhile") }), /changed while/);
	assert.deepEqual(fs.readdirSync(toDir), []);
});

test("encryption and state merging", () => {
	const box = encrypt("hello", "pw");
	assert.equal(decrypt(box, "pw"), "hello");
	assert.throws(() => decrypt(box, "pw2"), /Wrong password/);
	const m = mergeState({ recentProjects: ["/x"], hiddenProjects: [] }, { recentProjects: ["/X", "/y"], hiddenProjects: ["/x", "/z"], defaultAgent: "vibe" });
	assert.deepEqual([m.recentProjects, m.hiddenProjects, m.defaultAgent], [["/x", "/y"], ["/z"], "vibe"]);
});
