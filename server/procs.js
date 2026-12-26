// Background processes that went quiet during a wait. Vibe marks a process finished only when its terminal
// closes, and a helper the command left running (a build server, a watcher) can keep it open long after the
// command itself is done. Then no "process finished" notice comes and the agent's wait runs to its limit.
// Read-only: looks at the session's process folders in Vibe's log.
import fs from "node:fs";
import path from "node:path";

export const QUIET_MS = 3 * 60000;

// Processes still open that printed something after `since` and nothing for the last QUIET_MS.
export function quietProcesses(sessionDir, since, now = Date.now(), quietMs = QUIET_MS) {
	const out = [];
	let names = [];
	try {
		names = fs.readdirSync(path.join(sessionDir, "processes"));
	} catch {
		return out;
	}
	for (const id of names) {
		const dir = path.join(sessionDir, "processes", id);
		try {
			const state = JSON.parse(fs.readFileSync(path.join(dir, "output-state.json"), "utf8"));
			if (state.finalized) continue;
			const seg = path.join(dir, "segments");
			const last = Math.max(0, ...fs.readdirSync(seg).map((f) => fs.statSync(path.join(seg, f)).mtimeMs));
			if (last > since && now - last >= quietMs) out.push({ id, last });
		} catch {}
	}
	return out;
}
