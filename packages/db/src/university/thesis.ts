/**
 * Master's thesis data layer (docs/university/THESIS.md). Transitions are
 * guarded by @coppergate/university and applied with a compare-and-set on the
 * current state, so a restart or a second worker cannot apply one twice.
 */
import { and, asc, desc, eq, notInArray } from "drizzle-orm";
import {
  assertThesisTransition,
  assertValidCommittee,
  type CommitteeMember,
  type ThesisState,
  type ThesisTransitionContext,
  type VoteDecision,
} from "@coppergate/university";
import type { Database } from "../client.js";
import { recordInstitutionalDecision, UniversityError } from "./institution.js";
import { recordEducationEvent } from "./education.js";
import { programEnrollments } from "./education-schema.js";
import { academicAgents } from "./schema.js";
import { theses, thesisCommitteeMembers, thesisVotes, type Thesis } from "./thesis-schema.js";

export async function getOpenThesis(db: Database, studentAgentId: string): Promise<Thesis | null> {
  const [row] = await db
    .select()
    .from(theses)
    .where(and(eq(theses.studentAgentId, studentAgentId), notInArray(theses.state, ["failed", "withdrawn"])));
  return row ?? null;
}

export async function getThesis(db: Database, thesisId: string): Promise<Thesis | null> {
  const [row] = await db.select().from(theses).where(eq(theses.id, thesisId));
  return row ?? null;
}

export async function listTheses(db: Database, universityId: string) {
  return db
    .select({ thesis: theses, studentName: academicAgents.name })
    .from(theses)
    .innerJoin(academicAgents, eq(academicAgents.id, theses.studentAgentId))
    .where(eq(theses.universityId, universityId))
    .orderBy(desc(theses.createdAt));
}

/** The student chooses an advisor; this opens the thesis. Null if one is already open. */
export async function startThesis(
  db: Database,
  input: { universityId: string; programId: string; studentAgentId: string; advisorAgentId: string },
): Promise<Thesis | null> {
  const [row] = await db
    .insert(theses)
    .values({ id: crypto.randomUUID(), ...input, state: "advisor_selected" })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

/** Compare-and-set state change, checked against the pure transition guard. */
export async function transitionThesis(
  db: Database,
  input: {
    thesisId: string;
    from: ThesisState;
    to: ThesisState;
    ctx?: ThesisTransitionContext;
    patch?: Partial<Omit<typeof theses.$inferInsert, "id" | "state">>;
  },
): Promise<Thesis> {
  assertThesisTransition(input.from, input.to, input.ctx ?? {});
  const [row] = await db
    .update(theses)
    .set({ ...(input.patch ?? {}), state: input.to, updatedAt: new Date() })
    .where(and(eq(theses.id, input.thesisId), eq(theses.state, input.from)))
    .returning();
  if (!row) throw new UniversityError("thesis_state_changed", `thesis is no longer ${input.from}`);
  // A thesis that goes back to the proposal stage gets a fresh committee.
  if (input.to === "advisor_selected") await db.delete(thesisCommitteeMembers).where(eq(thesisCommitteeMembers.thesisId, input.thesisId));
  return row;
}

/** The proposal goes to a committee chaired by the advisor. */
export async function submitThesisProposal(
  db: Database,
  input: {
    thesis: Thesis;
    projectId: string;
    title: string;
    proposal: string;
    committee: readonly CommitteeMember[];
    projectAuthorIds: readonly string[];
  },
): Promise<Thesis> {
  assertValidCommittee({
    studentAgentId: input.thesis.studentAgentId,
    advisorAgentId: input.thesis.advisorAgentId,
    members: input.committee,
    projectAuthorIds: input.projectAuthorIds,
  });
  return db.transaction(async (tx) => {
    await tx.delete(thesisCommitteeMembers).where(eq(thesisCommitteeMembers.thesisId, input.thesis.id));
    await tx.insert(thesisCommitteeMembers).values(input.committee.map((m) => ({ thesisId: input.thesis.id, agentId: m.agentId, role: m.role })));
    const [row] = await tx
      .update(theses)
      .set({
        state: "proposal_submitted",
        projectId: input.projectId,
        title: input.title,
        proposal: input.proposal,
        proposalAttempts: input.thesis.proposalAttempts + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(theses.id, input.thesis.id), eq(theses.state, "advisor_selected")))
      .returning();
    if (!row) throw new UniversityError("thesis_state_changed", "thesis is no longer awaiting a proposal");
    return row;
  });
}

export async function listThesisCommittee(db: Database, thesisId: string) {
  return db
    .select({ agentId: thesisCommitteeMembers.agentId, role: thesisCommitteeMembers.role, name: academicAgents.name })
    .from(thesisCommitteeMembers)
    .innerJoin(academicAgents, eq(academicAgents.id, thesisCommitteeMembers.agentId))
    .where(eq(thesisCommitteeMembers.thesisId, thesisId))
    .orderBy(asc(thesisCommitteeMembers.role), asc(academicAgents.name));
}

export async function recordThesisVote(
  db: Database,
  input: { thesisId: string; agentId: string; stage: "proposal" | "defense"; attempt: number; decision: VoteDecision; reasons: string[] },
): Promise<boolean> {
  const [member] = await db
    .select()
    .from(thesisCommitteeMembers)
    .where(and(eq(thesisCommitteeMembers.thesisId, input.thesisId), eq(thesisCommitteeMembers.agentId, input.agentId)));
  if (!member) throw new UniversityError("not_on_committee", "only committee members vote on a thesis");
  const rows = await db
    .insert(thesisVotes)
    .values({ id: crypto.randomUUID(), ...input })
    .onConflictDoNothing()
    .returning({ id: thesisVotes.id });
  return rows.length > 0;
}

export async function listThesisVotes(db: Database, input: { thesisId: string; stage: "proposal" | "defense"; attempt: number }) {
  return db
    .select()
    .from(thesisVotes)
    .where(and(eq(thesisVotes.thesisId, input.thesisId), eq(thesisVotes.stage, input.stage), eq(thesisVotes.attempt, input.attempt)));
}

/**
 * Conferring the degree is a human decision, and only for a thesis that
 * passed its defence. Marks the programme enrollment graduated.
 */
export async function conferMasterDegree(
  db: Database,
  input: { universityId: string; thesisId: string; humanActorId: string; humanUserId?: string | null },
): Promise<Thesis> {
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(theses).where(and(eq(theses.id, input.thesisId), eq(theses.universityId, input.universityId)));
    if (!t) throw new UniversityError("thesis_not_found", "thesis not found");
    if (t.state !== "passed") throw new UniversityError("thesis_not_passed", "only a thesis that passed its defence can earn a degree");
    if (t.conferredAt) return t;
    const now = new Date();
    const [row] = await tx.update(theses).set({ conferredBy: input.humanActorId, conferredAt: now, updatedAt: now }).where(eq(theses.id, t.id)).returning();
    await tx
      .update(programEnrollments)
      .set({ state: "graduated", graduatedAt: now, graduationApprovedBy: input.humanUserId ?? null })
      .where(and(eq(programEnrollments.programId, t.programId), eq(programEnrollments.studentAgentId, t.studentAgentId)));
    await recordInstitutionalDecision(tx, {
      universityId: input.universityId,
      actorKind: "human",
      actorId: input.humanActorId,
      decision: "confer_master_degree",
      targetType: "thesis",
      targetId: t.id,
      rationale: `Degree conferred for "${t.title}"`,
    });
    await recordEducationEvent(tx as unknown as Database, {
      universityId: input.universityId,
      actorAgentId: t.studentAgentId,
      kind: "thesis_degree_conferred",
      summary: `Master's degree conferred for "${t.title}"`,
      payload: { thesisId: t.id },
    });
    return row!;
  });
}
