// Spotting a background process that went silent during a wait (done, but held open by a helper it left running).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { quietProcesses } from "../server/procs.js";

function proc(root, id, finalized, lastOut) {
	const dir = path.join(root, "processes", id);
	fs.mkdirSync(path.join(dir, "segments"), { recursive: true });
	fs.writeFileSync(path.join(dir, "output-state.json"), JSON.stringify({ finalized, process_id: id }));
	const seg = path.join(dir, "segments", "0.bin");
	fs.writeFileSync(seg, "x");
	fs.utimesSync(seg, lastOut / 1000, lastOut / 1000);
}

test("only open processes that printed during the wait and then went quiet", () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "procs-"));
	const now = Date.now();
	const since = now - 10 * 60000;
	proc(root, "build", false, now - 5 * 60000); // printed during the wait, quiet 5 min: flagged
	proc(root, "busy", false, now - 30000); // still printing
	proc(root, "server", false, now - 20 * 60000); // quiet since before the wait (a dev server): left alone
	proc(root, "done", true, now - 5 * 60000); // finished normally: Vibe tells the agent itself
	assert.deepEqual(quietProcesses(root, since, now).map((p) => p.id), ["build"]);
	assert.deepEqual(quietProcesses(path.join(root, "nope"), since, now), []);
	fs.rmSync(root, { recursive: true, force: true });
});
