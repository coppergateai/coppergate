import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  arxivBibtex,
  arxivQuery,
  cellsFromPercentScript,
  formatCitation,
  keyTerms,
  latexEscape,
  notebookFromScript,
  notebookToScript,
  parseNotebook,
  readPaper,
  renderPaperBibtex,
  renderPaperLatex,
  renderPaperMarkdown,
  type ExternalPaper,
  type PaperInput,
} from "./index.js";

const paper: ExternalPaper = {
  source: "arxiv",
  externalId: "1234.56789",
  version: "v2",
  title: "On sums of odd numbers",
  authors: ["Ada Example", "Bo Sample", "Cy Test", "Di Case"],
  published: "2019-05-01T00:00:00Z",
  updated: null,
  abstract: "We revisit identities for odd numbers. The sum of the first n odd numbers equals a square. Other remarks follow here.",
  url: "https://arxiv.org/abs/1234.56789",
  pdfUrl: null,
  primaryCategory: "math.NT",
  categories: ["math.NT"],
  doi: null,
  journalRef: null,
};

describe("notebook format", () => {
  it("splits percent scripts into code and markdown cells", () => {
    const cells = cellsFromPercentScript("# %% [markdown]\n# Title\n#\n# text\n# %%\nx = 1\n\n# %%\nprint(x)\n");
    assert.deepEqual(cells.map((c) => c.kind), ["markdown", "code", "code"]);
    assert.equal(cells[0]!.source, "Title\n\ntext");
    assert.equal(cells[1]!.source, "x = 1");
  });

  it("round-trips through .ipynb and keeps Colab metadata", () => {
    const nb = notebookFromScript("# %%\nx = 1\n# %%\nprint(x)\n", { name: "e.ipynb", title: "T" });
    assert.ok((nb.metadata.colab as { name: string }).name === "e.ipynb");
    const parsed = parseNotebook(JSON.stringify(nb));
    assert.ok(parsed.ok);
    assert.match(notebookToScript(parsed.notebook), /# %%\nx = 1\n\n# %%\nprint\(x\)/);
    assert.equal(parseNotebook('{"nbformat": 3, "cells": []}').ok, false);
  });

  it("treats a script without markers as one cell", () => {
    assert.equal(cellsFromPercentScript("a = 1\nb = 2\n").length, 1);
  });
});

describe("literature", () => {
  it("extracts key terms and builds an arXiv query", () => {
    assert.deepEqual(keyTerms("Is the sum of the first n odd numbers a square?"), ["sum", "odd", "square"]);
    assert.match(arxivQuery("sum of odd numbers is a square", { area: "elementary-number-theory" }), /cat:math\.NT$/);
  });

  it("reads a paper by quoting its abstract", () => {
    const note = readPaper(paper, "Is the sum of the first n odd numbers a square?");
    assert.ok(note.relevance > 0.5);
    assert.ok(note.keySentences.every((s) => paper.abstract.includes(s)));
  });

  it("cites from index metadata only", () => {
    assert.equal(formatCitation(paper), "Ada Example, Bo Sample, Cy Test et al. (2019). On sums of odd numbers. arXiv:1234.56789 [math.NT].");
    assert.match(arxivBibtex(paper), /^@misc\{example2019_123456789,/);
    assert.match(arxivBibtex(paper), /eprint = \{1234\.56789\}/);
  });
});

describe("paper rendering", () => {
  const input: PaperInput = {
    title: "Sum of odd numbers (rediscovery)",
    abstract: "We verify that 1 + 3 + ... = n^2 & more.",
    sections: { researchQuestion: "Q?", methodology: "Lean 4 proof.\n\nThen 100% checks with x_1.", results: "Holds." },
    authors: [{ name: "Axiom" }],
    version: 1,
    publishedAt: new Date("2026-12-20T00:00:00Z"),
    epistemicLabel: "Formally verified theorem",
    noveltyLabel: "Rediscovery of a known result",
    references: [
      { id: "r1", kind: "external_literature", title: paper.title, citation: formatCitation(paper), url: paper.url, bibtex: arxivBibtex(paper) },
      { id: "r2", kind: "verified_result", title: "Earlier result", citation: null, url: null, bibtex: null },
    ],
    evidence: [{ id: "v1", method: "lean4", tool: "lean", toolVersion: "4.15.0", status: "passed", artifactSha256: "a".repeat(64), axioms: ["propext"] }],
  };

  it("renders Markdown with the internal notice and evidence", () => {
    const md = renderPaperMarkdown(input);
    assert.match(md, /Not externally peer-reviewed/);
    assert.match(md, /\| lean 4\.15\.0 \(lean4\) \| passed \| propext \|/);
    assert.match(md, /1\. Ada Example/);
  });

  it("renders compilable-looking LaTeX with escaped text and citations", () => {
    const tex = renderPaperLatex(input);
    assert.match(tex, /\\section\{Methodology\}/);
    assert.match(tex, /100\\% checks with x\\_1/);
    assert.match(tex, /\\& more/);
    assert.match(tex, /\\bibliography\{references\}/);
    assert.equal(latexEscape("a_b^c"), "a\\_b\\textasciicircum{}c");
  });

  it("renders BibTeX for external and library references", () => {
    const bib = renderPaperBibtex(input.references);
    assert.match(bib, /@misc\{example2019_123456789/);
    assert.match(bib, /@misc\{coppergate_ref2,/);
  });
});
