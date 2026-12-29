// Backup and restore (Settings › Backup): one zip with everything the app and Vibe keep for you.
//   app/…      the app's own folder: settings, state, commands, attachments, older copies
//   work/…     the Work folder
//   vibe/…     Vibe's folder: chats (logs/session), config, skills, agents, hooks, instructions
//   agents/…   ~/.agents/skills
//   secrets.bin    keys, passwords and MCP servers, encrypted with the backup's password
//   manifest.json  every file with its SHA-256
// The format names no app and no absolute folder, so an app with another data folder can restore it.
// Rules for restoring: everything is checked before the first change, a chat that is already here is
// never touched, and every file that gets replaced is copied to restore-undo/<time> first.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";

const FORMAT = "vibe-app-backup";
const VERSION = 1;
const MAX_ZIP = 0xffffffff; // no ZIP64
const MAX_ENTRIES = 0xfffe;
const PARALLEL = 4;
const deflate = promisify(zlib.deflateRaw);
const inflate = promisify(zlib.inflateRaw);
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// ---------- what goes in ----------
const JUNK = /(^|\/)(\.DS_Store|Thumbs\.db)$/;
const SKIP = {
	// settings.json and state.json are handled on their own (they hold secrets and live in memory).
	app: /^(canvas-versions|canvas\/([^/]+\/)*node_modules|settings\.json(\.bak|\.tmp)?|key\.bin|state(-mock)?\.json|desktop\.log|window\.json|browser-profile|work|restore-undo|worktrees|discarded|mock-[^/]*|desktop-helper-[^/]*)(\/|$)/,
	work: /(?!)/,
	// Caches, logs, the sign-in (it belongs to one computer), and lock and .bak files directly in Vibe's folder.
	vibe: /^([^/]*\.(lock|bak|tmp)|[^/]*_cache\.json|cache\.toml|skills-registry-cache|locks|pending-callbacks|auth_mechanism\.json|ui_startup_config\.json|logs\/(?!session(\/|$))[^/]*|logs\/session\/(active|unified\/[^/]*\.lock|\.restoring-[^/]*|plugins\/tmp))(\/|$)/,
	agents: /(?!)/,
};
const CHAT = /^vibe\/logs\/session\/unified\/([^/]+)\//;
const isChatFile = (name) => name.startsWith("vibe/logs/session/");

function walk(dir, skip, out = [], rel = "", seen = new Set()) {
	let real;
	try {
		real = fs.realpathSync(dir);
	} catch {
		return out;
	}
	if (seen.has(real)) return out; // a link that points back up
	const inside = new Set(seen).add(real);
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const r = rel ? `${rel}/${e.name}` : e.name;
		if (skip.test(r) || JUNK.test(r)) continue;
		const abs = path.join(dir, e.name);
		let st;
		try {
			st = fs.statSync(abs); // follows links: a linked skill is saved as its files
		} catch {
			continue; // a broken link
		}
		if (st.isDirectory()) walk(abs, skip, out, r, inside);
		else if (st.isFile()) out.push({ rel: r, abs, size: st.size, mtimeMs: st.mtimeMs, mode: st.mode & 0o777 });
	}
	return out;
}

/** Every file a backup would hold: [{ name, abs, size, mtimeMs }]. dirs = { app, work, vibe, agents }. */
export function listFiles(dirs, { chats = true } = {}) {
	const files = [];
	for (const root of ["app", "work", "vibe", "agents"]) {
		if (!dirs[root]) continue;
		for (const f of walk(dirs[root], SKIP[root])) {
			const name = `${root}/${f.rel}`;
			if (chats || !isChatFile(name)) files.push({ name, abs: f.abs, size: f.size, mtimeMs: f.mtimeMs, mode: f.mode });
		}
	}
	return files;
}
const chatIds = (names) => new Set(names.map((n) => CHAT.exec(n)?.[1]).filter((id) => id && !id.startsWith("child-")));

/** Sizes for the settings page. */
export function backupSizes(dirs) {
	const files = listFiles(dirs);
	const sum = (list) => list.reduce((n, f) => n + f.size, 0);
	const chat = files.filter((f) => isChatFile(f.name));
	return { chats: chatIds(files.map((f) => f.name)).size, chatBytes: sum(chat), otherBytes: sum(files) - sum(chat) };
}

// ---------- secrets ----------
// key = "value" / "key": "value" with a value that is not just the name of an environment variable.
const SECRET_LINE = /(key|token|secret|passw(or)?d|authorization)[\w-]*["']?\s*[:=]\s*["'](?!\$?\{?[A-Z][A-Z0-9_]*\}?["'])[^"'\r\n]{8,}["']|\bbearer\s+[\w.~+/-]{12,}/i;
function hasSecret(name, buf) {
	if (isChatFile(name) || /^(app\/attachments|work)\//.test(name)) return false;
	if (/(^|\/)\.env(\.[^/]*)?$/.test(name)) return true;
	return /\.(toml|json|ya?ml|ini|cfg|conf)$/i.test(name) && buf.length < 1024 * 1024 && SECRET_LINE.test(buf.toString("utf8"));
}
/** The settings without anything secret, and the secret part on its own. MCP servers count as secret: tokens hide in their env, headers, arguments and URLs. */
export function splitSettings(settings) {
	const plain = structuredClone(settings);
	const secret = { providerKeys: plain.providerKeys || {}, appPassword: plain.sync?.appPassword || "", mcpServers: plain.mcpServers || [] };
	delete plain.providerKeys;
	delete plain.mcpServers;
	delete plain.syncState;
	if (plain.sync) delete plain.sync.appPassword;
	return { plain, secret };
}
const KDF = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
export function encrypt(text, password) {
	const salt = crypto.randomBytes(16);
	const iv = crypto.randomBytes(12);
	const c = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync(password, salt, 32, KDF), iv);
	const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
	return Buffer.concat([salt, iv, c.getAuthTag(), body]);
}
export function decrypt(buf, password) {
	try {
		const d = crypto.createDecipheriv("aes-256-gcm", crypto.scryptSync(password, buf.subarray(0, 16), 32, KDF), buf.subarray(16, 28));
		d.setAuthTag(buf.subarray(28, 44));
		return Buffer.concat([d.update(buf.subarray(44)), d.final()]).toString("utf8");
	} catch {
		throw new Error("Wrong password for this backup.");
	}
}

// ---------- zip ----------
const CRC = Array.from({ length: 256 }, (_, n) => {
	for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
	return n >>> 0;
});
function crc32(buf) {
	if (zlib.crc32) return zlib.crc32(buf);
	let c = 0xffffffff;
	for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
async function writeAll(fh, buf) {
	for (let at = 0; at < buf.length; ) at += (await fh.write(buf, at, buf.length - at)).bytesWritten;
}
async function readAt(fh, at, length) {
	const buf = Buffer.alloc(length);
	for (let got = 0; got < length; ) {
		const { bytesRead } = await fh.read(buf, got, length - got, at + got);
		if (!bytesRead) throw new Error("The backup file is cut off.");
		got += bytesRead;
	}
	return buf;
}
class ZipWriter {
	constructor(fh) {
		Object.assign(this, { fh, at: 0, central: [] });
	}
	async add(name, data, packed) {
		const stored = packed.length >= data.length;
		const body = stored ? data : packed;
		const n = Buffer.from(name, "utf8");
		const h = Buffer.alloc(26);
		h.writeUInt16LE(20, 0);
		h.writeUInt16LE(0x800, 2); // UTF-8 names
		h.writeUInt16LE(stored ? 0 : 8, 4);
		h.writeUInt16LE(0x21, 8); // 1980-01-01; the real times are in the manifest
		h.writeUInt32LE(crc32(data), 10);
		h.writeUInt32LE(body.length, 14);
		h.writeUInt32LE(data.length, 18);
		h.writeUInt16LE(n.length, 22);
		if (this.at + body.length + n.length + 30 > MAX_ZIP || this.central.length >= MAX_ENTRIES) throw new Error("This is more than one backup file can hold (4 GB or 65,000 files). Make one without chats, and copy Vibe's logs/session folder by hand.");
		const start = Buffer.alloc(14); // comment, disk, attributes, then where the entry starts
		start.writeUInt32LE(this.at, 10);
		this.central.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), h, start, n]));
		await writeAll(this.fh, Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), h, n]));
		await writeAll(this.fh, body);
		this.at += 30 + n.length + body.length;
	}
	async end() {
		const dir = Buffer.concat(this.central);
		const e = Buffer.alloc(22);
		e.write("PK\x05\x06", 0, "latin1");
		e.writeUInt16LE(this.central.length, 8);
		e.writeUInt16LE(this.central.length, 10);
		e.writeUInt32LE(dir.length, 12);
		e.writeUInt32LE(this.at, 16);
		await writeAll(this.fh, dir);
		await writeAll(this.fh, e);
	}
}
async function readDirectory(fh) {
	const { size } = await fh.stat();
	const notOurs = () => new Error("This is not a backup file.");
	if (size < 22) throw notOurs();
	const tail = await readAt(fh, size - Math.min(size, 22 + 0xffff), Math.min(size, 22 + 0xffff));
	const e = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
	if (e < 0 || e + 22 > tail.length) throw notOurs();
	const dirAt = tail.readUInt32LE(e + 16);
	const dirSize = tail.readUInt32LE(e + 12);
	if (dirAt + dirSize > size) throw notOurs();
	const dir = await readAt(fh, dirAt, dirSize);
	const entries = new Map();
	for (let at = 0, n = tail.readUInt16LE(e + 10); n > 0; n--) {
		if (at + 46 > dir.length || dir.readUInt32LE(at) !== 0x02014b50) throw new Error("The backup's file list is damaged.");
		const nlen = dir.readUInt16LE(at + 28);
		const name = dir.toString("utf8", at + 46, at + 46 + nlen);
		entries.set(name, { method: dir.readUInt16LE(at + 10), csize: dir.readUInt32LE(at + 20), size: dir.readUInt32LE(at + 24), local: dir.readUInt32LE(at + 42) });
		at += 46 + nlen + dir.readUInt16LE(at + 30) + dir.readUInt16LE(at + 32);
	}
	return entries;
}
async function readEntry(fh, entries, name) {
	const e = entries.get(name);
	if (!e) throw new Error(`The backup is damaged: ${name} is missing.`);
	const h = await readAt(fh, e.local, 30);
	const raw = await readAt(fh, e.local + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), e.csize);
	try {
		return e.method === 0 ? raw : await inflate(raw, { maxOutputLength: Math.max(1, e.size) });
	} catch {
		throw new Error(`The backup is damaged: ${name} cannot be unpacked.`);
	}
}

// Runs prepare() for a few items at a time and use() strictly in order.
async function inOrder(items, prepare, use) {
	const running = [];
	try {
		for (let i = 0; i < items.length || running.length; ) {
			while (i < items.length && running.length < PARALLEL) {
				const p = prepare(items[i]);
				p.catch(() => {}); // reported when its turn comes
				running.push([items[i++], p]);
			}
			const [item, p] = running.shift();
			await use(item, await p);
		}
	} finally {
		await Promise.allSettled(running.map(([, p]) => p));
	}
}
function checkSpace(dir, bytes) {
	let free = Infinity;
	try {
		const s = fs.statfsSync(dir);
		free = s.bavail * s.bsize;
	} catch {}
	if (free < bytes) throw new Error(`Not enough free space: about ${Math.ceil(bytes / 1e6)} MB are needed in ${dir}.`);
}
const stamp = (d = new Date()) => {
	const p = (n, l = 2) => String(n).padStart(l, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

// ---------- backup ----------
/** Writes a backup into toDir and reads it back to check it. Returns { file, bytes, files, chats, left: [what is not in it] }. */
export async function createBackup({ dirs, settings, state, toDir, password = "", chats = true, appVersion = "", onProgress = () => {} }) {
	if (!toDir || !path.isAbsolute(toDir)) throw new Error("Choose a folder for the backup.");
	if (!fs.existsSync(toDir) || !fs.statSync(toDir).isDirectory()) throw new Error(`The folder ${toDir} does not exist.`);
	for (const d of Object.values(dirs)) if (d && !path.relative(d, toDir).startsWith("..") && !path.isAbsolute(path.relative(d, toDir))) throw new Error("Choose a folder outside the app's and Vibe's own folders, so the backup survives if they are deleted.");
	const files = listFiles(dirs, { chats });
	const total = files.reduce((n, f) => n + f.size, 0);
	checkSpace(toDir, total);
	const file = path.join(toDir, `vibe-app-backup-${stamp()}.zip`);
	const tmp = `${file}.partial`;
	const { plain, secret } = splitSettings(settings);
	const { inboxToken, ...plainState } = state;
	const secretFiles = {};
	const left = [];
	const manifest = { format: FORMAT, version: VERSION, created: new Date().toISOString(), appVersion, platform: process.platform, home: os.homedir(), chats: chats ? chatIds(files.map((f) => f.name)).size : null, secrets: false, files: [] };
	const fh = await fs.promises.open(tmp, "wx", 0o600);
	try {
		const zip = new ZipWriter(fh);
		const add = async (name, data, packed, mtimeMs, mode) => {
			manifest.files.push({ name, size: data.length, sha256: sha256(data), mtimeMs, mode });
			await zip.add(name, data, packed);
		};
		for (const [name, value] of [["app/settings.json", plain], ["app/state.json", plainState]]) {
			const data = Buffer.from(JSON.stringify(value, null, 2));
			await add(name, data, await deflate(data));
		}
		let done = 0;
		await inOrder(
			files,
			async (f) => {
				const data = await fs.promises.readFile(f.abs);
				return { data, packed: await deflate(data, { level: 4 }) };
			},
			async (f, { data, packed }) => {
				if (!hasSecret(f.name, data)) await add(f.name, data, packed, f.mtimeMs, f.mode);
				else if (password) secretFiles[f.name] = data.toString("base64");
				else left.push(`${f.name} (it seems to contain a key or password)`);
				onProgress({ step: "Saving", done: (done += f.size), total });
			},
		);
		const keys = Object.values(secret.providerKeys).filter(Boolean).length;
		if (password) {
			const data = encrypt(JSON.stringify({ ...secret, files: secretFiles }), password);
			await add("secrets.bin", data, data);
			manifest.secrets = true;
		} else {
			if (keys) left.push(`${keys} API key${keys === 1 ? "" : "s"}`);
			if (secret.appPassword) left.push("the Nextcloud app password");
			if (secret.mcpServers.length) left.push(`${secret.mcpServers.length} MCP server${secret.mcpServers.length === 1 ? "" : "s"}`);
		}
		const m = Buffer.from(JSON.stringify(manifest));
		await zip.add("manifest.json", m, await deflate(m));
		await zip.end();
		await fh.sync();
		// A chat written to meanwhile could be half old, half new.
		const before = new Map(files.map((f) => [f.name, `${f.size}:${f.mtimeMs}`]));
		const after = chats ? listFiles({ vibe: dirs.vibe }).filter((f) => isChatFile(f.name)) : [];
		if (after.some((f) => before.get(f.name) !== `${f.size}:${f.mtimeMs}`) || (chats && after.length !== files.filter((f) => isChatFile(f.name)).length)) throw new Error("A chat changed while the backup was being made. Wait until Vibe is idle everywhere (also in the terminal) and try again.");
		await fh.close();
		await openBackup(tmp, (b) => b.verify(onProgress));
		fs.renameSync(tmp, file);
	} catch (e) {
		await fh.close().catch(() => {});
		fs.rmSync(tmp, { force: true });
		throw e;
	}
	return { file, bytes: fs.statSync(file).size, files: manifest.files.length, chats: manifest.chats, secrets: manifest.secrets, left };
}

// ---------- restore ----------
// Only these places may be written, and only by plain relative names.
export function safeName(name) {
	const parts = String(name).split("/");
	if (parts.length < 2 || parts.some((s) => !s || s === "." || s === ".." || /[\\\x00-\x1f]/.test(s) || (process.platform === "win32" && /[<>:"|?*]|[. ]$/.test(s)))) return false;
	const [root, ...rest] = parts;
	const rel = rest.join("/");
	return root in SKIP && !SKIP[root].test(rel) && !JUNK.test(rel);
}
const OWN = new Set(["app/settings.json", "app/state.json", "secrets.bin"]);

async function openBackup(file, use) {
	let fh;
	try {
		fh = await fs.promises.open(file, "r");
	} catch {
		throw new Error(`Cannot open ${file || "the backup"}.`);
	}
	try {
		const entries = await readDirectory(fh);
		if (!entries.has("manifest.json")) throw new Error("This is not a backup file.");
		let manifest;
		try {
			manifest = JSON.parse((await readEntry(fh, entries, "manifest.json")).toString("utf8"));
		} catch {
			throw new Error("The backup's file list is damaged.");
		}
		if (manifest.format !== FORMAT || !Array.isArray(manifest.files)) throw new Error("This is not a backup file.");
		if (manifest.version > VERSION) throw new Error("This backup was made by a newer version of the app. Update the app first.");
		for (const f of manifest.files) if (!OWN.has(f.name) && !safeName(f.name)) throw new Error(`The backup contains a file that does not belong in it: ${f.name}`);
		const read = async (f) => {
			const data = await readEntry(fh, entries, f.name);
			if (data.length !== f.size || sha256(data) !== f.sha256) throw new Error(`The backup is damaged: ${f.name} does not match its checksum.`);
			return data;
		};
		const own = async (name) => {
			const f = manifest.files.find((x) => x.name === name);
			return f ? read(f) : null;
		};
		const verify = async (onProgress = () => {}) => {
			const total = manifest.files.reduce((n, f) => n + f.size, 0);
			let done = 0;
			await inOrder(manifest.files, read, async (f) => onProgress({ step: "Checking", done: (done += f.size), total }));
		};
		return await use({ manifest, read, own, verify });
	} finally {
		await fh.close();
	}
}

/** What is in a backup, without changing anything. */
export function inspectBackup(file) {
	return openBackup(file, async ({ manifest: m }) => ({ created: m.created, appVersion: m.appVersion, platform: m.platform, chats: m.chats, secrets: !!m.secrets, files: m.files.length, bytes: m.files.reduce((n, f) => n + f.size, 0), sameComputer: m.platform === process.platform && m.home === os.homedir() }));
}

/** The state after a restore: what is here wins, the backup fills the gaps. The hook token always stays local. */
export function mergeState(here, saved) {
	const list = (a = [], b = []) => [...a, ...b.filter((x) => !a.some((y) => y.toLowerCase() === x.toLowerCase()))];
	const out = { ...saved, ...here };
	for (const k of ["titles", "sessionDirs", "orchestratorModes", "planModes"]) if (saved[k] || here[k]) out[k] = { ...(saved[k] || {}), ...(here[k] || {}) };
	out.recentProjects = list(here.recentProjects, saved.recentProjects).slice(0, 15);
	out.hiddenProjects = list(here.hiddenProjects, saved.hiddenProjects).filter((p) => !(here.recentProjects || []).some((q) => q.toLowerCase() === p.toLowerCase()));
	out.defaultAgent = here.defaultAgent || saved.defaultAgent || null;
	return out;
}
/** The settings after a restore. Sync comes back switched off, or it could replace them at once with an older copy from the server. */
export function mergeSettings(here, saved, secret) {
	const out = { ...here, ...saved, providerKeys: here.providerKeys || {}, mcpServers: here.mcpServers || [] };
	out.sync = { ...(here.sync || {}), ...(saved.sync || {}), appPassword: here.sync?.appPassword || "", enabled: false };
	if (secret) {
		out.providerKeys = { ...out.providerKeys, ...secret.providerKeys };
		out.sync.appPassword = secret.appPassword || out.sync.appPassword;
		out.mcpServers = [...secret.mcpServers, ...out.mcpServers.filter((s) => !secret.mcpServers.some((x) => x.name === s.name))];
	}
	delete out.syncState;
	return out;
}

/**
 * Restores a backup into dirs. settings/state are the current ones; save({ settings, state }) stores the merged ones.
 * Returns { chatsAdded, chatsKept, written, unchanged, failed, secrets, undo }.
 */
export async function restoreBackup({ file, password = "", dirs, settings, state, save, settingsText = (s) => JSON.stringify(s, null, 2), onProgress = () => {} }) {
	return openBackup(file, async ({ manifest, read, own, verify }) => {
		let secret = null;
		if (password && manifest.secrets) secret = JSON.parse(decrypt(await own("secrets.bin"), password));
		for (const n of Object.keys(secret?.files || {})) if (!safeName(n)) throw new Error(`The backup contains a file that does not belong in it: ${n}`);
		const savedSettings = JSON.parse((await own("app/settings.json"))?.toString("utf8") || "{}");
		const savedState = JSON.parse((await own("app/state.json"))?.toString("utf8") || "{}");
		await verify(onProgress);

		const target = (name) => {
			const [root, ...rest] = name.split("/");
			return dirs[root] ? path.join(dirs[root], ...rest) : null;
		};
		const files = manifest.files.filter((f) => !OWN.has(f.name));
		const total = files.reduce((n, f) => n + f.size, 0);
		fs.mkdirSync(dirs.vibe, { recursive: true });
		fs.mkdirSync(dirs.app, { recursive: true });
		checkSpace(dirs.vibe, files.filter((f) => !CHAT.test(f.name) || !fs.existsSync(path.join(dirs.vibe, "logs", "session", "unified", CHAT.exec(f.name)[1]))).reduce((n, f) => n + f.size, 0));

		const undo = path.join(dirs.app, "restore-undo", stamp());
		const out = { chatsAdded: 0, chatsKept: 0, written: 0, unchanged: 0, failed: [], secrets: !!secret, undo: null };
		const keep = (name, data) => {
			const copy = path.join(undo, ...name.split("/"));
			fs.mkdirSync(path.dirname(copy), { recursive: true });
			fs.writeFileSync(copy, data, { mode: 0o600 });
			out.undo = undo;
		};
		const put = (dest, data, mtimeMs, mode) => {
			fs.mkdirSync(path.dirname(dest), { recursive: true });
			const tmp = `${dest}.${process.pid}.tmp`;
			fs.writeFileSync(tmp, data, { mode: 0o600 });
			if (mtimeMs) fs.utimesSync(tmp, mtimeMs / 1000, mtimeMs / 1000); // chats are listed by time
			fs.chmodSync(tmp, (mode & 0o777) | 0o400); // a skill's scripts stay runnable
			fs.renameSync(tmp, dest);
		};
		const place = (name, data, mtimeMs, mode) => {
			const dest = target(name);
			if (!dest) return;
			// One file that cannot be written (read-only, open in Windows) must not stop the rest.
			try {
				if (fs.existsSync(dest)) {
					const old = fs.readFileSync(dest);
					if (old.equals(data)) return void out.unchanged++;
					keep(name, old);
				}
				put(dest, data, mtimeMs, mode);
				out.written++;
			} catch (e) {
				fs.rmSync(`${dest}.${process.pid}.tmp`, { force: true });
				out.failed.push(`${name} (${e.code || e.message})`);
			}
		};

		// Chats: unpacked beside the others and moved in whole, so a chat is either complete or not there.
		const chatRoot = path.join(dirs.vibe, "logs", "session", "unified");
		const staging = path.join(dirs.vibe, "logs", "session", `.restoring-${process.pid}`);
		const here = new Set(fs.existsSync(chatRoot) ? fs.readdirSync(chatRoot) : []);
		const fresh = new Set();
		const kept = new Set();
		let done = 0;
		try {
			fs.rmSync(staging, { recursive: true, force: true });
			const todo = files.filter((f) => {
				const id = CHAT.exec(f.name)?.[1];
				if (!id) return true;
				(here.has(id) ? kept : fresh).add(id);
				if (here.has(id)) done += f.size;
				return !here.has(id);
			});
			await inOrder(todo, read, async (f, data) => {
				const id = CHAT.exec(f.name)?.[1];
				if (id) put(path.join(staging, ...f.name.split("/").slice(4)), data, f.mtimeMs, f.mode ?? 0o644);
				else place(f.name, data, f.mtimeMs, f.mode ?? 0o644);
				onProgress({ step: "Restoring", done: (done += f.size), total });
			});
			if (fresh.size) fs.mkdirSync(chatRoot, { recursive: true });
			for (const id of fresh) fs.renameSync(path.join(staging, id), path.join(chatRoot, id));
		} finally {
			fs.rmSync(staging, { recursive: true, force: true });
		}
		const real = (set) => [...set].filter((id) => !id.startsWith("child-")).length;
		out.chatsAdded = real(fresh);
		out.chatsKept = real(kept);
		for (const [name, b64] of Object.entries(secret?.files || {})) place(name, Buffer.from(b64, "base64"), null, 0o600);

		keep("app/settings.json", settingsText(settings));
		keep("app/state.json", JSON.stringify(state, null, 2));
		await save({ settings: mergeSettings(settings, savedSettings, secret), state: mergeState(state, savedState) });
		return out;
	});
}
