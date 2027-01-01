// Settings sync through the user's Nextcloud server (Settings › Sync). The app speaks WebDAV
// itself, so no local sync folder is needed and the Windows PC and the Mac share one JSON file:
//   { savedAt: <ISO timestamp>, settings: {...}, providers: [...] }
// Conflict rule: last write wins by the savedAt inside the payload (not file mtimes). This
// computer's state timestamp is kept in settings.json under "syncState" (local only, never in
// the payload). Only Node built-ins: the HTTP layer uses the global fetch (like vibe-providers.js)
// and is injectable, so the pure logic is testable without a network.
import { getSettings, patchLocal, replaceSettings } from "./settings.js";
import { addProvider, listProviders, removeProvider } from "./vibe-providers.js";

// Settings keys that travel in the sync file. Everything else in the settings object is
// machine-local and stays behind: the sync credentials themselves (sync), the Windows-only
// computer-use block (computer), MCP server commands/paths/env (mcpServers) and the sync state.
export const SYNC_SETTINGS_KEYS = [
	"theme", "sendKey", "notifications", "sound", "expandThinking", "defaultSpace", "showClaudeCodeChats",
	"newSession", "newWorkSession", "permissionRules", "browser", "docTools", "memory",
	"shellTimeout", "askWhenUnsure", "autoCompact", "autoContinue", "subagents",
	"orchestrator", "modelPicker", "providerKeys", "prices",
];

/** The settings object as it goes into the sync payload (a deep copy of the listed keys). API keys only when switched on: the file is readable on the server. */
export function filterSettingsForSync(settings, keys = !!settings?.sync?.keys) {
	const out = {};
	for (const k of SYNC_SETTINGS_KEYS) if (settings && k in settings && (k !== "providerKeys" || keys)) out[k] = structuredClone(settings[k]);
	return out;
}

/** The one JSON file that lives on the Nextcloud server. */
export function buildPayload(settings, providers, savedAt = new Date().toISOString()) {
	return { savedAt, settings: filterSettingsForSync(settings), providers: providers || [] };
}

const timeOf = (iso) => {
	const n = Date.parse(iso);
	return Number.isFinite(n) ? n : 0;
};

/**
 * Last-write-wins by the savedAt inside the payloads: "download" when the remote file is newer
 * than this computer's state, "upload" when it is older (or there is no remote file yet),
 * "noop" when both are the same.
 */
export function decideSync(remoteSavedAt, localSavedAt) {
	if (!remoteSavedAt) return "upload";
	if (!localSavedAt) return "download";
	const remote = timeOf(remoteSavedAt);
	const local = timeOf(localSavedAt);
	if (remote > local) return "download";
	if (remote < local) return "upload";
	return "noop";
}

/** {baseUrl}/remote.php/dav/files/{username}/{remotePath}; the base URL may include a subpath. */
export function webdavUrl(baseUrl, username, remotePath) {
	const base = String(baseUrl || "").trim().replace(/\/+$/, "");
	if (!/^https?:\/\//i.test(base)) throw new Error("Enter the Nextcloud base URL, e.g. https://cloud.example.com (or with a subpath, e.g. https://example.com/nextcloud).");
	const user = encodeURIComponent(String(username || "").trim());
	const rel = String(remotePath || "").trim().replace(/^\/+/, "").split("/").filter(Boolean).map(encodeURIComponent).join("/");
	if (!user || !rel) throw new Error("Username and remote file path are required.");
	return `${base}/remote.php/dav/files/${user}/${rel}`;
}

const basicAuth = (cfg) => `Basic ${Buffer.from(`${cfg.username}:${cfg.appPassword}`, "utf8").toString("base64")}`;

async function webdavRequest(url, { method, cfg, body, fetchImpl }) {
	let res;
	try {
		res = await (fetchImpl || fetch)(url, {
			method,
			headers: { Authorization: basicAuth(cfg), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
			body,
			signal: AbortSignal.timeout(20000),
		});
	} catch (e) {
		throw new Error(`Could not reach Nextcloud at ${url}: ${e.message}. Check the server URL and the network.`);
	}
	if (res.status === 401 || res.status === 403) throw new Error(`Nextcloud rejected the login (HTTP ${res.status}). Check the username and the app password (Nextcloud web → Settings → Security).`);
	return res;
}

/** GETs the remote sync file. { exists: false } on a 404 (first sync: nothing remote yet). */
export async function downloadRemote(cfg, fetchImpl) {
	const url = webdavUrl(cfg.url, cfg.username, cfg.remotePath);
	const res = await webdavRequest(url, { method: "GET", cfg, fetchImpl });
	if (res.status === 404) return { exists: false };
	if (!res.ok) throw new Error(`Nextcloud answered HTTP ${res.status} for ${url}.`);
	const text = await res.text();
	let payload;
	try {
		payload = JSON.parse(text);
	} catch {
		throw new Error(`The remote file ${cfg.remotePath} is not valid JSON — not a Giverny sync file.`);
	}
	if (!payload || typeof payload.savedAt !== "string" || !payload.settings || typeof payload.settings !== "object") throw new Error(`The remote file ${cfg.remotePath} is not a Giverny sync file (expected { savedAt, settings, providers }).`);
	return { exists: true, payload };
}

/** PUTs the sync file, creating it when needed. */
export async function uploadRemote(cfg, payload, fetchImpl) {
	const url = webdavUrl(cfg.url, cfg.username, cfg.remotePath);
	const res = await webdavRequest(url, { method: "PUT", cfg, body: JSON.stringify(payload, null, 2), fetchImpl });
	if (!res.ok) throw new Error(`Nextcloud answered HTTP ${res.status} when uploading ${cfg.remotePath}.`);
}

/** The providers that are ours (marked in the config or remembered in providers.json), as they go into the payload. */
export function collectProviders() {
	return listProviders()
		.filter((p) => p.ours)
		.map((p) => ({ name: p.name, apiBase: p.apiBase, apiKeyEnvVar: p.apiKeyEnvVar, models: p.models.filter((m) => m.ours).map((m) => ({ name: m.name, alias: m.alias, maxContextLength: m.maxContextLength })) }));
}

/**
 * Applies the payload's providers to the local config.toml: Giverny's own blocks (marked in the
 * config or remembered in providers.json) are mirrored to the payload (removed when gone there,
 * added or replaced otherwise). The user's own entries stay untouched and addProvider/removeProvider
 * keep their .bak copies. Returns readable per-provider errors instead of throwing, so one bad
 * block does not sink the whole sync.
 */
export function applyProviders(providers) {
	const errors = [];
	const local = listProviders().filter((p) => p.ours);
	const want = (Array.isArray(providers) ? providers : []).filter((p) => p && p.name);
	const names = new Set(want.map((p) => p.name));
	for (const p of local) if (!names.has(p.name)) {
		try {
			removeProvider(p.name);
		} catch (e) {
			errors.push(`${p.name}: ${e.message}`);
		}
	}
	for (const p of want) {
		try {
			addProvider({ name: p.name, apiBase: p.apiBase, apiKeyEnvVar: p.apiKeyEnvVar, models: p.models || [], replace: local.some((l) => l.name === p.name) ? p.name : undefined });
		} catch (e) {
			errors.push(`${p.name}: ${e.message}`);
		}
	}
	return errors;
}

// ---------- one sync run ----------

let lastStatus = null;
/** The last sync result, for the Settings › Sync status line. */
export function getSyncStatus() {
	return lastStatus;
}
const syncState = () => getSettings().syncState || {};
const saveSyncState = (state) => patchLocal({ syncState: state });

async function doSync({ fetchImpl, onApplied }) {
	const st = getSettings().sync || {};
	const cfg = { url: st.url, username: st.username, appPassword: st.appPassword, remotePath: st.remotePath || "giverny-sync.json" };
	if (!cfg.url || !cfg.username || !cfg.appPassword) throw new Error("Fill in the Nextcloud URL, username and app password first (Settings › Sync).");
	const remote = await downloadRemote(cfg, fetchImpl);
	const state = syncState();
	// The first sync on a machine adopts the cloud when a cloud file exists, whatever the
	// timestamps: a freshly configured machine must never upload its defaults over the other
	// machine's file. A machine that has synced before keeps last-write-wins.
	const action = remote.exists ? (state.hasSynced ? decideSync(remote.payload.savedAt, state.localSavedAt) : "download") : "upload";
	if (action === "download") {
		const payload = remote.payload;
		// Machine-local keys (sync credentials, computer use, …) are not in the payload, so
		// spreading it over the local settings keeps them. Only whitelisted keys are applied,
		// even if the remote file was edited by hand.
		const next = replaceSettings({ ...getSettings(), ...filterSettingsForSync(payload.settings, !!st.keys), syncState: { localSavedAt: payload.savedAt, hasSynced: true } });
		const errors = applyProviders(payload.providers);
		if (onApplied) await onApplied(next);
		return { ok: true, action, message: `Downloaded the settings from Nextcloud (${payload.savedAt}).${errors.length ? ` Provider warnings: ${errors.join(" | ")}` : ""}` };
	}
	if (action === "upload") {
		const savedAt = state.localSavedAt || new Date().toISOString();
		await uploadRemote(cfg, buildPayload(getSettings(), collectProviders(), savedAt), fetchImpl);
		saveSyncState({ localSavedAt: savedAt, hasSynced: true });
		return { ok: true, action, message: `Uploaded the settings to Nextcloud (${savedAt}).` };
	}
	return { ok: true, action: "noop", message: "Already in sync with Nextcloud." };
}

// Sync runs are serialized: a manual "Sync now" never overlaps an automatic one.
let syncChain = Promise.resolve();
/**
 * Runs one sync. Never throws: failures come back as { ok: false, error } and are kept in
 * getSyncStatus(), so the Settings › Sync status line always shows the last result.
 */
export function syncNow(opts = {}) {
	const run = syncChain.then(() => doSync(opts));
	syncChain = run.catch(() => {});
	return run.then(
		(r) => ((lastStatus = { ...r, at: new Date().toISOString() }), r),
		(e) => {
			const r = { ok: false, action: "error", error: e.message || String(e) };
			lastStatus = { ...r, at: new Date().toISOString() };
			return r;
		},
	);
}

/** Marks the local settings as changed now, so the next sync uploads them (last write wins). Keeps hasSynced. */
export function touchLocal() {
	saveSyncState({ ...syncState(), localSavedAt: new Date().toISOString() });
}
