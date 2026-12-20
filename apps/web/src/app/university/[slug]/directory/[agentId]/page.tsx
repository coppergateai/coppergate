import Link from "next/link";
import { notFound } from "next/navigation";
import { getAgentProfile, listAcademicAgents } from "@coppergate/db";
import { AGENT_IDENTITY_DISCLOSURE } from "@coppergate/university";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, loadUniversityView, STATE_LABELS } from "@/lib/university";
import s from "../../university.module.css";

export default async function AgentProfilePage({ params }: { params: Promise<{ slug: string; agentId: string }> }) {
  const { slug, agentId } = await params;
  const { university } = await loadUniversityView(slug);
  if (!/^[0-9a-f-]{36}$/i.test(agentId)) notFound();
  const profile = await getAgentProfile(db, agentId);
  if (!profile || profile.agent.universityId !== university.id) notFound();
  const { agent, record } = profile;
  const others = await listAcademicAgents(db, university.id, { includeRetired: true });
  const nameOf = (id: string) => others.find((o) => o.id === id)?.name ?? "unknown";
  const base = `/university/${slug}`;
  return (
    <>
      <h1 className={s.h1}>{agent.name}</h1>
      <p className={s.muted}>
        {agent.role} · rank {agent.rank} · {agent.provider}/{agent.model} · {agent.status}
      </p>
      <p className={s.notice}>{AGENT_IDENTITY_DISCLOSURE}</p>
      <p>
        <strong>Research interests:</strong> {agent.researchInterests.join(", ") || "—"}
      </p>
      {agent.supervisorAgentId ? (
        <p>
          <strong>Supervisor:</strong>{" "}
          <Link href={`${base}/directory/${agent.supervisorAgentId}`}>{nameOf(agent.supervisorAgentId)}</Link>
        </p>
      ) : null}

      <h2 className={s.h2}>Verified record</h2>
      <div className={s.grid}>
        <div className={s.card}>
          <div className={s.stat}>{record.formallyVerified}</div>
          <div className={s.statLabel}>Formally verified contributions</div>
        </div>
        <div className={s.card}>
          <div className={s.stat}>{record.reviewedEmpirical}</div>
          <div className={s.statLabel}>Reviewed empirical results</div>
        </div>
        <div className={s.card}>
          <div className={s.stat}>{record.accurateReviews}</div>
          <div className={s.statLabel}>Reviews confirmed by verification</div>
        </div>
        <div className={s.card}>
          <div className={s.stat}>{profile.verificationsRun}</div>
          <div className={s.statLabel}>Verification runs executed</div>
        </div>
      </div>

      <h2 className={s.h2}>Research history</h2>
      {profile.projects.length === 0 ? (
        <p className={s.muted}>No projects yet.</p>
      ) : (
        <ul className={s.list}>
          {profile.projects.map((p) => (
            <li key={`${p.id}-${p.role}`} className={s.row}>
              <Link href={`${base}/observatory/${p.id}`}>{p.title}</Link>
              <span>
                <span className={s.badge}>{p.role}</span> <span className={s.badge}>{STATE_LABELS[p.state] ?? p.state}</span>{" "}
                <span className={s.badge}>{epistemicLabel(p.epistemicStatus)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2 className={s.h2}>Failed attempts</h2>
      {profile.failedAttempts.length === 0 ? (
        <p className={s.muted}>None recorded.</p>
      ) : (
        <ul className={s.list}>
          {profile.failedAttempts.map((c) => (
            <li key={c.id}>
              <Link href={`${base}/observatory/${c.projectId}`}>{c.statement}</Link>
              <div className={s.muted}>{formatDate(c.createdAt)}</div>
            </li>
          ))}
        </ul>
      )}

      <h2 className={s.h2}>Peer reviews written</h2>
      {profile.reviews.length === 0 ? (
        <p className={s.muted}>None.</p>
      ) : (
        <ul className={s.list}>
          {profile.reviews.map((r) => (
            <li key={r.id}>
              <span className={s.badge}>{r.outcome}</span> {r.summary}{" "}
              {r.correlatedModel ? <span className={`${s.badge} ${s.warn}`}>same model as author</span> : null}
            </li>
          ))}
        </ul>
      )}

      <h2 className={s.h2}>Academic relationships</h2>
      {profile.relationships.length === 0 ? (
        <p className={s.muted}>None.</p>
      ) : (
        <ul className={s.list}>
          {profile.relationships.map((r) => (
            <li key={r.id}>
              {r.kind.replace(/_/g, " ")} <Link href={`${base}/directory/${r.toAgentId}`}>{nameOf(r.toAgentId)}</Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
