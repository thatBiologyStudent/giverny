// Updates from the public releases: the right file, and nothing without a matching checksum.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { after, test } from "node:test";
import { REPO, UPDATE_DIR, assetFor, checkUpdate, downloadUpdate, isNewer } from "../server/update.js";

const real = globalThis.fetch;
after(() => {
	globalThis.fetch = real;
	fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
});
const names = ["Giverny-Setup-9.0.0.exe", "Giverny-9.0.0-mac-arm64.dmg", "Giverny-9.0.0-mac-x64.dmg"];
const body = Buffer.alloc(3 << 20, 7);
const serve = (digest) => {
	globalThis.fetch = async (url) => {
		if (url === `https://api.github.com/repos/${REPO}/releases/latest`) return Response.json({ tag_name: "v9.0.0", assets: names.map((name) => ({ name, digest, browser_download_url: `https://github.com/${REPO}/releases/download/v9.0.0/${name}` })) });
		return new Response(body);
	};
};

test("picks the file for the computer and compares versions", () => {
	assert.equal(assetFor(names, "win32"), names[0]);
	assert.equal(assetFor(names, "darwin", "arm64"), names[1]);
	assert.equal(assetFor(names, "darwin", "x64"), names[2]);
	assert.ok(isNewer("0.10.0", "0.9.9") && !isNewer("1.0", "1.0.0"));
});

test("no release yet is not an error", async () => {
	globalThis.fetch = async () => new Response("", { status: 404 });
	assert.equal((await checkUpdate({ force: true })).newer, false);
});

test("a download needs the right checksum", { skip: !assetFor(names) && "no installer for this system" }, async () => {
	serve(`sha256:${"0".repeat(64)}`);
	await assert.rejects(downloadUpdate(), /damaged/);
	assert.deepEqual(fs.readdirSync(UPDATE_DIR), []);
	serve(null);
	await assert.rejects(downloadUpdate(), /no checksum/);
	serve(`sha256:${createHash("sha256").update(body).digest("hex")}`);
	const r = await downloadUpdate();
	assert.equal(r.version, "9.0.0");
	assert.deepEqual(fs.readFileSync(r.file), body);
});
