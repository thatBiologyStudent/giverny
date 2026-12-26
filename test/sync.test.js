// Settings sync (server/sync.js): payload filtering, the last-write-wins decision, the WebDAV
// URL and transport (with a stubbed fetch — no network), and the provider block round-trip
// (in a temporary VIBE_HOME). The settings file is sandboxed with --mock before importing.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.argv.push("--mock"); // settings.js then uses ~/.giverny/mock-settings, never the real file
process.env.VIBE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-sync-"));
const settingsLib = await import("../server/settings.js");
const syncLib = await import("../server/sync.js");
const providersLib = await import("../server/vibe-providers.js");
const configFile = () => path.join(process.env.VIBE_HOME, "config.toml");

test("payload keeps the shareable settings and drops machine-local ones", () => {
	const settings = {
		...structuredClone(settingsLib.DEFAULT_SETTINGS),
		theme: "light",
		providerKeys: { OPENROUTER_API_KEY: "sk-test" }, // travels only when switched on
		sync: { url: "https://cloud.example.com", username: "me", appPassword: "secret", remotePath: "x.json", enabled: true },
		computer: { code: true, blocked: ["cmd"] },
		mcpServers: [{ name: "local", type: "stdio", command: "C:\\tools\\server.exe" }],
		syncState: { localSavedAt: "2025-01-01T00:00:00.000Z" },
		unknownFutureKey: "x",
	};
	const payload = syncLib.buildPayload(settings, [], "2025-01-02T00:00:00.000Z");
	assert.equal(payload.savedAt, "2025-01-02T00:00:00.000Z");
	assert.equal(payload.settings.theme, "light");
	assert.ok(!JSON.stringify(payload).includes("sk-test"));
	settings.sync.keys = true;
	const withKeys = syncLib.buildPayload(settings, []);
	assert.deepEqual(withKeys.settings.providerKeys, { OPENROUTER_API_KEY: "sk-test" });
	for (const k of syncLib.SYNC_SETTINGS_KEYS) assert.ok(k in withKeys.settings, `${k} should sync`);
	for (const k of ["sync", "computer", "mcpServers", "syncState", "unknownFutureKey"]) assert.ok(!(k in payload.settings), `${k} must not sync`);
	assert.ok(!JSON.stringify(payload).includes("secret")); // the app password never travels
});

test("last-write-wins decision", () => {
	assert.equal(syncLib.decideSync(null, null), "upload"); // nothing remote yet
	assert.equal(syncLib.decideSync("2025-01-02T00:00:00.000Z", null), "download"); // first sync on this computer
	assert.equal(syncLib.decideSync("2025-01-03T00:00:00.000Z", "2025-01-02T00:00:00.000Z"), "download");
	assert.equal(syncLib.decideSync("2025-01-01T00:00:00.000Z", "2025-01-02T00:00:00.000Z"), "upload");
	assert.equal(syncLib.decideSync("2025-01-02T00:00:00.000Z", "2025-01-02T00:00:00.000Z"), "noop");
	assert.equal(syncLib.decideSync("garbage", "2025-01-02T00:00:00.000Z"), "upload"); // unparseable counts as oldest
});

test("webdavUrl builds the Nextcloud DAV path", () => {
	assert.equal(syncLib.webdavUrl("https://cloud.example.com", "me", "giverny-sync.json"), "https://cloud.example.com/remote.php/dav/files/me/giverny-sync.json");
	assert.equal(syncLib.webdavUrl("https://example.com/nextcloud/", "me", "/giverny-sync.json"), "https://example.com/nextcloud/remote.php/dav/files/me/giverny-sync.json"); // subpath base, slashes
	assert.equal(syncLib.webdavUrl("https://cloud.example.com", "me@example.com", "apps/giverny/sync file.json"), "https://cloud.example.com/remote.php/dav/files/me%40example.com/apps/giverny/sync%20file.json");
	assert.throws(() => syncLib.webdavUrl("cloud.example.com", "me", "x.json"), /base URL/);
	assert.throws(() => syncLib.webdavUrl("https://cloud.example.com", "", "x.json"), /required/);
	assert.throws(() => syncLib.webdavUrl("https://cloud.example.com", "me", ""), /required/);
});

test("webdav transport: basic auth, 404, readable errors", async () => {
	const cfg = { url: "https://cloud.example.com", username: "me", appPassword: "pw", remotePath: "giverny-sync.json" };
	const calls = [];
	const stub = async (url, opts) => {
		calls.push({ url, method: opts.method, auth: opts.headers.Authorization });
		return { ok: true, status: 200, text: async () => JSON.stringify({ savedAt: "2025-01-02T00:00:00.000Z", settings: { theme: "dark" }, providers: [] }) };
	};
	const r = await syncLib.downloadRemote(cfg, stub);
	assert.ok(r.exists);
	assert.equal(r.payload.savedAt, "2025-01-02T00:00:00.000Z");
	assert.equal(calls[0].auth, `Basic ${Buffer.from("me:pw").toString("base64")}`);

	assert.deepEqual(await syncLib.downloadRemote(cfg, async () => ({ ok: false, status: 404 })), { exists: false }); // nothing remote yet
	await assert.rejects(() => syncLib.downloadRemote(cfg, async () => ({ ok: false, status: 401 })), /username and the app password/);
	await assert.rejects(() => syncLib.downloadRemote(cfg, async () => ({ ok: false, status: 500 })), /HTTP 500/);
	await assert.rejects(() => syncLib.downloadRemote(cfg, async () => {
		throw new Error("ENOTFOUND");
	}), /Could not reach Nextcloud/);
	await assert.rejects(() => syncLib.downloadRemote(cfg, async () => ({ ok: true, status: 200, text: async () => "hello" })), /not valid JSON/);
	await assert.rejects(() => syncLib.downloadRemote(cfg, async () => ({ ok: true, status: 200, text: async () => "{}" })), /not a Giverny sync file/);

	await syncLib.uploadRemote(cfg, { savedAt: "x", settings: {}, providers: [] }, stub);
	assert.equal(calls.at(-1).method, "PUT");
	await assert.rejects(() => syncLib.uploadRemote(cfg, {}, async () => ({ ok: false, status: 507 })), /HTTP 507/);
});

test("provider blocks round-trip through the payload", () => {
	providersLib.addProvider({ name: "openrouter", apiBase: "https://openrouter.ai/api/v1", apiKeyEnvVar: "OPENROUTER_API_KEY", models: [{ name: "mistralai/mistral-large-4-0", alias: "ml4" }] });
	providersLib.addProvider({ name: "local", apiBase: "http://localhost:1234/v1", models: [{ name: "qwen" }] });
	fs.appendFileSync(configFile(), '\n[[providers]]\nname = "hand"\napi_base = "https://hand.example/v1"\n'); // the user's own entry
	const payload = syncLib.buildPayload(settingsLib.getSettings(), syncLib.collectProviders());
	assert.deepEqual(payload.providers.map((p) => p.name).sort(), ["local", "openrouter"]);

	// wipe our blocks (the hand-written entry stays), then apply the payload back
	providersLib.removeProvider("openrouter");
	providersLib.removeProvider("local");
	assert.deepEqual(syncLib.collectProviders(), []);
	assert.deepEqual(syncLib.applyProviders(payload.providers), []);
	assert.deepEqual(syncLib.collectProviders(), payload.providers);
	assert.ok(providersLib.listProviders().some((p) => p.name === "hand" && !p.ours)); // untouched

	// applying again replaces in place: exactly one entry per provider
	syncLib.applyProviders(payload.providers);
	assert.equal(providersLib.listProviders().filter((p) => p.name === "openrouter").length, 1);
	// a provider the remote no longer has is removed from ours
	syncLib.applyProviders(payload.providers.filter((p) => p.name !== "local"));
	assert.deepEqual(syncLib.collectProviders().map((p) => p.name), ["openrouter"]);
});

test("syncNow: upload on first sync, noop when equal, download when the remote is newer", async () => {
	settingsLib.saveSettings({ sync: { url: "https://cloud.example.com", username: "me", appPassword: "pw", remotePath: "giverny-sync.json", enabled: true, keys: true } });
	settingsLib.patchLocal({ syncState: { localSavedAt: "2025-01-02T00:00:00.000Z" } }); // deterministic timestamps
	let remote = null;
	const stub = async (url, opts) => {
		if (opts.method === "GET") return remote ? { ok: true, status: 200, text: async () => JSON.stringify(remote) } : { ok: false, status: 404 };
		if (opts.method === "PUT") {
			remote = JSON.parse(opts.body);
			return { ok: true, status: 204 };
		}
		throw new Error(`unexpected ${opts.method}`);
	};

	// first sync: nothing remote yet → uploads, and the payload carries no credentials
	let r = await syncLib.syncNow({ fetchImpl: stub });
	assert.equal(r.ok, true);
	assert.equal(r.action, "upload");
	assert.equal(remote.savedAt, "2025-01-02T00:00:00.000Z");
	assert.ok(!("sync" in remote.settings));
	assert.ok(!JSON.stringify(remote).includes("pw"));

	// unchanged → no-op, no second upload
	r = await syncLib.syncNow({ fetchImpl: stub });
	assert.equal(r.action, "noop");

	// a local change makes this computer newer → upload (hasSynced stays set)
	settingsLib.patchLocal({ syncState: { localSavedAt: "2025-01-03T00:00:00.000Z", hasSynced: true } });
	r = await syncLib.syncNow({ fetchImpl: stub });
	assert.equal(r.action, "upload");
	assert.equal(remote.savedAt, "2025-01-03T00:00:00.000Z");

	// another computer uploaded something newer → download applies it, machine-local keys survive
	remote = { savedAt: "2025-01-04T00:00:00.000Z", settings: { theme: "dark", providerKeys: { OPENROUTER_API_KEY: "sk-from-mac" }, computer: { code: true } }, providers: [] };
	r = await syncLib.syncNow({ fetchImpl: stub });
	assert.equal(r.ok, true);
	assert.equal(r.action, "download");
	const st = settingsLib.getSettings();
	assert.equal(st.theme, "dark");
	assert.equal(st.providerKeys.OPENROUTER_API_KEY, "sk-from-mac");
	assert.equal(st.sync.appPassword, "pw"); // the sync credentials are local only
	assert.notEqual(st.computer.code, true); // a hand-added machine-local key in the payload is not applied
	assert.equal(st.syncState.localSavedAt, "2025-01-04T00:00:00.000Z");
	assert.equal(st.syncState.hasSynced, true); // a completed sync is remembered, local only
	assert.ok(fs.existsSync(path.join(os.homedir(), ".giverny", "mock-settings", "settings.json.bak"))); // backed up before overwriting

	// equal again → no-op
	r = await syncLib.syncNow({ fetchImpl: stub });
	assert.equal(r.action, "noop");

	// an unreachable server is a readable failure, kept in the status
	r = await syncLib.syncNow({ fetchImpl: async () => {
		throw new Error("ENOTFOUND");
	} });
	assert.equal(r.ok, false);
	assert.match(r.error, /Could not reach Nextcloud/);
	assert.match(syncLib.getSyncStatus().error, /Could not reach Nextcloud/);

	// leave the mock sandbox inert (sync off, no state)
	settingsLib.saveSettings({ sync: { url: "", username: "", appPassword: "", remotePath: "giverny-sync.json", enabled: false } });
	settingsLib.patchLocal({ syncState: {} });
});

test("first sync on a fresh machine adopts the cloud instead of clobbering it", async () => {
	// Machine B, freshly configured: the credentials save bumped localSavedAt past the cloud
	// file's savedAt, but this machine has never completed a sync (hasSynced absent).
	settingsLib.saveSettings({ sync: { url: "https://cloud.example.com", username: "me", appPassword: "pw", remotePath: "giverny-sync.json", enabled: true, keys: true } });
	settingsLib.patchLocal({ syncState: { localSavedAt: "2026-06-01T00:00:00.000Z" } });
	let uploaded = null;
	const remote = { savedAt: "2020-01-01T00:00:00.000Z", settings: { theme: "dark", providerKeys: { OPENROUTER_API_KEY: "sk-from-A" } }, providers: [] }; // machine A's file
	const stub = async (url, opts) => {
		if (opts.method === "GET") return { ok: true, status: 200, text: async () => JSON.stringify(remote) };
		if (opts.method === "PUT") {
			uploaded = JSON.parse(opts.body);
			return { ok: true, status: 204 };
		}
		throw new Error(`unexpected ${opts.method}`);
	};

	// the first sync downloads A's settings instead of uploading B's defaults over them
	const r = await syncLib.syncNow({ fetchImpl: stub });
	assert.equal(r.ok, true);
	assert.equal(r.action, "download");
	assert.equal(uploaded, null); // nothing was uploaded
	const st = settingsLib.getSettings();
	assert.equal(st.theme, "dark");
	assert.equal(st.providerKeys.OPENROUTER_API_KEY, "sk-from-A");
	assert.equal(st.syncState.hasSynced, true);
	assert.equal(st.syncState.localSavedAt, "2020-01-01T00:00:00.000Z");

	// normal last-write-wins resumes: a local change uploads again, and touchLocal keeps hasSynced
	settingsLib.saveSettings({ theme: "light" });
	syncLib.touchLocal();
	assert.equal(settingsLib.getSettings().syncState.hasSynced, true);
	const r2 = await syncLib.syncNow({ fetchImpl: stub });
	assert.equal(r2.ok, true);
	assert.equal(r2.action, "upload");
	assert.ok(uploaded);
	assert.equal(uploaded.settings.theme, "light");
	assert.equal(uploaded.settings.providerKeys.OPENROUTER_API_KEY, "sk-from-A"); // the keys came along

	// leave the mock sandbox inert
	settingsLib.saveSettings({ sync: { url: "", username: "", appPassword: "", remotePath: "giverny-sync.json", enabled: false } });
	settingsLib.patchLocal({ syncState: {} });
});
