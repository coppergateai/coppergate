/**
 * Literature search against arXiv's public API (export.arxiv.org/api/query).
 *
 * Only metadata the index returns is kept; nothing is generated. Requests are
 * spaced at least 3 seconds apart, as arXiv asks of API clients, and each
 * literature review makes at most two requests.
 */
import { arxivQuery, type ExternalPaper } from "@coppergate/university";

export interface LiteratureSource {
  readonly name: string;
  search(query: string, max: number): Promise<ExternalPaper[]>;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e]!)
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? decode(m[1]!) : null;
}

function attr(el: string, name: string): string | null {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(el);
  return m ? decode(m[1]!) : null;
}

/** Parse an arXiv Atom feed. Entries without an arXiv id or title are skipped. */
export function parseArxivAtom(xml: string): ExternalPaper[] {
  const papers: ExternalPaper[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1]!;
    const idUrl = tag(e, "id") ?? "";
    const idm = /arxiv\.org\/abs\/(.+?)(v\d+)?$/.exec(idUrl);
    const title = tag(e, "title");
    if (!idm || !title) continue;
    const authors = [...e.matchAll(/<author>([\s\S]*?)<\/author>/g)].map((a) => tag(a[1]!, "name")).filter((x): x is string => Boolean(x));
    const links = [...e.matchAll(/<link\s[^>]*\/?>/g)].map((l) => l[0]);
    const pdf = links.find((l) => attr(l, "title") === "pdf" || attr(l, "type") === "application/pdf");
    const primary = /<arxiv:primary_category\s[^>]*>/.exec(e)?.[0];
    papers.push({
      source: "arxiv",
      externalId: idm[1]!,
      version: idm[2] ?? null,
      title,
      authors,
      published: tag(e, "published") ?? "",
      updated: tag(e, "updated"),
      abstract: tag(e, "summary") ?? "",
      url: `https://arxiv.org/abs/${idm[1]!}`,
      pdfUrl: pdf ? attr(pdf, "href") : null,
      primaryCategory: primary ? attr(primary, "term") : null,
      categories: [...e.matchAll(/<category\s[^>]*>/g)].map((c) => attr(c[0], "term")).filter((x): x is string => Boolean(x)),
      doi: tag(e, "arxiv:doi"),
      journalRef: tag(e, "arxiv:journal_ref"),
    });
  }
  return papers;
}

export class ArxivClient implements LiteratureSource {
  readonly name = "arxiv";
  private last = 0;
  constructor(
    private readonly opts: {
      fetch?: typeof fetch;
      baseUrl?: string;
      minIntervalMs?: number;
      timeoutMs?: number;
      sleep?: (ms: number) => Promise<void>;
    } = {},
  ) {}

  async search(query: string, max: number): Promise<ExternalPaper[]> {
    if (!query.trim()) return [];
    const wait = this.last + (this.opts.minIntervalMs ?? 3100) - Date.now();
    if (wait > 0) await (this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(wait);
    this.last = Date.now();
    const url = new URL(this.opts.baseUrl ?? "https://export.arxiv.org/api/query");
    url.searchParams.set("search_query", query);
    url.searchParams.set("start", "0");
    url.searchParams.set("max_results", String(Math.max(1, Math.min(max, 20))));
    url.searchParams.set("sortBy", "relevance");
    const res = await (this.opts.fetch ?? fetch)(url, {
      headers: { "User-Agent": "coppergate-university/1.0 (literature review)" },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
    });
    if (!res.ok) throw new Error(`arXiv answered ${res.status}`);
    return parseArxivAtom(await res.text());
  }
}

/** Search for a question: three key terms first, then two if nothing matched. */
export async function searchForQuestion(
  src: LiteratureSource,
  question: string,
  opts: { area?: string | null; max?: number } = {},
): Promise<{ query: string; papers: ExternalPaper[] }> {
  const max = opts.max ?? 5;
  let query = arxivQuery(question, { area: opts.area, terms: 3 });
  let papers = await src.search(query, max);
  if (papers.length === 0) {
    const broader = arxivQuery(question, { area: opts.area, terms: 2 });
    if (broader && broader !== query) {
      query = broader;
      papers = await src.search(query, max);
    }
  }
  return { query, papers };
}

/** LITERATURE_SEARCH=off turns it off (default on; the scheduled job has network). */
export function createLiteratureSource(env: NodeJS.ProcessEnv = process.env): LiteratureSource | undefined {
  if (env.LITERATURE_SEARCH === "off" || env.LITERATURE_SEARCH === "0") return undefined;
  return new ArxivClient({ baseUrl: env.ARXIV_API_URL || undefined });
}
