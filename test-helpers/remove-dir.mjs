// Test cleanup helper. Kept in test-helpers/ rather than test/ on purpose: node --test
// (npm test) runs every .js/.mjs/.cjs inside a directory named "test", helpers included.
// browser.stop() does end Edge, but on Windows it takes several seconds under load before
// its files are released; the folder is in the system temp folder, so a leftover says
// nothing about the code under test. Give up with a warning instead of failing the run.
import fs from "node:fs";

const RETRYABLE = new Set(["ENOTEMPTY", "EBUSY", "EPERM", "EACCES"]);

export async function removeDir(dir, ms = 15000) {
	const deadline = Date.now() + ms;
	for (;;) {
		try {
			fs.rmSync(dir, { recursive: true, force: true });
			return;
		} catch (e) {
			if (!RETRYABLE.has(e.code)) throw e;
			if (Date.now() >= deadline) {
				console.warn(`removeDir: left behind, still in use: ${dir} (${e.code})`);
				return;
			}
			await new Promise((r) => setTimeout(r, 250));
		}
	}
}
