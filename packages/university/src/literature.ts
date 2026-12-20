/**
 * External literature: real papers from public indexes (arXiv first).
 *
 * Rules:
 * - Only an importer that read a paper's metadata from its index may create an
 *   external literature record. Language models never write citations.
 * - Reading notes are computed from the paper's own abstract; they quote it
 *   and never paraphrase it into claims the paper does not make.
 * - A paper is identified by its index id (e.g. arXiv:2101.00001), so the
 *   same paper is never imported twice.
 */

export type ExternalPaper = {
  source: "arxiv";
  /** Index id without version, e.g. "2101.00001" or "math/0211159". */
  externalId: string;
  /** Version read, e.g. "v2". */
  version: string | null;
  title: string;
  authors: string[];
  /** ISO dates from the index. */
  published: string;
  updated: string | null;
  abstract: string;
  url: string;
  pdfUrl: string | null;
  primaryCategory: string | null;
  categories: string[];
  doi: string | null;
  journalRef: string | null;
};

export type ReadingNote = {
  externalId: string;
  /** 0..1, share of the question's key terms the title or abstract mentions. */
  relevance: number;
  matchedTerms: string[];
  /** Up to two sentences quoted verbatim from the abstract. */
  keySentences: string[];
};

const STOPWORDS = new Set(
  (
    "a an and are as at be by can do does every exist exists for from has have how if in into is it its " +
    "of on or that the their there these this to under what when whether which with all any some no not " +
    "than then such we our show prove proof holds hold true false using use via each where only also many " +
    "much more most less least between among about over new known result results question " +
    // Generic mathematical words that match almost every paper.
    "number numbers integer integers natural naturals value values first always statement claim formula given positive"
  ).split(" "),
);

/** Key terms of a research question, in the question's own order. */
export function keyTerms(text: string, max = 6): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of text.toLowerCase().normalize("NFKD").split(/[^a-z0-9]+/)) {
    const w = raw.replace(/s$/, "");
    if (w.length < 3 || STOPWORDS.has(raw) || STOPWORDS.has(w) || /^\d+$/.test(w) || seen.has(w)) continue;
    seen.add(w);
    terms.push(w);
  }
  return terms.slice(0, max);
}

/** arXiv search query for a research question (title/abstract terms, AND-ed). */
export function arxivQuery(question: string, opts: { area?: string | null; terms?: number } = {}): string {
  const terms = keyTerms(question, opts.terms ?? 3);
  const q = terms.map((t) => `all:${t}`).join(" AND ");
  const cat = areaCategory(opts.area);
  return cat && q ? `(${q}) AND cat:${cat}` : q;
}

function areaCategory(area: string | null | undefined): string | null {
  if (!area) return null;
  const a = area.toLowerCase();
  if (a.includes("number")) return "math.NT";
  if (a.includes("combinator")) return "math.CO";
  if (a.includes("logic")) return "math.LO";
  if (a.includes("machine learning")) return "cs.LG";
  if (a.includes("artificial") || a === "ai") return "cs.AI";
  // Broad areas are searched without a category filter.
  return null;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z$\\(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);
}

/** Deterministic reading: how much of the question the paper touches, with quotes. */
export function readPaper(paper: ExternalPaper, question: string): ReadingNote {
  const terms = keyTerms(question, 8);
  const hay = `${paper.title} ${paper.abstract}`.toLowerCase();
  const matched = terms.filter((t) => hay.includes(t));
  const scored = splitSentences(paper.abstract)
    .map((s, i) => ({ s, i, n: terms.filter((t) => s.toLowerCase().includes(t)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, 2)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
  return {
    externalId: paper.externalId,
    relevance: terms.length ? Math.round((matched.length / terms.length) * 100) / 100 : 0,
    matchedTerms: matched,
    keySentences: scored,
  };
}

function authorList(authors: string[], max = 3): string {
  if (authors.length === 0) return "Anonymous";
  return authors.length > max ? `${authors.slice(0, max).join(", ")} et al.` : authors.join(", ");
}

/** Human-readable citation, built only from index metadata. */
export function formatCitation(p: ExternalPaper): string {
  const year = p.published.slice(0, 4);
  const cat = p.primaryCategory ? ` [${p.primaryCategory}]` : "";
  const venue = p.journalRef ? ` ${p.journalRef}.` : "";
  const doi = p.doi ? ` doi:${p.doi}.` : "";
  return `${authorList(p.authors)} (${year}). ${p.title}. arXiv:${p.externalId}${cat}.${venue}${doi}`;
}

export function citationKey(p: Pick<ExternalPaper, "authors" | "published" | "externalId">): string {
  const last = (p.authors[0] ?? "anon").split(/\s+/).pop()!.toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "") || "anon";
  return `${last}${p.published.slice(0, 4)}_${p.externalId.replace(/[^0-9a-z]/gi, "")}`;
}

function bibEscape(s: string): string {
  return s.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

export function arxivBibtex(p: ExternalPaper): string {
  const fields: [string, string][] = [
    ["title", `{${bibEscape(p.title)}}`],
    ["author", bibEscape(p.authors.join(" and ") || "Anonymous")],
    ["year", p.published.slice(0, 4)],
    ["eprint", p.externalId],
    ["archivePrefix", "arXiv"],
    ...(p.primaryCategory ? ([["primaryClass", p.primaryCategory]] as [string, string][]) : []),
    ...(p.doi ? ([["doi", p.doi]] as [string, string][]) : []),
    ...(p.journalRef ? ([["journal", bibEscape(p.journalRef)]] as [string, string][]) : []),
    ["url", p.url],
  ];
  return `@misc{${citationKey(p)},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}

/** Provenance stored on an imported external_literature record. */
export type ExternalLiteratureProvenance = {
  createdBy: string;
  method: "import";
  source: "arxiv";
  citation: string;
  externalId: string;
  version: string | null;
  url: string;
  pdfUrl: string | null;
  authors: string[];
  published: string;
  categories: string[];
  doi: string | null;
  journalRef: string | null;
  bibtex: string;
  importedAt: string;
};

export function literatureProvenance(p: ExternalPaper, createdBy: string, now = new Date()): ExternalLiteratureProvenance {
  return {
    createdBy,
    method: "import",
    source: p.source,
    citation: formatCitation(p),
    externalId: p.externalId,
    version: p.version,
    url: p.url,
    pdfUrl: p.pdfUrl,
    authors: p.authors,
    published: p.published,
    categories: p.categories,
    doi: p.doi,
    journalRef: p.journalRef,
    bibtex: arxivBibtex(p),
    importedAt: now.toISOString(),
  };
}
