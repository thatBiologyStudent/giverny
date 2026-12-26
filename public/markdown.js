// Minimal, escape-first Markdown renderer (no dependencies, no raw HTML passthrough).
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// For documents printed to PDF: images, and line breaks in the source that are only wrapping. The chat shows
// neither, as an image address in a reply could send data out.
let print = false;
const IMG = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g;

function inline(text) {
	// Pull out code spans first so their contents are not formatted.
	const codes = [];
	let s = text.replace(/`([^`\n]+)`/g, (_, c) => {
		codes.push(c);
		return `\u0000${codes.length - 1}\u0000`;
	});
	s = esc(s);
	const imgs = [];
	if (print) s = s.replace(IMG, (m, alt, src) => (/^(?!https?:|data:image\/|file:)[a-z][a-z0-9+.-]+:/i.test(src) ? m : `\u0001${imgs.push(`<img src="${src}" alt="${alt}">`) - 1}\u0001`));
	s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
	s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, u) => `${pre}<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
	s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
	s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
	s = s.replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>");
	s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
	s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => imgs[Number(i)]);
	s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
	return s;
}

function splitRow(line) {
	return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
}

export function renderMarkdown(src, opts = {}) {
	if (!opts.print) return render(src);
	print = true;
	try {
		return render(src);
	} finally {
		print = false;
	}
}

function render(src) {
	const lines = String(src ?? "").replace(/\r\n/g, "\n").split("\n");
	const out = [];
	let i = 0;
	let para = [];
	const flush = () => {
		if (para.length) {
			out.push(`<p>${(print ? inline(para.join("\n")).replace(/( {2,}|\\)\n/g, "<br>") : para.map(inline).join("<br>"))}</p>`);
			para = [];
		}
	};
	while (i < lines.length) {
		const line = lines[i];
		const fence = line.match(/^\s*(```|~~~)\s*([\w+#.-]*)/);
		if (fence) {
			flush();
			const lang = fence[2] || "";
			const body = [];
			i++;
			while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
			i++; // closing fence (or EOF while streaming)
			out.push(`<div class="codeblock"><div class="codebar"><span>${esc(lang || "text")}</span><button class="copy" data-copy>Copy</button></div><pre><code>${esc(body.join("\n"))}</code></pre></div>`);
			continue;
		}
		const h = line.match(/^(#{1,6})\s+(.*)$/);
		if (h) {
			flush();
			out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
			i++;
			continue;
		}
		if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
			flush();
			out.push("<hr>");
			i++;
			continue;
		}
		if (/^\s*>/.test(line)) {
			flush();
			const q = [];
			while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
			out.push(`<blockquote>${render(q.join("\n"))}</blockquote>`);
			continue;
		}
		if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
			flush();
			const head = splitRow(line);
			i += 2;
			const rows = [];
			while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(splitRow(lines[i++]));
			out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
			continue;
		}
		const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
		if (li) {
			flush();
			const ordered = /\d/.test(li[2]);
			const items = [];
			while (i < lines.length) {
				const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
				if (m) {
					items.push({ indent: m[1].length, text: m[3] });
					i++;
				} else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
					items[items.length - 1].text += `\n${lines[i].trim()}`;
					i++;
				} else break;
			}
			const base = items[0].indent;
			const tag = ordered ? "ol" : "ul";
			out.push(
				`<${tag}>${items
					.map((it) => {
						let t = it.text;
						const task = t.match(/^\[( |x|X)\]\s+(.*)$/s);
						if (task) t = `<input type="checkbox" disabled ${task[1] !== " " ? "checked" : ""}> ${inline(task[2])}`;
						else t = print ? inline(t) : inline(t).replace(/\n/g, "<br>");
						return `<li${it.indent > base ? ' class="nested"' : ""}>${t}</li>`;
					})
					.join("")}</${tag}>`,
			);
			continue;
		}
		if (!line.trim()) {
			flush();
			i++;
			continue;
		}
		para.push(line);
		i++;
	}
	flush();
	return out.join("\n");
}

export { esc };
