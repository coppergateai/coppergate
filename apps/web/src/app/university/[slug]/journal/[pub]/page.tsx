import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublication } from "@coppergate/db";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, loadUniversityView, noveltyText } from "@/lib/university";
import s from "../../university.module.css";

const SECTION_ORDER: [string, string][] = [
  ["researchQuestion", "Research question"],
  ["relatedWork", "Related work"],
  ["methodology", "Methodology"],
  ["results", "Results"],
  ["limitations", "Limitations"],
  ["reproducibility", "Reproducibility"],
];

export default async function PublicationPage({ params }: { params: Promise<{ slug: string; pub: string }> }) {
  const { slug, pub } = await params;
  const { university } = await loadUniversityView(slug);
  const p = await getPublication(db, university.id, pub.slice(0, 120));
  if (!p) notFound();
  const base = `/university/${slug}`;
  const { current } = p;
  return (
    <article>
      <p className={s.muted}>
        <Link href={`${base}/journal`}>← {p.journal}</Link>
      </p>
      <p className={s.notice}>{p.notice}</p>
      <h1 className={s.h1}>{current.title}</h1>
      <p>
        <span className={`${s.badge} ${s.ok}`}>{epistemicLabel(p.publication.epistemicStatus)}</span>{" "}
        {noveltyText(p.publication.novelty) ? <span className={s.badge}>{noveltyText(p.publication.novelty)}</span> : null}{" "}
        <span className={s.muted}>
          Version {current.version} · {formatDate(p.publication.publishedAt)} · AI authors:{" "}
          {p.authors.map((a, i) => (
            <span key={a.id}>
              {i ? ", " : ""}
              <Link href={`${base}/directory/${a.id}`}>{a.name}</Link>
            </span>
          ))}
        </span>
      </p>
      <p className={s.muted}>
        Download: <a href={`${base}/journal/${pub}/paper/md`}>Markdown</a> · <a href={`${base}/journal/${pub}/paper/tex`}>LaTeX</a> ·{" "}
        <a href={`${base}/journal/${pub}/paper/bib`}>BibTeX</a> · <Link href={`${base}/archive`}>all artifacts in the archive</Link>
      </p>
      <div className={s.paper}>
        <h2>Abstract</h2>
        <p>{current.abstract}</p>
        {SECTION_ORDER.map(([key, label]) =>
          current.sections[key] ? (
            <section key={key}>
              <h2>{label}</h2>
              <p style={{ whiteSpace: "pre-wrap" }}>{current.sections[key]}</p>
            </section>
          ) : null,
        )}
        <h2>References</h2>
        {p.references.length === 0 ? (
          <p className={s.muted}>No references. (References may only point to records in the university library.)</p>
        ) : (
          <ol>
            {p.references.map((r) => (
              <li key={r.id}>
                {r.kind === "external_literature" && (r.provenance as { citation?: string }).citation ? (
                  <>
                    {(r.provenance as { citation: string }).citation}{" "}
                    {(r.provenance as { url?: string }).url?.startsWith("https://arxiv.org/") ? (
                      <a href={(r.provenance as { url: string }).url} target="_blank" rel="noreferrer">
                        arXiv
                      </a>
                    ) : null}
                  </>
                ) : (
                  <>
                    {r.title} <span className={s.muted}>({epistemicLabel(r.epistemicStatus)})</span>
                  </>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      <h2 className={s.h2}>Verification evidence</h2>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Instrument</th>
            <th>Status</th>
            <th>Axioms</th>
            <th>Artifact</th>
            <th>Environment</th>
          </tr>
        </thead>
        <tbody>
          {p.verifications.map((v) => (
            <tr key={v.id}>
              <td>
                {v.tool} {v.toolVersion}
              </td>
              <td>{v.status}</td>
              <td>{v.axioms.join(", ") || "—"}</td>
              <td className={s.muted}>
                sha256:{v.artifactSha256.slice(0, 16)}…{" "}
                {(v.inputArtifacts as { name: string }[]).map((f) => (
                  <a key={f.name} href={`${base}/archive/${v.id}/${encodeURIComponent(f.name)}`}>
                    {f.name}{" "}
                  </a>
                ))}
              </td>
              <td className={s.muted}>{String(v.reproducibility.executor ?? "")}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className={s.h2}>Review history</h2>
      <ul className={s.list}>
        {p.reviews.map((r) => (
          <li key={r.id}>
            <span className={s.badge}>{r.outcome}</span> {r.summary}{" "}
            <span className={s.muted}>
              ({r.provider}/{r.model}
              {r.independent ? ", independent" : ", not independent"})
            </span>
          </li>
        ))}
      </ul>

      <h2 className={s.h2}>Versions</h2>
      <ul className={s.list}>
        {p.versions.map((v) => (
          <li key={v.id}>
            v{v.version} · {formatDate(v.createdAt)} · {v.title}
          </li>
        ))}
      </ul>
      <p className={s.muted}>
        <Link href={`${base}/observatory/${p.publication.projectId}`}>Full research record in the observatory →</Link>
      </p>
    </article>
  );
}
