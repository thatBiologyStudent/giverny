// PubMed for the agent: search, abstracts, BibTeX and open-access full text from PubMed Central (NCBI E-utilities).
import { ask } from "./references.js";

export const PUBMED_TOOLS = [
	{
		name: "search_pubmed",
		description:
			"Search PubMed for biomedical and life science papers. Returns title, authors, journal, year, PMID, DOI and whether free full text exists. Takes plain words or PubMed syntax, e.g. crispr[Title] AND review[Publication Type], \"Doudna JA\"[Author]. Then read the abstracts with read_pubmed.",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string" },
				from_year: { type: "number" },
				to_year: { type: "number" },
				sort: { type: "string", enum: ["relevance", "date"], description: "Default: relevance" },
				limit: { type: "number", description: "Results to return, 1 to 50. Default 15." },
				start: { type: "number", description: "Skip this many results, to page through them" },
			},
			required: ["query"],
		},
		annotations: { readOnlyHint: true, openWorldHint: true },
	},
	{
		name: "read_pubmed",
		description:
			"Read papers from PubMed by PMID: abstract, all authors, keywords and links, up to 20 at once. With bibtex, also a BibTeX entry for each, made from PubMed's record: use it instead of writing entries yourself. With full_text (one PMID), the text of the paper when it is open access in PubMed Central.",
		inputSchema: {
			type: "object",
			properties: {
				pmids: { type: "array", items: { type: "string" } },
				bibtex: { type: "boolean" },
				full_text: { type: "boolean" },
				from: { type: "number", description: "With full_text: go on at this character" },
			},
			required: ["pmids"],
		},
		annotations: { readOnlyHint: true, openWorldHint: true },
	},
];

const API = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (x) =>
	String(x || "")
		.replace(/<[^>]+>/g, "")
		.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : ENT[n] ?? m))
		.replace(/\s+/g, " ")
		.trim();
const tag = (x, n) => new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`).exec(x)?.[1] || "";
const all = (x, n) => [...x.matchAll(new RegExp(`<${n}(\\s[^>]*)?>([\\s\\S]*?)</${n}>`, "g"))];

export async function searchPubmed(a) {
	const q = String(a.query || "").trim();
	if (!q) throw new Error("Give a query.");
	const limit = Math.min(50, Math.max(1, Math.floor(Number(a.limit) || 15)));
	const start = Math.max(0, Math.floor(Number(a.start) || 0));
	const p = new URLSearchParams({ db: "pubmed", retmode: "json", term: q, retmax: limit, retstart: start, sort: a.sort === "date" ? "pub_date" : "relevance" });
	if (a.from_year || a.to_year) for (const [k, v] of [["datetype", "pdat"], ["mindate", a.from_year || 1800], ["maxdate", a.to_year || 3000]]) p.set(k, String(v));
	const r = (await ask("pubmed", `${API}esearch.fcgi?${p}`))?.esearchresult;
	if (!r || r.ERROR) throw new Error(`PubMed could not run this search${r?.ERROR ? `: ${r.ERROR}` : ""}`);
	const notes = [...(r.errorlist?.phrasesnotfound || []).map((x) => `PubMed ignored "${x}": not found.`), ...(r.warninglist?.outputmessages || [])];
	if (!r.idlist?.length) return [`No papers found for ${q}.`, ...notes].join("\n");
	const sum = (await ask("pubmed", `${API}esummary.fcgi?db=pubmed&retmode=json&id=${r.idlist.join(",")}`))?.result || {};
	const rows = r.idlist.filter((id) => sum[id]?.title).map((id, i) => {
		const m = sum[id];
		const ids = Object.fromEntries((m.articleids || []).map((x) => [x.idtype, x.value]));
		const who = (m.authors || []).filter((x) => x.authtype !== "Editor").map((x) => x.name);
		const kind = (m.pubtype || []).filter((t) => /review|trial|meta-analysis|retract|preprint|guideline|correct|erratum/i.test(t));
		return `${start + i + 1}. ${plain(m.title)}\n   ${who.slice(0, 3).join(", ")}${who.length > 3 ? " et al." : ""} ${m.source} ${/\d{4}/.exec(m.pubdate)?.[0] || ""}. PMID ${id}${ids.doi ? `, doi:${ids.doi}` : ""}${ids.pmc ? ", free full text" : ""}${kind.length ? ` [${kind.join(", ")}]` : ""}`;
	});
	const last = start + r.idlist.length;
	return [`${r.count} papers for ${q}. Showing ${start + 1} to ${last}.${last < Number(r.count) ? ` More with start: ${last}.` : ""}`, ...notes, ...rows].join("\n");
}

/** One <PubmedArticle> as fields. */
export function parseArticle(x) {
	const own = x.replace(/<ReferenceList>[\s\S]*<\/ReferenceList>/, "").replace(/<CommentsCorrectionsList>[\s\S]*?<\/CommentsCorrectionsList>/, "");
	const art = tag(own, "Article");
	const issue = tag(art, "JournalIssue");
	const id = (t) => new RegExp(`<ArticleId IdType="${t}">([^<]+)<`).exec(own)?.[1]?.trim() || "";
	return {
		pmid: plain(tag(own, "PMID")),
		title: plain(tag(art, "ArticleTitle")).replace(/\.$/, "") || plain(tag(art, "VernacularTitle")),
		authors: all(tag(art, "AuthorList"), "Author").map(([, , a]) => ({ last: plain(tag(a, "LastName")), first: plain(tag(a, "ForeName")), group: plain(tag(a, "CollectiveName")) })).filter((a) => a.last || a.group),
		journal: plain(tag(art, "Title")),
		year: /\d{4}/.exec(plain(tag(tag(issue, "PubDate"), "Year")) || plain(tag(tag(issue, "PubDate"), "MedlineDate")))?.[0] || "",
		volume: plain(tag(issue, "Volume")),
		issue: plain(tag(issue, "Issue")),
		pages: plain(tag(art, "MedlinePgn")),
		abstract: all(tag(art, "Abstract"), "AbstractText").map(([, at, t]) => `${/Label="([^"]+)"/.exec(at || "")?.[1] ? `${plain(/Label="([^"]+)"/.exec(at)[1])}: ` : ""}${plain(t)}`).join("\n"),
		types: all(tag(art, "PublicationTypeList"), "PublicationType").map((m) => plain(m[2])),
		keywords: all(own, "Keyword").map((m) => plain(m[2])).slice(0, 15),
		doi: id("doi"),
		pmc: id("pmc"),
	};
}
const tex = (s) => String(s).replace(/([&%$#_])/g, "\\$1");
/** A BibTeX entry from a PubMed record; the key is made unique within `used`. */
export function bibtex(r, used = new Set()) {
	const ascii = (s) => s.replace(/ß/g, "ss").normalize("NFKD").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
	const word = r.title.split(/\s+/).map(ascii).find((w) => w.length > 3) || "";
	const base = `${ascii(r.authors[0]?.last || r.authors[0]?.group || "anon")}${r.year}${word}`;
	let key = base;
	for (let n = 98; used.has(key); n++) key = base + String.fromCharCode(n);
	used.add(key);
	// Vol. 123-8 is written short in PubMed: 1123-8 means 1123-1128.
	const pages = r.pages.replace(/^(\d+)-(\d+)$/, (_, a, b) => `${a}--${b.length < a.length ? a.slice(0, a.length - b.length) + b : b}`);
	const f = {
		title: `{${tex(r.title)}}`,
		author: r.authors.map((a) => (a.last ? `${tex(a.last)}${a.first ? `, ${tex(a.first)}` : ""}` : `{${tex(a.group)}}`)).join(" and "),
		journal: tex(r.journal),
		year: r.year,
		volume: r.volume,
		number: r.issue,
		pages,
		doi: r.doi,
		pmid: r.pmid,
	};
	return `@article{${key},\n${Object.entries(f).filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}
/** The readable text of a PubMed Central article (JATS XML); "" when only its record is open. */
export function articleText(x) {
	const body = tag(x, "body");
	if (!body) return "";
	const text = body
		.replace(/<(table-wrap-foot|disp-formula|tex-math|alternatives)[\s>][\s\S]*?<\/\1>/g, " ")
		.replace(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/g, (_, t) => `\n\n## ${plain(t)}\n`)
		.replace(/<\/t[dh]>/g, " | ")
		.replace(/<\/(p|tr|caption|list-item|sec|fig|table-wrap)>/g, "\n\n")
		.replace(/<label>([\s\S]*?)<\/label>/g, "$1 ");
	return text.split(/\n/).map(plain).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const PART = 50000;
export async function readPubmed(a) {
	const ids = [...new Set((Array.isArray(a.pmids) ? a.pmids : [a.pmids]).map((x) => /\d+/.exec(String(x ?? ""))?.[0]).filter(Boolean))].slice(0, 20);
	if (!ids.length) throw new Error("Give at least one PMID.");
	const xml = (await ask("pubmed", `${API}efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(",")}`, "text")) || "";
	const recs = all(xml, "PubmedArticle").map((m) => parseArticle(m[2]));
	const gone = ids.filter((id) => !recs.some((r) => r.pmid === id));
	const out = [];
	if (gone.length) out.push(`Not in PubMed (or a book record): ${gone.join(", ")}`);
	const used = new Set();
	for (const r of recs) {
		const who = r.authors.map((x) => (x.last ? `${x.last} ${x.first.split(/[\s-]+/).map((w) => w[0]).join("")}`.trim() : x.group));
		const kinds = r.types.filter((t) => !/^(Journal Article|Research Support)/.test(t));
		out.push(
			[
				`# ${r.title}`,
				`${who.slice(0, 25).join(", ")}${who.length > 25 ? ` and ${who.length - 25} more` : ""}`,
				`${r.journal} ${r.year}${r.volume ? `;${r.volume}` : ""}${r.issue ? `(${r.issue})` : ""}${r.pages ? `:${r.pages}` : ""}. PMID ${r.pmid}${r.doi ? `, https://doi.org/${r.doi}` : ""}${r.pmc ? `, full text https://pmc.ncbi.nlm.nih.gov/articles/${r.pmc}/` : ""}`,
				kinds.length ? `Type: ${kinds.join(", ")}` : "",
				r.keywords.length ? `Keywords: ${r.keywords.join(", ")}` : "",
				a.full_text && ids.length === 1 && Number(a.from) > 0 ? "" : `\n${r.abstract || "(no abstract in PubMed)"}`,
				a.bibtex ? `\n${bibtex(r, used)}` : "",
			].filter(Boolean).join("\n"),
		);
	}
	if (a.full_text) {
		if (recs.length !== 1) out.push("full_text works for one PMID at a time.");
		else if (!recs[0].pmc) out.push("No free full text in PubMed Central. Try the DOI link; the publisher may ask for access.");
		else {
			const t = articleText((await ask("pubmed", `${API}efetch.fcgi?db=pmc&retmode=xml&id=${recs[0].pmc.replace(/\D/g, "")}`, "text")) || "");
			const from = Math.max(0, Math.floor(Number(a.from) || 0));
			out.push(t ? `--- full text${from ? ` from character ${from}` : ""} ---\n${t.slice(from, from + PART)}${t.length > from + PART ? `\n[cut: go on with from: ${from + PART} of ${t.length}]` : ""}` : `The publisher does not release this text for reading by programs. It can be read at https://pmc.ncbi.nlm.nih.gov/articles/${recs[0].pmc}/`);
		}
	}
	return out.join("\n\n");
}
