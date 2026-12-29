// The Canvas: a large live preview with the chat beside it. Shows what a chat makes (pages, apps, slides, documents),
// its versions and its code, and turns a click on the preview into a comment for the agent.
const DEVICES = [["full", "Full width", 0], ["tablet", "Tablet", 820], ["phone", "Phone", 390]];
const KIND_NAMES = { page: "Page", slides: "Slides", document: "Document", image: "Image", sheet: "Spreadsheet", poster: "Poster", figure: "Figure", illustration: "Illustration", latex: "LaTeX", app: "App" };
/** What the start page offers. */
export const CANVAS_KINDS = [
	{ id: "web", icon: "globe", name: "Web app", sub: "A page, a tool, a small game", hint: "Describe the app or page you want", sample: "A one-page site for a small bakery with opening hours, a map sketch and an order form" },
	{ id: "slides", icon: "slides", name: "Slides", sub: "For PowerPoint and PDF", hint: "What is the presentation about?", sample: "Eight slides that explain how vaccines work, for a school class, with two charts" },
	{ id: "document", icon: "file", name: "Document", sub: "For Word and PDF", hint: "What should the document say?", sample: "A two-page project proposal for a neighbourhood garden, with a budget table" },
	{ id: "sheet", icon: "table", name: "Spreadsheet", sub: "For Excel, with formulas", hint: "What should the spreadsheet work out?", sample: "A monthly budget for a shared flat with three people, who owes whom, and a chart of the costs" },
	{ id: "poster", icon: "poster", name: "Poster", sub: "A0 to A4, for print", hint: "What is the poster about?", sample: "An A0 conference poster about urban herons with space for my results, two example charts and a clear take-home message" },
	{ id: "figure", icon: "chart", name: "Figure", sub: "For papers, 300 or 600 dpi", hint: "What should the figure show?", sample: "A two-panel figure, 180 mm wide: growth curves of two strains, and a bar chart with error bars. Use placeholder data and mark it as such" },
	{ id: "plot", icon: "plot", name: "Plot data", sub: "From Excel, CSV or a table", hint: "Attach a file with your data, or paste a table", sample: "Look through the attached file and show me the plots that say most. Then I pick the ones for my slides" },
	{ id: "illustration", icon: "shapes", name: "Illustration", sub: "Workflows, pathways, diagrams", hint: "What should the illustration show?", sample: "A workflow in five steps: mouse, tissue sample, RNA extraction, sequencing, data analysis" },
	{ id: "latex", icon: "sigma", name: "LaTeX", sub: "Papers, theses, Beamer slides", hint: "What do you want to write? You can add your own template", sample: "A two-column paper with my name on it, sections for introduction, methods, results and discussion. I write the text myself" },
];

export function setupCanvas({ $, h, icon, api, toast, popover, pi, closePopover, confirmDialog, activeCs, renderAll, renderComposer, sendPrompt, ago, basename, joinPath, openModal, closeModal }) {
	const views = new Map(); // chat → what its canvas shows
	const root = $("#canvas");
	const app = $("#app");
	let on = false;
	let folded = false; // the canvas folded the sidebar away itself
	let pop = null;

	const viewOf = (cs) => {
		if (!views.has(cs.id)) views.set(cs.id, { info: null, mode: "preview", version: 0, device: "full", picking: false, errors: [], code: null, dirty: false, stale: false });
		return views.get(cs.id);
	};
	const current = () => {
		const cs = activeCs();
		return cs?.info.canvas ? { cs, v: viewOf(cs) } : null;
	};
	const call = (cs, action, body = {}) => api("POST", `/api/sessions/${encodeURIComponent(cs.id)}/canvas`, { action, ...body });
	const act = async (cs, action, body) => {
		try {
			const r = await call(cs, action, body);
			if (r.sessionId) {
				viewOf(cs).info = r;
				draw();
			}
			return r;
		} catch (e) {
			toast(e.message, "error");
			return null;
		}
	};

	// ---------- the page ----------
	const frame = h("iframe", { class: "cv-frame", title: "Preview", sandbox: "allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" });
	const bar = h("div", { class: "cv-bar" });
	const note = h("div", { class: "cv-note hidden" });
	const holder = h("div", { class: "cv-holder" }, frame);
	const over = h("div", { class: "cv-over hidden" });
	const stage = h("div", { class: "cv-stage" }, holder, over);
	const code = h("div", { class: "cv-code hidden" });
	const grip = h("div", { class: "cv-grip", title: "Drag to resize the chat" });
	const mid = h("div", { class: "cv-mid" }, code, stage);
	root.append(bar, note, mid, grip);
	// LaTeX: the source is written beside the typeset pages.
	const isLatex = (v) => v.info?.target.kind === "latex";
	const beside = (v) => v.mode === "code" && isLatex(v) && !v.version;

	const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
	const inViewer = (file) => /\.(pdf|docx?|pptx?|xlsx?|od[tsp])$/i.test(file);
	function address(v) {
		const i = v.info;
		if (!i) return "";
		if (v.version) return i.target.file && !inViewer(i.target.file) && !isLatex(v) ? `${i.base}__giverny/version/${i.store}/${v.version}/${enc(i.target.file)}` : "";
		if (i.target.app) return i.app.status === "running" ? i.base : "";
		if (!i.target.file) return "";
		if (isLatex(v) && !i.latex.pdf) return "";
		if (isLatex(v) || inViewer(i.target.file)) return `/viewer.html?canvas=1&file=${encodeURIComponent(isLatex(v) ? i.latex.pdf : joinPath(i.root, i.target.file))}${document.documentElement.classList.contains("light") ? "" : "&theme=dark"}`;
		return `${i.base}${enc(i.target.file)}?__giverny_file`;
	}
	let shown = "";
	function load(url, force) {
		if (!force && shown === url) return;
		shown = url;
		closeComment();
		const c = current();
		if (c) c.v.errors = [];
		// A new address in the same frame would add to the window's history: replace it instead.
		if (url) frame.contentWindow ? frame.contentWindow.location.replace(new URL(url, location.href).href) : (frame.src = url);
		else frame.contentWindow?.location.replace("about:blank");
	}

	// ---------- drawing ----------
	function render() {
		const c = current();
		if (!!c !== on) {
			on = !!c;
			app.classList.toggle("canvas", on);
			root.classList.toggle("hidden", !on);
			if (on && !app.classList.contains("collapsed")) {
				app.classList.add("collapsed");
				folded = true;
			} else if (!on && folded) {
				app.classList.remove("collapsed");
				folded = false;
			}
			if (!on) {
				app.classList.remove("panel-over");
				load("");
			}
		}
		if (!c) return;
		if (!c.v.info) refresh(c.cs);
		draw();
	}
	const timers = new Map();
	function refresh(cs, wait = 0) {
		clearTimeout(timers.get(cs.id));
		timers.set(
			cs.id,
			setTimeout(async () => {
				try {
					const info = await api("GET", `/api/sessions/${encodeURIComponent(cs.id)}/canvas`);
					viewOf(cs).info = info;
					if (activeCs() === cs) draw();
				} catch (e) {
					if (activeCs() === cs) toast(e.message, "error");
				}
			}, wait),
		);
	}
	const btn = (ic, label, onclick, o = {}) => h("button", { class: `cv-btn${o.on ? " on" : ""}${o.wide ? " wide" : ""}`, title: o.title || label, "aria-label": label, "aria-pressed": o.on === undefined ? undefined : String(!!o.on), disabled: o.disabled, onclick }, ic ? icon(ic) : null, o.text ? h("span", {}, o.text) : null);
	function draw() {
		const c = current();
		if (!c) return;
		const { cs, v } = c;
		const i = v.info;
		const t = i?.target || {};
		const isApp = !!t.app;
		const running = i?.app.status === "running";
		const newest = i?.versions[0]?.id || 0;
		if (v.version && !i.versions.some((x) => x.id === v.version)) v.version = 0;
		const canPoint = !!address(v) && (v.mode === "preview" || beside(v)) && !v.version;
		const tex = isLatex(v) && !v.version ? i.latex : null;
		if (tex && tex.status !== "running" && v.goto) followText(cs, v);
		if (!canPoint && v.picking) setPicking(false, true);
		bar.replaceChildren(
			h("button", { class: `icon-btn${app.classList.contains("collapsed") ? "" : " hidden"}`, title: "Show sidebar", onclick: () => ((folded = false), app.classList.remove("collapsed"), renderAll()) }, icon("sidebar")),
			cs.info.space !== "canvas" ? btn("arrow-left", "Back to chat", () => close(cs), { text: "Back to chat", title: "Close the canvas. The chat goes on as before." }) : null,
			h("button", { class: "cv-target", title: "What the canvas shows", onclick: (e) => targetMenu(e.currentTarget, cs, v) }, h("span", {}, !i ? "…" : isApp ? "App" : t.file || "Nothing yet"), icon("chev-down")),
			i?.app.startable && isApp ? appButton(cs, i) : null,
			running && isApp ? btn("redo", "Restart the app", () => act(cs, "start", { restart: true }), { title: "Stop and start again, for example after changes to server code" }) : null,
			h("span", { class: "spacer" }),
			h("div", { class: "cv-seg", role: "group" }, ...[["preview", "Preview"], ["code", isLatex(v) ? "Write" : "Code"]].map(([m, label]) => h("button", { class: v.mode === m ? "on" : "", "aria-pressed": String(v.mode === m), onclick: () => setMode(cs, v, m) }, label))),
			h("span", { class: "spacer" }),
			tex?.status === "running" ? h("span", { class: "cv-state" }, "Typesetting…") : null,
			tex?.errors.length && tex.pdf ? btn("alert", "LaTeX found a mistake", (e) => texMenu(e.currentTarget, cs, v), { text: "Mistake", title: "LaTeX stopped at a mistake. You see the last version that worked." }) : null,
			tex?.notes.length && !tex.errors.length ? btn("alert", `${tex.notes.length} hint${tex.notes.length > 1 ? "s" : ""} from LaTeX`, (e) => texMenu(e.currentTarget, cs, v), { text: String(tex.notes.length), title: "Hints from LaTeX" }) : null,
			v.errors.length ? btn("alert", `${v.errors.length} error${v.errors.length > 1 ? "s" : ""} on the page`, (e) => errorMenu(e.currentTarget, v), { text: String(v.errors.length) }) : null,
			btn("comment", "Comment", () => setPicking(!v.picking), { on: v.picking, disabled: !canPoint, text: "Comment", title: "Click something in the preview, or draw a box around it, and say what to change" }),
			["page", "app", "", undefined].includes(isApp ? "app" : t.kind) ? btn(v.device === "phone" ? "phone" : v.device === "tablet" ? "tablet" : "monitor", "Screen size", (e) => deviceMenu(e.currentTarget, v)) : null,
			btn("refresh", "Reload", () => load(address(v), true), { disabled: !address(v) }),
			btn("clock", "Versions", (e) => versionMenu(e.currentTarget, cs, v), { text: newest ? `v${v.version || newest}` : "", on: v.version ? true : undefined }),
			btn("palette", "Styles", (e) => styleMenu(e.currentTarget, cs, v), { disabled: !i, title: "Save this look, or use one you saved" }),
			btn("download", "Export", (e) => exportMenu(e.currentTarget, cs, v), { disabled: !i }),
		);
		// An older version on show.
		const old = v.version && i.versions.find((x) => x.id === v.version);
		note.classList.toggle("hidden", !old);
		if (old)
			note.replaceChildren(
				h("span", { class: "grow" }, h("b", {}, `Version ${old.id}`), ` · ${old.label || "no name"} · ${ago(new Date(old.at).toISOString())}`),
				h("button", { class: "btn", onclick: () => ((v.version = 0), draw()) }, "Show the newest"),
				h("button", { class: "btn primary", disabled: cs.info.busy, title: cs.info.busy ? "Wait until the agent is done" : "", onclick: () => restore(cs, v, old) }, "Go back to this version"),
			);
		stage.classList.toggle("hidden", v.mode !== "preview" && !beside(v));
		mid.classList.toggle("beside", beside(v));
		code.classList.toggle("hidden", v.mode !== "code");
		if (v.mode === "code") drawCode(cs, v);
		if (v.mode === "code" && !beside(v)) return;
		const width = DEVICES.find((d) => d[0] === v.device)[2];
		holder.style.width = width ? `${width}px` : "";
		holder.classList.toggle("device", !!width);
		load(address(v));
		const say = message(cs, v);
		over.classList.toggle("hidden", !say);
		over.replaceChildren(...(say || []));
	}
	// What stands in the preview's place when there is nothing to show.
	function message(cs, v) {
		const i = v.info;
		if (!i) return [h("p", { class: "muted" }, "Opening…")];
		const log = () => (i.app.log ? h("pre", { class: "cv-log" }, i.app.log.slice(-3000)) : null);
		if (v.version && !address(v)) return [h("h2", {}, "This version has no preview"), h("p", { class: "muted" }, i.target.app ? "A running app can only be shown as it is now. Go back to this version to try it, and forward again if you change your mind." : "Go back to it to look at the file.")];
		if (i.target.app && i.app.status !== "running") {
			const starting = i.app.status === "starting" || i.app.status === "stopping";
			return [
				h("h2", {}, starting ? (i.app.status === "starting" ? "Starting…" : "Stopping…") : i.app.status === "failed" || i.app.error ? "The app stopped" : "The app is not running"),
				h("p", { class: "muted" }, i.app.error || h("code", {}, i.app.command)),
				starting ? null : h("button", { class: "btn primary", onclick: () => act(cs, "start") }, "Start"),
				log(),
				i.app.status === "failed" ? h("button", { class: "btn", onclick: () => ask(cs, `The app does not start (${i.app.error}). Its output ends with:\n\n${i.app.log.slice(-1500)}\n\nPlease fix it.`) }, "Ask the agent to fix it") : null,
			];
		}
		if (isLatex(v) && !v.version && !i.latex.pdf) {
			if (i.latex.status === "missing") return [h("h2", {}, "LaTeX is not installed"), h("p", { class: "muted" }, "Giverny uses the TeX on your computer to typeset this. Install MacTeX (Mac), MiKTeX (Windows) or TeX Live, then reload."), h("button", { class: "btn", onclick: () => refresh(cs) }, "Try again")];
			if (i.latex.status !== "failed") return [h("p", { class: "muted" }, "Typesetting… The first time takes a little longer.")];
			return [h("h2", {}, "LaTeX found a mistake"), h("pre", { class: "cv-log" }, texErrors(i.latex)), h("div", { class: "cv-row" }, i.latex.errors[0]?.file ? h("button", { class: "btn", onclick: () => goTo(cs, v, texFile(i, i.latex.errors[0].file), i.latex.errors[0].line) }, "Show the line") : null, h("button", { class: "btn primary", onclick: () => askTex(cs, i) }, "Ask the agent to fix it"))];
		}
		if (!i.target.file && !i.target.app) return [h("div", { class: "cv-mark" }), h("h2", {}, cs.info.busy ? "On it" : "Nothing to show yet"), h("p", { class: "muted" }, cs.info.busy ? "The preview appears here as soon as there is something to see." : "Tell the agent in the chat what you want to make.")];
		return null;
	}
	const texErrors = (t) => t.errors.map((e) => `${e.file ? `${e.file}, line ${e.line}: ` : ""}${e.message}${e.near ? `\n   ${e.near}` : ""}`).join("\n");
	// Files in messages of LaTeX are relative to the document.
	const texFile = (i, file) => {
		const dir = i.target.file.split("/").slice(0, -1).join("/");
		return dir && !file.startsWith("..") ? `${dir}/${file}` : file;
	};
	const askTex = (cs, i) => ask(cs, `LaTeX can't typeset ${i.target.file}:\n${texErrors(i.latex)}\nPlease fix it without changing my text.`);
	function texMenu(at, cs, v) {
		const i = v.info;
		const bad = i.latex.errors.length > 0;
		popover(
			at,
			() => [
				h("div", { class: "ph" }, bad ? "LaTeX stopped here" : "Hints from LaTeX"),
				...i.latex.errors.map((e) => (e.file ? pi(e.message, () => goTo(cs, v, texFile(i, e.file), e.line), { sub: `${e.file}, line ${e.line}${e.near ? `: ${e.near}` : ""}` }) : h("div", { class: "cv-err" }, e.message))),
				...(bad ? [] : i.latex.notes.map((n) => h("div", { class: "cv-pad" }, n))),
				h("hr"),
				pi("Ask the agent to fix it", () => (bad ? askTex(cs, i) : ask(cs, `LaTeX reports for ${i.target.file}:\n${i.latex.notes.map((n) => `- ${n}`).join("\n")}\nPlease fix this without changing my text.`)), { icon: "arrow-right" }),
			],
			"right",
		);
	}
	/** Opens a source file at a line, beside the pages. */
	async function goTo(cs, v, path, line) {
		if (v.code?.path !== path) {
			await openFile(cs, v, path);
			if (v.code?.path !== path) return;
		}
		v.mode = "code";
		draw();
		await drawCode(cs, v);
		const text = area.value;
		let at = 0;
		for (let n = 1; n < line && at >= 0; n++) at = text.indexOf("\n", at) + 1 || -1;
		at = Math.max(0, at);
		const to = text.indexOf("\n", at);
		// How far down the line is, with wrapped lines: measured in a copy, so that Undo keeps working.
		const copy = area.cloneNode();
		Object.assign(copy.style, { position: "absolute", visibility: "hidden", width: `${area.clientWidth}px`, height: "0", flex: "none" });
		area.after(copy);
		copy.value = text.slice(0, at);
		const down = copy.scrollHeight;
		copy.remove();
		area.focus();
		area.setSelectionRange(at, to < 0 ? text.length : to);
		area.scrollTop = Math.max(0, down - area.clientHeight / 3);
	}
	/** After you saved: the pages move to the place you wrote at. */
	async function followText(cs, v) {
		const { file, line } = v.goto;
		v.goto = null;
		if (v.info.latex.status !== "ok") return;
		const r = await call(cs, "find", { path: v.info.target.file, file, line }).catch(() => null);
		// The viewer needs a moment to notice and draw the new pages.
		if (r?.spot) setTimeout(() => current()?.v === v && frame.contentWindow?.postMessage({ spot: r.spot }, location.origin), 2200);
	}
	function appButton(cs, i) {
		const st = i.app.status;
		if (st === "running") return btn("stop", "Stop", () => act(cs, "stop"), { text: "Stop", title: `Running: ${i.app.command}` });
		return btn("play", "Start", () => act(cs, "start"), { text: st === "starting" ? "Starting…" : "Start", disabled: st === "starting" || st === "stopping", title: i.app.command });
	}
	async function setMode(cs, v, m) {
		if (v.mode === m || !(await leaveCode(v))) return;
		v.mode = m;
		draw();
	}

	// ---------- menus ----------
	function targetMenu(at, cs, v) {
		const i = v.info;
		if (!i) return;
		const pick = async (body) => {
			if (!(await leaveCode(v))) return;
			v.version = 0;
			v.code = null;
			await act(cs, "open", body);
		};
		popover(at, () => [
			i.app.startable ? pi("App", () => pick({ app: true }), { check: i.target.app, sub: i.app.command }) : null,
			i.app.startable && i.items.length ? h("hr") : null,
			...i.items.slice(0, 40).map((x) => pi(x.path, () => pick({ path: x.path }), { check: !i.target.app && x.path === i.target.file, sub: KIND_NAMES[x.kind] || x.kind })),
			!i.items.length && !i.app.startable ? h("div", { class: "ph" }, "Nothing here yet") : null,
			h("hr"),
			pi("Show folder", () => act(cs, "reveal"), { icon: "folder", sub: i.root }),
		]);
	}
	const deviceMenu = (at, v) => popover(at, () => DEVICES.map(([id, name, w]) => pi(name, () => ((v.device = id), draw()), { check: v.device === id, sub: w ? `${w} px wide` : "" })), "right");
	function errorMenu(at, v) {
		popover(
			at,
			() => [
				h("div", { class: "ph" }, "The page reported"),
				...v.errors.map((e) => h("div", { class: "cv-err" }, e)),
				h("hr"),
				pi("Ask the agent to fix it", () => ask(activeCs(), `The page reports ${v.errors.length > 1 ? "these errors" : "this error"}:\n${v.errors.map((e) => `- ${e}`).join("\n")}\nPlease fix ${v.errors.length > 1 ? "them" : "it"}.`), { icon: "arrow-right" }),
			],
			"right",
		);
	}
	function versionMenu(at, cs, v) {
		const i = v.info;
		if (!i) return;
		popover(
			at,
			() => [
				h("div", { class: "ph" }, "Versions"),
				...i.versions.slice(0, 60).map((x, n) => pi(x.label || "No name", async () => (await leaveCode(v)) && ((v.version = n ? x.id : 0), (v.mode = "preview"), draw()), { check: n ? v.version === x.id : !v.version, sub: `v${x.id} · ${ago(new Date(x.at).toISOString())}${n ? "" : " · newest"} · ${x.changed.length === 1 ? basename(x.changed[0]) : `${x.changed.length === 20 ? "20 or more" : x.changed.length} files`}` })),
				!i.versions.length ? h("div", { class: "cv-pad muted" }, i.noVersions || "Every round of work is kept here, so you can look back and go back.") : null,
			],
			"right",
		);
	}
	async function restore(cs, v, x) {
		if (!(await confirmDialog(`Go back to version ${x.id}?`, `The files become what they were then: “${x.label || "no name"}”. What you have now stays in the list, so you can return to it.`, "Go back"))) return;
		v.version = 0;
		v.code = null;
		if (await act(cs, "restore", { id: x.id })) {
			load(address(v), true);
			toast(`Back to version ${x.id}`);
		}
	}
	function exportMenu(at, cs, v) {
		const i = v.info;
		const item = i.items.find((x) => x.path === i.target.file);
		const formats = !item?.source || i.target.app ? [] : item.kind === "slides" ? [["pptx", "PowerPoint", "Text, tables and charts stay editable"], ["pdf", "PDF"], ["png", "Images", "One PNG a slide"]] : item.kind === "latex" ? [["pdf", "PDF"], ["zip", "Sources", "A ZIP with everything the document needs, for Overleaf or a journal"]] : item.kind === "document" ? [["docx", "Word", "Text, tables and headings stay editable"], ["pdf", "PDF"]] : item.kind === "sheet" ? [["xlsx", "Excel", "Formulas and charts stay live"], ["pdf", "PDF"]] : item.kind === "poster" ? [["pdf", "PDF", "At its real size, for printing"], ["png", "Image, 150 dpi", "A PNG for screens and mail", 150], ["png", "Image, 300 dpi", "A large PNG", 300]] : ["figure", "illustration"].includes(item.kind) ? [...(item.kind === "illustration" ? [["svg", "SVG", "For Illustrator and Inkscape; every part stays editable"]] : []), ["pdf", "PDF", "Text and lines stay sharp at any size"], ["png", "Image, 300 dpi", "PNG", 300], ["png", "Image, 600 dpi", "PNG, for line art in journals", 600]] : [["pdf", "PDF"], ["png", "Image", "The whole page as a PNG"]];
		popover(
			at,
			() => [
				formats.length ? h("div", { class: "ph" }, v.version ? "Export the newest version as" : "Export as") : null,
				...formats.map(([to, name, sub, dpi]) => pi(name, () => run(cs, item.path, to, name, dpi), { icon: "download", sub })),
				formats.length ? h("hr") : null,
				pi(i.target.file ? "Show file in its folder" : "Show folder", () => act(cs, "reveal", i.target.file ? { path: i.target.file } : {}), { icon: "folder", sub: i.root }),
			],
			"right",
		);
	}
	// ---------- styles ----------
	async function styleMenu(at, cs, v) {
		const list = await savedStyles();
		const file = v.info.target.file;
		const can = !v.info.target.app && /\.(html?|sheet\.json|tex)$/i.test(file || "");
		popover(
			at,
			() => [
				pi("Save this style…", () => nameStyle(cs, file), { icon: "plus", sub: can ? `The look of ${basename(file)}, for later projects` : "Open a page, slides or another design first", disabled: !can }),
				list.length ? h("hr") : null,
				list.length ? h("div", { class: "ph" }, "Use a saved style") : null,
				...list.map((s) => pi(s.name, () => ask(cs, `Use my saved style “${s.name}” for ${file || "this"}.`), { sub: `From ${(KIND_NAMES[s.kind] || "page").toLowerCase()}` })),
				list.length ? h("hr") : null,
				list.length ? pi("Manage styles…", manageStyles, { icon: "gear" }) : null,
			],
			"right",
		);
	}
	function nameStyle(cs, path) {
		const input = h("input", { type: "text", maxlength: "60", placeholder: "Lab talks", "aria-label": "Name of the style" });
		const save = async () => {
			if (!input.value.trim()) return input.focus();
			const list = await savedStyles();
			const same = list.find((s) => s.name.toLowerCase() === input.value.trim().toLowerCase());
			closeModal();
			if (same && !(await confirmDialog("Replace this style?", `There is already a style called “${same.name}”.`, "Replace"))) return;
			const r = await act(cs, "save-style", { path, name: input.value });
			if (r) toast(`Style “${r.name}” saved`);
		};
		input.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), save()));
		openModal(h("h2", {}, "Save this style"), h("p", { class: "muted" }, "Keeps colours, fonts, spacing, layouts and the pictures used, so you can start the next project with them. Your text is kept only as an example for the agent."), h("div", { class: "row-f" }, input), h("div", { class: "modal-foot" }, h("button", { class: "btn", onclick: closeModal }, "Cancel"), h("button", { class: "btn primary", onclick: save }, "Save")));
		input.focus();
	}
	const savedStyles = () => api("GET", "/api/styles").then((r) => r.styles, () => []);
	async function manageStyles(done) {
		const list = await savedStyles();
		openModal(
			h("h2", {}, "Saved styles"),
			list.length ? h("div", { class: "cv-styles" }, ...list.map((s) => h("div", { class: "cv-style" }, h("span", {}, h("b", {}, s.name), h("small", {}, `From ${(KIND_NAMES[s.kind] || "page").toLowerCase()} · ${ago(new Date(s.at).toISOString())}`)), h("button", { class: "btn", onclick: async () => (await confirmDialog("Delete this style?", `“${s.name}” is removed. What you made with it stays as it is.`, "Delete", true)) && (await api("DELETE", `/api/styles/${encodeURIComponent(s.id)}`).catch((e) => toast(e.message, "error")), manageStyles(done)) }, "Delete")))) : h("p", { class: "muted" }, "None yet. Save one in the canvas, under Styles."),
			h("div", { class: "modal-foot" }, h("button", { class: "btn primary", onclick: () => (closeModal(), typeof done === "function" && done()) }, "Done")),
		);
	}
	async function run(cs, path, to, name, dpi) {
		toast(`Exporting to ${name}…`);
		const r = await act(cs, "export", { path, to, dpi });
		if (!r) return;
		refresh(cs);
		const t = h("div", { class: "toast info cv-toast" }, h("div", {}, h("b", {}, r.files.length > 1 ? `Saved ${r.files.length} files` : `Saved ${basename(r.files[0])}`), r.notes.length ? h("ul", {}, ...r.notes.slice(0, 5).map((n) => h("li", {}, n))) : null), h("button", { class: "btn", onclick: () => (act(cs, "reveal", { path: r.files[0] }), t.remove()) }, "Show"));
		$("#toasts").append(t);
		setTimeout(() => t.remove(), r.notes.length ? 15000 : 8000);
	}
	function ask(cs, text) {
		if (!cs) return;
		const input = $("#input");
		input.value = input.value.trim() ? `${input.value.trim()}\n\n${text}` : text;
		input.dispatchEvent(new Event("input"));
		input.focus();
	}

	// ---------- pointing and commenting ----------
	const post = (m) => frame.contentWindow?.postMessage({ giverny: true, ...m }, "*");
	function setPicking(want, quiet) {
		const c = current();
		if (!c) return;
		c.v.picking = want;
		closeComment();
		post({ pick: want });
		if (!quiet) draw();
	}
	function closeComment() {
		pop?.remove();
		pop = null;
	}
	const spot = (p) => [p.page && !p.source && (p.of > 1 || !p.item) ? `${p.unit} ${p.page}` : "", p.range ? `cells ${p.range}` : p.item?.cell ? (/^(row|column) /.test(p.item.name) ? p.item.name : `cell ${p.item.name}`) : p.area ? "marked area" : p.source ? `${p.source.file}, line ${p.source.line}` : p.item?.part && !p.item.text ? p.item.part : p.item?.text ? `“${p.item.text.slice(0, 40)}${p.item.text.length > 40 ? "…" : ""}”` : p.item?.chart ? "the chart" : p.item ? `<${p.item.tag}>` : ""].filter(Boolean).join(", ");
	function comment(p) {
		closeComment();
		const { cs, v } = current();
		const file = v.info.target.app ? "" : v.info.target.file;
		const box = h("textarea", { rows: "2", placeholder: "What should change here?", "aria-label": "Comment" });
		const add = () => {
			const text = box.value.trim();
			if (!text) return box.focus(), false;
			const { rect, edit, type, giverny, pt, ...where } = p;
			(cs.comments ||= []).push({ ...where, text, file, spot: spot(p) });
			closeComment();
			post({ again: true });
			renderComposer();
			return true;
		};
		const send = () => add() && (setPicking(false), sendPrompt());
		// LaTeX: look up which piece of the source stands here.
		if (isLatex(v) && p.pt && p.source === undefined) {
			p.source = null;
			call(cs, "locate", { path: v.info.target.file, page: p.page, x: p.pt.x, y: p.pt.y }).then(
				(r) => {
					if (!r.source || !pop?.contains(box)) return;
					p.source = r.source;
					pop.querySelector(".cv-where").textContent = spot(p);
					pop.classList.add("tex");
					pop.querySelector(".cv-row").prepend(h("button", { class: "link", onclick: editSource }, "Edit text"), h("button", { class: "link", title: "Open the source at this line", onclick: () => (setPicking(false), goTo(cs, v, p.source.file, p.source.line)) }, "Go to source"));
				},
				() => {},
			);
		}
		const editSource = () => {
			const { file: path, from, text } = p.source;
			const field = h("textarea", { class: "cv-source", rows: String(Math.min(12, Math.max(3, text.split("\n").reduce((n, l) => n + 1 + Math.floor(l.length / 50), 0)))), "aria-label": "Source text" });
			field.value = text;
			const save = async () => {
				if (field.value === text) return closeComment(), post({ again: true });
				if (v.dirty && v.code?.path === path) return toast("You have unsaved changes in this file. Save them first.", "error");
				try {
					await call(cs, "lines", { path, from, was: text, text: field.value });
					closeComment();
					post({ again: true });
				} catch (e) {
					toast(e.message, "error");
				}
			};
			field.addEventListener("keydown", (e) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.preventDefault(), save();
				if (e.key === "Escape") e.stopPropagation(), closeComment(), post({ again: true });
			});
			pop.classList.add("wide");
			pop.replaceChildren(h("div", { class: "cv-where" }, spot(p)), field, h("div", { class: "cv-row" }, h("span", { class: "spacer" }), h("button", { class: "btn", onclick: () => (delete p.source, comment(p)) }, "Back"), h("button", { class: "btn primary", onclick: save }, "Save")));
			field.focus();
		};
		// Plain text can be changed right here, without the agent.
		const words = p.edit !== undefined && file && /\.(html?|md)$/i.test(file) ? p.edit.replace(/\s+/g, " ").trim() : "";
		const cell = file && p.item?.cell && !/^(row|column) /.test(p.item.name) ? p.item : null;
		const editText = () => {
			if (cell) return editCell();
			const field = h("textarea", { rows: String(Math.min(6, 1 + Math.floor(words.length / 38))), "aria-label": "Text" });
			field.value = words;
			const save = async () => {
				const to = field.value.trim();
				if (!to || to === words) return closeComment(), post({ again: true });
				try {
					await call(cs, "text", { path: file, from: words, to });
					closeComment();
					if (!/\.html?$/i.test(file) || v.info.app.status === "running") load(address(v), true);
				} catch {
					// Not found exactly once in the source: the agent can still do it.
					const { rect, edit, type, giverny, ...where } = p;
					(cs.comments ||= []).push({ ...where, text: `Change this text to: ${to}`, file, spot: spot(p) });
					closeComment();
					post({ again: true });
					renderComposer();
					toast("This text can't be changed directly here. It is added to your message for the agent.");
				}
			};
			field.addEventListener("keydown", (e) => {
				if (e.key === "Enter" && !e.shiftKey) e.preventDefault(), save();
				if (e.key === "Escape") e.stopPropagation(), closeComment(), post({ again: true });
			});
			pop.replaceChildren(h("div", { class: "cv-where" }, "Edit the text"), field, h("div", { class: "cv-row" }, h("span", { class: "spacer" }), h("button", { class: "btn", onclick: () => comment(p) }, "Back"), h("button", { class: "btn primary", onclick: save }, "Save")));
			field.focus();
			field.select();
		};
		const recolor = (item) => {
			const now = (/\d+/.test(item.color) ? item.color.match(/[\d.]+/g) : [0, 0, 0]).slice(0, 3).map((x) => Math.round(+x).toString(16).padStart(2, "0")).join("");
			const pick = h("input", { type: "color", value: `#${now}`, "aria-label": "Color" });
			pick.addEventListener("change", async () => {
				try {
					await call(cs, "color", { path: file, id: item.id, prop: item.prop, color: pick.value });
					closeComment();
					if (v.info.app.status === "running") load(address(v), true);
				} catch (e) {
					toast(e.message, "error");
				}
			});
			return h("label", { class: "link cv-color", title: "Change its color" }, pick, "Color");
		};
		const editCell = () => {
			const field = h("input", { type: "text", value: cell.raw, "aria-label": `Content of ${cell.name}`, spellcheck: "false" });
			const save = async () => {
				if (field.value === cell.raw) return closeComment(), post({ again: true });
				try {
					await call(cs, "cell", { path: file, sheet: cell.sheet, cell: cell.name, value: field.value });
					closeComment();
					if (v.info.app.status === "running") load(address(v), true);
				} catch (e) {
					toast(e.message, "error");
				}
			};
			field.addEventListener("keydown", (e) => {
				if (e.key === "Enter") e.preventDefault(), save();
				if (e.key === "Escape") e.stopPropagation(), closeComment(), post({ again: true });
			});
			pop.replaceChildren(h("div", { class: "cv-where" }, `Cell ${cell.name}: a value, or a formula such as =SUM(B2:B5)`), field, h("div", { class: "cv-row" }, h("span", { class: "spacer" }), h("button", { class: "btn", onclick: () => comment(p) }, "Back"), h("button", { class: "btn primary", onclick: save }, "Save")));
			field.focus();
			field.select();
		};
		box.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.shiftKey) e.preventDefault(), send();
			if (e.key === "Escape") e.stopPropagation(), closeComment(), post({ again: true });
		});
		pop = h("div", { class: "cv-pop", role: "dialog", "aria-label": "Comment" }, h("div", { class: "cv-where" }, spot(p) || "This place"), box, h("div", { class: "cv-row" }, words || cell ? h("button", { class: "link", onclick: editText }, cell ? "Edit cell" : "Edit text") : null, file && p.item?.id && p.item.prop ? recolor(p.item) : null, h("span", { class: "spacer" }), h("button", { class: "btn", title: "Collect several comments and send them together", onclick: add }, "Add more"), h("button", { class: "btn primary", onclick: send }, "Send")));
		root.append(pop);
		const f = frame.getBoundingClientRect();
		const r = root.getBoundingClientRect();
		const w = pop.offsetWidth;
		const ph = pop.offsetHeight;
		const below = f.top - r.top + p.rect.y + p.rect.height + 8;
		pop.style.left = `${Math.max(8, Math.min(r.width - w - 8, f.left - r.left + Math.max(0, p.rect.x)))}px`;
		pop.style.top = `${Math.max(56, below + ph + 8 < r.height ? below : f.top - r.top + p.rect.y - ph - 8 > 56 ? f.top - r.top + p.rect.y - ph - 8 : r.height - ph - 12)}px`;
		box.focus();
	}
	addEventListener("message", (e) => {
		const c = current();
		if (!c || e.source !== frame.contentWindow || !e.data?.giverny) return;
		const m = e.data;
		if (m.type === "ready") {
			c.v.errors = [];
			closeComment();
			if (c.v.picking) post({ pick: true });
			draw();
		} else if (m.type === "error") {
			if (c.v.errors.length < 20 && !c.v.errors.includes(m.message)) c.v.errors.push(String(m.message).slice(0, 500)), draw();
		} else if (m.type === "escape") setPicking(false);
		else if (m.type === "picked" && c.v.picking && m.rect) comment(m);
	});
	document.addEventListener("keydown", (e) => {
		if (e.key !== "Escape" || !current()?.v.picking || !$("#popover").classList.contains("hidden")) return;
		e.stopPropagation();
		setPicking(false);
	}, true);
	// A click into the preview is not seen by this page: it only loses the focus.
	addEventListener("blur", () => setTimeout(() => document.activeElement === frame && closePopover(), 0));
	/** Comments waiting to be sent, as chips above the message box. */
	function chips(cs) {
		return (cs?.comments || []).map((c, n) => h("div", { class: "att cv-chip", title: `${c.spot}: ${c.text}` }, icon("comment"), h("span", { class: "nm" }, c.spot ? h("b", {}, `${c.spot}: `) : null, c.text), h("button", { "aria-label": "Remove comment", onclick: () => (cs.comments.splice(n, 1), renderComposer()) }, "✕")));
	}
	/** Takes the waiting comments: their text for the message, and the details for the agent. */
	function takeComments(cs) {
		const list = cs?.comments?.splice(0) || [];
		return { list, text: list.length === 1 ? `${list[0].spot ? `${cap(list[0].spot)}: ` : ""}${list[0].text}` : list.map((c, n) => `${n + 1}. ${c.spot ? `${cap(c.spot)}: ` : ""}${c.text}`).join("\n") };
	}
	const cap = (t) => t.slice(0, 1).toUpperCase() + t.slice(1);

	// ---------- code ----------
	async function leaveCode(v) {
		if (!v.dirty) return true;
		if (!(await confirmDialog("Leave without saving?", `Your changes in ${v.code?.path} are not saved.`, "Leave", true))) return false;
		v.dirty = false;
		v.code = null;
		return true;
	}
	async function openFile(cs, v, path) {
		if (!(await leaveCode(v))) return;
		const r = await act(cs, "file", { path });
		if (!r) return;
		v.code = r;
		v.stale = false;
		drawCode(cs, v, true);
	}
	const area = h("textarea", { class: "cv-edit", spellcheck: "false", wrap: "off", "aria-label": "File content" });
	const saveBtn = h("button", { class: "btn primary" }, "Save");
	const head = h("span", { class: "cv-path" });
	const files = h("div", { class: "cv-files" });
	code.append(files, h("div", { class: "cv-pane" }, h("div", { class: "cv-pane-head" }, head, saveBtn), area));
	const texRank = (v, f) => (f === v.info.target.file ? 0 : /layout|preamble|titlepage/i.test(f) ? 3 : /\.tex$/i.test(f) ? 1 + (v.info.latex.parts.indexOf(f) + 1 || 900) / 1000 : /\.bib$/i.test(f) ? 2 : 4);
	let listed = "";
	async function drawCode(cs, v, fresh) {
		const i = v.info;
		if (!i) return;
		if (listed !== `${cs.id}|${i.versions[0]?.id}` || !files.childElementCount) {
			listed = `${cs.id}|${i.versions[0]?.id}`;
			const r = await api("GET", `/api/files?cwd=${encodeURIComponent(i.root)}&q=&all=1`).catch(() => ({ files: [] }));
			v.files = r.files.filter((f) => !/\.(png|jpe?g|gif|webp|avif|ico|icns|pdf|docx?|pptx?|xlsx?|od[tsp]|zip|gz|woff2?|ttf|otf|mp[34]|mov|webm|wav|sqlite|db)$/i.test(f)); // text only
		}
		if (current()?.v !== v) return;
		if (isLatex(v) && v.files) v.files = [...v.files].sort((a, b) => texRank(v, a) - texRank(v, b));
		area.wrap = isLatex(v) || /\.(md|txt)$/i.test(v.code?.path || "") ? "soft" : "off";
		const list = cs.info.space === "work" ? i.items.filter((x) => x.source || x.path.endsWith(".svg")).map((x) => x.path) : v.files || [];
		files.replaceChildren(...list.map((f) => h("button", { class: f === v.code?.path ? "on" : "", title: f, onclick: () => openFile(cs, v, f) }, f)), !list.length ? h("div", { class: "cv-pad muted" }, "No files yet") : null);
		if (!v.code) {
			const first = list.includes(i.target.file) ? i.target.file : list.find((f) => /\.(html?|jsx?|tsx?|vue|svelte|md)$/i.test(f)) || list[0];
			area.value = "";
			area.disabled = saveBtn.disabled = true;
			head.textContent = "";
			if (first && !v.opening) {
				v.opening = true;
				await openFile(cs, v, first);
				v.opening = false;
			}
			return;
		}
		if (fresh || area.dataset.for !== `${cs.id}|${v.code.path}`) {
			area.value = v.code.draft ?? v.code.content;
			area.dataset.for = `${cs.id}|${v.code.path}`;
			area.scrollTop = 0;
		}
		area.disabled = false;
		head.textContent = `${v.code.path}${v.dirty ? " · not saved" : ""}${v.stale ? " · changed on disk" : ""}`;
		saveBtn.disabled = !v.dirty;
	}
	area.addEventListener("input", () => {
		const c = current();
		if (!c?.v.code) return;
		c.v.code.draft = area.value;
		c.v.dirty = area.value !== c.v.code.content;
		drawCode(c.cs, c.v);
	});
	area.addEventListener("keydown", (e) => {
		if (e.key === "Tab" && !e.shiftKey) {
			e.preventDefault();
			document.execCommand("insertText", false, "\t");
		}
		if ((e.metaKey || e.ctrlKey) && e.key === "s") e.preventDefault(), save();
	});
	saveBtn.addEventListener("click", () => save());
	async function save() {
		const c = current();
		if (!c?.v.dirty) return;
		const { cs, v } = c;
		const content = area.value;
		let r = null;
		try {
			r = await call(cs, "save", { path: v.code.path, content, mtime: v.code.mtime });
		} catch (e) {
			if (!/has changed/.test(e.message)) return toast(e.message, "error");
			if (!(await confirmDialog("The file has changed", `${v.code.path} was changed while you edited it, probably by the agent. Save your text over it? The other text stays in the versions.`, "Save mine", true))) return;
			r = await act(cs, "save", { path: v.code.path, content });
			if (!r) return;
		}
		Object.assign(v.code, { content, draft: undefined, mtime: r.mtime });
		v.dirty = v.stale = false;
		if (isLatex(v)) (v.info.latex.status = "running"), draw(), v.goto = { file: v.code.path, line: area.value.slice(0, area.selectionStart).split("\n").length };
		else toast("Saved");
		refresh(cs);
	}

	// ---------- opening, closing, events ----------
	async function open(cs, path) {
		const r = await act(cs, "open", { path, source: true });
		if (!r) return;
		cs.info.canvas = true;
		const v = viewOf(cs);
		v.info = r;
		v.version = 0;
		v.mode = "preview";
		renderAll();
	}
	async function close(cs) {
		if (!(await leaveCode(viewOf(cs)))) return;
		if (!(await act(cs, "close"))) return;
		cs.info.canvas = false;
		renderAll();
	}
	const samePath = (a, b) => a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();
	function onEvent(m) {
		for (const [id, v] of views) {
			if (m.sessionId ? m.sessionId !== id : !v.info || !samePath(v.info.root, m.root)) continue;
			const c = current();
			const mine = c?.v === v;
			if (m.what === "log") {
				if (v.info) v.info.app.log = m.log;
				const pre = mine && over.querySelector(".cv-log");
				if (pre) (pre.textContent = m.log.slice(-3000)), (pre.scrollTop = pre.scrollHeight);
				else if (mine && v.info?.app.status === "starting") draw();
				continue;
			}
			if (!mine) {
				v.info = null; // read again when it comes on show
				continue;
			}
			if (m.what === "files") {
				v.changed = true;
				if (v.code && v.dirty) v.stale = true;
				else if (v.code && v.mode === "code") call(c.cs, "file", { path: v.code.path }).then((r) => v.code?.path === r.path && !v.dirty && r.content !== v.code.content && ((v.code = r), drawCode(c.cs, v, true)), () => ((v.code = null), draw()));
				// While an app runs, pages shown as files do not reload by themselves.
				if (v.info.app.status === "running" && !v.info.target.app && !v.version) load(address(v), true);
			}
			refresh(c.cs, m.what === "files" ? 250 : 0);
		}
	}
	/** A round ended: apps that do not reload by themselves get their changes on show. */
	function turnEnded(cs) {
		const v = views.get(cs.id);
		if (!v) return;
		if (v.changed && current()?.v === v && v.info?.target.app && v.info.app.status === "running" && !v.version) load(address(v), true);
		v.changed = false;
		if (current()?.v === v) refresh(cs);
	}
	grip.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		grip.setPointerCapture(e.pointerId);
		app.classList.add("cv-dragging");
		const move = (x) => app.style.setProperty("--chat-w", `${Math.round(Math.min(innerWidth * 0.5, Math.max(320, innerWidth - x.clientX)))}px`);
		const up = () => {
			grip.removeEventListener("pointermove", move);
			app.classList.remove("cv-dragging");
			localStorage.setItem("acp-canvas-chat", app.style.getPropertyValue("--chat-w"));
		};
		grip.addEventListener("pointermove", move);
		grip.addEventListener("pointerup", up, { once: true });
	});
	const saved = localStorage.getItem("acp-canvas-chat");
	if (/^\d+px$/.test(saved || "")) app.style.setProperty("--chat-w", saved);

	return { render, open, close, onEvent, turnEnded, chips, takeComments, manageStyles, active: () => on, forget: (id) => views.delete(id), userUnfolded: () => (folded = false) };
}
