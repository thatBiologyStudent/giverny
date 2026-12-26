// Device emulation for the side-panel browser: the device table and custom sizes (no browser needed).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEVICES, resolveDevice } from "../server/browser.js";

test("named devices resolve, desktop ends the emulation", () => {
	assert.equal(resolveDevice("desktop"), null);
	assert.equal(resolveDevice(null), null);
	const p = resolveDevice("phone");
	assert.deepEqual([p.name, p.width, p.height, p.dpr, p.mobile], ["phone", 390, 844, 3, true]);
	assert.match(p.ua, /Mobile/);
	assert.doesNotMatch(resolveDevice("tablet").ua, /Mobile/); // Android tablets get the tablet layout
	assert.equal(resolveDevice("laptop").mobile, false);
	for (const [name, d] of Object.entries(DEVICES)) if (d) assert.ok(d.width >= 240 && d.height >= 240, name);
});

test("custom sizes guess mobile from the width and reject nonsense", () => {
	assert.equal(resolveDevice({ width: 500, height: 700 }).mobile, true);
	assert.equal(resolveDevice({ width: 1440, height: 900 }).mobile, false);
	assert.equal(resolveDevice({ width: 1440, height: 900, mobile: true }).mobile, true);
	assert.throws(() => resolveDevice({ width: 10, height: 700 }), /between 240 and 2560/);
	assert.throws(() => resolveDevice("watch"), /Unknown device/);
});
