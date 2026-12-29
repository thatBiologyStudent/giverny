// Versions of a canvas project: a copy of its files after every round, so you can look back and go back.
// Kept outside the project, in ~/.giverny/canvas-versions. Equal files are stored once.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { TREE_IGNORE } from "./files.js";

const MAX_FILE = 20 * 1024 * 1024;
const MAX_FILES = 3000;
const MAX_BYTES = 400 * 1024 * 1024;
const KEEP = 150;
const readJson = (f, d) => {
	try {
		return JSON.parse(fs.readFileSync(f, "utf8"));
	} catch {
		return d;
	}
};
const writeJson = (f, v) => {
	fs.mkdirSync(path.dirname(f), { recursive: true });
	fs.writeFileSync(`${f}.tmp`, JSON.stringify(v));
	fs.renameSync(`${f}.tmp`, f);
};

/** The files of a project: { rel: { size, mtime } }. Leaves out hidden files (.env, .git), build output, links and very large files. */
export function projectFilesOf(root, { since = 0, also = [] } = {}) {
	const out = {};
	let count = 0;
	let bytes = 0;
	const add = (rel, st) => {
		if (st.size > MAX_FILE || out[rel]) return;
		out[rel] = { size: st.size, mtime: st.mtimeMs };
		count++;
		bytes += st.size;
		if (count > MAX_FILES || bytes > MAX_BYTES) throw new Error("This folder is too large to keep versions of.");
	};
	const walk = (dir) => {
		for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
			if (e.name.startsWith(".") || TREE_IGNORE.has(e.name)) continue;
			const rel = dir ? `${dir}/${e.name}` : e.name;
			if (e.isDirectory()) walk(rel);
			else if (e.isFile()) {
				const st = fs.statSync(path.join(root, rel));
				if (!since || st.mtimeMs >= since || also.includes(rel)) add(rel, st);
			}
		}
	};
	walk("");
	return out;
}

export class Versions {
	/** key: which project (or, for a folder many chats share, which chat) these versions belong to. */
	constructor(base, key, root) {
		this.root = path.resolve(root);
		// In a shared folder only files this chat has touched are followed; the others belong to other chats.
		this.shared = key !== root;
		this.dir = path.join(base, crypto.createHash("sha1").update(key.toLowerCase()).digest("hex").slice(0, 16));
		this.index = path.join(this.dir, "index.json");
	}
	list() {
		return readJson(this.index, { versions: [] }).versions;
	}
	files(id) {
		if (!/^\d+$/.test(String(id))) throw new Error("No such version.");
		const f = readJson(path.join(this.dir, "v", `${id}.json`), null);
		if (!f) throw new Error("No such version.");
		return f;
	}
	#object(sha) {
		return path.join(this.dir, "objects", sha.slice(0, 2), sha);
	}
	/** Keeps the files as they are now. Returns the new version, or null when nothing changed. In a shared folder: the files
	 *  followed so far, plus those changed after since and those in also. */
	save(label, { since = Infinity, also = [] } = {}) {
		const versions = this.list();
		const last = versions.at(-1);
		const before = last ? this.files(last.id) : {};
		const now = projectFilesOf(this.root, this.shared ? { since, also: [...Object.keys(before), ...also] } : {});
		if (!last && !Object.keys(now).length) return null;
		const files = {};
		for (const [rel, st] of Object.entries(now)) {
			const old = before[rel];
			if (old && old.size === st.size && old.mtime === st.mtime) {
				files[rel] = old;
				continue;
			}
			const data = fs.readFileSync(path.join(this.root, rel));
			const sha = crypto.createHash("sha256").update(data).digest("hex");
			const at = this.#object(sha);
			if (!fs.existsSync(at)) {
				fs.mkdirSync(path.dirname(at), { recursive: true });
				fs.writeFileSync(`${at}.tmp`, data);
				fs.renameSync(`${at}.tmp`, at);
			}
			files[rel] = { sha, ...st };
		}
		const names = new Set([...Object.keys(before), ...Object.keys(files)]);
		const changed = [...names].filter((n) => before[n]?.sha !== files[n]?.sha);
		if (last && !changed.length) return null;
		const v = { id: (last?.id || 0) + 1, at: Date.now(), label: String(label || "").replace(/\s+/g, " ").trim().slice(0, 120), changed: changed.slice(0, 20), files: Object.keys(files).length };
		writeJson(path.join(this.dir, "v", `${v.id}.json`), files);
		versions.push(v);
		const gone = versions.splice(0, Math.max(0, versions.length - KEEP));
		writeJson(this.index, { root: this.root, versions });
		if (gone.length) this.#prune(gone, versions);
		return v;
	}
	#prune(gone, versions) {
		const used = new Set(versions.flatMap((v) => Object.values(this.files(v.id)).map((f) => f.sha)));
		for (const v of gone) {
			for (const f of Object.values(this.files(v.id))) if (!used.has(f.sha)) fs.rmSync(this.#object(f.sha), { force: true });
			fs.rmSync(path.join(this.dir, "v", `${v.id}.json`), { force: true });
		}
	}
	/** One file as it was in a version, or null. */
	read(id, rel) {
		const f = this.files(id)[rel];
		return f ? fs.readFileSync(this.#object(f.sha)) : null;
	}
	/** Puts the files back as they were. What is there now is kept as a version first, so this can be undone too. */
	restore(id) {
		const want = this.files(id);
		this.save("Before going back");
		const last = this.list().at(-1);
		const now = this.files(last.id);
		const real = fs.realpathSync(this.root);
		const place = (rel) => {
			const full = path.join(this.root, rel);
			fs.mkdirSync(path.dirname(full), { recursive: true });
			const parent = path.relative(real, fs.realpathSync(path.dirname(full)));
			if (parent.startsWith("..") || path.isAbsolute(parent)) throw new Error(`${rel} is outside the project now.`);
			return full;
		};
		let changed = 0;
		for (const [rel, f] of Object.entries(want)) {
			if (now[rel]?.sha === f.sha) continue;
			const full = place(rel);
			fs.writeFileSync(`${full}.giverny-tmp`, fs.readFileSync(this.#object(f.sha)));
			fs.renameSync(`${full}.giverny-tmp`, full);
			changed++;
		}
		// Files made later are taken away: they are in the version saved just now.
		for (const rel of Object.keys(now)) {
			if (want[rel]) continue;
			fs.rmSync(place(rel), { force: true });
			changed++;
		}
		const v = this.list().find((x) => x.id === Number(id));
		this.save(`Back to version ${id}${v?.label ? `: ${v.label.replace(/^Back to version \d+: /, "")}` : ""}`, { also: Object.keys(want) });
		return { changed };
	}
}
