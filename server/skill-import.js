// Import of packaged skills: a .skill file (or .zip) is a zipped skill folder with a SKILL.md,
// the same layout Vibe uses. Read with a small zip reader on Node's zlib: no dependencies.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { SKILL_NAME, frontmatter, skillRoot } from "./settings.js";

const MAX_FILES = 5000;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_TOTAL = 60 * 1024 * 1024;
// What macOS and Windows add to archives on their own: never installed, not counted.
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$)/;
// Files the agent could run: shown as a warning before installing.
const SCRIPT_EXT = /\.(py|pyw|sh|bash|zsh|js|mjs|cjs|ts|ps1|psm1|bat|cmd|exe|dll|com|vbs|rb|pl|php|jar|msi|scr)$/i;

/** Lists and extracts the files of a zip archive, without folders and system junk: [{ name, size, data() }]. Stored and deflated entries only. */
export function readZip(buf) {
	// End of central directory: the last 22+ bytes, signature 0x06054b50.
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--)
		if (buf.readUInt32LE(i) === 0x06054b50) {
			eocd = i;
			break;
		}
	if (eocd < 0) throw new Error("This is not a zip archive (.skill files are zipped skill folders).");
	const count = buf.readUInt16LE(eocd + 10);
	let at = buf.readUInt32LE(eocd + 16);
	if (count === 0xffff || at === 0xffffffff) throw new Error("ZIP64 archives are not supported.");
	const files = [];
	let total = 0;
	for (let n = 0; n < count; n++) {
		if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new Error("The archive's file list is damaged.");
		const flags = buf.readUInt16LE(at + 8);
		const method = buf.readUInt16LE(at + 10);
		const csize = buf.readUInt32LE(at + 20);
		const size = buf.readUInt32LE(at + 24);
		const nlen = buf.readUInt16LE(at + 28);
		const xlen = buf.readUInt16LE(at + 30);
		const clen = buf.readUInt16LE(at + 32);
		const local = buf.readUInt32LE(at + 42);
		const name = buf.toString(flags & 0x800 ? "utf8" : "latin1", at + 46, at + 46 + nlen);
		at += 46 + nlen + xlen + clen;
		if (name.endsWith("/")) continue; // folder entry
		if (JUNK.test(name.replace(/\\/g, "/"))) continue;
		if (files.length >= MAX_FILES) throw new Error(`The archive has more than ${MAX_FILES} files.`);
		if (flags & 1) throw new Error(`${name} is encrypted; encrypted archives are not supported.`);
		if (method !== 0 && method !== 8) throw new Error(`${name} uses an unsupported compression method (${method}).`);
		if (size > MAX_FILE) throw new Error(`${name} is larger than ${MAX_FILE / 1024 / 1024} MB.`);
		total += size;
		if (total > MAX_TOTAL) throw new Error(`The skill unpacks to more than ${MAX_TOTAL / 1024 / 1024} MB.`);
		files.push({
			name,
			size,
			data() {
				if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`${name}: damaged entry.`);
				const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
				const raw = buf.subarray(start, start + csize);
				const out = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: MAX_FILE });
				if (out.length !== size) throw new Error(`${name}: unpacked size does not match.`);
				return out;
			},
		});
	}
	return files;
}

// A relative path inside the skill that cannot escape its folder.
function safeRel(p) {
	const parts = p.replace(/\\/g, "/").split("/");
	if (!parts.length || parts.some((s) => !s || s === "." || s === ".." || /[<>:"|?*\x00-\x1f]/.test(s))) return null;
	return parts.join("/");
}
const slug = (s) =>
	String(s || "")
		.toLowerCase()
		.replace(/\.(skill|zip)$/, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 63);

/** Reads a packaged skill: its name, description, files and any scripts in it. */
export function inspectSkill(buf, fileName = "") {
	const all = readZip(buf);
	// The shallowest SKILL.md marks the skill's folder; files outside it are left out.
	const skillMd = all
		.map((f) => ({ f, p: f.name.replace(/\\/g, "/") }))
		.filter((x) => /(^|\/)SKILL\.md$/i.test(x.p))
		.sort((a, b) => a.p.split("/").length - b.p.split("/").length)[0];
	if (!skillMd) throw new Error("No SKILL.md in this file, so it is not a skill.");
	const prefix = skillMd.p.slice(0, skillMd.p.length - "SKILL.md".length);
	const files = [];
	for (const f of all) {
		const p = f.name.replace(/\\/g, "/");
		if (!p.startsWith(prefix)) continue;
		const rel = safeRel(p.slice(prefix.length));
		if (!rel) throw new Error(`Unsafe path in the archive: ${p}`);
		files.push({ rel: rel === skillMd.p.slice(prefix.length) ? "SKILL.md" : rel, size: f.size, data: f.data });
	}
	const text = skillMd.f.data().toString("utf8");
	const { meta, body } = frontmatter(text);
	const candidates = [meta.name, prefix.split("/").filter(Boolean).pop(), path.basename(fileName)];
	const name = candidates.map(slug).find((n) => SKILL_NAME.test(n));
	if (!name) throw new Error("Could not work out a name for this skill; give its SKILL.md a `name:` line.");
	return {
		name,
		description: meta.description || "",
		preview: body.trim().slice(0, 1500),
		files: files.map(({ rel, size }) => ({ path: rel, size })).sort((a, b) => (a.path === "SKILL.md" ? -1 : b.path === "SKILL.md" ? 1 : a.path.localeCompare(b.path))),
		scripts: files.filter((f) => SCRIPT_EXT.test(f.rel)).map((f) => f.rel),
		totalSize: files.reduce((n, f) => n + f.size, 0),
		_files: files,
	};
}

/** Where the skill would go, and whether a skill of that name is already there. */
export function skillTarget(scope, cwd, name) {
	if (scope === "project" && !cwd) throw new Error("Open a project to import a skill into it.");
	const dir = path.join(skillRoot(scope, cwd), name);
	return { dir, exists: fs.existsSync(dir) };
}

/** Unpacks the skill into ~/.vibe/skills/<name> or <project>/.vibe/skills/<name>. Replacing needs replace: true and backs up the old one. */
export function installSkill(buf, { fileName, scope, cwd, name, replace }) {
	const info = inspectSkill(buf, fileName);
	const finalName = name ? slug(name) : info.name;
	if (!SKILL_NAME.test(finalName)) throw new Error("Skill names use lowercase letters, digits and dashes.");
	const { dir, exists } = skillTarget(scope, cwd, finalName);
	if (exists && !replace) {
		const e = new Error(`A skill named ${finalName} is already installed there.`);
		e.exists = true;
		throw e;
	}
	// Unpack next to the target first, then swap, so a failure leaves nothing half-written.
	const tmp = `${dir}.importing-${process.pid}`;
	fs.rmSync(tmp, { recursive: true, force: true });
	try {
		for (const f of info._files) {
			const dest = path.resolve(tmp, ...f.rel.split("/"));
			if (!dest.startsWith(path.resolve(tmp) + path.sep)) throw new Error(`Unsafe path: ${f.rel}`);
			fs.mkdirSync(path.dirname(dest), { recursive: true });
			let data = f.data();
			// Imported under another name: keep SKILL.md's own name in step with its folder.
			if (f.rel === "SKILL.md" && finalName !== info.name) data = Buffer.from(data.toString("utf8").replace(/^(---\r?\n[\s\S]*?^name:)[^\r\n]*/m, `$1 ${finalName}`));
			fs.writeFileSync(dest, data);
		}
		if (exists) {
			const backups = path.join(os.homedir(), ".giverny", "skill-backups");
			fs.mkdirSync(backups, { recursive: true });
			fs.cpSync(dir, path.join(backups, `${finalName}-${new Date().toISOString().replace(/[:.]/g, "-")}`), { recursive: true });
			fs.rmSync(dir, { recursive: true, force: true });
		}
		fs.mkdirSync(path.dirname(dir), { recursive: true });
		fs.renameSync(tmp, dir);
	} catch (e) {
		fs.rmSync(tmp, { recursive: true, force: true });
		throw e;
	}
	return { name: finalName, dir, file: path.join(dir, "SKILL.md"), replaced: exists };
}
