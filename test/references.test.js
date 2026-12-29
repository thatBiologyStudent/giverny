// The reference check (no network: the registries are replaced).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkReferences, citedKeys, fromBib, fromText, issues, listFromText, net, parseBib, sameFamily, titleLikeness, untex } from "../server/references.js";

test("references: BibTeX with nested braces, strings, quotes, comments and broken entries", () => {
	const b = parseBib(`@comment{x {y}} @string{nat = "Nature"}
@article{a1, title = {The {DNA} of {\\"U}ber-{\\o}re}, author="M{\\"u}ller, J{\\"o}rg and {World Health Organization} and others", journal = nat # " Reviews", year=2020, doi={https://doi.org/10.1000/AB(1)2.}}
@book(b1, title="A ""quoted", year = {1999})
@article{c1, title={ok}, nonsense here
@misc{d1, eprint={1706.03762v5}, archivePrefix={arXiv}, title={T}}`);
	assert.deepEqual(b.map((e) => e.key), ["a1", "b1", "c1", "d1"]);
	const r = fromBib(b[0]);
	assert.equal(b[0].fields.journal, "Nature Reviews");
	assert.equal(r.title, "The DNA of Uber-øre");
	assert.deepEqual(r.authors, [{ family: "Muller" }, { group: "World Health Organization" }]);
	assert.equal(r.doi, "10.1000/ab(1)2");
	assert.equal(b[2].broken, true);
	assert.equal(fromBib(b[3]).arxiv, "1706.03762");
	assert.equal(untex("Erd{\\H{o}}s \\& S{\\'a}ndor"), "Erdos & Sandor");
});

test("references: names and titles match despite accents and missing subtitles", () => {
	assert.ok(sameFamily("Müller", "Mueller"));
	assert.ok(sameFamily("Berg", "van der Berg"));
	assert.ok(!sameFamily("Li", "Oli"));
	assert.equal(titleLikeness("Dual-RNA–Guided DNA", "dual RNA guided dna"), 1);
	assert.ok(titleLikeness("Structure of nucleic acids today", "Structure of nucleic acids today: a review") > 0.9);
	assert.ok(titleLikeness("Deep learning in lichens", "Shallow streams of Norway") < 0.4);
});

test("references: reads the list of a document and the keys it cites", () => {
	const md = `# Paper\nText [1].\n\n## References\n\n[1] Doe J. A long enough title about cells. Nature. 2020.\n[2] Roe R. Another long title about\n  membranes. Cell. 2019. doi:10.1000/xyz.\n\n## Appendix\n[3] Not a reference 2020 but a note`;
	const list = listFromText(md);
	assert.equal(list.length, 2);
	assert.equal(fromText(list[1]).doi, "10.1000/xyz");
	assert.equal(fromText(list[1]).label, "[2]");
	assert.deepEqual(citedKeys("\\citep[see][p. 2]{a, b}\n% \\cite{no}\n\\textcite{c} [see @d; -@e, p. 3] me@mail.org `[@code]`"), ["a", "b", "c", "d", "e"]);
});

test("references: finds invented, wrong and retracted ones", async () => {
	const work = (DOI, title, family, year, more = {}) => ({ DOI, title: [title], author: family.map((f) => ({ family: f })), issued: { "date-parts": [[year]] }, "container-title": ["J"], ...more });
	const works = {
		"10.1/good": work("10.1/good", "A good paper about membranes", ["Doe", "Roe"], 2020),
		"10.1/gone": work("10.1/gone", "RETRACTED: A bad paper about vaccines", ["Bad"], 1998, { "updated-by": [{ type: "retraction" }] }),
	};
	const asked = [];
	net.fetch = async (url) => {
		asked.push(url);
		const u = new URL(url);
		const json = (j, status = 200) => ({ ok: status === 200, status, headers: new Headers(), json: async () => j });
		if (u.hostname === "api.crossref.org") {
			const doi = decodeURIComponent(u.pathname.split("/works/")[1] || "");
			if (!doi) return json({ message: { items: Object.values(works) } });
			return works[doi] ? json({ message: works[doi] }) : json({}, 404);
		}
		if (u.hostname === "api.datacite.org") return json({}, 404);
		return json({ esearchresult: { idlist: [] } });
	};
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "giverny-refs-"));
	try {
		fs.writeFileSync(path.join(dir, "r.bib"), `@article{good, title={A good paper about membranes}, author={Doe, J and Roe, R}, year=2020, doi={10.1/x}}
@article{invented, title={Entirely made up results on moss}, author={Nobody, N}, year=2021, doi={10.1000/none}}
@article{coauthor, title={A good paper about membranes}, author={Doe, J and Fake, F}, year=2015}
@article{gone, title={A bad paper about vaccines}, author={Bad, B}, year=1998}`.replace("10.1/x", ""));
		fs.writeFileSync(path.join(dir, "p.tex"), "\\cite{good,lost}");
		const t = await checkReferences({ path: "r.bib", document: "p.tex" }, { cwd: dir });
		assert.match(t, /1 match, 2 differ, 1 not found/);
		assert.match(t, /not in the \.bib file: lost/);
		assert.match(t, /invented: DOI 10\.1000\/none does not exist/);
		assert.match(t, /coauthor: not among the authors: Fake.*year should be 2020, not 2015/);
		assert.match(t, /gone: RETRACTED/);
		assert.ok(asked.every((u) => !u.includes(encodeURIComponent(dir))));
		net.fetch = async () => {
			throw new Error("offline");
		};
		assert.match(await checkReferences({ references: ["Else X. Something not asked before at all. 2001."] }, { cwd: dir }), /could not be checked: no answer/);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
	assert.deepEqual(issues({ raw: "Muller J. Title. 2020" }, { authors: ["Müller"], editors: [], years: ["2020"] }), []);
});
