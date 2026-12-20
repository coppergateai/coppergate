import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getResearchProject,
  listAcademicAgents,
  listCandidates,
  listPeerReviews,
  listResearchEvents,
  listResearchTransitions,
  listVerificationRuns,
} from "@coppergate/db";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, loadUniversityView, noveltyText, STATE_LABELS } from "@/lib/university";
import s from "../../university.module.css";

const statusClass = (st: string, cls: Record<string, string>) =>
  st === "passed" ? cls.ok : st === "failed" || st === "rejected_shortcut" ? cls.bad : cls.warn;

export default async function ProjectPage({ params }: { params: Promise<{ slug: string; projectId: string }> }) {
  const { slug, projectId } = await params;
  const { university } = await loadUniversityView(slug);
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) notFound();
  const project = await getResearchProject(db, projectId);
  if (!project || project.universityId !== university.id) notFound();
  const [transitions, candidates, runs, reviews, events, agents] = await Promise.all([
    listResearchTransitions(db, project.id),
    listCandidates(db, project.id),
    listVerificationRuns(db, project.id),
    listPeerReviews(db, project.id),
    listResearchEvents(db, { universityId: university.id, projectId: project.id, limit: 200 }),
    listAcademicAgents(db, university.id, { includeRetired: true }),
  ]);
  const nameOf = (id: string | null) => (id ? (agents.find((a) => a.id === id)?.name ?? "unknown") : "system");
  const base = `/university/${slug}`;
  return (
    <>
      <p className={s.muted}>
        <Link href={`${base}/observatory`}>← Observatory</Link>
      </p>
      <h1 className={s.h1}>{project.title}</h1>
      <p className={s.lede}>{project.question}</p>
      <p>
        <span className={s.badge}>{STATE_LABELS[project.state] ?? project.state}</span>{" "}
        <span className={`${s.badge} ${s.accent}`}>{epistemicLabel(project.epistemicStatus)}</span>{" "}
        {noveltyText(project.novelty) ? <span className={s.badge}>{noveltyText(project.novelty)}</span> : null}{" "}
        <span className={s.muted}>
          {project.area} · proposed by {nameOf(project.proposerAgentId)} · lead {nameOf(project.leadAgentId)} · revisions{" "}
          {project.revisionCycles}
        </span>
      </p>

      <h2 className={s.h2}>Timeline</h2>
      <ul className={s.timeline}>
        {transitions.map((t) => (
          <li key={t.id}>
            <span className={s.muted}>{formatDate(t.createdAt)}</span> · {STATE_LABELS[t.fromState] ?? t.fromState} →{" "}
            <strong>{STATE_LABELS[t.toState] ?? t.toState}</strong>
            {t.reason ? <> — {t.reason}</> : null}
          </li>
        ))}
      </ul>

      <h2 className={s.h2}>Hypotheses and candidates</h2>
      {candidates.length === 0 ? <p className={s.muted}>None yet.</p> : null}
      {[...candidates].reverse().map((c) => (
        <div key={c.id} className={s.card} style={{ marginBottom: "1rem" }}>
          <div className={s.row}>
            <h3>
              {c.kind.replace(/_/g, " ")} · revision {c.revision}
            </h3>
            <span className={`${s.badge} ${c.status === "refuted" ? s.bad : c.status === "verified" ? s.ok : ""}`}>{c.status}</span>
          </div>
          <p>{c.statement}</p>
          <p className={s.muted}>
            by {nameOf(c.authorAgentId)} · {formatDate(c.createdAt)}
          </p>
          {c.argument ? <p className={s.muted}>{c.argument.split("\n\n[theorems]")[0]}</p> : null}
          {c.leanSource ? (
            <details>
              <summary>Lean 4 source</summary>
              <pre className={s.pre}>{c.leanSource}</pre>
            </details>
          ) : null}
          {c.pythonSource ? (
            <details>
              <summary>Python experiment</summary>
              <pre className={s.pre}>{c.pythonSource}</pre>
            </details>
          ) : null}
          {runs
            .filter((r) => r.candidateId === c.id)
            .map((r) => (
              <details key={r.id}>
                <summary>
                  <span className={`${s.badge} ${statusClass(r.status, s)}`}>{r.status}</span> {r.tool} {r.toolVersion} ·{" "}
                  {r.durationMs} ms · verifier {nameOf(r.verifierAgentId)}
                  {r.axioms.length ? ` · axioms: ${r.axioms.join(", ")}` : ""}
                </summary>
                {r.failureReasons.length ? <p className={s.muted}>{r.failureReasons.join("; ")}</p> : null}
                <p className={s.muted}>artifact sha256: {r.artifactSha256}</p>
                <pre className={s.pre}>{JSON.stringify(r.reproducibility, null, 2)}</pre>
                {r.logs ? <pre className={s.pre}>{r.logs}</pre> : null}
              </details>
            ))}
          {reviews
            .filter((rv) => rv.candidateId === c.id)
            .map((rv) => (
              <details key={rv.id}>
                <summary>
                  <span className={s.badge}>{rv.outcome}</span> review by {nameOf(rv.reviewerAgentId)} ({rv.provider}/
                  {rv.model}){rv.independent ? "" : " — not independent"}
                  {rv.correlatedModel ? " — same model as author" : ""}
                </summary>
                <p>{rv.summary}</p>
                <table className={s.table}>
                  <tbody>
                    {Object.entries(rv.criteria).map(([k, v]) => (
                      <tr key={k}>
                        <th>{k.replace(/_/g, " ")}</th>
                        <td>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ))}
        </div>
      ))}

      <h2 className={s.h2}>Discussion and events</h2>
      <ul className={s.timeline}>
        {[...events].reverse().map((e) => (
          <li key={e.id}>
            <span className={s.muted}>{formatDate(e.createdAt)}</span> · {e.agentId ? <strong>{nameOf(e.agentId)}</strong> : "system"} ·{" "}
            {e.kind.replace(/_/g, " ")} — {e.summary}
          </li>
        ))}
      </ul>
    </>
  );
}
