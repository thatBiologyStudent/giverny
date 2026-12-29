// File helpers for the GUI: @-mention completion and the project folder picker.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const IGNORE = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", "target", ".cache", ".idea", ".vs"]);
const cache = new Map(); // cwd -> { at, files }

function gitFiles(cwd) {
	return new Promise((resolve) => {
		execFile("git", ["ls-files", "-co", "--exclude-standard"], { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, out) => {
			if (err) return resolve(null);
			resolve(out.split("\n").map((s) => s.trim()).filter(Boolean));
		});
	});
}

function walk(cwd, limit = 20000) {
	const out = [];
	const stack = [""];
	while (stack.length && out.length < limit) {
		const rel = stack.pop();
		let entries;
		try {
			entries = fs.readdirSync(path.join(cwd, rel), { withFileTypes: true });
		} catch {
			continue;
		}
		for (const e of entries) {
			if (IGNORE.has(e.name)) continue;
			const r = rel ? `${rel}/${e.name}` : e.name;
			if (e.isDirectory()) stack.push(r);
			else out.push(r);
		}
	}
	return out;
}

export async function projectFiles(cwd) {
	const hit = cache.get(cwd);
	if (hit && Date.now() - hit.at < 15_000) return hit.files;
	const files = (await gitFiles(cwd)) || walk(cwd);
	cache.set(cwd, { at: Date.now(), files });
	return files;
}

/** Fuzzy-ish ranking: substring on basename beats substring on path beats subsequence. */
export async function searchFiles(cwd, q, limit = 30) {
	if (!cwd || !fs.existsSync(cwd)) return [];
	const files = await projectFiles(cwd);
	const query = (q || "").toLowerCase();
	if (!query) return files.slice(0, limit);
	const scored = [];
	for (const f of files) {
		const lf = f.toLowerCase();
		const base = lf.slice(lf.lastIndexOf("/") + 1);
		let score = -1;
		if (base.startsWith(query)) score = 0;
		else if (base.includes(query)) score = 1;
		else if (lf.includes(query)) score = 2;
		else if (isSubsequence(query, lf)) score = 3;
		if (score >= 0) scored.push([score, f.length, f]);
	}
	scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	return scored.slice(0, limit).map((s) => s[2]);
}

function isSubsequence(q, s) {
	let i = 0;
	for (const ch of s) if (ch === q[i]) i++;
	return i === q.length;
}

/** Directory listing for the "open folder" dialog. */
export function listDirs(p) {
	if (!p) {
		if (process.platform === "win32") {
			const drives = [];
			for (const l of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
				const d = `${l}:\\`;
				try {
					fs.accessSync(d);
					drives.push({ name: d, path: d });
				} catch {}
			}
			return { path: "", parent: null, dirs: drives, home: os.homedir() };
		}
		p = "/";
	}
	const abs = path.resolve(p);
	let dirs = [];
	try {
		dirs = fs
			.readdirSync(abs, { withFileTypes: true })
			.filter((e) => e.isDirectory() && !e.name.startsWith("$"))
			.map((e) => ({ name: e.name, path: path.join(abs, e.name) }))
			.sort((a, b) => a.name.localeCompare(b.name));
	} catch (e) {
		return { path: abs, parent: path.dirname(abs) === abs ? "" : path.dirname(abs), dirs: [], error: String(e.message) };
	}
	const parent = path.dirname(abs) === abs ? (process.platform === "win32" ? "" : null) : path.dirname(abs);
	return { path: abs, parent, dirs, home: os.homedir() };
}

// ---------- side panel: file tree and viewer ----------
export const TREE_IGNORE = new Set([".git", "node_modules", "__pycache__", ".venv", "venv", ".next", "dist", "build", "target", ".idea", ".vs"]);
function inside(root, rel) {
	const base = path.resolve(root);
	const full = path.resolve(base, rel || ".");
	const r = path.relative(base, full);
	if (r.startsWith("..") || path.isAbsolute(r)) throw new Error("Path is outside the project");
	return full;
}
export function listTree(cwd, dir = "") {
	const full = inside(cwd, dir);
	const entries = fs.readdirSync(full, { withFileTypes: true }).filter((e) => !TREE_IGNORE.has(e.name));
	const rows = entries.map((e) => ({ name: e.name, path: path.join(dir || "", e.name).replace(/\\/g, "/"), dir: e.isDirectory() }));
	rows.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) : a.dir ? -1 : 1));
	return rows;
}
export function readProjectFile(cwd, rel, max = 1024 * 1024) {
	const full = inside(cwd, rel);
	const st = fs.statSync(full);
	if (!st.isFile()) throw new Error("Not a file");
	const fd = fs.openSync(full, "r");
	const buf = Buffer.alloc(Math.min(st.size, max));
	fs.readSync(fd, buf, 0, buf.length, 0);
	fs.closeSync(fd);
	const binary = buf.subarray(0, 8000).includes(0);
	return { path: rel, size: st.size, truncated: st.size > max, binary, text: binary ? "" : buf.toString("utf8") };
}
