// Computer use: the click-finder reply parser, the prompt, and the safety defaults (no desktop needed).
import assert from "node:assert/strict";
import { test } from "node:test";
import { COMPUTER_TOOLS, DEFAULT_BLOCKED, locatorPrompt, parseLocator } from "../server/desktop.js";

test("parseLocator reads the point, inside the image only", () => {
	assert.deepEqual(parseLocator('{"x":120,"y":45}', 400, 300), { x: 120, y: 45 });
	assert.deepEqual(parseLocator('Sure.\n```json\n{"x": 10.6, "y": 20.2}\n```', 400, 300), { x: 11, y: 20 });
	assert.deepEqual(parseLocator('first {"x":1,"y":1} then {"x":50,"y":60}', 400, 300), { x: 50, y: 60 });
	assert.equal(parseLocator('{"found":false}', 400, 300), null);
	assert.equal(parseLocator('{"x":500,"y":10}', 400, 300), null);
	assert.equal(parseLocator('{"x":-1,"y":10}', 400, 300), null);
	assert.equal(parseLocator("no idea", 400, 300), null);
	assert.equal(parseLocator("", 400, 300), null);
});

test("locatorPrompt names the size and the target", () => {
	const p = locatorPrompt(562, 412, "the green square");
	assert.match(p, /562x412/);
	assert.match(p, /the green square/);
	assert.match(p, /"found":false/);
});

test("terminals, browsers and Giverny are blocked by default", () => {
	for (const app of ["cmd", "powershell", "windowsterminal", "chrome", "msedge", "brave", "regedit", "taskmgr", "giverny"]) assert.ok(DEFAULT_BLOCKED.includes(app), app);
});

test("computer tools have names, descriptions and schemas", () => {
	const names = COMPUTER_TOOLS.map((t) => t.name);
	for (const n of ["desktop_open", "desktop_screenshot", "desktop_elements", "desktop_click", "desktop_type", "desktop_key"]) assert.ok(names.includes(n), n);
	for (const t of COMPUTER_TOOLS) {
		assert.ok(t.description?.length > 10, t.name);
		assert.equal(t.inputSchema?.type, "object", t.name);
	}
});
