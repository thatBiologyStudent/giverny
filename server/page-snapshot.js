// What the agent reads instead of a screenshot: the page's text and controls as lines, each control with
// a short id (e1, e2…) it can click or type into. These functions run inside the page (they are sent as
// source with Function.prototype.toString), so they use nothing from this module.

// Lists headings, text, images with alt text and every visible control. Ids stay the same for the same
// element between snapshots, so the agent can keep using them while the page stays.
export function pageSnapshot(opts) {
	const MAX = opts.max || 30000;
	const R = (window.__cref ||= { n: 0, ids: new WeakMap(), map: new Map(), info: new Map(), last: [] });
	R.last = [];
	const out = [];
	let len = 0;
	let cut = false;
	const push = (line) => {
		if (cut) return;
		if (len + line.length > MAX) {
			cut = true;
			return;
		}
		out.push(line);
		len += line.length + 1;
	};
	const clean = (s, n = 80) => {
		s = String(s || "").replace(/\s+/g, " ").trim();
		return s.length > n ? `${s.slice(0, n)}…` : s;
	};
	let buf = "";
	const flush = () => {
		const t = clean(buf, 400);
		buf = "";
		if (t) push(t);
	};
	const ROLES = new Set(["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "combobox", "textbox", "searchbox", "slider", "spinbutton", "treeitem"]);
	function roleOf(el, st) {
		const r = el.getAttribute("role");
		if (r && ROLES.has(r)) return r;
		const tag = el.tagName;
		if (tag === "A") return el.hasAttribute("href") ? "link" : el.hasAttribute("onclick") ? "clickable" : null;
		if (tag === "INPUT") {
			const t = (el.type || "text").toLowerCase();
			if (t === "hidden") return null;
			if (["button", "submit", "reset", "image"].includes(t)) return "button";
			if (t === "checkbox" || t === "radio") return t;
			if (t === "range") return "slider";
			if (t === "file") return "file input";
			return "textbox";
		}
		if (tag === "BUTTON" || tag === "SUMMARY") return "button";
		if (tag === "SELECT") return "select";
		if (tag === "TEXTAREA") return "textbox";
		if (el.isContentEditable && el.getAttribute("contenteditable") !== null) return "textbox";
		if (el.hasAttribute("onclick") || el.getAttribute("tabindex") === "0") return "clickable";
		// Divs styled as buttons: a pointer cursor that starts here, not inherited from a parent
		if (st.cursor === "pointer" && tag !== "LABEL" && el.parentElement && getComputedStyle(el.parentElement).cursor !== "pointer") return "clickable";
		return null;
	}
	function nameOf(el, role) {
		const by = el.getAttribute("aria-labelledby");
		if (by) {
			const t = by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ");
			if (t.trim()) return clean(t);
		}
		const al = el.getAttribute("aria-label");
		if (al) return clean(al);
		if (el.labels?.length) return clean([...el.labels].map((l) => l.innerText).join(" "));
		if (el.tagName === "INPUT" && ["button", "submit", "reset"].includes(el.type)) return clean(el.value || el.type);
		if (el.tagName === "INPUT" && el.type === "image") return clean(el.alt || "image button");
		if (role !== "textbox" && role !== "select") {
			const t = clean(el.innerText);
			if (t) return t;
		}
		const img = el.querySelector?.("img[alt], [aria-label], [title]");
		return clean(el.title || el.getAttribute("placeholder") || img?.alt || img?.getAttribute("aria-label") || img?.title || "");
	}
	function refOf(el) {
		let id = R.ids.get(el);
		if (!id) {
			id = `e${++R.n}`;
			R.ids.set(el, id);
		}
		R.map.set(id, new WeakRef(el));
		return id;
	}
	function line(el, role) {
		const id = refOf(el);
		const name = nameOf(el, role);
		R.info.set(id, { role, name });
		R.last.push(id);
		const bits = [];
		const attr = (a) => el.getAttribute(a);
		if (role === "textbox" || role === "searchbox" || role === "combobox") {
			const v = el.isContentEditable ? el.innerText : el.value;
			if (v) bits.push(`value "${clean(v, 60)}"`);
			else if (attr("placeholder") && attr("placeholder") !== name) bits.push(`placeholder "${clean(attr("placeholder"), 40)}"`);
			if (el.tagName === "INPUT" && !["text", "search"].includes(el.type)) bits.push(el.type);
		}
		if (role === "select") {
			const o = el.selectedOptions?.[0];
			if (o) bits.push(`selected "${clean(o.text, 40)}"`);
			const all = [...el.options];
			bits.push(`options: ${all.slice(0, 12).map((o) => clean(o.text, 30)).join(" | ")}${all.length > 12 ? ` | … ${all.length} in all` : ""}`);
		}
		if (["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"].includes(role)) {
			const on = typeof el.checked === "boolean" && el.tagName === "INPUT" ? el.checked : attr("aria-checked") === "true";
			bits.push(on ? "checked" : "not checked");
		}
		if (role === "slider") bits.push(`value ${el.value ?? attr("aria-valuenow")}`);
		if (attr("aria-expanded")) bits.push(attr("aria-expanded") === "true" ? "expanded" : "collapsed");
		if (attr("aria-selected") === "true" || (attr("aria-current") && attr("aria-current") !== "false") || attr("aria-pressed") === "true") bits.push("selected");
		if (el.disabled || attr("aria-disabled") === "true") bits.push("disabled");
		if (role === "link") {
			const href = attr("href");
			if (href && !/^(javascript:|#$)/.test(href)) bits.push(`→ ${clean(href, 60)}`);
		}
		if (document.activeElement === el) bits.push("focused");
		return `${role}${name ? ` "${name.replace(/"/g, "'")}"` : ""}${bits.length ? ` (${bits.join(", ")})` : ""} [${id}]`;
	}
	// quiet: inside a <label> whose control is listed with that label as its name
	function walk(node, quiet = false) {
		if (cut) return;
		if (node.nodeType === 3) {
			if (!quiet) buf += node.data;
			return;
		}
		if (node.nodeType !== 1) return;
		const el = node;
		const tag = el.tagName;
		if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "svg", "SVG"].includes(tag)) return;
		if (el.getAttribute("aria-hidden") === "true") return;
		const st = getComputedStyle(el);
		if (st.display === "none" || st.visibility === "hidden") return;
		const block = st.display !== "contents" && !st.display.startsWith("inline");
		const role = roleOf(el, st);
		if (role) {
			const r = el.getBoundingClientRect();
			const visible = r.width > 1 && r.height > 1;
			if (visible) {
				flush();
				push(line(el, role));
			}
			// A clickable card can hold real buttons and links: list those too. Anything else is done.
			if (role !== "clickable" || !el.querySelector("a[href], button, input, select, textarea, [role]")) return;
		}
		const h = /^H([1-6])$/.exec(tag);
		if (h || el.getAttribute("role") === "heading") {
			flush();
			const t = clean(el.innerText, 200);
			if (t) push(`heading${h ? ` ${h[1]}` : ""} "${t}"`);
			return;
		}
		if (tag === "IMG") {
			const a = clean(el.alt);
			if (a) {
				flush();
				push(`img "${a}"`);
			}
			return;
		}
		if (tag === "IFRAME") {
			flush();
			push(`iframe ${clean(el.getAttribute("src") || "", 60)} (its contents are not listed; use a screenshot)`);
			return;
		}
		if (tag === "CANVAS") {
			flush();
			push(`canvas ${Math.round(el.getBoundingClientRect().width)}×${Math.round(el.getBoundingClientRect().height)} (a drawing; use a screenshot)`);
			return;
		}
		if (block || tag === "BR" || tag === "LI" || tag === "TD" || tag === "TH") flush();
		const kids = tag === "SLOT" ? el.assignedNodes({ flatten: true }) : el.shadowRoot ? el.shadowRoot.childNodes : el.childNodes;
		const q = quiet || (tag === "LABEL" && !!el.control && el.control.getBoundingClientRect().width > 1);
		for (const c of kids) walk(c, q);
		if (block || tag === "LI" || tag === "TD" || tag === "TH") flush();
		else if (tag === "SPAN" || tag === "A") buf += " ";
	}
	// An open modal dialog covers the rest of the page: list it first.
	const modal = [...document.querySelectorAll("dialog[open], [role=dialog][aria-modal=true], [role=alertdialog]")].find((d) => d.getBoundingClientRect().height > 1);
	if (modal) {
		push("--- open dialog ---");
		walk(modal);
		flush();
		push("--- rest of the page ---");
	}
	if (document.body) walk(document.body);
	flush();
	const sy = Math.round(window.scrollY);
	const total = Math.round(document.documentElement.scrollHeight);
	return { text: out.join("\n"), cut, title: document.title, url: location.href, scroll: `${sy} of ${total}px, window ${window.innerHeight}px high` };
}

// Finds a control by id from the last snapshot, or by its visible text, scrolls it into view and returns its
// middle, with a note when something else (a cookie banner, an overlay) would get the click instead.
export function pageFind(snapshot, opts) {
	let R = window.__cref;
	let el = null;
	let id = opts.ref;
	if (id) {
		id = String(id).replace(/^\[|\]$/g, "");
		el = R?.map.get(id)?.deref();
		if (!el || !el.isConnected) return { error: `${id} is not on the page any more. Take a new browser_snapshot.` };
	} else {
		snapshot({ max: 1e7 });
		R = window.__cref;
		const want = String(opts.text || "").replace(/\s+/g, " ").trim().toLowerCase();
		if (!want) return { error: "Give a ref from browser_snapshot, or the text of the element." };
		const ids = R.last.filter((i) => !opts.role || R.info.get(i)?.role === opts.role);
		const named = (i) => (R.info.get(i)?.name || "").toLowerCase();
		let hits = ids.filter((i) => named(i) === want);
		if (!hits.length) hits = ids.filter((i) => named(i).includes(want));
		if (!hits.length) return { error: `Nothing clickable called "${opts.text}"${opts.role ? ` (${opts.role})` : ""}. Take a browser_snapshot to see what is there.` };
		id = hits[0];
		el = R.map.get(id).deref();
		if (hits.length > 1) opts.more = hits.slice(1, 6).map((i) => `${R.info.get(i).role} "${R.info.get(i).name}" [${i}]`);
	}
	el.scrollIntoView({ block: "center", inline: "center" });
	const b = el.getBoundingClientRect();
	const x = b.left + Math.min(b.width / 2, 200);
	const y = b.top + b.height / 2;
	const info = R.info.get(id) || { role: el.tagName.toLowerCase(), name: "" };
	const at = document.elementFromPoint(x, y);
	let covered = "";
	if (at && at !== el && !el.contains(at) && !at.contains(el)) {
		const t = (at.innerText || at.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 60);
		covered = `${at.tagName.toLowerCase()}${t ? ` "${t}"` : ""}`;
	}
	return { x, y, id, desc: `${info.role}${info.name ? ` "${info.name}"` : ""} [${id}]`, covered, more: opts.more || null, tag: el.tagName, editable: el.isContentEditable };
}

// Picks an option of a <select> by its text or value.
export function pageSelect(opts) {
	const el = window.__cref?.map.get(String(opts.ref).replace(/^\[|\]$/g, ""))?.deref();
	if (!el || !el.isConnected) return { error: `${opts.ref} is not on the page any more. Take a new browser_snapshot.` };
	if (el.tagName !== "SELECT") return { error: `${opts.ref} is not a drop-down list (<select>). Click it, then click the option.` };
	const want = String(opts.option).trim().toLowerCase();
	const all = [...el.options];
	const o = all.find((o) => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want) || all.find((o) => o.text.toLowerCase().includes(want));
	if (!o) return { error: `No option "${opts.option}". Options: ${all.map((o) => o.text.trim()).slice(0, 30).join(" | ")}` };
	el.value = o.value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
	return { chosen: o.text.trim() };
}
