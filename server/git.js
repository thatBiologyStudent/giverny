// Git for the Changes panel, and copies of a project (Git worktrees) for sessions that run side by side.
// Everything goes through the installed git. Nothing here forces a push or rewrites history.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MAX_FILES = 1000;
const MAX_PATCH = 400_000; // characters of a diff that are shown
const fail = (message, extra) => {
	throw Object.assign(new Error(message), { http: 400 }, extra);
};

/** Runs git; resolves to { code, out, err }. Never asks for a password: there is nobody to answer. */
export function git(cwd, args, { input = null, timeout = 60_000, read = false } = {}) {
	const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1", SSH_ASKPASS_REQUIRE: "never", ...(read ? { GIT_OPTIONAL_LOCKS: "0" } : {}) };
	for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_EDITOR"]) delete env[k];
	// Looking at a repository must not start programs its config names.
	const safe = read ? ["-c", "core.fsmonitor=false"] : [];
	return new Promise((resolve, reject) => {
		const p = spawn("git", [...safe, "-c", "core.quotePath=false", ...args], { cwd, env, windowsHide: true });
		const out = [];
		const err = [];
		let size = 0;
		let late = false;
		const timer = setTimeout(() => ((late = true), p.kill()), timeout);
		p.stdout.on("data", (c) => {
			size += c.length;
			if (size <= 64 * 1024 * 1024) out.push(c);
		});
		p.stderr.on("data", (c) => err.length < 500 && err.push(c));
		p.on("error", (e) => (clearTimeout(timer), reject(e.code === "ENOENT" && fs.existsSync(cwd) ? Object.assign(new Error("Git is not installed."), { http: 400, noGit: true }) : e)));
		p.on("close", (code) => {
			clearTimeout(timer);
			if (late) return reject(Object.assign(new Error(`git ${args[0]} took too long and was stopped.`), { http: 400 }));
			resolve({ code, out: Buffer.concat(out).toString("utf8"), err: Buffer.concat(err).toString("utf8") });
		});
		p.stdin.on("error", () => {});
		p.stdin.end(input ?? "");
	});
}
async function must(cwd, args, o) {
	const r = await git(cwd, args, o);
	if (r.code) fail(explain(r.err || r.out));
	return r.out;
}
const hideLogin = (t) => t.replace(/(\w+:\/\/)[^\s/@]+@/g, "$1");
/** Git's message, with what to do for the common ones. */
export function explain(text) {
	const t = hideLogin(String(text)).replace(/^hint:.*\n?/gm, "").trim();
	if (/please tell me who you are|unable to auto-detect email|no email was given|useConfigOnly/i.test(t)) return "Git doesn't know who you are yet. Set it in the terminal: git config --global user.name \"…\" and git config --global user.email \"…\"";
	if (/non-fast-forward|fetch first|\[rejected\]/i.test(t)) return "The server has commits you don't have yet. Pull first, then push.";
	if (/not possible to fast-forward|divergent branches/i.test(t)) return "Both sides have new commits, so a plain pull is not possible. Ask the agent to merge or rebase, or do it in the terminal.";
	if (/could not read (username|password)|authentication failed|permission denied \(publickey|terminal prompts disabled|host key verification/i.test(t)) return `The server did not accept your sign-in. Try the same once in the terminal.\n${t.slice(0, 400)}`;
	if (/would be overwritten by (checkout|merge)/i.test(t)) return `Your uncommitted changes are in the way. Commit them first.\n${t.slice(0, 500)}`;
	if (/index\.lock/.test(t)) return "Another Git command is running in this folder. Try again in a moment.";
	return t.slice(0, 1500) || "Git reported an error without a message.";
}

const folder = (cwd) => {
	const d = path.resolve(String(cwd || ""));
	if (!cwd || !fs.existsSync(d) || !fs.statSync(d).isDirectory()) fail(`Not a folder: ${cwd}`);
	return d;
};
/** Where the repository of a folder is, or null. */
export async function repoOf(cwd) {
	const r = await git(folder(cwd), ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir", "--show-prefix"], { read: true });
	if (r.code) return null;
	const [root, gitDir, common, prefix = ""] = r.out.split("\n");
	const commonDir = path.resolve(cwd, common);
	return { root: path.resolve(root), gitDir: path.resolve(gitDir), commonDir, prefix, linked: fs.realpathSync(gitDir) !== fs.realpathSync(commonDir) };
}
const need = async (cwd) => (await repoOf(cwd)) || fail("This folder is not a Git repository.");

// Files that usually hold passwords or keys.
export const secretish = (f) => /(^|\/)(\.env(\.(?!example|sample|template)[^/]*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|[^/]*\.(pem|key|p12|pfx|keystore))$/i.test(f);

function readStatus(text) {
	const s = { branch: null, head: null, upstream: null, ahead: 0, behind: 0, files: [] };
	for (const l of text.split("\0")) {
		let m;
		if ((m = /^# branch\.oid (.+)/.exec(l))) s.head = m[1] === "(initial)" ? null : m[1];
		else if ((m = /^# branch\.head (.+)/.exec(l))) s.branch = m[1] === "(detached)" ? null : m[1];
		else if ((m = /^# branch\.upstream (.+)/.exec(l))) s.upstream = m[1];
		else if ((m = /^# branch\.ab \+(\d+) -(\d+)/.exec(l))) (s.ahead = +m[1]), (s.behind = +m[2]);
		else if ((m = /^1 (.)(.) (\S+) (?:\S+ ){5}([\s\S]+)$/.exec(l))) s.files.push({ path: m[4], staged: m[1] === "." ? "" : m[1], work: m[2] === "." ? "" : m[2], ...(m[3][0] === "S" ? { sub: true } : {}) });
		else if ((m = /^u (\S\S) (?:\S+ ){8}([\s\S]+)$/.exec(l))) s.files.push({ path: m[2], staged: "", work: "U", conflict: true });
		else if ((m = /^\? ([\s\S]+)$/.exec(l))) s.files.push({ path: m[1], staged: "", work: "?" });
	}
	return s;
}
const readCounts = (text) => new Map(text.split("\0").filter(Boolean).map((l) => /^(\S+)\t(\S+)\t([\s\S]+)$/.exec(l)).filter(Boolean).map((m) => [m[3], m[1] === "-" ? { binary: true } : { a: +m[1], d: +m[2] }]));
const NO_PROGRAMS = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames"];

/** What the Git view shows: branch, files, last commits, who commits. */
export async function info(cwd) {
	let repo;
	try {
		repo = await repoOf(cwd);
	} catch (e) {
		if (e.noGit) return { repo: false, installed: false };
		throw e;
	}
	if (!repo) return { repo: false, installed: true };
	const q = (args) => git(repo.root, args, { read: true });
	const [st, work, staged, log, who, remotes] = await Promise.all([
		q(["status", "--porcelain=v2", "-z", "--branch", "--no-renames", "--untracked-files=all"]),
		q(["diff", "--numstat", "-z", ...NO_PROGRAMS]),
		q(["diff", "--cached", "--numstat", "-z", ...NO_PROGRAMS]),
		q(["log", "-15", "-z", "--no-show-signature", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%at%x1f%D"]),
		q(["var", "GIT_AUTHOR_IDENT"]),
		q(["remote", "-v"]),
	]);
	if (st.code) fail(explain(st.err));
	const s = readStatus(st.out);
	const w = readCounts(work.out);
	const c = readCounts(staged.out);
	const m = /^(.*) <(.*)> \d+ /.exec(who.out);
	const all = s.files.length;
	const has = (f) => fs.existsSync(path.join(repo.gitDir, f));
	return {
		repo: true, installed: true, root: repo.root, linked: repo.linked, ...s,
		files: s.files.slice(0, MAX_FILES).map((f) => ({ ...f, ...(f.staged ? { stagedCount: c.get(f.path) } : {}), ...(f.work ? { workCount: w.get(f.path) } : {}), ...(secretish(f.path) ? { secret: true } : {}) })),
		more: Math.max(0, all - MAX_FILES),
		doing: has("MERGE_HEAD") ? "merge" : has("rebase-merge") || has("rebase-apply") ? "rebase" : has("CHERRY_PICK_HEAD") ? "cherry-pick" : has("REVERT_HEAD") ? "revert" : null,
		commits: log.code ? [] : log.out.split("\0").filter(Boolean).map((l) => l.split("\x1f")).map(([hash, short, subject, author, at, refs]) => ({ hash, short, subject, author, at: +at * 1000, refs })),
		who: who.code || !m ? null : { name: m[1], email: m[2] },
		remotes: [...new Map(remotes.out.split("\n").map((l) => /^(\S+)\t(.+) \(push\)$/.exec(l)).filter(Boolean).map((x) => [x[1], hideLogin(x[2])]))].map(([name, url]) => ({ name, url })),
	};
}

/** A path of the repository as git names it; refuses anything outside. */
function inside(root, files) {
	const list = (Array.isArray(files) ? files : []).map(String).filter(Boolean);
	if (!list.length) fail("No files given.");
	for (const f of list) {
		const rel = path.relative(root, path.resolve(root, f));
		if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.split(path.sep)[0].toLowerCase() === ".git") fail(`Not a file of this repository: ${f}`);
	}
	return list;
}
const paths = (list) => ({ args: ["--pathspec-from-file=-", "--pathspec-file-nul"], input: list.join("\0") });
const cut = (t) => ({ patch: t.slice(0, MAX_PATCH), truncated: t.length > MAX_PATCH });

/** The changes of one file: { patch } or, for a new file, { text }. */
export async function diff(cwd, file, staged = false) {
	const { root } = await need(cwd);
	const [f] = inside(root, [file]);
	if (!staged && !(await git(root, ["ls-files", "--", f], { read: true })).out) {
		const full = path.join(root, f);
		const st = fs.lstatSync(full, { throwIfNoEntry: false });
		if (!st) return { patch: "" };
		if (st.isSymbolicLink()) return { text: `→ ${fs.readlinkSync(full)}` };
		if (!st.isFile()) return { note: "A folder with a repository of its own." };
		const fd = fs.openSync(full, "r");
		try {
			const buf = Buffer.alloc(Math.min(st.size, MAX_PATCH));
			fs.readSync(fd, buf, 0, buf.length, 0);
			return buf.subarray(0, 8000).includes(0) ? { binary: true, size: st.size } : { text: buf.toString("utf8"), truncated: st.size > buf.length };
		} finally {
			fs.closeSync(fd);
		}
	}
	const t = await must(root, ["diff", ...NO_PROGRAMS, ...(staged ? ["--cached"] : []), "--", f], { read: true });
	return /^Binary files /m.test(t) && !/^@@/m.test(t) ? { binary: true } : cut(t);
}
export async function commitDiff(cwd, hash) {
	if (!/^[0-9a-f]{7,64}$/i.test(hash || "")) fail("Not a commit.");
	const { root } = await need(cwd);
	const t = await must(root, ["show", "--no-show-signature", ...NO_PROGRAMS, "--format=%B%x00", hash], { read: true });
	const i = t.indexOf("\0");
	return { message: t.slice(0, i).trim(), ...cut(t.slice(i + 1).trimStart()) };
}
export async function stage(cwd, files) {
	const { root } = await need(cwd);
	const p = paths(inside(root, files));
	await must(root, ["add", "-A", ...p.args], { input: p.input });
}
export async function unstage(cwd, files) {
	const { root } = await need(cwd);
	const p = paths(inside(root, files));
	if ((await git(root, ["rev-parse", "-q", "--verify", "HEAD"], { read: true })).code) await must(root, ["rm", "-q", "-r", "--cached", ...p.args], { input: p.input });
	else await must(root, ["reset", "-q", ...p.args], { input: p.input });
}
/** Throws unstaged changes away. The files as they were go to a folder in `keep` first; returns it. */
export async function discard(cwd, files, keep) {
	const { root } = await need(cwd);
	const list = inside(root, files);
	const now = readStatus(await must(root, ["status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all"], { read: true })).files;
	const known = new Map(now.map((f) => [f.path, f]));
	for (const f of list) {
		const k = known.get(f);
		if (!k?.work) fail(`${f} has no unstaged changes any more.`);
		if (k.conflict) fail(`${f} has a merge conflict. Resolve it first.`);
		if (k.sub || f.endsWith("/")) fail(`${f} is a repository of its own.`);
	}
	const old = Date.now() - 30 * 864e5;
	for (const d of fs.existsSync(keep) ? fs.readdirSync(keep) : []) if (/^\d{13}-/.test(d) && +d.slice(0, 13) < old) fs.rmSync(path.join(keep, d), { recursive: true, force: true });
	const to = path.join(keep, `${Date.now()}-${path.basename(root).replace(/[^\w.-]+/g, "_")}`);
	for (const f of list) {
		const full = path.join(root, f);
		if (!fs.lstatSync(full, { throwIfNoEntry: false })) continue; // deleted: comes back from Git
		fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
		fs.cpSync(full, path.join(to, f), { verbatimSymlinks: true });
	}
	const tracked = list.filter((f) => known.get(f).work !== "?");
	if (tracked.length) {
		const p = paths(tracked);
		await must(root, ["restore", "--worktree", ...p.args], { input: p.input });
	}
	for (const f of list) if (known.get(f).work === "?") fs.rmSync(path.join(root, f));
	return { kept: fs.existsSync(to) ? to : null };
}
export async function commit(cwd, message) {
	const { root } = await need(cwd);
	const text = String(message || "").trim();
	if (!text) fail("Write a message first.");
	const r = await git(root, ["commit", "-q", "--cleanup=whitespace", "-F", "-"], { input: text, timeout: 300_000 }); // hooks can take a while
	if (r.code) fail(/nothing (added )?to commit|no changes added/i.test(r.out + r.err) ? "Nothing is staged." : explain(r.err.trim() ? r.err : r.out));
	return { short: (await must(root, ["rev-parse", "--short", "HEAD"], { read: true })).trim() };
}
/** What a message is written from: the staged changes, or all. Files with secrets are named, never sent. */
export async function forMessage(cwd) {
	const i = await info(cwd);
	if (!i.repo) fail("This folder is not a Git repository.");
	const staged = i.files.some((f) => f.staged);
	const files = i.files.filter((f) => (staged ? f.staged : f.work));
	if (!files.length) fail("There is nothing to commit.");
	const out = [];
	let room = 40_000;
	for (const f of files) {
		const head = `=== ${{ A: "new file", "?": "new file", D: "deleted file" }[staged ? f.staged : f.work] || "changed file"}: ${f.path}`;
		let body = "";
		if (!f.secret && room > 0) {
			const d = await diff(i.root, f.path, staged);
			body = (d.patch || d.text || "").slice(0, Math.min(room, 6000));
			room -= body.length;
		}
		out.push(body ? `${head}\n--- ${/^(new|deleted)/.test(head.slice(4)) ? "its content" : "the difference"}\n${body}` : head);
	}
	return { text: out.join("\n\n").slice(0, 60_000), recent: i.commits.slice(0, 8).map((c) => c.subject) };
}

const branchName = async (root, name) => {
	const n = String(name || "").trim();
	if (!n || n.startsWith("-") || (await git(root, ["check-ref-format", "--branch", n], { read: true })).code) fail(`“${n}” is not a possible branch name.`);
	return n;
};
export async function branches(cwd) {
	const { root } = await need(cwd);
	const out = await must(root, ["for-each-ref", "--sort=-committerdate", "--count=200", "--format=%(refname:short)%1f%(HEAD)%1f%(worktreepath)%1f%(committerdate:unix)", "refs/heads"], { read: true });
	return out.split("\n").filter(Boolean).map((l) => l.split("\x1f")).map(([name, head, where, at]) => ({ name, current: head === "*", elsewhere: head !== "*" && where ? where : null, at: +at * 1000 }));
}
export async function switchTo(cwd, name, create = false) {
	const { root } = await need(cwd);
	const n = await branchName(root, name);
	await must(root, ["switch", "-q", ...(create ? ["-c"] : ["--no-guess"]), n]);
}
export async function init(cwd) {
	const d = folder(cwd);
	if (await repoOf(d)) fail("This folder already belongs to a repository.");
	await must(d, ["init", "-q", "-b", "main"]);
}
export async function sync(cwd, what) {
	const i = await info(cwd);
	if (!i.repo) fail("This folder is not a Git repository.");
	if (!i.remotes.length) fail("This repository has no server yet (no remote).");
	const o = { timeout: 180_000 };
	if (what === "fetch") return void (await must(i.root, ["fetch", "-q"], o));
	if (!i.branch) fail("No branch is checked out.");
	if (what === "pull") {
		if (!i.upstream) fail("This branch is not on the server yet.");
		return void (await must(i.root, ["pull", "-q", "--ff-only"], o));
	}
	if (what !== "push") fail("Unknown action.");
	const remote = i.upstream ? null : (i.remotes.find((r) => r.name === "origin") || i.remotes[0]).name;
	await must(i.root, ["push", "-q", ...(remote ? ["-u", remote, `refs/heads/${i.branch}:refs/heads/${i.branch}`] : [])], o);
}

// ---------- copies: a worktree with a branch of its own ----------
const slug = (t) => String(t || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "session";
/** Makes a copy of the project at its last commit. Returns what is needed to find and return it. */
export async function addCopy(cwd, name, home) {
	const repo = await need(cwd);
	const i = await info(cwd);
	if (!i.head) fail("Make a first commit, then sessions can work in copies.");
	const at = path.join(home, `${path.basename(repo.root).replace(/[^\w.-]+/g, "_")}-${crypto.createHash("sha256").update(repo.commonDir).digest("hex").slice(0, 6)}`);
	fs.mkdirSync(at, { recursive: true });
	const base = slug(name);
	let id = base;
	for (let n = 2; fs.existsSync(path.join(at, id)) || !(await git(repo.root, ["show-ref", "-q", "--verify", `refs/heads/giverny/${id}`], { read: true })).code; n++) id = `${base}-${n}`;
	const dir = path.join(at, id);
	await must(repo.root, ["worktree", "add", "-q", "-b", `giverny/${id}`, dir, "HEAD"], { timeout: 300_000 });
	const copy = { path: dir, cwd: path.join(dir, repo.prefix), project: path.resolve(cwd), root: repo.root, branch: `giverny/${id}`, base: i.branch, from: i.head, at: Date.now() };
	if (!fs.existsSync(copy.cwd)) {
		await removeCopy(copy, true).catch(() => {});
		await git(repo.root, ["branch", "-D", copy.branch]);
		fail("This folder is not part of the last commit. Commit it first.");
	}
	return { copy, uncommitted: i.files.length + i.more };
}
/** How far a copy is: { gone } or { uncommitted, commits, behind, base }. */
export async function copyState(copy) {
	if (!fs.existsSync(copy.path)) return { gone: true };
	const i = await info(copy.path);
	if (!i.repo) return { gone: true };
	const count = async (range) => +(await git(copy.path, ["rev-list", "--count", range], { read: true })).out || 0;
	const base = copy.base && !(await git(copy.path, ["show-ref", "-q", "--verify", `refs/heads/${copy.base}`], { read: true })).code ? `refs/heads/${copy.base}` : copy.from;
	return { uncommitted: i.files.length + i.more, commits: await count(`${base}..HEAD`), behind: await count(`HEAD..${base}`), base: copy.base, branch: i.branch };
}
/** Merges a copy's branch into the branch it came from, in the project's own folder. */
export async function bringBack(copy) {
	const s = await copyState(copy);
	if (s.gone) fail("The copy is gone.");
	if (s.uncommitted) fail("Commit the changes in this copy first.");
	if (!s.commits) fail("There are no new commits to bring back.");
	const main = await info(copy.root);
	if (!main.repo) fail(`${copy.root} is not a repository any more.`);
	if (!copy.base) fail("The project had no branch checked out when this copy was made. Merge it in the terminal.");
	if (main.branch !== copy.base) fail(`The project is on ${main.branch || "no branch"}. Switch it to ${copy.base} first.`);
	if (main.doing) fail(`The project is in the middle of a ${main.doing}. Finish it first.`);
	const from = (await must(copy.path, ["rev-parse", "HEAD"], { read: true })).trim();
	const r = await git(copy.root, ["merge", "-q", "--no-edit", "-m", `Merge ${s.branch || copy.branch} into ${copy.base}`, from], { timeout: 300_000 });
	if (r.code) {
		const files = readStatus((await git(copy.root, ["status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=no"], { read: true })).out).files.filter((f) => f.conflict).map((f) => f.path);
		if (fs.existsSync(path.join((await repoOf(copy.root)).gitDir, "MERGE_HEAD"))) await must(copy.root, ["merge", "--abort"]);
		if (files.length) fail(`${copy.base} changed the same places: ${files.slice(0, 8).join(", ")}${files.length > 8 ? " …" : ""}. Nothing was merged.`, { conflicts: files });
		fail(explain(r.err.trim() ? r.err : r.out));
	}
	return { commits: s.commits, base: copy.base };
}
/** Removes a copy's folder. With unsaved work it refuses unless forced. A branch with commits of its own always stays. */
export async function removeCopy(copy, force = false) {
	const s = await copyState(copy);
	if (s.gone) return void (await git(copy.root, ["worktree", "prune"])), { branch: null };
	if (!force && s.uncommitted) fail(`The copy has ${s.uncommitted} uncommitted file${s.uncommitted === 1 ? "" : "s"}.`, { uncommitted: s.uncommitted });
	await must(copy.root, ["worktree", "remove", ...(force ? ["--force"] : []), copy.path]);
	if (s.commits) return { branch: s.branch || copy.branch };
	await git(copy.root, ["branch", "-D", copy.branch]); // everything in it is in the base branch
	return { branch: null };
}
