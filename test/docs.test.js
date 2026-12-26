// Attachments and the MCP registry mapping (no network).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ATTACH_DIR, attachmentBlocks } from "../server/docs.js";
import { toEntry } from "../server/mcp-registry.js";

test("attachments: text embedded, extracted text points at the original, binaries linked", () => {
	const sid = `test-${process.pid}`;
	try {
		const files = [
			{ name: "notes.md", mimeType: "text/markdown", text: "# hi" },
			{ name: "report.pdf", mimeType: "application/pdf", data: Buffer.from("%PDF-1.4").toString("base64"), text: "page one", extracted: true },
			{ name: "blob.bin", data: Buffer.from([1, 2, 3]).toString("base64") },
			{ name: "../evil.txt", text: "x" },
		];
		const { blocks, saved } = attachmentBlocks(sid, files, true);
		assert.equal(blocks[0].type, "resource");
		assert.equal(blocks[0].resource.text, "# hi");
		assert.match(blocks[1].resource.text, /^\[Text extracted from report\.pdf; the original file is at .*report\.pdf\]/);
		assert.equal(blocks[2].type, "resource_link");
		assert.equal(saved[2].size, 3);
		for (const s of saved) assert.ok(path.resolve(s.path).startsWith(path.join(ATTACH_DIR, sid)), s.path);
		assert.equal(fs.readFileSync(saved[1].path, "utf8"), "%PDF-1.4");
		const plain = attachmentBlocks(sid, [{ name: "a.json", text: "{}" }], false).blocks[0];
		assert.equal(plain.type, "text");
	} finally {
		fs.rmSync(path.join(ATTACH_DIR, sid), { recursive: true, force: true });
	}
});

test("registry: npm package and hosted remote become install options with fields", () => {
	const e = toEntry({
			name: "io.example/mcp",
			title: "Example",
			description: "d",
			version: "1.2.0",
			packages: [{ registryType: "npm", identifier: "@ex/server", version: "1.2.0", transport: { type: "stdio" }, environmentVariables: [{ name: "EX_KEY", isRequired: true, isSecret: true }] }],
			remotes: [{ type: "streamable-http", url: "https://ex.example/mcp", headers: [{ name: "Authorization", value: "Bearer {token}", variables: { token: { isSecret: true, isRequired: true } } }] }],
	});
	assert.equal(e.name, "example");
	const npm = e.options.find((o) => o.kind === "npm");
	assert.ok(npm.template.args.includes("@ex/server@1.2.0"));
	assert.equal(npm.template.env.EX_KEY, "{{EX_KEY}}");
	assert.ok(npm.fields.some((f) => f.key === "EX_KEY" && f.secret && f.required));
	const remote = e.options.find((o) => o.kind === "remote");
	assert.equal(remote.template.url, "https://ex.example/mcp");
	assert.match(remote.template.headers.Authorization, /^Bearer \{\{.+\}\}$/);
});

test("Vibe config: OAuth servers are appended, reused by URL and removed cleanly", async () => {
	const fs2 = await import("node:fs");
	const os = await import("node:os");
	const dir = fs2.mkdtempSync(path.join(os.tmpdir(), "vibe-mcp-"));
	const before = process.env.VIBE_HOME;
	process.env.VIBE_HOME = dir;
	try {
		const { addOAuthServer, listVibeServers, removeVibeServer } = await import("../server/vibe-mcp.js");
		fs2.writeFileSync(path.join(dir, "config.toml"), 'active_model = "x"\n\n[[models]]\nname = "a"\n');
		assert.deepEqual(addOAuthServer({ name: "vercel", url: "https://mcp.vercel.com" }), { name: "vercel", created: true });
		addOAuthServer({ name: "notion", url: "https://mcp.notion.com/mcp" });
		assert.deepEqual(addOAuthServer({ name: "other", url: "https://mcp.vercel.com/" }), { name: "vercel", created: false });
		assert.throws(() => addOAuthServer({ name: "x", url: "http://insecure.example" }));
		assert.deepEqual(listVibeServers().map((s) => [s.name, s.oauth]), [["vercel", true], ["notion", true]]);
		removeVibeServer("vercel");
		const text = fs2.readFileSync(path.join(dir, "config.toml"), "utf8");
		assert.match(text, /\[\[models\]\]\nname = "a"/);
		assert.match(text, /# Added by Giverny\n\[\[mcp_servers\]\]\nname = "notion"/);
		assert.doesNotMatch(text, /vercel/);
	} finally {
		if (before === undefined) delete process.env.VIBE_HOME;
		else process.env.VIBE_HOME = before;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
