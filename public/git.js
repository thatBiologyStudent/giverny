// The Git view of the Changes panel: what changed since the last commit, staging, commits, branches, push and pull,
// and bringing back the work of a session that has its own copy of the project.
const LETTER = { M: "changed", A: "new", "?": "new", D: "deleted", T: "type changed", U: "conflict" };

/** Lines of a unified diff as elements. */
export function patchLines(h, patch) {
	const out = [];
	let on = false;
	for (const l of patch.replace(/\n$/, "").split("\n")) {
		if (l.startsWith("diff --git ")) {
			on = false;
			const name = / b\/(.*)$/.exec(l.replace(/"/g, ""))?.[1] || l.slice(11);
			out.push(h("div", { class: "file" }, name));
		} else if (l.startsWith("@@")) {
			if (on) out.push(h("div", { class: "sep" }, "  ⋯"));
			on = true;
			const where = l.replace(/^@@.*?@@ ?/, "");
			if (where) out.push(h("div", { class: "sep" }, `  ${where}`));
		} else if (!on) {
			if (/^(new|deleted) file/.test(l)) out.push(h("div", { class: "newfile" }, l.startsWith("new") ? "new file" : "deleted"));
			else if (/^Binary files/.test(l)) out.push(h("div", { class: "newfile" }, "not a text file"));
		} else if (l[0] === "+") out.push(h("div", { class: "add" }, l.slice(1)));
		else if (l[0] === "-") out.push(h("div", { class: "del" }, l.slice(1)));
		else if (l[0] === "\\") out.push(h("div", { class: "newfile" }, "no line break at the end"));
		else out.push(h("div", { class: "ctx" }, l.slice(1)));
	}
	return out;
}

export function setupGit({ api, h, icon, toast, ask, choose, popover, pi, ago, say, copyRemoved }) {
	const drafts = new Map(); // folder → its message box, so a redraw keeps what you typed
	let box = null;
	let cwd = null;
	let info = null;
	let sel = null; // { path, staged } or { hash }
	let busy = "";
	let seq = 0;

	const post = (action, more = {}) => api("POST", "/api/git", { cwd, action, ...more });
	async function act(label, action, more, done) {
		if (busy) return null;
		busy = label;
		draw();
		const at = cwd;
		try {
			const r = await post(action, more);
			if (at === cwd && r.info) info = r.info;
			if (done) toast(typeof done === "function" ? done(r) : done);
			return r;
		} catch (e) {
			toast(e.message, "error");
			return null;
		} finally {
			busy = "";
			if (at === cwd) refresh();
		}
	}
	async function refresh() {
		const my = ++seq;
		const at = cwd;
		if (!at || !box) return;
		try {
			const r = await api("GET", `/api/git?cwd=${encodeURIComponent(at)}`);
			if (my !== seq) return;
			info = r;
		} catch (e) {
			if (my !== seq) return;
			info = { error: e.message };
		}
		draw();
	}
	const message = () => {
		if (!drafts.has(cwd)) {
			const t = h("textarea", { class: "git-msg", rows: "2", placeholder: "What changes, in one line", "aria-label": "Commit message" });
			const fit = () => ((t.style.height = "auto"), (t.style.height = `${Math.min(200, t.scrollHeight + 2)}px`), buttons());
			t.addEventListener("input", fit);
			t.addEventListener("keydown", (e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), commit()));
			t.fit = fit;
			drafts.set(cwd, t);
		}
		return drafts.get(cwd);
	};
	const staged = () => (info?.files || []).filter((f) => f.staged);
	const work = () => (info?.files || []).filter((f) => f.work);
	function buttons() {
		const b = box?.querySelector(".git-commit");
		if (b) b.disabled = !!busy || !message().value.trim() || !info.files?.length || info.files.some((f) => f.conflict);
	}
	async function commit() {
		const text = message().value.trim();
		if (!text || busy || !info?.files?.length) return;
		const all = !staged().length;
		const files = all ? work() : staged();
		if (all && info.more) return toast("Too many files to commit at once. Stage the ones you want, or ignore the others in .gitignore.", "error");
		const secret = files.filter((f) => f.secret && f.staged !== "D" && f.work !== "D");
		if (secret.length && !(await ask("Commit files that may hold passwords or keys?", `${secret.map((f) => f.path).join(", ")}\n\nOnce pushed, others can read them, also after you delete the file. Usually they belong in .gitignore.`, "Commit anyway"))) return;
		if (all && !(await act("Staging…", "stage", { paths: files.map((f) => f.path) }))) return;
		const box = message();
		const r = await act("Committing…", "commit", { message: text }, (x) => `Committed as ${x.short}`);
		if (r) (box.value = ""), box.fit(), (sel = null);
	}
	async function write() {
		const t = message();
		if (t.value.trim() && !(await ask("Replace your message?", "The model writes a new one from the changes.", "Replace"))) return;
		const r = await act("Writing…", "message");
		if (r?.message) (t.value = r.message), t.fit();
	}
	async function push() {
		const r = info.remotes.find((x) => x.name === (info.upstream || "").split("/")[0]) || info.remotes.find((x) => x.name === "origin") || info.remotes[0];
		const n = info.upstream ? info.ahead : null;
		const ok = await ask(`Push ${info.branch}?`, `${n === null ? "This branch is new on the server." : `${n} commit${n === 1 ? "" : "s"} go${n === 1 ? "es" : ""} to the server.`} Everyone with access to it can see them.\n\n${r.url}${info.who ? `\nLast commit by: ${info.commits[0]?.author || info.who.name}` : ""}`, "Push");
		if (ok) act("Pushing…", "push", {}, "Pushed");
	}
	async function discard(files) {
		const many = files.length > 1;
		if (await ask(many ? `Throw away the changes in ${files.length} files?` : `Throw away the changes in ${files[0].path}?`, `${many ? "They go" : "It goes"} back to the ${files.some((f) => f.staged) ? "staged version" : "last commit"}; new files are removed. The files as they are now stay in ~/.giverny/discarded for 30 days.`, "Throw away")) act("Restoring…", "discard", { paths: files.map((f) => f.path) }, "Restored");
	}
	async function branchMenu(anchor) {
		let list = [];
		try {
			list = (await post("branches")).branches;
		} catch (e) {
			return toast(e.message, "error");
		}
		popover(anchor, () => {
			const name = h("input", { type: "text", placeholder: "New branch…", class: "git-new" });
			const make = () => name.value.trim() && (document.dispatchEvent(new Event("close-popover")), act("Creating…", "switch", { name: name.value.trim(), create: true }, (r) => `Now on ${r.info.branch}`));
			name.addEventListener("keydown", (e) => e.key === "Enter" && make());
			return [
				h("div", { class: "ph" }, "Branch"),
				h("div", { class: "git-new-row" }, name, h("button", { class: "btn", onclick: make }, "Create")),
				...list.slice(0, 30).map((b) => pi(b.name, () => b.current || act("Switching…", "switch", { name: b.name }, `Now on ${b.name}`), { check: b.current, disabled: !!b.elsewhere, sub: b.elsewhere ? "Open in another folder" : ago(new Date(b.at).toISOString()) })),
			];
		});
	}
	async function bring(c = info.copy, at = cwd) {
		if (!(await ask(`Bring the work into ${c.base}?`, `${c.commits} commit${c.commits === 1 ? "" : "s"} from ${c.branch} will be merged into ${c.base} in ${c.project}. If both changed the same places, nothing is merged.`, "Bring back"))) return;
		if (busy) return;
		busy = "Merging…";
		draw();
		try {
			const r = await post("bring-back", { cwd: at });
			toast(`Merged into ${r.base}`);
		} catch (e) {
			if (/changed the same places/.test(e.message)) {
				if (at !== cwd) toast("Both sides changed the same places, so nothing was merged. Open a session in the copy or merge the branch in the terminal.", "error");
				const go = at === cwd && (await choose("Both sides changed the same places", `${e.message}\n\nThe agent of this chat can sort it out in the copy; then bring it back again.`, [{ label: "Cancel", value: null, cls: "secondary" }, { label: "Let the agent do it", value: true, cls: "btn primary" }]));
				if (go) say(`Merge the branch ${c.base} into this branch (git merge ${c.base}). Resolve the conflicts so that both changes keep their purpose, check the result, and commit the merge.`);
			} else toast(e.message, "error");
		}
		busy = "";
		refresh();
	}
	async function removeCopy(c = info.copy, at = cwd) {
		const lost = c.uncommitted ? `${c.uncommitted} uncommitted file${c.uncommitted === 1 ? "" : "s"} will be lost. ` : "";
		const kept = c.commits ? `Its ${c.commits} commit${c.commits === 1 ? "" : "s"} stay on the branch ${c.branch}. ` : "";
		if (!(await ask("Remove this copy?", `${lost}${kept}The folder is deleted, with files Git ignores, and its chat cannot be continued.`, "Remove copy"))) return;
		const r = await act("Removing…", "remove-copy", { cwd: at, force: !!c.uncommitted }, (x) => (x.branch ? `Removed. The commits are on ${x.branch}` : "Copy removed"));
		if (r) copyRemoved(at);
	}

	const counts = (c) => (c?.binary ? [h("span", {}, "bin")] : c ? [h("span", { class: "a" }, `+${c.a}`), h("span", { class: "d" }, `-${c.d}`)] : []);
	function row(f, inStage) {
		const on = sel?.path === f.path && !!sel.staged === inStage;
		const kind = inStage ? f.staged : f.work;
		const cut = f.path.lastIndexOf("/") + 1;
		const b = (title, ic, fn) => h("button", { class: "icon-btn", title, "aria-label": `${title}: ${f.path}`, disabled: !!busy, onclick: (e) => (e.stopPropagation(), fn()) }, icon(ic));
		return h(
			"div",
			{ class: `git-file${on ? " on" : ""}`, title: `${f.path} · ${LETTER[kind] || kind}`, onclick: () => ((sel = on ? null : { path: f.path, staged: inStage }), draw()) },
			h("span", { class: `k k-${kind === "?" ? "A" : kind}` }, kind === "?" ? "N" : kind === "A" ? "N" : kind),
			h("span", { class: "p" }, h("bdi", {}, h("b", {}, f.path.slice(cut)), cut ? h("i", {}, ` ${f.path.slice(0, cut - 1)}`) : null)),
			f.secret ? h("span", { class: "git-secret", title: "This file may hold passwords or keys" }, icon("alert")) : null,
			...counts(inStage ? f.stagedCount : f.workCount),
			h("span", { class: "acts" }, !inStage && !f.conflict ? b("Throw away changes", "undo", () => discard([f])) : null, inStage ? b("Unstage", "minus", () => act("Unstaging…", "unstage", { paths: [f.path] })) : b(f.conflict ? "Mark as resolved" : "Stage", "plus", () => act("Staging…", "stage", { paths: [f.path] }))),
		);
	}
	const diffs = new Map();
	function detail(key, load) {
		const el = diffs.get(key) || h("div", { class: "diff git-diff" }, h("div", { class: "newfile" }, "Loading…"));
		if (!diffs.has(key)) {
			diffs.clear(); // one open at a time
			diffs.set(key, el);
		}
		load().then(
			(d) => {
				const body = d.binary ? [h("div", { class: "newfile" }, "Not a text file")] : d.note ? [h("div", { class: "newfile" }, d.note)] : d.text !== undefined ? d.text.replace(/\n$/, "").split("\n").slice(0, 3000).map((l) => h("div", { class: "add" }, l)) : patchLines(h, d.patch);
				if (body[0]?.className === "file" && !key.startsWith("c:")) body.shift();
				el.replaceChildren(...(body.length ? body.slice(0, 6000) : [h("div", { class: "newfile" }, "No difference in the text")]), ...(d.truncated || body.length > 6000 ? [h("div", { class: "newfile" }, "… cut off here")] : []));
			},
			(e) => el.replaceChildren(h("div", { class: "newfile" }, e.message)),
		);
		return el;
	}
	function section(title, files, inStage) {
		if (!files.length) return [];
		const all = files.filter((f) => !f.conflict);
		return [
			h(
				"div",
				{ class: "git-sec" },
				h("span", { class: "grow" }, `${title} · ${files.length}${info.more && !inStage ? ` of ${files.length + info.more}` : ""}`),
				!inStage && all.length > 1 ? h("button", { class: "link", disabled: !!busy, onclick: () => discard(all) }, "Throw away all") : null,
				all.length > 1 ? h("button", { class: "link", disabled: !!busy, onclick: () => act("…", inStage ? "unstage" : "stage", { paths: all.map((f) => f.path) }) }, inStage ? "Unstage all" : "Stage all") : null,
			),
			...files.flatMap((f) => [row(f, inStage), sel?.path === f.path && !!sel.staged === inStage ? detail(`${inStage ? "s" : "w"}:${f.path}`, () => post("diff", { path: f.path, staged: inStage })) : null]),
		];
	}
	function copyCard(c = info.copy, at = cwd) {
		if (!c || c.gone) return null;
		const here = at === cwd;
		const what = [c.commits ? `${c.commits} commit${c.commits === 1 ? "" : "s"} to bring back` : "nothing to bring back yet", c.uncommitted ? `${c.uncommitted} uncommitted` : "", c.behind ? `${c.base} is ${c.behind} ahead` : ""].filter(Boolean).join(" · ");
		return h("div", { class: "git-copy" }, h("div", {}, h("b", {}, here ? `Own copy of ${c.project.split(/[\\/]/).pop()}` : c.branch || "Copy"), h("span", { class: "sub" }, what)), h("div", { class: "git-row" }, h("button", { class: "btn", disabled: !!busy || !c.commits || !!c.uncommitted, title: c.uncommitted ? "Commit first" : `Merge into ${c.base}`, onclick: () => bring(c, at) }, `Bring back into ${c.base || "the project"}`), h("button", { class: "link", disabled: !!busy, onclick: () => removeCopy(c, at) }, "Remove copy")));
	}
	function draw() {
		if (!box || !box.isConnected) return;
		const typing = document.activeElement === drafts.get(cwd);
		const top = box.closest(".panel-body")?.scrollTop;
		box.replaceChildren(...view().flat().filter(Boolean));
		if (typing) drafts.get(cwd).focus();
		if (top) box.closest(".panel-body").scrollTop = top;
		buttons();
	}
	function view() {
		if (!cwd) return [h("div", { class: "empty-side" }, "Choose a project folder first.")];
		if (!info) return [h("div", { class: "empty-side" }, "Loading…")];
		if (info.error) return [h("div", { class: "empty-side" }, info.error)];
		if (!info.repo)
			return [
				h("div", { class: "empty-side" }, info.installed ? "This folder has no Git repository yet. With one you see every change since the last commit, and can go back." : "Git is not installed on this computer."),
				info.installed ? h("div", { style: "padding:4px 8px" }, h("button", { class: "btn", disabled: !!busy, onclick: () => act("…", "init", {}, "Repository created") }, "Create a repository")) : null,
			];
		const s = staged();
		const w = work();
		const n = s.length || w.length;
		return [
			h(
				"div",
				{ class: "git-row git-top" },
				h("button", { class: "chip ghost git-branch", disabled: !!busy, title: "Switch or create a branch", onclick: (e) => branchMenu(e.currentTarget) }, icon("branch"), h("span", {}, info.branch || (info.head ? `at ${info.head.slice(0, 7)}` : "no branch")), icon("chev-down")),
				h("span", { class: "spacer" }),
				busy ? h("span", { class: "sub" }, busy) : null,
				info.remotes.length && info.upstream ? h("button", { class: "btn", disabled: !!busy, title: info.behind ? `${info.behind} new on the server` : "Look for new commits and get them", onclick: () => act("Pulling…", "pull", {}, "Up to date") }, info.behind ? `Pull ${info.behind}` : "Pull") : null,
				info.remotes.length && info.head && info.branch ? h("button", { class: "btn", disabled: !!busy || (!!info.upstream && !info.ahead), title: info.upstream ? `To ${info.upstream}` : "Put this branch on the server", onclick: push }, info.ahead ? `Push ${info.ahead}` : "Push") : null,
				h("button", { class: "icon-btn", title: "Refresh", onclick: refresh }, icon("refresh")),
			),
			copyCard(),
			info.doing ? h("div", { class: "git-warn" }, `A ${info.doing} is not finished. Resolve the conflicts, stage the files and commit, or ask the agent to finish it.`) : null,
			n ? h("div", { class: "git-box" }, message(), h("div", { class: "git-row" }, h("button", { class: "btn", disabled: !!busy, title: "The model reads the changes and suggests a message. Files with passwords are left out.", onclick: write }, "Write message"), h("span", { class: "spacer" }), h("button", { class: "btn primary git-commit", title: "Cmd or Ctrl + Enter", onclick: commit }, s.length ? `Commit ${s.length} staged` : `Commit all ${n}`)), h("div", { class: "git-who", title: "This name and address are saved in the commit and visible to everyone who gets it" }, info.who ? `as ${info.who.name} <${info.who.email}>` : "Git has no name and address yet: git config --global user.name and user.email")) : h("div", { class: "empty-side" }, "Nothing changed since the last commit."),
			...section("Staged", s, true),
			...section(s.length ? "Not staged" : "Changes", w, false),
			info.copies?.length ? h("div", { class: "git-sec" }, "Copies of this project") : null,
			...(info.copies || []).map((c) => copyCard(c, c.cwd)),
			info.commits.length ? h("div", { class: "git-sec" }, "Last commits") : null,
			...info.commits.flatMap((c, i) => {
				const on = sel?.hash === c.hash;
				return [
					h("div", { class: `git-file git-log${on ? " on" : ""}`, title: `${c.short} · ${c.author} · ${new Date(c.at).toLocaleString()}`, onclick: () => ((sel = on ? null : { hash: c.hash }), draw()) }, h("span", { class: `dot${i < info.ahead || (info.remotes.length && !info.upstream) ? " new" : ""}`, title: i < info.ahead ? "Not pushed yet" : "" }), h("span", { class: "p" }, c.subject), h("span", { class: "sub" }, ago(new Date(c.at).toISOString()))),
					on ? detail(`c:${c.hash}`, () => post("show", { hash: c.hash })) : null,
				];
			}),
		];
	}
	return {
		/** Draws into `el` for a folder, and reads the state again. */
		render(el, folder) {
			if (folder !== cwd) (info = null), (sel = null), diffs.clear();
			cwd = folder;
			box = el;
			draw();
			refresh();
		},
		refresh,
	};
}
