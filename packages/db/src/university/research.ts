/**
 * Research projects: creation with duplicate detection, transactional state
 * transitions, the append-only research event stream, and lease-based claim
 * for the restart-safe scheduler.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
  ACTIVE_RESEARCH_STATES,
  assertResearchTransition,
  isResearchState,
  type ResearchState,
  type ResearchTransitionContext,
} from "@coppergate/university";
import type { Database } from "../client.js";
import {
  researchEvents,
  researchProjectMembers,
  researchProjects,
  researchTransitions,
  universities,
  type ResearchProjectRow,
} from "./schema.js";
import { UniversityError } from "./institution.js";
import { topUpProjectGrant } from "./grants.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

/** Normalise a question so trivially reworded duplicates collide. */
export function questionFingerprint(question: string): string {
  const norm = question
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}=<>+\-*/^ ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return createHash("sha256").update(norm).digest("hex");
}

export async function appendResearchEvent(
  db: DbOrTx,
  input: {
    universityId: string;
    projectId?: string | null;
    agentId?: string | null;
    kind: string;
    summary: string;
    payload?: Record<string, unknown>;
  },
): Promise<void> {
  await db.insert(researchEvents).values({
    universityId: input.universityId,
    projectId: input.projectId ?? null,
    agentId: input.agentId ?? null,
    kind: input.kind,
    summary: input.summary,
    payload: input.payload ?? {},
  });
}

export type ProposeResearchResult =
  | { created: true; project: ResearchProjectRow }
  | { created: false; duplicateOf: ResearchProjectRow };

export async function proposeResearchProject(
  db: Database,
  input: {
    universityId: string;
    departmentId: string;
    proposerAgentId: string | null;
    title: string;
    question: string;
    area: string;
    programId?: string | null;
    parentProjectId?: string | null;
  },
): Promise<ProposeResearchResult> {
  const fingerprint = questionFingerprint(input.question);
  return db.transaction(async (tx) => {
    const [u] = await tx
      .select({ approvedScope: universities.approvedScope })
      .from(universities)
      .where(eq(universities.id, input.universityId));
    if (!u) throw new UniversityError("university_not_found", "university not found");
    if (!u.approvedScope.includes(input.area)) {
      throw new UniversityError("research_out_of_scope", `area ${input.area} is not in the approved scope`);
    }
    const id = crypto.randomUUID();
    const inserted = await tx
      .insert(researchProjects)
      .values({
        id,
        universityId: input.universityId,
        departmentId: input.departmentId,
        programId: input.programId ?? null,
        parentProjectId: input.parentProjectId ?? null,
        title: input.title,
        question: input.question,
        questionFingerprint: fingerprint,
        area: input.area,
        proposerAgentId: input.proposerAgentId,
      })
      .onConflictDoNothing({
        target: [researchProjects.universityId, researchProjects.questionFingerprint],
      })
      .returning();
    if (inserted.length === 0) {
      const [dup] = await tx
        .select()
        .from(researchProjects)
        .where(
          and(
            eq(researchProjects.universityId, input.universityId),
            eq(researchProjects.questionFingerprint, fingerprint),
          ),
        );
      return { created: false as const, duplicateOf: dup! };
    }
    if (input.proposerAgentId) {
      await tx.insert(researchProjectMembers).values({
        projectId: id,
        agentId: input.proposerAgentId,
        role: "author",
      });
    }
    await appendResearchEvent(tx, {
      universityId: input.universityId,
      projectId: id,
      agentId: input.proposerAgentId,
      kind: "research_proposed",
      summary: input.title,
      payload: { question: input.question, area: input.area },
    });
    return { created: true as const, project: inserted[0]! };
  });
}

export async function getResearchProject(db: DbOrTx, id: string): Promise<ResearchProjectRow | null> {
  const [row] = await db.select().from(researchProjects).where(eq(researchProjects.id, id));
  return row ?? null;
}

/**
 * Move a project to `to` under the pure state machine's guards. Row lock +
 * transition record + event in one transaction.
 */
export async function transitionResearchProject(
  db: Database,
  input: {
    projectId: string;
    to: ResearchState;
    actor: string;
    ctx?: Omit<ResearchTransitionContext, "suspendedFrom">;
    evidence?: Record<string, unknown>;
    patch?: Partial<Pick<ResearchProjectRow, "epistemicStatus" | "novelty" | "leadAgentId">>;
    /** When set, only succeeds if the caller holds this lease. */
    leaseOwner?: string;
  },
): Promise<ResearchProjectRow> {
  return db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(researchProjects)
      .where(eq(researchProjects.id, input.projectId))
      .for("update");
    if (!p) throw new UniversityError("research_not_found", "research project not found");
    if (input.leaseOwner && p.leaseOwner !== input.leaseOwner) {
      throw new UniversityError("research_lease_lost", "lease no longer held");
    }
    if (!isResearchState(p.state)) {
      throw new UniversityError("research_state_corrupt", `unknown state ${p.state}`);
    }
    const from = p.state;
    const suspendedFrom =
      p.suspendedFrom && isResearchState(p.suspendedFrom) ? p.suspendedFrom : null;
    assertResearchTransition(from, input.to, { ...input.ctx, suspendedFrom });

    const now = new Date();
    const [updated] = await tx
      .update(researchProjects)
      .set({
        state: input.to,
        suspendedFrom: input.to === "Suspended" ? from : null,
        approvedBy: input.to === "Approved" ? (input.ctx?.approvedBy ?? null) : p.approvedBy,
        revisionCycles: input.to === "RevisionRequired" ? p.revisionCycles + 1 : p.revisionCycles,
        stepAttempts: 0,
        updatedAt: now,
        ...input.patch,
      })
      .where(eq(researchProjects.id, p.id))
      .returning();
    await tx.insert(researchTransitions).values({
      id: crypto.randomUUID(),
      universityId: p.universityId,
      projectId: p.id,
      fromState: from,
      toState: input.to,
      actor: input.actor,
      reason: input.ctx?.reason ?? null,
      evidence: input.evidence ?? {},
    });
    await appendResearchEvent(tx, {
      universityId: p.universityId,
      projectId: p.id,
      kind: "state_changed",
      summary: `${from} → ${input.to}`,
      payload: { from, to: input.to, actor: input.actor, reason: input.ctx?.reason ?? null },
    });
    return updated!;
  });
}

export async function listResearchTransitions(db: DbOrTx, projectId: string) {
  return db
    .select()
    .from(researchTransitions)
    .where(eq(researchTransitions.projectId, projectId))
    .orderBy(asc(researchTransitions.createdAt));
}

export async function listResearchEvents(
  db: DbOrTx,
  input: { universityId: string; projectId?: string; afterId?: number; limit?: number },
) {
  const conds = [eq(researchEvents.universityId, input.universityId)];
  if (input.projectId) conds.push(eq(researchEvents.projectId, input.projectId));
  if (input.afterId) conds.push(sql`${researchEvents.id} > ${input.afterId}`);
  return db
    .select()
    .from(researchEvents)
    .where(and(...conds))
    .orderBy(desc(researchEvents.id))
    .limit(input.limit ?? 100);
}

export async function listResearchProjects(
  db: DbOrTx,
  input: { universityId: string; states?: readonly ResearchState[]; limit?: number },
) {
  const conds = [eq(researchProjects.universityId, input.universityId)];
  if (input.states?.length) conds.push(inArray(researchProjects.state, [...input.states]));
  return db
    .select()
    .from(researchProjects)
    .where(and(...conds))
    .orderBy(desc(researchProjects.updatedAt))
    .limit(input.limit ?? 100);
}

/**
 * Claim the next due research project for one scheduler step. Only when the
 * university is running. Expired leases (crashed workers) are reclaimable —
 * this is what makes research survive restarts.
 */
export async function claimNextResearchStep(
  db: Database,
  input: { universityId: string; workerId: string; leaseMs: number; now?: Date },
): Promise<ResearchProjectRow | null> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [u] = await tx
      .select({ state: universities.state })
      .from(universities)
      .where(eq(universities.id, input.universityId))
      .for("share");
    if (!u || u.state !== "running") return null;
    const [candidate] = await tx
      .select({ id: researchProjects.id })
      .from(researchProjects)
      .where(
        and(
          eq(researchProjects.universityId, input.universityId),
          inArray(researchProjects.state, [...ACTIVE_RESEARCH_STATES]),
          lte(researchProjects.nextStepAt, now),
          or(isNull(researchProjects.leaseUntil), lt(researchProjects.leaseUntil, now)),
        ),
      )
      .orderBy(asc(researchProjects.nextStepAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!candidate) return null;
    const [claimed] = await tx
      .update(researchProjects)
      .set({
        leaseOwner: input.workerId,
        leaseUntil: new Date(now.getTime() + input.leaseMs),
        stepAttempts: sql`${researchProjects.stepAttempts} + 1`,
      })
      .where(eq(researchProjects.id, candidate.id))
      .returning();
    return claimed ?? null;
  });
}

export async function releaseResearchLease(
  db: DbOrTx,
  input: { projectId: string; workerId: string; nextStepAt?: Date; resetAttempts?: boolean },
): Promise<void> {
  await db
    .update(researchProjects)
    .set({
      leaseOwner: null,
      leaseUntil: null,
      nextStepAt: input.nextStepAt ?? new Date(),
      ...(input.resetAttempts ? { stepAttempts: 0 } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(researchProjects.id, input.projectId), eq(researchProjects.leaseOwner, input.workerId)));
}

export async function addProjectMember(
  db: DbOrTx,
  input: { projectId: string; agentId: string; role: "author" | "lead" | "reviewer" | "verifier" | "supervisor" },
): Promise<void> {
  await db.insert(researchProjectMembers).values(input).onConflictDoNothing();
}

export async function listProjectMembers(db: DbOrTx, projectId: string) {
  return db.select().from(researchProjectMembers).where(eq(researchProjectMembers.projectId, projectId));
}

export async function countActiveResearch(db: DbOrTx, universityId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(researchProjects)
    .where(
      and(
        eq(researchProjects.universityId, universityId),
        inArray(researchProjects.state, [...ACTIVE_RESEARCH_STATES]),
      ),
    );
  return rows[0]?.n ?? 0;
}

/**
 * Human-only resume of a suspended project (e.g. after raising the budget).
 * Resets the step attempt counter; the state machine still decides the edge.
 */
export async function resumeSuspendedProject(
  db: Database,
  input: { projectId: string; humanUserId: string; additionalGrantMicros?: number },
): Promise<ResearchProjectRow> {
  const p = await getResearchProject(db, input.projectId);
  if (!p) throw new UniversityError("research_not_found", "research project not found");
  if (p.state !== "Suspended" || !p.suspendedFrom || !isResearchState(p.suspendedFrom)) {
    throw new UniversityError("research_not_suspended", "project is not suspended");
  }
  if (input.additionalGrantMicros && input.additionalGrantMicros > 0) {
    await topUpProjectGrant(db, { projectId: p.id, amountMicros: input.additionalGrantMicros, humanUserId: input.humanUserId });
  }
  return transitionResearchProject(db, {
    projectId: p.id,
    to: p.suspendedFrom,
    actor: `human:${input.humanUserId}`,
    evidence: { resumedBy: input.humanUserId },
  });
}
