// The Terminal tab of the side panel: real shells (server/terminal.js), drawn with xterm.js.
// Each project folder has its own terminals; they keep running while you look at something else.
const MAC = /Mac/.test(navigator.platform);
const COLORS = {
	dark: { black: "#2a3a39", red: "#ef7f6d", green: "#a5cf5a", yellow: "#e5c15d", blue: "#74b3f0", magenta: "#cf9bea", cyan: "#5fd0c5", white: "#c9d8d3", brightBlack: "#77908a", brightRed: "#ff9b8b", brightGreen: "#bfe57c", brightYellow: "#f5d885", brightBlue: "#9acbff", brightMagenta: "#e2b9f7", brightCyan: "#8be6dc", brightWhite: "#f2f8f6" },
	light: { black: "#14231f", red: "#b3372a", green: "#3f6d0c", yellow: "#7d5a00", blue: "#1c5fa8", magenta: "#8438a6", cyan: "#0b6c70", white: "#5b706a", brightBlack: "#566e68", brightRed: "#c4402f", brightGreen: "#4a7a14", brightYellow: "#8a6400", brightBlue: "#2468b5", brightMagenta: "#9443b8", brightCyan: "#0f7479", brightWhite: "#33473f" },
};
// Keys that stay with the app: the Mac's Cmd shortcuts and the one that opens this tab.
export const appKey = (e, mac = MAC) => (mac && e.metaKey) || ((e.ctrlKey || e.metaKey) && e.key === "`");
// Windows: Ctrl+C copies when something is selected, Ctrl+V pastes, as in Windows Terminal.
export function clipKey(e, selected, mac = MAC) {
	if (mac || !e.ctrlKey || e.altKey) return null;
	const k = e.key.toLowerCase();
	if (k === "c" && (e.shiftKey || selected)) return "copy";
	return k === "v" ? "paste" : null;
}

export function setupTerminal({ api, h, icon, toast, samePath, folder, addToChat, ask }) {
	const bar = document.querySelector("#termBar");
	const box = document.querySelector("#termViews");
	const open = new Map(); // id → { id, cwd, name, el, term, fit, at, early, over }
	const shown = new Map(); // folder → id
	const left = new Set(); // folders whose last terminal was closed: no new one opens by itself
	let libs = null;
	let known = null; // the terminals that already ran when this window opened
	let making = false;

	const post = (t, what, body) => api("POST", `/api/terms/${t.id}/${what}`, body);
	const load = () =>
		(libs ||= Promise.all([import("./vendor/xterm/xterm.mjs"), import("./vendor/xterm/addon-fit.mjs")]).then(
			([x, f]) => {
				document.head.append(h("link", { rel: "stylesheet", href: "/vendor/xterm/xterm.css" }));
				return { Terminal: x.Terminal, FitAddon: f.FitAddon };
			},
			(e) => ((libs = null), Promise.reject(e)),
		));
	const theme = () => {
		const css = getComputedStyle(document.documentElement);
		const v = (n) => css.getPropertyValue(n).trim();
		const light = document.documentElement.classList.contains("light");
		return { ...COLORS[light ? "light" : "dark"], background: v("--code-bg"), foreground: v("--text"), cursor: v("--accent"), cursorAccent: v("--code-bg"), selectionBackground: light ? "#0f7a6c44" : "#6fd58f44" };
	};
	new MutationObserver(() => open.forEach((t) => (t.term.options.theme = theme()))).observe(document.documentElement, { attributeFilter: ["class"] });

	const here = () => [...open.values()].filter((t) => samePath(t.cwd, folder()));
	const current = () => {
		const list = here();
		return list.find((t) => t.id === shown.get(folder())) || list.at(-1) || null;
	};

	// What you type goes out in order, one request at a time.
	function type(t, text) {
		t.typed = (t.typed || "") + text;
		if (t.sending) return;
		t.sending = (async () => {
			while (t.typed && !t.over) {
				const text = t.typed;
				t.typed = "";
				await post(t, "input", { text }).catch((e) => toast(e.message, "error"));
			}
			t.sending = null;
		})();
	}
	function write(t, text, at) {
		t.at = at;
		t.term.write(text, () => {
			if (at - (t.told || 0) < 100_000) return;
			t.told = at;
			post(t, "drawn", { at }).catch(() => {});
		});
	}
	// Draws a terminal and connects it: to a running one (its id), or to a new shell. A new one starts
	// only once the size is known, or its first prompt would be laid out for another width.
	async function attach(cwd, id) {
		const { Terminal, FitAddon } = await load();
		if (open.has(id)) return open.get(id);
		const term = new Terminal({
			theme: theme(),
			fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--mono"),
			fontSize: 12.5,
			lineHeight: 1.15,
			scrollback: 5000,
			cursorBlink: true,
			macOptionIsMeta: false, // Option types characters such as @ and | on many keyboards
			minimumContrastRatio: 4.5,
			linkHandler: { activate: (_e, url) => /^https?:/i.test(url) && window.open(url, "_blank", "noopener") },
		});
		const fit = new FitAddon();
		term.loadAddon(fit);
		const el = h("div", { class: "term-view" });
		box.append(el);
		const n = Math.max(0, ...[...open.values()].filter((o) => samePath(o.cwd, cwd)).map((o) => o.n)) + 1;
		const t = { id, cwd, shell: "", n, name: "", el, term, fit, at: 0, early: [] };
		term.open(el);
		fitNow(t);
		term.attachCustomKeyEventHandler((e) => {
			if (appKey(e)) return false;
			const clip = clipKey(e, term.hasSelection());
			if (clip === "copy" && e.type === "keydown") {
				e.preventDefault();
				navigator.clipboard.writeText(term.getSelection()).then(() => term.clearSelection(), () => {});
			}
			return !clip;
		});
		// The rest is for the shell: Esc must not stop the agent, nor Ctrl+N start a chat.
		el.addEventListener("keydown", (e) => appKey(e) || e.stopPropagation());
		term.onData((d) => type(t, d));
		term.onBinary((d) => type(t, d));
		term.onResize(({ cols, rows }) => t.id && !t.over && post(t, "size", { cols, rows }).catch(() => {}));
		term.onTitleChange((s) => ((t.name = s.slice(0, 80)), drawBar()));
		term.onSelectionChange(drawBar);
		try {
			t.id ||= (await api("POST", "/api/terms", { cwd, cols: term.cols, rows: term.rows })).id;
		} catch (e) {
			term.dispose();
			el.remove();
			throw e;
		}
		open.set(t.id, t);
		await replay(t);
		fitNow(t);
		return t;
	}
	async function replay(t) {
		t.early ||= [];
		try {
			const r = await api("GET", `/api/terms/${t.id}`);
			t.shell = r.shell;
			t.term.reset();
			write(t, r.text, r.at);
			for (const e of t.early) if (e.at > r.at) write(t, e.text, e.at);
		} catch {
			forget(t);
		}
		t.early = null;
	}
	function forget(t) {
		if (!open.delete(t.id)) return;
		t.over = true;
		if (!here().length) left.add(folder());
		t.term.dispose();
		t.el.remove();
		draw();
	}
	async function add() {
		const cwd = folder();
		if (!cwd || making) return;
		making = true;
		left.delete(cwd);
		try {
			const t = await attach(cwd);
			shown.set(cwd, t.id);
		} catch (e) {
			left.add(cwd);
			toast(e.message, "error");
		}
		making = false;
		draw(true);
	}
	async function close(t) {
		if (t.over) return forget(t);
		const { terms } = await api("GET", "/api/terms").catch(() => ({ terms: [] }));
		const busy = terms.find((x) => x.id === t.id)?.busy;
		if (busy && !(await ask(`Close this terminal?`, `${busy} is still running in it and will be stopped.`, "Close terminal"))) return;
		t.closing = true;
		post(t, "close", {}).catch(() => forget(t));
	}
	function choose(t) {
		shown.set(folder(), t.id);
		draw(true);
	}
	const label = (t) => t.name || `${t.shell}${t.n > 1 ? ` ${t.n}` : ""}`;
	function drawBar() {
		const now = current();
		const picked = now?.term.hasSelection() ? now.term.getSelection().trim() : "";
		bar.replaceChildren(
			h(
				"div",
				{ class: "term-tabs", role: "tablist" },
				...here().map((t) =>
					h(
						"div",
						{ class: `term-tab${t === now ? " on" : ""}${t.over ? " over" : ""}` },
						h("button", { class: "term-name", role: "tab", "aria-selected": String(t === now), title: label(t), onclick: () => choose(t) }, label(t)),
						h("button", { class: "term-x", title: "Close this terminal", "aria-label": `Close ${label(t)}`, onclick: () => close(t) }, icon("x")),
					),
				),
			),
			picked ? h("button", { class: "btn term-add", title: "Put the selected output into your message", onmousedown: (e) => e.preventDefault(), onclick: () => (addToChat(picked), now.term.clearSelection()) }, "Add to chat") : null,
			folder() ? h("button", { class: "icon-btn", title: "New terminal", "aria-label": "New terminal", onclick: add }, icon("plus")) : null,
		);
	}
	function fitNow(t) {
		if (t && !t.over && t.el.clientWidth > 40 && t.el.clientHeight > 40) t.fit.fit();
	}
	function draw(focus) {
		const now = current();
		for (const t of open.values()) t.el.classList.toggle("hidden", t !== now);
		box.querySelector(".empty-side")?.remove();
		if (!folder()) box.append(h("div", { class: "empty-side" }, "Choose a project folder first."));
		else if (!now && !making) box.append(h("div", { class: "empty-side" }, h("button", { class: "btn", onclick: add }, "New terminal")));
		drawBar();
		fitNow(now);
		if (focus) now?.term.focus();
	}
	let fitting = 0;
	new ResizeObserver(() => {
		cancelAnimationFrame(fitting);
		fitting = requestAnimationFrame(() => fitNow(current()));
	}).observe(box);

	return {
		// Called whenever the panel is drawn with this tab in front.
		async render(focus) {
			const cwd = folder();
			try {
				known ||= api("GET", "/api/terms").then((r) => r.terms);
				for (const info of await known) if (!open.has(info.id) && !info.seen && samePath(info.cwd, cwd)) (info.seen = true), await attach(info.cwd, info.id);
			} catch (e) {
				known = null;
				return toast(e.message, "error");
			}
			if (!samePath(cwd, folder())) return;
			if (cwd && !here().length && !left.has(cwd)) return add();
			draw(focus);
		},
		event(e) {
			const t = open.get(e.id);
			if (!t) return;
			if (e.type === "data") {
				if (t.early) t.early.push(e);
				else if (e.at > t.at) write(t, e.text, e.at);
				return;
			}
			if (t.closing || (!e.code && !t.early)) return forget(t);
			t.over = true;
			t.term.write(`\r\n\x1b[2m[ended${e.code ? ` with code ${e.code}` : ""}]\x1b[0m`);
			drawBar();
		},
		// The connection to the server was lost for a while: catch up.
		reconnected() {
			for (const t of open.values()) if (!t.early && !t.over) replay(t);
		},
	};
}
