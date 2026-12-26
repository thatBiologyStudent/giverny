import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-skills-"));
process.env.VIBE_HOME = path.join(home, "vibe");
process.env.HOME = process.env.USERPROFILE = home; // backups go under the temp folder too
const { inspectSkill, installSkill, readZip } = await import("../server/skill-import.js");

/** A minimal zip writer: deflated entries, enough to build test archives. */
function zip(entries) {
	const locals = [];
	const central = [];
	let offset = 0;
	for (const [name, text] of Object.entries(entries)) {
		const data = Buffer.from(text);
		const comp = zlib.deflateRawSync(data);
		const nameBuf = Buffer.from(name);
		const crc = zlib.crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x800, 6);
		local.writeUInt16LE(8, 8);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(comp.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		const cen = Buffer.alloc(46);
		cen.writeUInt32LE(0x02014b50, 0);
		cen.writeUInt16LE(20, 4);
		cen.writeUInt16LE(20, 6);
		cen.writeUInt16LE(0x800, 8);
		cen.writeUInt16LE(8, 10);
		cen.writeUInt32LE(crc, 16);
		cen.writeUInt32LE(comp.length, 20);
		cen.writeUInt32LE(data.length, 24);
		cen.writeUInt16LE(nameBuf.length, 28);
		cen.writeUInt32LE(offset, 42);
		locals.push(local, nameBuf, comp);
		central.push(cen, nameBuf);
		offset += 30 + nameBuf.length + comp.length;
	}
	const cd = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(Object.keys(entries).length, 8);
	end.writeUInt16LE(Object.keys(entries).length, 10);
	end.writeUInt32LE(cd.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, cd, end]);
}

const SKILL = "---\nname: release-notes\ndescription: Write release notes from the git log\n---\n\nRead the log, group the changes.\n";
const pkg = zip({
	"release-notes/SKILL.md": SKILL,
	"release-notes/scripts/collect.py": "print('hi')\n",
	"release-notes/templates/notes.md": "# Notes\n",
	"__MACOSX/release-notes/._SKILL.md": "junk",
});

test("reads a packaged skill: name, description, files, scripts", () => {
	assert.equal(readZip(pkg).length, 3); // the __MACOSX entry is left out
	const info = inspectSkill(pkg, "release-notes.skill");
	assert.equal(info.name, "release-notes");
	assert.equal(info.description, "Write release notes from the git log");
	assert.deepEqual(
		info.files.map((f) => f.path),
		["SKILL.md", "scripts/collect.py", "templates/notes.md"],
	);
	assert.deepEqual(info.scripts, ["scripts/collect.py"]);
	assert.match(info.preview, /group the changes/);
});

test("installs, refuses to overwrite, replaces with a backup", () => {
	const r = installSkill(pkg, { fileName: "release-notes.skill", scope: "user" });
	const dir = path.join(process.env.VIBE_HOME, "skills", "release-notes");
	assert.equal(r.dir, dir);
	assert.equal(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8"), SKILL);
	assert.ok(fs.existsSync(path.join(dir, "scripts", "collect.py")));
	assert.throws(() => installSkill(pkg, { fileName: "x.skill", scope: "user" }), (e) => e.exists === true);
	fs.writeFileSync(path.join(dir, "mine.txt"), "local change");
	const again = installSkill(pkg, { fileName: "x.skill", scope: "user", replace: true });
	assert.ok(again.replaced);
	assert.ok(!fs.existsSync(path.join(dir, "mine.txt")));
	const backups = fs.readdirSync(path.join(home, ".giverny", "skill-backups"));
	assert.ok(backups.some((b) => b.startsWith("release-notes-") && fs.existsSync(path.join(home, ".giverny", "skill-backups", b, "mine.txt"))));
});

test("installs under another name and keeps SKILL.md's name in step", () => {
	const r = installSkill(pkg, { fileName: "x.skill", scope: "project", cwd: path.join(home, "proj"), name: "notes-2" });
	assert.equal(r.name, "notes-2");
	assert.match(fs.readFileSync(r.file, "utf8"), /^name: notes-2$/m);
	assert.ok(r.dir.startsWith(path.join(home, "proj", ".vibe", "skills")));
});

test("refuses unsafe paths, missing SKILL.md and non-zip files", () => {
	const evil = zip({ "s/SKILL.md": SKILL, "s/../../evil.txt": "x" });
	assert.throws(() => inspectSkill(evil), /Unsafe path/);
	assert.ok(!fs.existsSync(path.join(home, "evil.txt")));
	assert.throws(() => inspectSkill(zip({ "readme.md": "hi" })), /No SKILL\.md/);
	assert.throws(() => inspectSkill(Buffer.from("not a zip at all, just text")), /not a zip/);
	assert.throws(() => installSkill(pkg, { scope: "project" }), /Open a project/);
});

test("a SKILL.md at the archive root takes its name from the frontmatter or the file name", () => {
	assert.equal(inspectSkill(zip({ "SKILL.md": SKILL }), "whatever.skill").name, "release-notes");
	assert.equal(inspectSkill(zip({ "SKILL.md": "No frontmatter here." }), "My Cool Skill.skill").name, "my-cool-skill");
});

test("takes large skills, counting only real files toward the limit", () => {
	const big = (n) => {
		const e = { "big/SKILL.md": SKILL };
		for (let i = 1; i < n; i++) {
			e[`big/lib/f${i}.py`] = "x";
			e[`__MACOSX/big/lib/._f${i}.py`] = "junk";
		}
		return zip(e);
	};
	assert.equal(inspectSkill(big(5000)).files.length, 5000);
	assert.throws(() => inspectSkill(big(5001)), /more than 5000 files/);
});
