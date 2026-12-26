// Vibe CLI updates: the installed version comes from `uv tool list`, the newest from PyPI
// (mistral-vibe), and updating runs `uv tool upgrade mistral-vibe`, Vibe's own install method.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isNewer } from "./update.js";

const PKG = "mistral-vibe";

export function uvPath() {
	const home = os.homedir();
	const candidates =
		process.platform === "win32"
			? [path.join(home, ".local", "bin", "uv.exe"), path.join(home, ".cargo", "bin", "uv.exe"), path.join(home, "AppData", "Local", "Microsoft", "WinGet", "Links", "uv.exe")]
			: [path.join(home, ".local", "bin", "uv"), path.join(home, ".cargo", "bin", "uv"), "/opt/homebrew/bin/uv", "/usr/local/bin/uv"];
	return candidates.find((p) => fs.existsSync(p)) || "uv";
}

const uv = (args, timeout = 30000) =>
	new Promise((resolve, reject) =>
		execFile(uvPath(), args, { timeout, windowsHide: true, maxBuffer: 8 << 20, env: { ...process.env, NO_COLOR: "1" } }, (err, stdout, stderr) => {
			if (err) {
				const msg = `${stderr || ""}\n${stdout || ""}`.trim() || err.message;
				const e = new Error(err.code === "ENOENT" ? "uv was not found. Vibe is updated with uv, the tool it was installed with." : /denied|being used by another process|os error 32|os error 5/i.test(msg) ? "A Vibe program is still running and its files are locked. Close any other Vibe windows (a terminal running vibe, another app using it), then try again." : msg.split("\n").filter(Boolean).slice(-3).join(" "));
				e.output = msg;
				reject(e);
			} else resolve(`${stdout}${stderr}`);
		}),
	);

// "mistral-vibe v3.2.1" in `uv tool list`.
export const parseInstalled = (text) => text.match(new RegExp(`^${PKG} v(\\S+)`, "m"))?.[1] || null;

export async function installedVersion() {
	try {
		return parseInstalled(await uv(["tool", "list"]));
	} catch {
		return null;
	}
}

let cachedLatest = null;
export async function latestVersion({ force = false } = {}) {
	if (!force && cachedLatest && Date.now() - cachedLatest.at < 60 * 60000) return cachedLatest.v;
	const r = await fetch(`https://pypi.org/pypi/${PKG}/json`, { signal: AbortSignal.timeout(15000) });
	if (!r.ok) throw new Error(`PyPI answered ${r.status}`);
	const v = (await r.json()).info?.version || null;
	cachedLatest = { at: Date.now(), v };
	return v;
}

export async function checkVibe({ force = false, running = null } = {}) {
	const [installed, latest] = await Promise.all([installedVersion(), latestVersion({ force }).catch(() => null)]);
	const current = installed || running;
	return { installed: current, viaUv: !!installed, latest, newer: !!(current && latest && isNewer(latest, current)) };
}

export async function upgradeVibe() {
	const latest = await latestVersion({ force: true }).catch(() => null);
	let out = await uv(["tool", "upgrade", PKG], 10 * 60000);
	let installed = await installedVersion();
	// An install pinned to one version ("uv tool install mistral-vibe==3.2.1") is not upgraded: reinstall at the newest.
	if (latest && installed && isNewer(latest, installed) && /pinned/i.test(out)) {
		out += await uv(["tool", "install", `${PKG}@latest`], 10 * 60000);
		installed = await installedVersion();
	}
	if (latest && installed && isNewer(latest, installed)) throw new Error(`uv finished, but Vibe is still ${installed}: ${out.trim().split("\n").filter(Boolean).slice(-2).join(" ")}`);
	return { output: out.trim(), installed };
}
