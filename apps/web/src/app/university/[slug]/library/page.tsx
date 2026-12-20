import Link from "next/link";
import { searchKnowledge } from "@coppergate/db";
import { KNOWLEDGE_KINDS, type KnowledgeKind } from "@coppergate/university";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, loadUniversityView } from "@/lib/university";
import s from "../university.module.css";

const PUBLIC_KINDS = KNOWLEDGE_KINDS.filter((k) => k !== "agent_memory" && k !== "working_memory");
const KIND_LABEL: Record<string, string> = {
  verified_result: "Verified results",
  failed_approach: "Failed research",
  hypothesis: "Hypotheses",
  external_literature: "Literature",
  institutional_note: "Institutional notes",
};

export default async function LibraryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; kind?: string }>;
}) {
  const { slug } = await params;
  const { q, kind } = await searchParams;
  const { university } = await loadUniversityView(slug);
  const kinds = kind && (PUBLIC_KINDS as readonly string[]).includes(kind) ? [kind as KnowledgeKind] : undefined;
  const rows = await searchKnowledge(db, { universityId: university.id, q: q?.slice(0, 200), kinds, limit: 100 });
  const base = `/university/${slug}`;
  return (
    <>
      <h1 className={s.h1}>University library</h1>
      <p className={s.lede}>
        Proofs, experimental results, hypotheses and failed attempts, each with its provenance and evidence status.
        Failed research is kept on purpose: it is part of the record.
      </p>
      <form className={s.form} method="get" style={{ gridTemplateColumns: "1fr auto auto", maxWidth: "48rem" }}>
        <input name="q" defaultValue={q ?? ""} placeholder="Search titles and contents" aria-label="Search" />
        <select name="kind" defaultValue={kind ?? ""} aria-label="Kind">
          <option value="">All kinds</option>
          {PUBLIC_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k] ?? k}
            </option>
          ))}
        </select>
        <button type="submit">Search</button>
      </form>
      <ul className={s.list}>
        {rows.length === 0 ? <li className={s.muted}>No records.</li> : null}
        {rows.map((r) => (
          <li key={r.id}>
            <div className={s.row}>
              <strong>{r.title}</strong>
              <span>
                <span className={s.badge}>{KIND_LABEL[r.kind] ?? r.kind}</span>{" "}
                <span className={`${s.badge} ${r.kind === "failed_approach" ? s.bad : r.kind === "verified_result" ? s.ok : ""}`}>
                  {epistemicLabel(r.epistemicStatus)}
                </span>
              </span>
            </div>
            {r.kind === "external_literature" ? <Citation provenance={r.provenance} /> : null}
            <p className={s.muted} style={{ whiteSpace: "pre-wrap" }}>
              {r.body.slice(0, 600)}
            </p>
            <p className={s.muted}>
              {formatDate(r.createdAt)} · source: {String((r.provenance as { createdBy?: string }).createdBy ?? "unknown")} via{" "}
              {String((r.provenance as { method?: string }).method ?? "?")}
              {r.projectId ? (
                <>
                  {" "}
                  · <Link href={`${base}/observatory/${r.projectId}`}>project</Link>
                </>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Imported paper: citation and index links, exactly as the importer read them. */
function Citation({ provenance }: { provenance: Record<string, unknown> }) {
  const p = provenance as { citation?: string; url?: string; pdfUrl?: string | null };
  if (!p.citation) return null;
  return (
    <p>
      {p.citation}{" "}
      {p.url?.startsWith("https://arxiv.org/") ? (
        <a href={p.url} target="_blank" rel="noreferrer">
          arXiv
        </a>
      ) : null}
      {p.pdfUrl?.startsWith("http://arxiv.org/") || p.pdfUrl?.startsWith("https://arxiv.org/") ? (
        <>
          {" · "}
          <a href={p.pdfUrl.replace(/^http:/, "https:")} target="_blank" rel="noreferrer">
            PDF
          </a>
        </>
      ) : null}
    </p>
  );
}
