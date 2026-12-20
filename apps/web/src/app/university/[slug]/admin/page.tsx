import { notFound } from "next/navigation";
import {
  getRootGrant,
  listCourses,
  llmSpendThisMonth,
  listAcademicAgents,
  listGrants,
  listInstitutionalDecisions,
  listResearchProjects,
  listResearchTransitions,
} from "@coppergate/db";
import { DEFAULT_RESEARCH_LIMITS, monthlyCapFromLimits } from "@coppergate/university";
import { db } from "@/lib/db";
import { formatDate, formatMicros, loadUniversityView } from "@/lib/university";
import s from "../university.module.css";
import { AdminControls } from "./admin-controls";

export default async function AdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const view = await loadUniversityView(slug);
  if (!view.isOwner) notFound();
  const { university } = view;
  const [agents, root, grants, decisions, suspendedProjects, courses, llmSpent] = await Promise.all([
    listAcademicAgents(db, university.id, { includeRetired: true }),
    getRootGrant(db, university.id),
    listGrants(db, university.id),
    listInstitutionalDecisions(db, university.id, 100),
    listResearchProjects(db, { universityId: university.id, states: ["Suspended"] }),
    listCourses(db, university.id),
    llmSpendThisMonth(db, { universityId: university.id }),
  ]);
  const suspended = await Promise.all(
    suspendedProjects.map(async (p) => {
      const t = await listResearchTransitions(db, p.id);
      return { id: p.id, title: p.title, reason: t[t.length - 1]?.reason ?? "" };
    }),
  );
  const stored = university.limits as Record<string, number>;
  const limits = Object.fromEntries(
    Object.entries(DEFAULT_RESEARCH_LIMITS).map(([k, v]) => [k, typeof stored[k] === "number" ? stored[k] : v]),
  ) as Record<string, number>;
  return (
    <>
      <h1 className={s.h1}>Administration</h1>
      <p className={s.lede}>
        Human administrators keep ultimate control: global spending, infrastructure, external communication, security
        policy and emergency shutdown. Agents cannot change any of these.
      </p>
      <AdminControls
        workspaceId={view.workspaceId}
        state={university.state}
        isPublic={view.isPublic}
        budgetUsd={(root?.capMicros ?? 0) / 1_000_000}
        limits={limits}
        agents={agents.map((a) => ({ id: a.id, name: a.name, role: a.role, provider: a.provider, model: a.model, status: a.status }))}
        suspended={suspended}
        courses={courses.map((c) => ({ id: c.id, code: c.code, title: c.title, state: c.state, credits: c.credits }))}
        undergraduates={agents.filter((a) => a.rank === "undergraduate").map((a) => a.name)}
        llm={{ monthlyCapUsd: monthlyCapFromLimits(university.limits) / 1_000_000, spentThisMonthUsd: llmSpent / 1_000_000 }}
      />

      <h2 className={s.h2}>Research budgets</h2>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Scope</th>
            <th>Title</th>
            <th>Spent</th>
            <th>Cap</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {grants.map((g) => (
            <tr key={g.id}>
              <td>{g.scope}</td>
              <td>{g.title}</td>
              <td>{formatMicros(g.spentMicros)}</td>
              <td>{formatMicros(g.capMicros)}</td>
              <td>{g.status}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className={s.h2}>Audit log</h2>
      <table className={s.table}>
        <thead>
          <tr>
            <th>When</th>
            <th>Actor</th>
            <th>Decision</th>
            <th>Target</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {decisions.map((d) => (
            <tr key={d.id}>
              <td className={s.muted}>{formatDate(d.createdAt)}</td>
              <td>
                {d.actorKind}:{d.actorId.slice(0, 18)}
              </td>
              <td>{d.decision.replace(/_/g, " ")}</td>
              <td className={s.muted}>
                {d.targetType ?? ""} {d.targetId?.slice(0, 8) ?? ""}
              </td>
              <td className={s.muted}>{d.rationale || JSON.stringify(d.meta).slice(0, 120)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
