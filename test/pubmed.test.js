// PubMed records: parsing and BibTeX (no network).
import assert from "node:assert/strict";
import { test } from "node:test";
import { articleText, bibtex, parseArticle } from "../server/pubmed.js";
import { fromBib, parseBib } from "../server/references.js";

const XML = `<MedlineCitation><PMID Version="1">123</PMID><Article><Journal><JournalIssue><Volume>5</Volume><Issue>2</Issue><PubDate><Year>2020</Year></PubDate></JournalIssue><Title>Cells &amp; Tissues</Title></Journal><ArticleTitle>The <i>lacZ</i> gene in M&#xfc;nster &lt;today&gt;.</ArticleTitle><Pagination><MedlinePgn>1123-8</MedlinePgn></Pagination><Abstract><AbstractText Label="AIM">To see.</AbstractText><AbstractText Label="RESULT">Seen.</AbstractText></Abstract><AuthorList><Author><LastName>Müller</LastName><ForeName>Jörg K</ForeName></Author><Author><CollectiveName>The Cell Group</CollectiveName></Author></AuthorList><PublicationTypeList><PublicationType UI="x">Review</PublicationType></PublicationTypeList></Article><CommentsCorrectionsList><CommentsCorrections><PMID Version="1">999</PMID></CommentsCorrections></CommentsCorrectionsList></MedlineCitation><PubmedData><ArticleIdList><ArticleId IdType="doi">10.1234/abc</ArticleId></ArticleIdList><ReferenceList><Reference><ArticleIdList><ArticleId IdType="pmc">PMC77</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData>`;

test("pubmed: a record becomes fields and a BibTeX entry the reference check can read", () => {
	const r = parseArticle(XML);
	assert.equal(r.title, "The lacZ gene in Münster <today>");
	assert.equal(r.abstract, "AIM: To see.\nRESULT: Seen.");
	assert.equal(r.pmid, "123");
	assert.equal(r.pmc, "", "an id from the paper's own reference list is not the paper's");
	const used = new Set();
	const b = bibtex(r, used);
	assert.match(b, /@article\{muller2020lacz,/);
	assert.match(b, /pages = \{1123--1128\}/);
	assert.match(b, /journal = \{Cells \\& Tissues\}/);
	assert.match(bibtex(r, used), /@article\{muller2020laczb,/);
	const back = fromBib(parseBib(b)[0]);
	assert.equal(back.title, r.title);
	assert.deepEqual(back.authors, [{ family: "Müller" }, { group: "The Cell Group" }]);
	assert.equal(back.doi, "10.1234/abc");
});

test("pubmed: full text keeps headings and paragraphs, and is empty without a body", () => {
	assert.equal(articleText("<article><body><sec><title>Intro</title><p>One <b>two</b>.</p><p>Three.</p></sec></body></article>"), "## Intro\nOne two.\n\nThree.");
	assert.equal(articleText("<article><front/></article>"), "");
});
