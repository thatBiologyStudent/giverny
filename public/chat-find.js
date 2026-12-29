// Finds words in the messages of the open chat. Only text nodes are read, so formatting does not get in the way.
export const wordsOf = (q) => [...new Set(String(q || "").toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
/** The places of the words in one text: the whole phrase where it occurs, else each word. */
export function places(text, words) {
	const t = text.toLowerCase().replace(/\s/g, " ");
	if (!words.length || !words.every((w) => t.includes(w))) return [];
	const phrase = words.join(" ");
	const out = [];
	for (const w of t.includes(phrase) ? [phrase] : words) for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + w.length)) out.push([i, i + w.length]);
	return out.sort((a, b) => a[0] - b[0]);
}
/** [{ el, ranges }] for every message under root that contains all the words, in order. */
export function findMessages(root, words) {
	const out = [];
	for (const el of root.querySelectorAll(".msg-user, .msg-assistant > .md")) {
		const found = places(el.textContent, words);
		if (!found.length) continue;
		const nodes = [];
		const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		let at = 0;
		for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push([at, n]), (at += n.data.length);
		const spot = (pos, end) => {
			let i = nodes.length - 1;
			while (i > 0 && (end ? nodes[i][0] >= pos : nodes[i][0] > pos)) i--;
			return [nodes[i][1], Math.min(pos - nodes[i][0], nodes[i][1].data.length)];
		};
		out.push({
			el,
			ranges: found.map(([a, b]) => {
				const r = document.createRange();
				r.setStart(...spot(a, false));
				r.setEnd(...spot(b, true));
				return r;
			}),
		});
	}
	return out;
}
