// Runs in every page the canvas shows (see server/canvas.js): fits slides and documents to the window, reloads
// the page when its files change, and lets you point at things to comment on. Talks to the app by postMessage only.
(() => {
	if (window.__givernyFrame) return;
	window.__givernyFrame = true;
	const framed = window.parent !== window;
	const viewer = !!window.__givernyViewer; // the document viewer: its pages are .page elements
	const tell = (m) => framed && window.parent.postMessage({ giverny: true, ...m }, "*");
	const ready = (fn) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", fn) : fn());
	const slidesOf = () => [...document.querySelectorAll("section.slide")];

	if (framed && !viewer) {
		ready(() => {
			const deck = slidesOf().length > 0;
			const doc = !deck && document.body.classList.contains("document");
			const paper = !deck && !doc && document.body.matches(".poster, .figure, .illustration");
			tell({ type: "page", kind: deck ? "slides" : doc ? "document" : paper ? "poster" : "page", title: document.title, path: location.pathname + location.search + location.hash, count: slidesOf().length });
			if (paper) {
				const st = document.createElement("style");
				st.textContent = "html { background: #7c8a86 !important; } body.poster, body.figure, body.illustration { margin: 24px auto !important; box-shadow: 0 4px 22px rgba(0,0,0,.28); }";
				document.head.append(st);
				const fit = () => {
					const wide = ((window.__givernyPaper?.()?.w || 210) / 25.4) * 96;
					document.body.style.zoom = String(Math.min(2.5, Math.max(0.05, (document.documentElement.clientWidth - 48) / wide)));
				};
				fit();
				addEventListener("resize", fit);
			}
			if (deck || doc) {
				const st = document.createElement("style");
				st.textContent = deck
					? "html { background: #7c8a86 !important; } body { width: 1280px !important; margin: 0 auto !important; padding: 24px 0 !important; background: none !important; display: block !important; } section.slide { margin: 0 0 24px !important; box-shadow: 0 4px 22px rgba(0,0,0,.28); }"
					: "html { background: #7c8a86 !important; } body.document { width: 210mm; max-width: 210mm; min-height: 297mm; margin: 24px auto !important; padding: 20mm !important; box-sizing: border-box; background-color: #fff; box-shadow: 0 4px 22px rgba(0,0,0,.28); }";
				document.head.append(st);
				const fit = () => (document.body.style.zoom = String(Math.min(deck ? 3 : 1.35, Math.max(0.2, (document.documentElement.clientWidth - 48) / (deck ? 1280 : 794)))));
				fit();
				addEventListener("resize", fit);
			}
		});
		addEventListener("hashchange", () => tell({ type: "moved", path: location.pathname + location.search + location.hash }));
	}
	if (framed && !viewer && !/^\/__giverny\//.test(location.pathname)) {
		const es = new EventSource("/__giverny/events");
		es.onmessage = () => {
			try {
				sessionStorage.setItem("__giverny_scroll", JSON.stringify([location.pathname, scrollX, scrollY]));
			} catch {}
			location.reload();
		};
		// Back to where you were after a reload.
		addEventListener("load", () => {
			try {
				const [at, x, y] = JSON.parse(sessionStorage.getItem("__giverny_scroll") || "[]");
				sessionStorage.removeItem("__giverny_scroll");
				if (at === location.pathname) scrollTo(x, y);
			} catch {}
		});
		addEventListener("pagehide", () => es.close());
	}
	const errors = (window.__givernyErrors = []);
	const oops = (message) => errors.length < 50 && !errors.includes(message) && (errors.push(message), tell({ type: "error", message }));
	addEventListener(
		"error",
		(e) => {
			if (e.message) oops(`${e.message}${e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : ""}`);
			else if (e.target !== window && (e.target?.src || e.target?.href)) oops(`Could not load ${e.target.src || e.target.href}`);
		},
		true,
	);
	addEventListener("unhandledrejection", (e) => oops(String(e.reason?.message || e.reason)));

	// ---------- pointing at things ----------
	let shade = null;
	let mark = null;
	const clean = (t, n = 160) => String(t || "").replace(/\s+/g, " ").trim().slice(0, n);
	const css = (el) => {
		const parts = [];
		for (let e = el; e && e !== document.body && e.nodeType === 1; e = e.parentElement) {
			if (e.id && document.querySelectorAll(`#${CSS.escape(e.id)}`).length === 1) return [`#${CSS.escape(e.id)}`, ...parts].join(" > ");
			const same = e.parentElement ? [...e.parentElement.children].filter((x) => x.tagName === e.tagName) : [e];
			const cls = [...e.classList].slice(0, 2).map((c) => `.${CSS.escape(c)}`).join("");
			parts.unshift(e.tagName.toLowerCase() + cls + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ""));
		}
		return parts.join(" > ") || "body";
	};
	const bare = (el) => {
		const c = el.cloneNode(true);
		for (const s of [c, ...c.querySelectorAll("[data-plot]")]) s.removeAttribute("data-plot"); // numbers from a file: not in the source
		for (const s of [c, ...c.querySelectorAll("*")]) if (s.tagName === "IMG" && /^data:/.test(s.getAttribute("src") || "")) s.setAttribute("src", "data:…");
		if (el.classList.contains("chart")) c.querySelector("svg")?.remove();
		return c.outerHTML.replace(/\s+/g, " ").slice(0, 700);
	};
	// Spreadsheets: cells by their name, row and column heads as whole rows and columns.
	const sheetOf = (el) => el.closest(".ws")?.dataset.sheet;
	const cellName = (el) => (/[!' ]/.test(sheetOf(el)) ? `'${sheetOf(el)}'` : sheetOf(el)) + "!";
	const cell = (el) => {
		if (!document.body.classList.contains("sheet") || !sheetOf(el)) return null;
		if (el.dataset.cell) return { cell: cellName(el) + el.dataset.cell, name: el.dataset.cell, sheet: sheetOf(el), raw: el.dataset.raw || "" };
		if (el.tagName === "TH" && el.textContent) return { cell: `${cellName(el)}${el.textContent}:${el.textContent}`, name: el.closest("thead") ? `column ${el.textContent}` : `row ${el.textContent}`, sheet: sheetOf(el), raw: "" };
		return null;
	};
	const describe = (el) => {
		if (cell(el)) return { ...cell(el), tag: "td", sel: "", text: clean(el.dataset.cell ? el.textContent : "") };
		const st = getComputedStyle(el);
		const pic = el.closest("svg") && el.tagName !== "svg" && !el.closest(".chart") ? el : null;
		const paint = !pic || !pic.id || pic.tagName === "g" ? null : pic.tagName === "use" ? ["color", st.color] : st.fill !== "none" ? ["fill", st.fill] : ["stroke", st.stroke];
		return { ...(pic ? { part: pic.dataset.link ? "the arrow" : pic.id || (pic.getAttribute("href") || "").replace("#part-", "") } : {}), ...(paint ? { id: pic.id, prop: paint[0], color: paint[1] } : {}), sel: css(el), tag: el.tagName.toLowerCase(), chart: el.classList.contains("chart"), text: clean(el.innerText || el.getAttribute("alt") || el.getAttribute("aria-label")), html: viewer ? "" : bare(el), size: `${el.offsetWidth || Math.round(el.getBoundingClientRect().width)}×${el.offsetHeight || Math.round(el.getBoundingClientRect().height)} px, ${st.fontSize}, ${st.color}` };
	};
	const place = (x, y) => {
		const list = viewer ? [...document.querySelectorAll(".page, section.docx")] : slidesOf();
		const i = list.findIndex((s) => {
			const b = s.getBoundingClientRect();
			return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
		});
		if (i < 0) return {};
		const b = list[i].getBoundingClientRect();
		return { page: i + 1, of: list.length, unit: viewer ? "page" : "slide", at: { x: Math.round(((x - b.left) / b.width) * 100), y: Math.round(((y - b.top) / b.height) * 100) }, ...(list[i].dataset.w ? { pt: { x: ((x - b.left) / b.width) * list[i].dataset.w, y: ((y - b.top) / b.height) * list[i].dataset.h } } : {}) };
	};
	// In a drawing: the label, part or named group under the pointer. An arrow's head and label stand for the arrow.
	const inDrawing = (el, x, y) => {
		const svg = el?.closest("svg");
		if (!svg || viewer || svg.closest(".chart")) return null;
		if (el.__link) return el.__link;
		return el.closest("text, use") || near(svg, x, y) || (el === svg ? svg : el.closest("[id]:not(svg)") || el);
	};
	// Gaps between letters and thin arrows are hard to hit exactly.
	const near = (svg, x, y) => {
		for (const t of svg.querySelectorAll("text:not([aria-hidden])")) {
			const b = t.getBoundingClientRect();
			if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return t.__link || t;
		}
		for (const l of svg.querySelectorAll("path[data-link]")) {
			const b = l.getBoundingClientRect();
			if (x < b.left - 6 || x > b.right + 6 || y < b.top - 6 || y > b.bottom + 6) continue;
			const len = l.getTotalLength();
			const m = l.getScreenCTM();
			for (let i = 0; i <= 60; i++) {
				const p = l.getPointAtLength((len * i) / 60).matrixTransform(m);
				if (Math.hypot(p.x - x, p.y - y) < 7) return l;
			}
		}
		return null;
	};
	const under = (x, y) => {
		let el = document.elementsFromPoint(x, y).find((e) => e !== shade && e !== mark && !shade?.contains(e));
		// Whole pictures and charts, not the lines they are drawn with.
		el = el?.closest(".chart") || el?.closest("td[data-cell]") || inDrawing(el, x, y) || el?.closest("svg") || el;
		return !el || el === document.documentElement ? document.body : el;
	};
	// Pages of a PDF are pictures without parts: there the spot around the pointer counts.
	const flat = (el) => viewer && (["CANVAS", "BODY"].includes(el.tagName) || el.matches(".page, #doc"));
	const spotAt = (x, y) => ({ left: x - 70, top: y - 16, width: 140, height: 32 });
	const show = (b) => Object.assign(mark.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, display: "block" });
	const rectOf = (b) => ({ x: b.left, y: b.top, width: b.width, height: b.height });
	function stop() {
		shade?.remove();
		mark?.remove();
		shade = mark = null;
	}
	function start() {
		stop();
		shade = document.createElement("div");
		mark = document.createElement("div");
		shade.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483646;cursor:crosshair;";
		mark.style.cssText = "all:initial;position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:2px solid #0f9d86;box-shadow:0 0 0 1.5px rgba(255,255,255,.85);background:rgba(15,157,134,.13);border-radius:4px;display:none;";
		document.documentElement.append(shade, mark);
		let from = null;
		let held = false; // something is picked and waits for its comment
		const box = (e) => ({ left: Math.min(from.x, e.clientX), top: Math.min(from.y, e.clientY), width: Math.abs(e.clientX - from.x), height: Math.abs(e.clientY - from.y) });
		shade.addEventListener("pointerdown", (e) => {
			if (e.button) return;
			e.preventDefault();
			held = false;
			from = { x: e.clientX, y: e.clientY };
			shade.setPointerCapture(e.pointerId);
		});
		shade.addEventListener("pointermove", (e) => {
			if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return show(box(e));
			const el = !from && !held && under(e.clientX, e.clientY);
			if (el) show(flat(el) ? spotAt(e.clientX, e.clientY) : el.getBoundingClientRect());
		});
		shade.addEventListener("pointerup", (e) => {
			if (!from) return;
			const b = box(e);
			const drag = b.width > 6 || b.height > 6;
			from = null;
			held = true;
			if (!drag) {
				const el = under(e.clientX, e.clientY);
				if (flat(el)) {
					const at = spotAt(e.clientX, e.clientY);
					show(at);
					return tell({ type: "picked", rect: rectOf(at), path: "", ...place(e.clientX, e.clientY) });
				}
				const r = el.getBoundingClientRect();
				show(r);
				const own = el.__text || ([...el.childNodes].every((n) => n.nodeType === 3) && clean(el.textContent));
				return tell({ type: "picked", rect: rectOf(r), path: location.pathname + location.search, ...place(e.clientX, e.clientY), item: describe(el), ...(own && !viewer ? { edit: el.__text || el.textContent } : {}) });
			}
			show(b);
			const inside = [];
			for (const el of document.body.querySelectorAll("*")) {
				if (flat(el)) continue;
				if (["SCRIPT", "STYLE", "BR"].includes(el.tagName) || el.closest("svg") !== null && el.tagName !== "svg" && (el.closest(".chart") || !el.matches("use, text, path[data-link], g[id]") || el.__link)) continue;
				const r = el.getBoundingClientRect();
				// Counts when most of it lies in the box.
				const w = Math.min(r.right, b.left + b.width) - Math.max(r.left, b.left);
				const high = Math.min(r.bottom, b.top + b.height) - Math.max(r.top, b.top);
				if (w > 0 && high > 0 && w * high >= r.width * r.height * 0.55) inside.push(el);
			}
			const tops = inside.filter((x) => !inside.some((y) => y !== x && y.contains(x))).slice(0, 12);
			const p = place(b.left + b.width / 2, b.top + b.height / 2);
			if (document.body.classList.contains("sheet")) {
				// Every cell the box touches in its middle, as one range.
				const tds = [...document.querySelectorAll(".ws:not([hidden]) td[data-cell]")].filter((d) => {
					const r = d.getBoundingClientRect();
					return r.left + r.width / 2 > b.left && r.left + r.width / 2 < b.left + b.width && r.top + r.height / 2 > b.top && r.top + r.height / 2 < b.top + b.height;
				});
				const charts = tops.filter((x) => x.classList.contains("chart")).map(describe);
				if (tds.length) {
					const name = tds.length > 1 ? `${tds[0].dataset.cell}:${tds.at(-1).dataset.cell}` : tds[0].dataset.cell;
					return tell({ type: "picked", rect: rectOf(b), path: "", area: true, range: name, items: [...charts, { cell: cellName(tds[0]) + name, name, sheet: sheetOf(tds[0]), raw: "", tag: "td", text: "" }] });
				}
			}
			tell({ type: "picked", rect: rectOf(b), path: location.pathname + location.search, ...p, area: true, items: tops.map(describe) });
		});
		shade.addEventListener("pointerleave", () => !from && !held && (mark.style.display = "none"));
	}
	addEventListener("message", (e) => {
		if (e.source !== window.parent || !e.data?.giverny) return;
		if (e.data.pick === true) start();
		if (e.data.pick === false) stop();
		if (e.data.again) shade && start();
		if (e.data.go) slidesOf()[e.data.go - 1]?.scrollIntoView({ block: "start" });
	});
	addEventListener("keydown", (e) => {
		if (e.key === "Escape" && shade) tell({ type: "escape" });
	});
	tell({ type: "ready" });
})();
