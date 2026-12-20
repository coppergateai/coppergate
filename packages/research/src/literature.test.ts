import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ArxivClient, parseArxivAtom, searchForQuestion } from "./literature.js";

// Shape of a real export.arxiv.org Atom response (one entry).
const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="html">ArXiv Query: search_query=all:odd</title>
  <id>http://arxiv.org/api/abc</id>
  <entry>
    <id>http://arxiv.org/abs/2101.00001v2</id>
    <updated>2021-02-01T00:00:00Z</updated>
    <published>2021-01-01T00:00:00Z</published>
    <title>Odd numbers &amp; squares:
      a note</title>
    <summary>  We study odd numbers. Their partial sums are squares.  </summary>
    <author><name>Ada Example</name></author>
    <author><name>Bo Sample</name></author>
    <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.1000/xyz</arxiv:doi>
    <link href="http://arxiv.org/abs/2101.00001v2" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2101.00001v2" rel="related" type="application/pdf"/>
    <arxiv:primary_category xmlns:arxiv="http://arxiv.org/schemas/atom" term="math.NT" scheme="http://arxiv.org/schemas/atom"/>
    <category term="math.NT" scheme="http://arxiv.org/schemas/atom"/>
    <category term="math.CO" scheme="http://arxiv.org/schemas/atom"/>
  </entry>
</feed>`;

describe("arXiv literature search", () => {
  it("parses Atom entries into papers", () => {
    const [p] = parseArxivAtom(FEED);
    assert.ok(p);
    assert.equal(p.externalId, "2101.00001");
    assert.equal(p.version, "v2");
    assert.equal(p.title, "Odd numbers & squares: a note");
    assert.deepEqual(p.authors, ["Ada Example", "Bo Sample"]);
    assert.equal(p.abstract, "We study odd numbers. Their partial sums are squares.");
    assert.equal(p.url, "https://arxiv.org/abs/2101.00001");
    assert.equal(p.pdfUrl, "http://arxiv.org/pdf/2101.00001v2");
    assert.equal(p.primaryCategory, "math.NT");
    assert.deepEqual(p.categories, ["math.NT", "math.CO"]);
    assert.equal(p.doi, "10.1000/xyz");
  });

  it("queries the API, spaces requests and broadens an empty search", async () => {
    const urls: string[] = [];
    const waits: number[] = [];
    let n = 0;
    const client = new ArxivClient({
      fetch: (async (u: URL) => {
        urls.push(String(u));
        n++;
        return new Response(n === 1 ? "<feed></feed>" : FEED, { status: 200 });
      }) as unknown as typeof fetch,
      sleep: async (ms) => void waits.push(ms),
    });
    const r = await searchForQuestion(client, "Is the sum of the first n odd numbers a square?", { area: "elementary-number-theory" });
    assert.equal(r.papers.length, 1);
    assert.equal(urls.length, 2);
    assert.match(decodeURIComponent(urls[0]!.replace(/\+/g, " ")), /search_query=\(all:sum AND all:odd AND all:square\) AND cat:math\.NT/);
    assert.equal(waits.length, 1, "second request waited");
  });

  it("fails loudly on HTTP errors instead of inventing results", async () => {
    const client = new ArxivClient({ fetch: (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch });
    await assert.rejects(client.search("all:odd", 3), /503/);
  });
});
