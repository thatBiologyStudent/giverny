// App updates from Giverny's public GitHub releases. No sign-in and no token; the only thing GitHub sees is
// the request itself. A download is used only when its SHA-256 matches the one GitHub lists. Windows installs silently and restarts; macOS opens the new disk image.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REPO = "thatBiologyStudent/giverny";
export const UPDATE_DIR = path.join(os.tmpdir(), "giverny-update");
export const currentVersion = () => JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

async function get(url, accept, timeout) {
	let res;
	try {
		res = await fetch(url, { headers: { Accept: accept, "User-Agent": "Giverny" }, signal: AbortSignal.timeout(timeout) });
	} catch {
		throw new Error("GitHub could not be reached. Check the internet connection.");
	}
	return res;
}

export function isNewer(a, b) {
	const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
	const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
	return false;
}

// The file for this computer: the Windows installer, or the disk image for this Mac's processor.
export function assetFor(names, platform = process.platform, arch = process.arch) {
	if (platform === "win32") return names.find((n) => /^Giverny-Setup-.*\.exe$/i.test(n)) || null;
	if (platform === "darwin") return names.find((n) => new RegExp(`-mac-${arch === "arm64" ? "arm64" : "x64"}\\.dmg$`, "i").test(n)) || null;
	return null;
}

let cached = null;
let file = null; // the release file for this computer: name, size, digest, browser_download_url
export async function checkUpdate({ force = false } = {}) {
	if (!force && cached && Date.now() - cached.at < 30 * 60000) return cached.result;
	const current = currentVersion();
	const res = await get(`https://api.github.com/repos/${REPO}/releases/latest`, "application/vnd.github+json", 20000);
	if (res.status === 404) return (cached = { at: Date.now(), result: { current, latest: "", newer: false } }).result; // no release yet
	if (res.status === 403 || res.status === 429) throw new Error("GitHub allows no more requests from this network for now. Try again in an hour.");
	if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}.`);
	const rel = await res.json();
	const latest = String(rel.tag_name || "").replace(/^v/i, "");
	const asset = assetFor((rel.assets || []).map((a) => a.name));
	file = (rel.assets || []).find((a) => a.name === asset) || null;
	const result = { current, latest, tag: rel.tag_name, newer: !!latest && isNewer(latest, current), notes: rel.body || "", url: rel.html_url, asset, published: rel.published_at };
	cached = { at: Date.now(), result };
	return result;
}

// Downloads this computer's file of the latest release; returns its path for the desktop shell to run.
export async function downloadUpdate() {
	const u = await checkUpdate({ force: true });
	if (!u.newer) throw new Error("You already have the latest version.");
	if (!u.asset) throw new Error("This release has no installer for this computer.");
	fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
	fs.mkdirSync(UPDATE_DIR, { recursive: true });
	const want = /^sha256:([a-f0-9]{64})$/.exec(file.digest || "")?.[1];
	if (!want || !file.browser_download_url?.startsWith(`https://github.com/${REPO}/releases/download/`)) throw new Error("GitHub lists no checksum for this file, so it is not installed. Download it from the release page.");
	const res = await get(file.browser_download_url, "application/octet-stream", 15 * 60000);
	if (!res.ok) throw new Error(`The download failed (HTTP ${res.status}).`);
	const part = path.join(UPDATE_DIR, "download.part");
	const hash = createHash("sha256");
	await pipeline(
		Readable.fromWeb(res.body),
		async function* (chunks) {
			for await (const c of chunks) hash.update(c), yield c;
		},
		fs.createWriteStream(part),
	);
	if (hash.digest("hex") !== want) {
		fs.rmSync(part, { force: true });
		throw new Error("The download is damaged (its checksum does not match). Try again.");
	}
	const out = path.join(UPDATE_DIR, path.basename(u.asset));
	fs.renameSync(part, out);
	return { file: out, version: u.latest };
}
