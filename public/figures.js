// Figures in a PDF: where images and drawings stand on the pages, and sharp pictures of any area.
// Runs in the viewer page for the agent's find_figures and crop_figures. All positions are points
// (72 per inch) from the top left of the page as it is seen, the same as in edit_pdf.

const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
// The upright box [x0, y0, x1, y1] around a box after a transform.
function around(m, [x0, y0, x1, y1]) {
	const xs = [];
	const ys = [];
	for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) xs.push(m[0] * x + m[2] * y + m[4]), ys.push(m[1] * x + m[3] * y + m[5]);
	return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const UNIT = [0, 0, 1, 1];

// Everything a page paints except text: [{ box, image, dpi }].
async function painted(lib, page) {
	const { OPS } = lib;
	const vp = page.getViewport({ scale: 1 });
	const list = await page.getOperatorList();
	const out = [];
	let st = { m: vp.transform, clip: [0, 0, vp.width, vp.height] };
	const stack = [];
	let path = null;
	let clipNext = false;
	const add = (box, extra) => {
		const b = meet(box, st.clip);
		if (b[2] >= b[0] && b[3] >= b[1]) out.push({ box: b, ...extra });
	};
	const image = (m, w, h) => {
		const wide = Math.hypot(m[0], m[1]);
		add(around(m, UNIT), { image: true, dpi: w && wide ? (w / wide) * 72 : 0, pixels: (w || 0) * (h || 0) });
	};
	const endPath = (paint) => {
		if (path && paint) add(path, {});
		if (path && clipNext) st.clip = meet(st.clip, path);
		path = null;
		clipNext = false;
	};
	const PAINT = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
	const STEP = { [OPS.moveTo]: 2, [OPS.lineTo]: 2, [OPS.curveTo]: 6, [OPS.curveTo2]: 4, [OPS.curveTo3]: 4 };
	list.fnArray.forEach((fn, i) => {
		const a = list.argsArray[i];
		if (fn === OPS.save || fn === OPS.beginGroup) stack.push({ ...st });
		else if (fn === OPS.restore || fn === OPS.endGroup || fn === OPS.paintFormXObjectEnd) st = stack.pop() || st;
		else if (fn === OPS.transform) st.m = mul(st.m, a);
		else if (fn === OPS.paintFormXObjectBegin) {
			stack.push({ ...st });
			if (a[0]) st.m = mul(st.m, a[0]);
			if (a[1]) st.clip = meet(st.clip, around(st.m, a[1]));
		} else if (fn === OPS.constructPath) {
			const [ops, c] = a;
			let at = 0;
			let box = null;
			for (const op of ops) {
				if (op === OPS.rectangle) {
					const [x, y, w, h] = [c[at], c[at + 1], c[at + 2], c[at + 3]];
					const b = [Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)];
					box = box ? join(box, b) : b;
					at += 4;
				} else
					for (const end = at + (STEP[op] || 0); at < end; at += 2) {
						const b = [c[at], c[at + 1], c[at], c[at + 1]];
						box = box ? join(box, b) : b;
					}
			}
			if (box) path = path ? join(path, around(st.m, box)) : around(st.m, box);
		} else if (fn === OPS.clip || fn === OPS.eoClip) clipNext = true;
		else if (PAINT.has(fn)) endPath(true);
		else if (fn === OPS.endPath) endPath(false);
		else if (fn === OPS.shadingFill) add(st.clip, {});
		else if (fn === OPS.paintImageXObject) image(st.m, a[1], a[2]);
		else if (fn === OPS.paintInlineImageXObject) image(st.m, a[0]?.width, a[0]?.height);
		else if (fn === OPS.paintImageMaskXObject || fn === OPS.paintSolidColorImageMask) image(st.m, a?.[0]?.width, a?.[0]?.height);
		else if (fn === OPS.paintImageXObjectRepeat) for (let k = 0; k < a[3].length; k += 2) image(mul(st.m, [a[1], 0, 0, a[2], a[3][k], a[3][k + 1]]));
		else if (fn === OPS.paintImageMaskXObjectRepeat) for (let k = 0; k < a[5].length; k += 2) image(mul(st.m, [a[1], a[2], a[3], a[4], a[5][k], a[5][k + 1]]));
		else if (fn === OPS.paintImageMaskXObjectGroup) for (const x of a[0]) image(mul(st.m, x.transform), x.width, x.height);
		else if (fn === OPS.paintInlineImageXObjectGroup) for (const x of a[1]) image(mul(st.m, x.transform), x.w, x.h);
	});
	return { out, width: vp.width, height: vp.height, vp };
}

// Things that stand close together belong to one figure: they are laid on a grid and its connected parts taken.
export function groupBoxes(items, width, height, gap = 8) {
	const cell = 4;
	const w = Math.ceil(width / cell) + 1;
	const h = Math.ceil(height / cell) + 1;
	const grid = new Int32Array(w * h).fill(-1);
	const spot = (v, max) => Math.max(0, Math.min(max - 1, Math.floor(v / cell)));
	for (const { box: b } of items) for (let y = spot(b[1], h); y <= spot(b[3], h); y++) grid.fill(0, y * w + spot(b[0], w), y * w + spot(b[2], w) + 1);
	const reach = Math.max(1, Math.round(gap / cell));
	let n = 0;
	for (let i = 0; i < grid.length; i++) {
		if (grid[i] !== 0) continue;
		const id = ++n;
		const todo = [i];
		grid[i] = id;
		while (todo.length) {
			const c = todo.pop();
			const cx = c % w;
			const cy = (c - cx) / w;
			for (let y = Math.max(0, cy - reach); y <= Math.min(h - 1, cy + reach); y++)
				for (let x = Math.max(0, cx - reach); x <= Math.min(w - 1, cx + reach); x++)
					if (grid[y * w + x] === 0) (grid[y * w + x] = id), todo.push(y * w + x);
		}
	}
	const groups = new Map();
	for (const it of items) {
		const id = grid[spot(it.box[1], h) * w + spot(it.box[0], w)];
		const g = groups.get(id);
		if (!g) groups.set(id, { box: it.box, image: !!it.image, dpi: it.dpi || 0, parts: 1 });
		else Object.assign(g, { box: join(g.box, it.box), image: g.image || !!it.image, dpi: Math.max(g.dpi, it.dpi || 0), parts: g.parts + 1 });
	}
	return [...groups.values()];
}

const CAPTION = /^(fig(ure|\.)?|abb(ildung|\.)?|tab(le|elle|\.)?|scheme|schema|chart|diagram(m)?|plate|box)\.?\s*[A-Z]?\d/i;
// The lines of text on a page: [{ text, box }].
async function textLines(page, vp) {
	const lines = [];
	let cur = null;
	for (const it of (await page.getTextContent()).items) {
		if (it.str?.trim()) {
			const h = Math.hypot(it.transform[2], it.transform[3]) || it.height || 8;
			const [m0, m1] = [it.transform[0], it.transform[1]];
			const len = Math.hypot(m0, m1) || 1;
			const up = [-m1 / len, m0 / len];
			const [x, y] = [it.transform[4], it.transform[5]];
			const pts = [[x, y], [x + (m0 / len) * it.width, y + (m1 / len) * it.width], [x + up[0] * h, y + up[1] * h], [x - up[0] * h * 0.25, y - up[1] * h * 0.25]].map(([a, b]) => around(vp.transform, [a, b, a, b]));
			const box = pts.reduce(join);
			if (cur && Math.abs(cur.box[3] - box[3]) < h * 0.6 && box[0] - cur.box[2] < h * 2.5 && box[0] >= cur.box[0]) (cur.text += (box[0] - cur.box[2] > h * 0.15 ? " " : "") + it.str), (cur.box = join(cur.box, box));
			else lines.push((cur = { text: it.str, box, turned: box[3] - box[1] > 1.5 * (box[2] - box[0]) && it.str.length > 2 }));
		}
		if (it.hasEOL) cur = null;
	}
	return lines;
}
const near = (a, b, d) => a[0] - d < b[2] && b[0] - d < a[2] && a[1] - d < b[3] && b[1] - d < a[3];

/** The figures on some pages: { pages, width, height, skipped, figures: [{ page, x, y, width, height, kind, dpi, caption }] }. */
export async function findFigures(lib, doc, from, to) {
	const last = Math.min(doc.numPages, to);
	const perPage = [];
	for (let n = from; n <= last; n++) {
		const page = await doc.getPage(n);
		const { out, width, height, vp } = await painted(lib, page);
		const lines = await textLines(page, vp);
		const items = out.filter(({ box: b }) => {
			const [w, h] = [b[2] - b[0], b[3] - b[1]];
			if (w * h > 0.85 * width * height) return false; // the page's background
			return !((h < 2 && w > 0.5 * width) || (w < 2 && h > 0.5 * height)); // a rule across the page
		});
		const figures = [];
		for (const g of groupBoxes(items, width, height)) {
			// Labels stand just outside a drawing: axis numbers first, then the axis title. An upright title may stand further off.
			for (let round = 0; round < 2; round++) for (const l of lines) if (l.text.length < 40 && !CAPTION.test(l.text) && near(g.box, l.box, l.turned ? 32 : 8)) g.box = join(g.box, l.box);
			const b = meet([g.box[0] - 1.5, g.box[1] - 1.5, g.box[2] + 1.5, g.box[3] + 1.5], [0, 0, width, height]);
			if (b[2] - b[0] < 36 || b[3] - b[1] < 36) continue;
			const captions = lines
				.filter((l) => CAPTION.test(l.text) && l.box[0] < b[2] && l.box[2] > b[0])
				.map((l) => ({ l, d: l.box[1] >= b[3] - 4 ? l.box[1] - b[3] : l.box[3] <= b[1] + 4 ? b[1] - l.box[3] : 0 }))
				.filter((x) => x.d < 60)
				.sort((x, y) => x.d - y.d);
			const r = (v) => Math.round(v * 10) / 10;
			figures.push({ page: n, x: r(b[0]), y: r(b[1]), width: r(b[2] - b[0]), height: r(b[3] - b[1]), kind: g.image ? "image" : "drawing", dpi: Math.round(g.dpi), caption: captions[0]?.l.text.slice(0, 160) || "" });
		}
		perPage.push({ n, width, height, figures: figures.sort((a, b) => a.y - b.y || a.x - b.x) });
		page.cleanup();
	}
	// The same thing at the same place on most pages is the template: a logo, a footer.
	const key = (f) => [f.x, f.y, f.width, f.height].map((v) => Math.round(v / 3)).join();
	const seen = new Map();
	for (const p of perPage) for (const k of new Set(p.figures.map(key))) seen.set(k, (seen.get(k) || 0) + 1);
	const template = (f) => perPage.length >= 4 && seen.get(key(f)) > perPage.length / 2;
	return {
		pages: doc.numPages,
		last,
		sizes: perPage.map((p) => ({ page: p.n, width: Math.round(p.width), height: Math.round(p.height) })),
		skipped: new Set(perPage.flatMap((p) => p.figures.filter(template).map(key))).size,
		figures: perPage.flatMap((p) => p.figures.filter((f) => !template(f))),
	};
}

// Cuts away the white edge and leaves a little air. Only white: a photo may well have an even dark edge of its own.
function trimmed(canvas, air) {
	const { width: w, height: h } = canvas;
	const d = canvas.getContext("2d").getImageData(0, 0, w, h).data;
	const px = (x, y) => (y * w + x) * 4;
	const same = (i) => d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245;
	const row = (y) => { for (let x = 0; x < w; x++) if (!same(px(x, y))) return true; return false; };
	const col = (x) => { for (let y = 0; y < h; y++) if (!same(px(x, y))) return true; return false; };
	let [t, b, l, r] = [0, h - 1, 0, w - 1];
	while (t < b && !row(t)) t++;
	if (t === b && !row(t)) return null; // nothing there
	while (!row(b)) b--;
	while (!col(l)) l++;
	while (!col(r)) r--;
	[t, l, b, r] = [Math.max(0, t - air), Math.max(0, l - air), Math.min(h - 1, b + air), Math.min(w - 1, r + air)];
	const out = Object.assign(document.createElement("canvas"), { width: r - l + 1, height: b - t + 1 });
	out.getContext("2d").drawImage(canvas, -l, -t);
	return out;
}
const MAX_SIDE = 6000;
/** One area of a page as a picture: { width, height, dpi, data, type, preview }. area = { page, x, y, width, height } or only { page }. */
export async function cropFigure(lib, doc, area, { dpi = 0, trim = true, jpeg = false } = {}) {
	if (area.page > doc.numPages) throw new Error(`There is no page ${area.page}: the document has ${doc.numPages}.`);
	const page = await doc.getPage(area.page);
	const full = page.getViewport({ scale: 1 });
	const whole = area.width === undefined;
	const want = whole ? [0, 0, full.width, full.height] : [area.x, area.y, area.x + area.width, area.y + area.height];
	const b = meet(want, [0, 0, full.width, full.height]);
	const [w, h] = [b[2] - b[0], b[3] - b[1]];
	if (w < 2 || h < 2) throw new Error(`This area is not on page ${area.page}, which is ${Math.round(full.width)} x ${Math.round(full.height)} points.`);
	if (!dpi) {
		// As sharp as the picture in the file, within reason.
		const inside = (await painted(lib, page)).out.filter((o) => o.image && near(b, o.box, -2) && o.pixels > 4096);
		dpi = Math.min(400, Math.max(200, ...inside.map((o) => Math.round(o.dpi))));
	}
	const scale = Math.min(dpi / 72, MAX_SIDE / Math.max(w, h));
	const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
	const vp = page.getViewport({ scale, offsetX: -b[0] * scale, offsetY: -b[1] * scale });
	await page.render({ canvasContext: canvas.getContext("2d", { willReadFrequently: true }), viewport: vp, background: "#ffffff" }).promise;
	const pic = trim ? trimmed(canvas, Math.round(scale * 3)) : canvas;
	if (!pic) throw new Error(`Page ${area.page}: this area is empty.`);
	const small = Math.min(1, 900 / Math.max(pic.width, pic.height));
	const prev = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(pic.width * small)), height: Math.max(1, Math.round(pic.height * small)) });
	const g = prev.getContext("2d");
	g.imageSmoothingQuality = "high";
	g.drawImage(pic, 0, 0, prev.width, prev.height);
	const b64 = (c, ...a) => c.toDataURL(...a).split(",")[1];
	page.cleanup();
	return { width: pic.width, height: pic.height, dpi: Math.round(scale * 72), data: jpeg ? b64(pic, "image/jpeg", 0.92) : b64(pic, "image/png"), preview: b64(prev, "image/png") };
}
