// Data made by other builds of this app. They share Vibe's folder (~/.vibe) with this one, and a restored
// backup may come from one of them. Everything is recognised by its shape, so no names are listed here.
// The rule for shared files: something another build wrote may be read, updated when this app has a value of
// its own to put there, or removed when the user asks for it, but it is never deleted on its own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Marker lines in Vibe's config.toml, from any build. */
export const isProviderMark = (line) => /^# Added by [\w -]+ \(provider\)$/.test(String(line || "").trim());
export const isServerMark = (line) => /^# Added by [\w -]+$/.test(String(line || "").trim());
export const isCompactMark = (line) => /^# [\w -]+: auto-compact threshold \(/.test(String(line || "").trim());
/** A profile or subagent file written by the app itself and not edited since. */
export const isAppProfile = (text) => /^# Written by [\w -]+? (\(profile v\d+\)|for its (subagent model setting|orchestrator mode)\.)/.test(String(text || ""));
/** The hook that hands over messages sent while the agent works. */
export const isInboxHook = (h) => /-inbox$/.test(h?.name || "") && /\/hook\/[a-f0-9]{32}\/inbox/.test(h?.command || "");

const DATA_DIR = /^\.[\w-]+$/; // ~/.something
/** The Work folder of any build: ~/.<app>/work. */
export function isWorkFolder(cwd, home = os.homedir()) {
	if (!cwd) return false;
	const rel = path.relative(home, path.resolve(cwd)).split(path.sep);
	return rel.length === 2 && DATA_DIR.test(rel[0]) && rel[1] === "work";
}
/** Chats keep the full path of their attachments. When the file is not there (any more), look in this app's folder. */
export function findAttachment(file, attachDir) {
	if (!file || fs.existsSync(file)) return file;
	const m = /[\\/]\.[\w-]+[\\/]attachments[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]([^\\/]+)$/.exec(file);
	if (!m || m.slice(1).includes("..")) return file;
	const here = path.join(attachDir, m[1], m[2], m[3]);
	return fs.existsSync(here) ? here : file;
}
