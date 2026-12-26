// Packs build/icons/*.png into build/icon.ico (PNG-compressed entries, Vista+ format).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const pngs = sizes.map((s) => fs.readFileSync(path.join(here, "icons", `${s}.png`)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(pngs.length, 4);
const dir = Buffer.alloc(16 * pngs.length);
let offset = 6 + dir.length;
pngs.forEach((png, i) => {
	const s = sizes[i];
	const e = i * 16;
	dir.writeUInt8(s >= 256 ? 0 : s, e); // width (0 = 256)
	dir.writeUInt8(s >= 256 ? 0 : s, e + 1); // height
	dir.writeUInt8(0, e + 2); // palette
	dir.writeUInt8(0, e + 3); // reserved
	dir.writeUInt16LE(1, e + 4); // planes
	dir.writeUInt16LE(32, e + 6); // bits per pixel
	dir.writeUInt32LE(png.length, e + 8);
	dir.writeUInt32LE(offset, e + 12);
	offset += png.length;
});
fs.writeFileSync(path.join(here, "icon.ico"), Buffer.concat([header, dir, ...pngs]));
console.log(`build/icon.ico: ${pngs.length} sizes, ${offset} bytes`);
