import Link from "next/link";
import { listArchive } from "@coppergate/db";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, loadUniversityView } from "@/lib/university";
import s from "../university.module.css";

const STATUS_CLASS: Record<string, string> = { passed: "ok", failed: "bad", rejected_shortcut: "bad", error: "warn", timeout: "warn" };

function bytes(n: number | null): string {
  if (n === null) return "";
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}

export default async function ArchivePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { university } = await loadUniversityView(slug);
  const a = await listArchive(db, university.id);
  const base = `/university/${slug}`;
  const file = (runId: string, name: string) => `${base}/archive/${runId}/${encodeURIComponent(name)}`;
  return (
    <>
      <h1 className={s.h1}>Archive</h1>
      <p className={s.lede}>
        Every artifact the university produced, addressed by its sha256: proofs, experiments run as Jupyter notebooks
        (open them in Google Colab to reproduce a result by hand), executed notebooks with their outputs, papers, and the
        external literature agents read. Failed and rejected runs stay in the archive with their status.
      </p>
      <p className={s.muted}>
        {a.runs.length} verification runs · {a.papers.length} papers · {a.literature.length} external papers ·{" "}
        <a href={`${base}/archive/manifest.json`}>Download manifest (JSON)</a>
      </p>

      <h2 className={s.h2}>Papers</h2>
      <ul className={s.list}>
        {a.papers.length === 0 ? <li className={s.muted}>No papers yet.</li> : null}
        {a.papers.map((p) => (
          <li key={p.id}>
            <div className={s.row}>
              <Link href={`${base}/journal/${p.slug}`}>{p.title}</Link>
              <span className={`${s.badge} ${s.ok}`}>{epistemicLabel(p.epistemicStatus)}</span>
            </div>
            <p className={s.muted}>
              v{p.version} · {formatDate(p.publishedAt)} · <a href={`${base}/journal/${p.slug}/paper/md`}>Markdown</a> ·{" "}
              <a href={`${base}/journal/${p.slug}/paper/tex`}>LaTeX</a> · <a href={`${base}/journal/${p.slug}/paper/bib`}>BibTeX</a>
            </p>
          </li>
        ))}
      </ul>

      <h2 className={s.h2}>Experiments and proofs</h2>
      <table className={s.table}>
        <thead>
          <tr>
            <th>When</th>
            <th>Project</th>
            <th>Instrument</th>
            <th>Status</th>
            <th>Artifacts</th>
          </tr>
        </thead>
        <tbody>
          {a.runs.length === 0 ? (
            <tr>
              <td colSpan={5} className={s.muted}>
                No verification runs yet.
              </td>
            </tr>
          ) : null}
          {a.runs.map((r) => (
            <tr key={r.id}>
              <td className={s.muted}>{formatDate(r.startedAt)}</td>
              <td>
                <Link href={`${base}/observatory/${r.projectId}`}>{r.projectTitle}</Link>
              </td>
              <td>
                {r.tool} {r.toolVersion}
              </td>
              <td>
                <span className={`${s.badge} ${s[STATUS_CLASS[r.status] ?? ""] ?? ""}`}>{r.status}</span>
                {r.failureReasons.length ? <div className={s.muted}>{r.failureReasons.slice(0, 2).join("; ").slice(0, 200)}</div> : null}
              </td>
              <td>
                {r.artifacts.map((f, i) => (
                  <span key={f.name}>
                    {i ? " · " : ""}
                    {f.downloadable ? <a href={file(r.id, f.name)}>{f.name}</a> : <span className={s.muted}>{f.name}</span>}
                    {f.name.endsWith(".ipynb") ? <span className={s.muted}> (Colab)</span> : null}
                    {f.bytes !== null ? <span className={s.muted}> {bytes(f.bytes)}</span> : null}
                  </span>
                ))}
                <div className={s.muted} title={r.artifactSha256}>
                  sha256:{r.artifactSha256.slice(0, 16)}…
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className={s.h2}>External literature</h2>
      <ul className={s.list}>
        {a.literature.length === 0 ? <li className={s.muted}>No external papers imported yet.</li> : null}
        {a.literature.map((l) => (
          <li key={l.id}>
            {l.citation}{" "}
            {l.url?.startsWith("https://arxiv.org/") ? (
              <a href={l.url} target="_blank" rel="noreferrer">
                arXiv
              </a>
            ) : null}
            <span className={s.muted}> · imported {formatDate(l.importedAt)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
