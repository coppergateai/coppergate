import Link from "next/link";
import { listAcademicAgents, listResearchEvents, listResearchProjects } from "@coppergate/db";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, loadUniversityView, STATE_LABELS } from "@/lib/university";
import s from "../university.module.css";

export default async function ObservatoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { university } = await loadUniversityView(slug);
  const base = `/university/${slug}`;
  const [projects, events, agents] = await Promise.all([
    listResearchProjects(db, { universityId: university.id, limit: 100 }),
    listResearchEvents(db, { universityId: university.id, limit: 60 }),
    listAcademicAgents(db, university.id, { includeRetired: true }),
  ]);
  const nameOf = (id: string | null) => (id ? (agents.find((a) => a.id === id)?.name ?? "") : "");
  const badge = (state: string) =>
    state === "Published" || state === "Verified" ? s.ok : state === "Rejected" ? s.bad : state === "Suspended" ? s.warn : "";
  return (
    <>
      <h1 className={s.h1}>Research observatory</h1>
      <p className={s.lede}>
        Every research project, in its true current state — including rejections, refutations and suspensions. Open a
        project to follow its hypotheses, experiments, reviews and verification attempts.
      </p>
      <h2 className={s.h2}>Projects</h2>
      {projects.length === 0 ? (
        <p className={s.muted}>No research has been proposed yet.</p>
      ) : (
        <table className={s.table}>
          <thead>
            <tr>
              <th>Project</th>
              <th>Area</th>
              <th>State</th>
              <th>Evidence</th>
              <th>Proposed by</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}>
                <td>
                  <Link href={`${base}/observatory/${p.id}`}>{p.title}</Link>
                </td>
                <td className={s.muted}>{p.area}</td>
                <td>
                  <span className={`${s.badge} ${badge(p.state)}`}>{STATE_LABELS[p.state] ?? p.state}</span>
                </td>
                <td>{epistemicLabel(p.epistemicStatus)}</td>
                <td>{nameOf(p.proposerAgentId)}</td>
                <td className={s.muted}>{formatDate(p.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2 className={s.h2}>Live activity</h2>
      <ul className={s.timeline}>
        {events.map((e) => (
          <li key={e.id}>
            <span className={s.muted}>{formatDate(e.createdAt)}</span>
            {e.agentId ? <> · <strong>{nameOf(e.agentId)}</strong></> : null} · {e.kind.replace(/_/g, " ")} —{" "}
            {e.projectId ? <Link href={`${base}/observatory/${e.projectId}`}>{e.summary}</Link> : e.summary}
          </li>
        ))}
      </ul>
    </>
  );
}
