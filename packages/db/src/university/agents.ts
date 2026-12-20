/**
 * Persistent academic agents: profile, academic record, rank progression,
 * relationships, and admin-only model/status changes.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  ACADEMIC_RANKS,
  rankSupportedBy,
  type AcademicRank,
  type ContributionRecord,
} from "@coppergate/university";
import type { Database } from "../client.js";
import {
  academicAgents,
  agentRelationships,
  peerReviews,
  researchCandidates,
  researchProjectMembers,
  researchProjects,
  verificationRuns,
  type AcademicAgentRow,
} from "./schema.js";
import { recordInstitutionalDecision, UniversityError } from "./institution.js";
import { appendResearchEvent } from "./research.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

export async function listAcademicAgents(
  db: DbOrTx,
  universityId: string,
  opts: { includeRetired?: boolean } = {},
): Promise<AcademicAgentRow[]> {
  const conds = [eq(academicAgents.universityId, universityId)];
  if (!opts.includeRetired) conds.push(inArray(academicAgents.status, ["active", "suspended"]));
  return db.select().from(academicAgents).where(and(...conds)).orderBy(asc(academicAgents.name));
}

export async function getAcademicAgent(db: DbOrTx, agentId: string): Promise<AcademicAgentRow | null> {
  const [a] = await db.select().from(academicAgents).where(eq(academicAgents.id, agentId));
  return a ?? null;
}

/**
 * Academic record from persisted evidence only.
 * - formallyVerified: authored candidates with a passing lean4 run.
 * - reviewedEmpirical: authored candidates with a passing non-lean run whose
 *   project reached Verified/Published.
 * - accurateReviews: reviews whose outcome agreed with the eventual
 *   verification result for that candidate (Accept ↔ passed, Reject/Major ↔ failed).
 */
export async function getContributionRecord(db: DbOrTx, agentId: string): Promise<ContributionRecord> {
  const [row] = await db.execute<{ fv: number; emp: number; acc: number }>(sql`
    select
      (select count(distinct c.id)::int from research_candidates c
         join verification_runs v on v.candidate_id = c.id
        where c.author_agent_id = ${agentId} and v.method = 'lean4' and v.status = 'passed') as fv,
      (select count(distinct c.id)::int from research_candidates c
         join verification_runs v on v.candidate_id = c.id
         join research_projects p on p.id = c.project_id
        where c.author_agent_id = ${agentId} and v.method <> 'lean4' and v.status = 'passed'
          and p.state in ('Verified','Published')
          and not exists (select 1 from verification_runs v2 where v2.candidate_id = c.id and v2.method = 'lean4' and v2.status = 'passed')) as emp,
      (select count(*)::int from peer_reviews r
        where r.reviewer_agent_id = ${agentId} and r.candidate_id is not null and (
          (r.outcome = 'Accept' and exists (select 1 from verification_runs v where v.candidate_id = r.candidate_id and v.status = 'passed'))
          or (r.outcome in ('Reject','MajorRevision') and exists (select 1 from verification_runs v where v.candidate_id = r.candidate_id and v.status in ('failed','rejected_shortcut'))
              and not exists (select 1 from verification_runs v where v.candidate_id = r.candidate_id and v.status = 'passed'))
        )) as acc
  `);
  return {
    formallyVerified: row?.fv ?? 0,
    reviewedEmpirical: row?.emp ?? 0,
    accurateReviews: row?.acc ?? 0,
  };
}

/**
 * Promote an agent when its verified record supports a higher rank. Never
 * promotes on self-report; never demotes automatically (a human can).
 */
export async function reviewAgentRank(
  db: Database,
  agentId: string,
): Promise<{ promoted: boolean; from: AcademicRank; to: AcademicRank; record: ContributionRecord }> {
  const agent = await getAcademicAgent(db, agentId);
  if (!agent) throw new UniversityError("agent_not_found", "agent not found");
  const record = await getContributionRecord(db, agentId);
  const supported = rankSupportedBy(record);
  const from = agent.rank as AcademicRank;
  // Undergraduates move on through their degree programme, not research rank review.
  if (from === "undergraduate" || ACADEMIC_RANKS.indexOf(supported) <= ACADEMIC_RANKS.indexOf(from)) {
    return { promoted: false, from, to: from, record };
  }
  await db.transaction(async (tx) => {
    await tx
      .update(academicAgents)
      .set({ rank: supported, updatedAt: new Date() })
      .where(eq(academicAgents.id, agentId));
    await recordInstitutionalDecision(tx, {
      universityId: agent.universityId,
      actorKind: "system",
      actorId: "rank-review",
      decision: "agent_promoted",
      targetType: "agent",
      targetId: agentId,
      rationale: `Verified record supports ${supported}`,
      meta: { from, to: supported, record },
    });
    await appendResearchEvent(tx, {
      universityId: agent.universityId,
      agentId,
      kind: "agent_promoted",
      summary: `${agent.name}: ${from} → ${supported}`,
      payload: { record },
    });
  });
  return { promoted: true, from, to: supported, record };
}

/** Human administrator only (checked by the caller's workspace role). */
export async function updateAgentModelConfig(
  db: Database,
  input: { agentId: string; provider: string; model: string; credentialId?: string | null; humanUserId: string },
): Promise<AcademicAgentRow> {
  return db.transaction(async (tx) => {
    const [a] = await tx
      .update(academicAgents)
      .set({
        provider: input.provider,
        model: input.model,
        credentialId: input.credentialId ?? null,
        updatedAt: new Date(),
      })
      .where(eq(academicAgents.id, input.agentId))
      .returning();
    if (!a) throw new UniversityError("agent_not_found", "agent not found");
    await recordInstitutionalDecision(tx, {
      universityId: a.universityId,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: "agent_model_changed",
      targetType: "agent",
      targetId: a.id,
      meta: { provider: input.provider, model: input.model },
    });
    return a;
  });
}

/** Human administrator only. */
export async function setAgentStatus(
  db: Database,
  input: { agentId: string; status: "active" | "suspended" | "retired"; humanUserId: string; reason: string },
): Promise<AcademicAgentRow> {
  return db.transaction(async (tx) => {
    const [a] = await tx
      .update(academicAgents)
      .set({ status: input.status, updatedAt: new Date(), ...(input.status !== "active" ? { currentProjectId: null } : {}) })
      .where(eq(academicAgents.id, input.agentId))
      .returning();
    if (!a) throw new UniversityError("agent_not_found", "agent not found");
    await recordInstitutionalDecision(tx, {
      universityId: a.universityId,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: `agent_${input.status}`,
      targetType: "agent",
      targetId: a.id,
      rationale: input.reason,
    });
    return a;
  });
}

export async function setAgentActivity(
  db: DbOrTx,
  agentId: string,
  projectId: string | null,
): Promise<void> {
  await db
    .update(academicAgents)
    .set({ currentProjectId: projectId, updatedAt: new Date() })
    .where(eq(academicAgents.id, agentId));
}

export async function recordAgentRelationship(
  db: DbOrTx,
  input: {
    universityId: string;
    fromAgentId: string;
    toAgentId: string;
    kind: "supervises" | "collaborated_with" | "reviewed";
    projectId?: string | null;
  },
): Promise<void> {
  if (input.fromAgentId === input.toAgentId) return;
  await db.insert(agentRelationships).values({ id: crypto.randomUUID(), ...input, projectId: input.projectId ?? null });
}

/** Everything the directory profile shows, from real rows. */
export async function getAgentProfile(db: DbOrTx, agentId: string) {
  const agent = await getAcademicAgent(db, agentId);
  if (!agent) return null;
  const [record, projects, candidates, reviews, relationships] = await Promise.all([
    getContributionRecord(db, agentId),
    db
      .select({
        id: researchProjects.id,
        title: researchProjects.title,
        state: researchProjects.state,
        epistemicStatus: researchProjects.epistemicStatus,
        role: researchProjectMembers.role,
      })
      .from(researchProjectMembers)
      .innerJoin(researchProjects, eq(researchProjects.id, researchProjectMembers.projectId))
      .where(eq(researchProjectMembers.agentId, agentId)),
    db
      .select({
        id: researchCandidates.id,
        projectId: researchCandidates.projectId,
        kind: researchCandidates.kind,
        statement: researchCandidates.statement,
        status: researchCandidates.status,
        createdAt: researchCandidates.createdAt,
      })
      .from(researchCandidates)
      .where(eq(researchCandidates.authorAgentId, agentId)),
    db.select().from(peerReviews).where(eq(peerReviews.reviewerAgentId, agentId)),
    db.select().from(agentRelationships).where(eq(agentRelationships.fromAgentId, agentId)),
  ]);
  const verifications = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(verificationRuns)
    .where(eq(verificationRuns.verifierAgentId, agentId));
  return {
    agent,
    record,
    projects,
    candidates,
    failedAttempts: candidates.filter((c) => c.status === "refuted"),
    reviews,
    relationships,
    verificationsRun: verifications[0]?.n ?? 0,
  };
}
