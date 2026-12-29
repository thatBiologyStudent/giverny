// Builds the Mac helper for computer use (server/desktop-helper.swift) for both processors, before the app is
// packed: people who download Giverny have no Swift compiler. The result is not in Git.
import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "server", "desktop-helper.swift");
const out = path.join(root, "server", "bin");
fs.mkdirSync(out, { recursive: true });
const parts = await Promise.all(["arm64", "x86_64"].map(async (arch) => {
	const file = path.join(out, `helper-${arch}`);
	await promisify(execFile)("swiftc", ["-swift-version", "5", "-parse-as-library", "-O", "-target", `${arch}-apple-macos13`, src, "-o", file]);
	return file;
}));
const final = path.join(out, "desktop-helper-mac");
execFileSync("lipo", ["-create", ...parts, "-output", final]);
for (const f of parts) fs.rmSync(f);
fs.writeFileSync(`${final}.sha1`, crypto.createHash("sha1").update(fs.readFileSync(src)).digest("hex"));
console.log(`Built ${path.relative(root, final)}`);
