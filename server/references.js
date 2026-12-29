// check_references: looks references up in Crossref, DataCite and PubMed and compares them in plain code, so a
// model that made a reference up is not the one that judges it.
import fs from "node:fs";
import path from "node:path";

// ---------- text ----------
const LETTERS = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
const TEX = { ss: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", o: "ø", O: "Ø", l: "ł", L: "Ł", aa: "å", AA: "Å", i: "i", j: "j" };
export function untex(s) {
	return String(s || "")
		.replace(/\\(?:["'`^~=.]\s*|[ckuvHrbdt](?=[\s{])\s*)\{?\s*\\?([a-zA-Z])\s*\}?/g, "$1")
		.replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i|j)(?![a-zA-Z])\s*(?:\{\})?/g, (_, k) => TEX[k])
		.replace(/\\([&%$#_])/g, "$1")
		.replace(/\\[a-zA-Z]+\s*/g, "")
		.replace(/[{}$]/g, "")
		.replace(/~|---?/g, (m) => (m === "~" ? " " : "-"))
		.replace(/\s+/g, " ")
		.trim();
}
const norm = (s) =>
	String(s || "")
		.replace(/<[^>]+>/g, "")
		.replace(/&amp;/g, "&")
		.toLowerCase()
		.replace(/[ßæœøłđðþı]/g, (c) => LETTERS[c])
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
const tight = (s) => norm(s).replace(/ /g, "");
/** How alike two titles are, 0 to 1. A title without its subtitle counts as the same. */
export function titleLikeness(a, b) {
	const x = norm(a);
	const y = norm(b);
	if (!x || !y) return 0;
	if (x.replace(/ /g, "") === y.replace(/ /g, "")) return 1;
	const [s, l] = x.length < y.length ? [x, y] : [y, x];
	if (s.split(" ").length >= 4 && l.startsWith(`${s} `)) return 0.95;
	const X = x.split(" ");
	const rest = y.split(" ");
	const all = X.length + rest.length;
	let same = 0;
	for (const w of X) {
		const i = rest.indexOf(w);
		if (i >= 0) rest.splice(i, 1), same++;
	}
	return (2 * same) / all;
}
const umlauts = (s) => s.replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u");
// "Müller" and "Mueller", "van der Berg" and "Berg" are the same person here.
export function sameFamily(a, b) {
	const x = tight(a);
	const y = tight(b);
	if (!x || !y) return false;
	if (x === y || umlauts(x) === umlauts(y)) return true;
	const [s, l] = x.length < y.length ? [x, y] : [y, x];
	return s.length >= 4 && l.endsWith(s);
}

// ---------- BibTeX ----------
/** The entries of a .bib file: [{ type, key, fields }]. */
export function parseBib(src) {
	const t = String(src);
	const out = [];
	const strings = {};
	let i = 0;
	const ws = () => {
		while (i < t.length && /\s/.test(t[i])) i++;
	};
	const braced = () => {
		let depth = 0;
		const from = i + 1;
		for (; i < t.length; i++) {
			if (t[i] === "\\") i++;
			else if (t[i] === "{") depth++;
			else if (t[i] === "}" && --depth === 0) return t.slice(from, i++);
		}
		return t.slice(from);
	};
	const quoted = () => {
		let depth = 0;
		const from = ++i;
		for (; i < t.length; i++) {
			if (t[i] === "\\") i++;
			else if (t[i] === "{") depth++;
			else if (t[i] === "}") depth--;
			else if (t[i] === '"' && depth === 0) return t.slice(from, i++);
		}
		return t.slice(from);
	};
	const value = () => {
		let v = "";
		for (;;) {
			ws();
			if (t[i] === "{") v += braced();
			else if (t[i] === '"') v += quoted();
			else {
				const w = /^[^\s,#}")]+/.exec(t.slice(i, i + 200))?.[0] || "";
				i += w.length;
				v += strings[w.toLowerCase()] ?? w;
			}
			ws();
			if (t[i] !== "#") return v;
			i++;
		}
	};
	const re = /@\s*([a-zA-Z]+)\s*([{(])/g;
	let m;
	while (((re.lastIndex = i), (m = re.exec(t)))) {
		const type = m[1].toLowerCase();
		i = re.lastIndex;
		if (type === "comment" || type === "preamble") {
			i--;
			if (t[i] === "{") braced();
			else i++;
			continue;
		}
		const e = { type, key: "", fields: {} };
		if (type !== "string") {
			e.key = /^[^,})]*/.exec(t.slice(i, i + 400))[0].trim();
			i = t.indexOf(e.key, i) + e.key.length;
		}
		for (;;) {
			while (i < t.length && /[\s,]/.test(t[i])) i++;
			if (i >= t.length || t[i] === "}" || t[i] === ")") {
				i++;
				break;
			}
			const f = /^([^\s=,{}"]+)\s*=/.exec(t.slice(i, i + 200));
			if (!f) {
				// Broken entry: go on at the next one instead of reading it as fields of this one.
				const next = t.indexOf("\n@", i);
				i = next < 0 ? t.length : next;
				e.broken = true;
				break;
			}
			i += f[0].length;
			const v = value();
			if (type === "string") strings[f[1].toLowerCase()] = v;
			else e.fields[f[1].toLowerCase()] = v;
		}
		if (type !== "string") out.push(e);
	}
	return out;
}
const familyOf = (a) => (a.includes(",") ? a.split(",")[0] : a.split(/\s+/).pop()).trim();
/** One BibTeX entry in the form the check uses. */
export function fromBib(e) {
	const f = e.fields;
	const names = String(f.author || "").replace(/\s+/g, " ").split(/ and /i).map((n) => n.trim()).filter(Boolean);
	const eprint = untex(f.eprint || "");
	const arxiv = (/arxiv/i.test(`${f.archiveprefix || ""}${f.eprinttype || ""}`) && eprint) || idsIn(`${f.journal || ""} ${f.url || ""} ${f.note || ""}`).arxiv;
	return {
		label: e.key || "(no key)",
		type: e.type,
		title: untex(f.title),
		// A name in double braces is an organisation, not a person.
		authors: names.filter((n) => !/^others$/i.test(n)).map((n) => (/^\{.*\}$/.test(n) ? { group: untex(n) } : { family: untex(familyOf(untex(n))) })),
		year: /\d{4}/.exec(f.year || f.date || "")?.[0] || "",
		doi: cleanDoi(untex(f.doi)) || idsIn(f.url || "").doi,
		pmid: /\d+/.exec(f.pmid || (/pubmed/i.test(f.eprinttype || "") ? eprint : ""))?.[0] || "",
		arxiv: arxiv ? arxiv.replace(/^arxiv:/i, "").replace(/v\d+$/, "") : "",
		url: untex(f.url || f.howpublished),
	};
}
function cleanDoi(s) {
	const m = /10\.\d{4,9}\/\S+/.exec(String(s || ""));
	if (!m) return "";
	let d = m[0].replace(/[.,;:'"\]}>]+$/, "");
	while (d.endsWith(")") && (d.match(/\(/g) || []).length < (d.match(/\)/g) || []).length) d = d.slice(0, -1).replace(/[.,;]+$/, "");
	return d.toLowerCase();
}
function idsIn(s) {
	return {
		doi: cleanDoi(s),
		pmid: /(?:PMID:?\s*|pubmed\.ncbi\.nlm\.nih\.gov\/|ncbi\.nlm\.nih\.gov\/pubmed\/)(\d{4,9})/i.exec(s)?.[1] || "",
		arxiv: /arxiv(?:\.org\/(?:abs|pdf)\/|[:.\s]+(?:preprint\s+)?(?:arxiv:)?)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/i.exec(s)?.[1] || "",
	};
}
/** A reference as it stands in a document, as one text. */
export function fromText(raw, n = 1) {
	const s = String(raw).replace(/\s+/g, " ").trim();
	const label = /^\s*(\[\d+\]|\d+[.)])/.exec(s)?.[1] || `#${n}`;
	return { label, raw: s.replace(/^\s*(\[\d+\]|\d{1,3}[.)])\s*/, ""), ...idsIn(s) };
}
/** The reference list of a document: the entries below its last "References" heading. */
export function listFromText(src) {
	const heads = [...String(src).matchAll(/^[ \t]*(?:#{1,6}[ \t]*|\\(?:section|chapter)\*?\{)?(?:\d+\.?[ \t]+)?(?:references|bibliography|literature(?: cited)?|works cited|literatur(?:verzeichnis)?|quellen(?:verzeichnis)?)[ \t]*\}?:?[ \t]*$/gim)];
	if (!heads.length) return [];
	const h = heads.at(-1);
	const body = src.slice(h.index + h[0].length).split(/^#{1,6}[ \t]+\S/m)[0].replace(/^--- \w+ \d+ ---$/gm, "").replace(/\r/g, "").trim();
	const start = /^[ \t]*(?:\[\d+\]|\d{1,3}[.)])[ \t]+/gm;
	const marks = [...body.matchAll(start)].map((m) => m.index);
	let parts;
	if (marks.length > 1) parts = marks.map((at, i) => body.slice(at, marks[i + 1]));
	else if (/\n\s*\n/.test(body)) parts = body.split(/\n\s*\n/);
	else parts = body.split(/\n/).map((l) => l.replace(/^\s*[-*•]\s+/, ""));
	return parts.map((x) => x.replace(/^\s*[-*•]\s+/, "").replace(/\s+/g, " ").trim()).filter((x) => x.length > 25 && /\d{4}|doi|pmid/i.test(x));
}
/** The citation keys a LaTeX or Markdown document uses. */
export function citedKeys(src) {
	const keys = new Set();
	const tex = String(src).replace(/(^|[^\\])%.*$/gm, "$1");
	for (const m of tex.matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]+)\}/g)) for (const k of m[1].split(",")) if (k.trim() && k.trim() !== "*") keys.add(k.trim());
	const md = String(src).replace(/```[\s\S]*?```|`[^`\n]*`/g, "");
	for (const m of md.matchAll(/\[([^\]\n]*@[^\]\n]*)\]/g)) for (const k of m[1].matchAll(/(?:^|[\s;-])@([\w][\w:.#$%&+?<>~/-]*)/g)) keys.add(k[1].replace(/[.:?]+$/, ""));
	return [...keys];
}

// ---------- registries ----------
// Each registry asks for a pause between requests (Crossref: 5 a second for a DOI, 1 a second for a search).
const GAP = { doi: 210, search: 1050, datacite: 150, pubmed: 360 };
const last = {};
const queue = {};
async function paced(kind, fn) {
	const lane = kind;
	const run = (queue[lane] || Promise.resolve()).then(async () => {
		const wait = (last[lane] || 0) + GAP[kind] - Date.now();
		if (wait > 0 && net.fetch === realFetch) await new Promise((r) => setTimeout(r, wait));
		last[lane] = Date.now();
		return fn();
	});
	queue[lane] = run.catch(() => {});
	return run;
}
const realFetch = (...a) => fetch(...a);
export const net = { fetch: realFetch }; // replaced in the tests
const cache = new Map();
const getJson = (kind, url) => ask(kind, url, "json");
/** One request to a registry, paced and cached. null = it does not have this. */
export async function ask(kind, url, as = "json") {
	if (cache.has(url)) return cache.get(url);
	for (let go = 0; ; go++) {
		let r;
		try {
			r = await paced(kind, () => net.fetch(url, { headers: { "User-Agent": "reference-check/1.0", Accept: as === "json" ? "application/json" : "*/*" }, signal: AbortSignal.timeout(kind === "search" ? 25000 : 12000) }));
		} catch (e) {
			if (go || kind === "search") throw new Error(`no answer from ${new URL(url).hostname}`);
			continue;
		}
		if (r.status === 404 || r.status === 400) {
			cache.set(url, null);
			return null;
		}
		if (r.ok) {
			const j = await r[as]();
			if (cache.size > 2000) cache.clear();
			cache.set(url, j);
			return j;
		}
		if (go) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
		if (net.fetch === realFetch) await new Promise((x) => setTimeout(x, Math.min(5000, Number(r.headers.get("retry-after")) * 1000 || 1500)));
	}
}
const first = (x) => (Array.isArray(x) ? x[0] : x) || "";
function crossrefWork(m) {
	const title = first(m.title).replace(/^\s*(RETRACTED|WITHDRAWN)( ARTICLE)?\s*:\s*/i, "");
	const ups = m["updated-by"] || [];
	return {
		source: "Crossref",
		id: `doi:${m.DOI}`,
		doi: String(m.DOI || "").toLowerCase(),
		title,
		full: first(m.subtitle) ? `${title}: ${first(m.subtitle)}` : title,
		authors: (m.author || []).map((a) => a.family || a.name || "").filter(Boolean),
		editors: (m.editor || []).map((a) => a.family || "").filter(Boolean),
		years: [...new Set(["issued", "published-print", "published-online", "published"].map((k) => m[k]?.["date-parts"]?.[0]?.[0]).filter(Boolean))].map(String),
		where: first(m["container-title"]) || m.publisher || "",
		retracted: ups.some((u) => /retract|withdraw/i.test(u.type || "")) || /^\s*(RETRACTED|WITHDRAWN)/.test(first(m.title)),
	};
}
function dataciteWork(d) {
	const a = d.data?.attributes || {};
	return {
		source: "DataCite",
		id: `doi:${a.doi}`,
		doi: String(a.doi || "").toLowerCase(),
		title: a.titles?.[0]?.title || "",
		full: a.titles?.[0]?.title || "",
		authors: (a.creators || []).map((c) => c.familyName || String(c.name || "").split(",")[0]).filter(Boolean),
		editors: [],
		years: [...new Set([a.publicationYear, ...(a.dates || []).map((x) => /^\d{4}/.exec(x.date || "")?.[0])].filter(Boolean).map(String))],
		where: a.publisher?.name || a.publisher || "",
	};
}
const pubmedUrl = (tool, q) => `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/${tool}.fcgi?db=pubmed&retmode=json&${q}`;
async function pubmed(id) {
	const m = (await getJson("pubmed", pubmedUrl("esummary", `id=${id}`)))?.result?.[id];
	if (!m || m.error || !m.title) return null;
	const title = m.title.replace(/\.$/, "");
	return {
		source: "PubMed",
		id: `PMID ${id}`,
		doi: (m.articleids || []).find((x) => x.idtype === "doi")?.value?.toLowerCase() || "",
		title,
		full: title,
		authors: (m.authors || []).filter((a) => a.authtype === "Author").map((a) => a.name.replace(/\s+[A-Z]{1,4}(\s+(Jr|Sr|2nd|3rd))?$/, "")),
		editors: [],
		years: [...new Set([m.pubdate, m.epubdate].map((d) => /\d{4}/.exec(d || "")?.[0]).filter(Boolean))],
		where: m.fulljournalname || m.source || "",
		retracted: (m.pubtype || []).some((t) => /^Retracted Publication/i.test(t)),
	};
}
async function byDoi(doi) {
	const c = /^10\.48550\//.test(doi) ? null : await getJson("doi", `https://api.crossref.org/works/${encodeURIComponent(doi)}`);
	if (c?.message) return crossrefWork(c.message);
	const d = await getJson("datacite", `https://api.datacite.org/dois/${encodeURIComponent(doi)}`);
	return d?.data ? dataciteWork(d) : null;
}
// A search takes Crossref up to 20 seconds and PubMed a fraction of one, so PubMed goes first.
async function search(r) {
	const good = (list) => list.filter(Boolean).map((w) => ({ w, s: fits(r, w) })).sort((a, b) => b.s - a.s || issues(r, a.w).length - issues(r, b.w).length)[0];
	const title = r.title || r.raw.split(/[.?!]\s+|["“”]/).sort((a, b) => b.length - a.length)[0];
	const words = norm(title).split(" ").slice(0, 30).join(" ");
	const p = words.includes(" ") ? await getJson("pubmed", pubmedUrl("esearch", `retmax=3&term=${encodeURIComponent(`${words}[Title]`)}`)) : null;
	const found = [];
	for (const id of p?.esearchresult?.idlist || []) found.push(await pubmed(id));
	const quick = good(found);
	if (quick?.s >= 0.9 && !issues(r, quick.w).length) return quick;
	const q = r.raw || [r.title, r.authors?.[0]?.family || r.authors?.[0]?.group, r.year].filter(Boolean).join(" ");
	const c = await getJson("search", `https://api.crossref.org/works?rows=5&query.bibliographic=${encodeURIComponent(q.slice(0, 400))}`);
	return good([...found, ...(c?.message?.items || []).map(crossrefWork)]);
}

// ---------- comparing ----------
function fits(r, w) {
	if (r.title) return Math.max(titleLikeness(r.title, w.title), titleLikeness(r.title, w.full));
	// A whole reference as text: is the registry's title in it?
	const raw = tight(r.raw);
	if (tight(w.title).length > 11 && raw.includes(tight(w.title))) return 1;
	// References often leave the subtitle out.
	const main = w.title.split(/[:;?.]\s/)[0];
	if (main !== w.title && norm(main).split(" ").length >= 4 && raw.includes(tight(main))) return 0.95;
	const have = new Set(norm(r.raw).split(" "));
	const words = norm(w.title).split(" ").filter(Boolean);
	return words.length < 3 ? 0 : (words.filter((x) => have.has(x)).length / words.length) * 0.97;
}
/** What differs between a reference and the registry's record of it. */
export function issues(r, w) {
	const out = [];
	if (r.raw !== undefined) {
		const raw = tight(r.raw);
		const alt = umlauts(raw);
		const who = w.authors[0];
		if (who && !raw.includes(tight(who)) && !alt.includes(umlauts(tight(who)))) out.push(`first author should be ${who}`);
		if (w.years.length && !w.years.some((y) => r.raw.includes(y))) out.push(`year should be ${w.years.join(" or ")}`);
		return out;
	}
	const people = (r.authors || []).filter((a) => a.family);
	const known = [...w.authors, ...w.editors];
	if (known.length && people.length) {
		const extra = people.filter((a) => !known.some((k) => sameFamily(a.family, k)));
		if (extra.length) out.push(`not among the authors: ${extra.map((a) => a.family).join(", ")} (authors: ${known.slice(0, 6).join(", ")}${known.length > 6 ? ", …" : ""})`);
		else if (w.authors[0] && !sameFamily(people[0].family, w.authors[0])) out.push(`first author should be ${w.authors[0]}`);
	}
	if (r.year && w.years.length && !w.years.includes(String(r.year))) out.push(`year should be ${w.years.join(" or ")}, not ${r.year}`);
	return out;
}
const cite = (w) => `${w.authors[0] || "?"}${w.authors.length > 1 ? " et al." : ""} (${w.years[0] || "?"}), "${w.title}", ${w.where ? `${w.where}, ` : ""}${w.id}`;
/** Checks one reference: { state: "ok" | "differs" | "missing" | "unknown", text }. */
export async function checkOne(r) {
	try {
		const wrong = [];
		let found = null;
		const ids = [r.doi && ["DOI", r.doi, () => byDoi(r.doi)], r.pmid && ["PMID", r.pmid, () => pubmed(r.pmid)], r.arxiv && ["arXiv", r.arxiv, () => byDoi(`10.48550/arxiv.${r.arxiv}`)]].filter(Boolean);
		for (const [kind, id, get] of ids) {
			const w = await get();
			if (!w) wrong.push(`${kind} ${id} does not exist in the registries`);
			else if (!r.title && !r.raw) found ||= w;
			else if (fits(r, w) < 0.8) wrong.push(`${kind} ${id} belongs to another work: ${cite(w)}`);
			else found ||= w;
		}
		if (!found && (r.title || r.raw)) {
			const best = await search(r);
			// Found by its title: that only proves something when the author or the year fits as well.
			if (best && best.s >= 0.9 && (issues(r, best.w).length < 2 || best.s === 1)) found = best.w;
			else if (!found) {
				if (/^(misc|online|electronic|www|software|manual|unpublished)$/.test(r.type || "") && r.url && !wrong.length) return { state: "unknown", text: `a web page or software, not in the registries: open ${r.url}` };
				const near = best && best.s >= 0.6 ? `. Closest: ${cite(best.w)}` : "";
				return { state: "missing", text: [...wrong, `no such work found in Crossref, DataCite or PubMed${near}`].join("; ") };
			}
		}
		if (!found) return { state: "unknown", text: "nothing to look up: no title, DOI or PMID" };
		const diff = [...wrong, ...issues(r, found)];
		if (r.title && fits(r, found) < 0.95) diff.push(`title should be "${found.full}"`);
		if (found.retracted) diff.unshift("RETRACTED");
		if (diff.length) return { state: "differs", text: `${diff.join("; ")}. Record: ${cite(found)}` };
		return { state: "ok", text: `${found.id} (${found.source})` };
	} catch (e) {
		return { state: "unknown", text: `could not be checked: ${e.message}` };
	}
}

// ---------- the tool ----------
const BUDGET = 35000; // start nothing new after this, to answer within a minute; the rest goes into the next call
/** Runs check_references. readText(file) gives the text of a PDF or Office file. */
export async function checkReferences(a, { cwd, readText }) {
	const abs = (f) => path.resolve(cwd || process.cwd(), String(f));
	const read = async (f) => {
		if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Error(`No file at ${f}`);
		return /\.(pdf|docx?|odt|rtf|pptx?)$/i.test(f) ? readText(f) : fs.readFileSync(f, "utf8");
	};
	const lines = [];
	let refs = [];
	let bib = null;
	if (Array.isArray(a.references) && a.references.length) refs = a.references.map((x, i) => fromText(x, i + 1));
	else if (a.path) {
		const file = abs(a.path);
		const src = await read(file);
		if (/\.bib$/i.test(file)) {
			bib = parseBib(src);
			refs = bib.map(fromBib);
			const seen = new Set();
			for (const r of refs) seen.has(r.label) ? lines.push(`The key ${r.label} is in the file twice.`) : seen.add(r.label);
			for (const e of bib) if (e.broken) lines.push(`${e.key || "An entry"} is not valid BibTeX and was read only in part.`);
		} else refs = listFromText(src).map((x, i) => fromText(x, i + 1));
		if (!refs.length) throw new Error(`Found no references in ${path.basename(file)}. Pass them in references, each as one text.`);
	} else throw new Error("Give path (a .bib file or a document with a reference list) or references.");
	if (a.document && bib) {
		const keys = citedKeys(await read(abs(a.document)));
		const have = new Set(bib.map((e) => e.key));
		const gone = keys.filter((k) => !have.has(k));
		const unused = [...have].filter((k) => !keys.includes(k));
		lines.push(gone.length ? `Cited in ${path.basename(a.document)} but not in the .bib file: ${gone.join(", ")}` : `All ${keys.length} citation keys in ${path.basename(a.document)} are in the .bib file.`);
		if (unused.length) lines.push(`In the .bib file but never cited: ${unused.slice(0, 40).join(", ")}${unused.length > 40 ? ` and ${unused.length - 40} more` : ""}`);
	}
	const from = Math.max(1, Math.floor(Number(a.from) || 1));
	const t0 = Date.now();
	const got = { differs: [], missing: [], unknown: [], ok: [] };
	const results = [];
	let next = from - 1;
	const worker = async () => {
		while (next < refs.length && Date.now() - t0 < BUDGET) {
			const at = next++;
			results[at] = await checkOne(refs[at]);
		}
	};
	await Promise.all(Array.from({ length: 6 }, worker));
	const done = Math.min(next, refs.length);
	for (let i = from - 1; i < done; i++) got[results[i].state].push(`- ${refs[i].label}: ${results[i].text}${refs[i].raw && results[i].state !== "ok" ? `\n  as written: ${refs[i].raw.slice(0, 220)}` : ""}`);
	const n = done - from + 1;
	const out = [`Checked ${Math.max(0, n)} of ${refs.length} references: ${got.ok.length} match, ${got.differs.length} differ, ${got.missing.length} not found, ${got.unknown.length} not checkable.`];
	if (done < refs.length) out.push(`Out of time: go on with from: ${done + 1}.`);
	out.push(...lines);
	if (got.missing.length) out.push(`\nNOT FOUND (books, theses, reports and old papers are often missing from the registries, so this alone does not prove a reference is made up):\n${got.missing.join("\n")}`);
	if (got.differs.length) out.push(`\nDIFFERENT FROM THE RECORD:\n${got.differs.join("\n")}`);
	if (got.unknown.length) out.push(`\nNOT CHECKABLE:\n${got.unknown.join("\n")}`);
	if (got.ok.length) out.push(`\nMATCH:\n${got.ok.join("\n")}`);
	out.push("\nThis compares title, authors and year. It does not show that a work says what it is cited for.");
	return out.join("\n");
}
