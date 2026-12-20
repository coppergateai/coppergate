/**
 * The university archive: every artifact the institution produced, content
 * addressed by sha256 and downloadable. Failed and rejected runs are archived
 * too; their status travels with them.
 *
 * - Verification artifacts: proofs, experiments and notebooks (input), and
 *   executed notebooks, stdout and matplotlib figures (PNG) (output), from
 *   verification_runs.
 * - Colab notebooks: every Python experiment can also be downloaded as an
 *   .ipynb to open in Google Colab or Jupyter.
 * - Papers: every Journal publication as Markdown, LaTeX and BibTeX.
 * - Literature: imported external papers with their index links.
 */
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import {
  EPISTEMIC_LABELS,
  isEpistemicStatus,
  noveltyLabel,
  notebookFromScript,
  renderPaperBibtex,
  renderPaperLatex,
  renderPaperMarkdown,
  type NoveltyAssessment,
  type PaperInput,
  type PaperReference,
} from "@coppergate/university";
import type { Database } from "../client.js";
import { publications, publicationVersions, researchProjects, verificationRuns } from "./schema.js";
import { getPublication } from "./journal.js";
import { listExternalLiterature } from "./literature.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

type StoredArtifact = { name: string; sha256: string; bytes: number; content?: string; encoding?: "base64" };

export type ArchiveArtifact = {
  name: string;
  role: "input" | "output" | "derived";
  sha256: string | null;
  bytes: number | null;
  downloadable: boolean;
};

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function artifactsOf(v: unknown): StoredArtifact[] {
  return Array.isArray(v) ? (v as StoredArtifact[]).filter((a) => a && typeof a.name === "string") : [];
}

function isPythonRun(r: { method: string }) {
  return r.method === "python" || r.method === "sympy" || r.method === "numerical";
}

function notebookName(r: { id: string }) {
  return `experiment-${r.id.slice(0, 8)}.ipynb`;
}

function runArtifacts(r: typeof verificationRuns.$inferSelect): ArchiveArtifact[] {
  const inputs = artifactsOf(r.inputArtifacts);
  const list: ArchiveArtifact[] = [
    ...inputs.map((a) => ({ name: a.name, role: "input" as const, sha256: a.sha256, bytes: a.bytes, downloadable: typeof a.content === "string" })),
    ...artifactsOf(r.outputArtifacts).map((a) => ({ name: a.name, role: "output" as const, sha256: a.sha256, bytes: a.bytes, downloadable: typeof a.content === "string" })),
  ];
  // A plain Python experiment can be opened in Colab as a notebook.
  if (isPythonRun(r) && !inputs.some((a) => a.name.endsWith(".ipynb")) && inputs.some((a) => typeof a.content === "string")) {
    list.push({ name: notebookName(r), role: "derived", sha256: null, bytes: null, downloadable: true });
  }
  list.push({ name: "logs.txt", role: "output", sha256: sha256(r.logs), bytes: Buffer.byteLength(r.logs), downloadable: true });
  return list;
}

export async function listArchive(db: DbOrTx, universityId: string, opts: { limit?: number } = {}) {
  const limit = opts.limit ?? 200;
  const [runs, pubs, literature] = await Promise.all([
    db
      .select({ run: verificationRuns, projectTitle: researchProjects.title })
      .from(verificationRuns)
      .innerJoin(researchProjects, eq(researchProjects.id, verificationRuns.projectId))
      .where(eq(verificationRuns.universityId, universityId))
      .orderBy(desc(verificationRuns.startedAt))
      .limit(limit),
    db
      .select({ pub: publications, title: publicationVersions.title })
      .from(publications)
      .innerJoin(
        publicationVersions,
        and(eq(publicationVersions.publicationId, publications.id), eq(publicationVersions.version, publications.currentVersion)),
      )
      .where(eq(publications.universityId, universityId))
      .orderBy(desc(publications.publishedAt))
      .limit(limit),
    listExternalLiterature(db, universityId, limit),
  ]);
  return {
    runs: runs.map(({ run, projectTitle }) => ({
      id: run.id,
      projectId: run.projectId,
      projectTitle,
      method: run.method,
      tool: run.tool,
      toolVersion: run.toolVersion,
      status: run.status,
      artifactSha256: run.artifactSha256,
      startedAt: run.startedAt,
      failureReasons: run.failureReasons,
      artifacts: runArtifacts(run),
    })),
    papers: pubs.map(({ pub, title }) => ({
      id: pub.id,
      slug: pub.slug,
      title,
      version: pub.currentVersion,
      epistemicStatus: pub.epistemicStatus,
      publishedAt: pub.publishedAt,
      formats: ["md", "tex", "bib"] as const,
    })),
    literature: literature.map((r) => {
      const p = r.provenance as { citation?: string; url?: string; externalId?: string; source?: string; pdfUrl?: string | null };
      return { id: r.id, title: r.title, citation: p.citation ?? r.title, url: p.url ?? null, pdfUrl: p.pdfUrl ?? null, source: p.source ?? null, externalId: p.externalId ?? null, importedAt: r.createdAt };
    }),
  };
}

/** content is text, or raw bytes for binary artifacts such as PNG figures. */
export type ArchiveFile = { name: string; content: string | Uint8Array<ArrayBuffer>; contentType: string; sha256: string };

function contentType(name: string): string {
  if (name.endsWith(".ipynb")) return "application/x-ipynb+json";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".json")) return "application/json";
  if (name.endsWith(".md")) return "text/markdown; charset=utf-8";
  if (name.endsWith(".tex")) return "application/x-tex; charset=utf-8";
  if (name.endsWith(".bib")) return "application/x-bibtex; charset=utf-8";
  return "text/plain; charset=utf-8";
}

/** One artifact of one verification run, including derived Colab notebooks. */
export async function getRunArtifact(db: DbOrTx, universityId: string, runId: string, name: string): Promise<ArchiveFile | null> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return null;
  const [row] = await db
    .select({ run: verificationRuns, projectTitle: researchProjects.title, question: researchProjects.question })
    .from(verificationRuns)
    .innerJoin(researchProjects, eq(researchProjects.id, verificationRuns.projectId))
    .where(and(eq(verificationRuns.id, runId), eq(verificationRuns.universityId, universityId)));
  if (!row) return null;
  const { run } = row;
  if (name === "logs.txt") return { name, content: run.logs, contentType: contentType(name), sha256: sha256(run.logs) };
  const stored = [...artifactsOf(run.inputArtifacts), ...artifactsOf(run.outputArtifacts)].find((a) => a.name === name);
  if (stored) {
    if (typeof stored.content !== "string") return null;
    const content = stored.encoding === "base64" ? new Uint8Array(Buffer.from(stored.content, "base64")) : stored.content;
    return { name, content, contentType: contentType(name), sha256: stored.sha256 };
  }
  if (isPythonRun(run) && name === notebookName(run)) {
    const src = artifactsOf(run.inputArtifacts).find((a) => typeof a.content === "string")?.content;
    if (!src) return null;
    const nb = notebookFromScript(src, {
      name,
      title: row.projectTitle,
      preamble: [
        `**Research question.** ${row.question}`,
        `Verification run \`${run.id}\` · ${run.tool} ${run.toolVersion} · status **${run.status}** · source sha256 \`${run.artifactSha256}\`.`,
        "Reproduce: *Runtime → Run all*. The last printed line is the verdict (`{\"verdict\": \"pass\"}` or `fail`).",
      ].join("\n\n"),
      metadata: { coppergate: { verificationRunId: run.id, sourceSha256: run.artifactSha256, status: run.status } },
    });
    const content = JSON.stringify(nb, null, 1);
    return { name, content, contentType: contentType(name), sha256: sha256(content) };
  }
  return null;
}

/** The paper renderer's input, from a publication's persisted records. */
export async function paperInputFor(db: DbOrTx, universityId: string, slug: string, opts: { url?: string; university?: string } = {}): Promise<PaperInput | null> {
  const p = await getPublication(db, universityId, slug);
  if (!p) return null;
  const order = new Map(p.current.referenceIds.map((id, i) => [id, i]));
  const references: PaperReference[] = [...p.references]
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((r) => {
      const prov = r.provenance as { citation?: string; url?: string; bibtex?: string };
      return {
        id: r.id,
        kind: r.kind,
        title: r.title,
        citation: r.kind === "external_literature" ? (prov.citation ?? null) : null,
        url: prov.url ?? null,
        bibtex: r.kind === "external_literature" ? (prov.bibtex ?? null) : null,
      };
    });
  const status = p.publication.epistemicStatus;
  return {
    title: p.current.title,
    abstract: p.current.abstract,
    sections: p.current.sections,
    authors: p.authors.map((a) => ({ name: a.name, rank: a.rank })),
    version: p.current.version,
    publishedAt: p.publication.publishedAt,
    epistemicLabel: isEpistemicStatus(status) ? EPISTEMIC_LABELS[status] : status,
    noveltyLabel: noveltyLabel(p.publication.novelty as NoveltyAssessment),
    references,
    evidence: p.verifications.map((v) => ({
      id: v.id,
      method: v.method,
      tool: v.tool,
      toolVersion: v.toolVersion,
      status: v.status,
      artifactSha256: v.artifactSha256,
      axioms: v.axioms,
    })),
    url: opts.url,
    university: opts.university,
  };
}

export type PaperFormat = "md" | "tex" | "bib";

export async function renderPublicationPaper(
  db: DbOrTx,
  universityId: string,
  slug: string,
  format: PaperFormat,
  opts: { url?: string; university?: string } = {},
): Promise<ArchiveFile | null> {
  const input = await paperInputFor(db, universityId, slug, opts);
  if (!input) return null;
  const content =
    format === "md" ? renderPaperMarkdown(input) : format === "tex" ? renderPaperLatex(input) : renderPaperBibtex(input.references);
  const name = format === "bib" ? "references.bib" : `${slug}.${format}`;
  return { name, content, contentType: contentType(name), sha256: sha256(content) };
}

/** A manifest of the whole archive (hashes, no contents), for offline mirroring. */
export async function archiveManifest(db: DbOrTx, universityId: string) {
  const a = await listArchive(db, universityId, { limit: 1000 });
  return {
    format: "coppergate-archive/1",
    generatedAt: new Date().toISOString(),
    universityId,
    counts: { runs: a.runs.length, papers: a.papers.length, literature: a.literature.length },
    runs: a.runs,
    papers: a.papers,
    literature: a.literature,
  };
}
