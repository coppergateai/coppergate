/**
 * Candidates, verification runs and peer reviews — the evidence behind every
 * claim — plus the evidence-derived epistemic status of a project.
 */
import { and, desc, eq } from "drizzle-orm";
import {
  aggregateReviews,
  assertNotSelfDealing,
  assertRoleCan,
  checkReviewerIndependence,
  deriveEpistemicStatus,
  isAcademicRole,
  isReviewOutcome,
  type EpistemicStatus,
  type ReviewDecision,
  type ReviewOutcome,
  type VerificationMethod,
  type VerificationStatus,
} from "@coppergate/university";
import type { Database } from "../client.js";
import {
  academicAgents,
  peerReviews,
  researchCandidates,
  verificationRuns,
  type PeerReviewRow,
  type ResearchCandidateRow,
  type VerificationRunRow,
} from "./schema.js";
import { UniversityError } from "./institution.js";
import { addProjectMember, appendResearchEvent } from "./research.js";
import { recordAgentRelationship } from "./agents.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

async function agentOrThrow(db: DbOrTx, id: string) {
  const [a] = await db.select().from(academicAgents).where(eq(academicAgents.id, id));
  if (!a) throw new UniversityError("agent_not_found", "agent not found");
  if (a.status !== "active") throw new UniversityError("agent_inactive", `agent is ${a.status}`);
  if (!isAcademicRole(a.role)) throw new UniversityError("agent_role_invalid", a.role);
  return { ...a, role: a.role };
}

export async function submitCandidate(
  db: DbOrTx,
  input: {
    universityId: string;
    projectId: string;
    authorAgentId: string;
    kind: "hypothesis" | "proof" | "experiment" | "counterexample" | "informal_argument";
    statement: string;
    argument?: string;
    leanSource?: string | null;
    pythonSource?: string | null;
    artifactSha256?: string | null;
    revision?: number;
  },
): Promise<ResearchCandidateRow> {
  const author = await agentOrThrow(db, input.authorAgentId);
  assertRoleCan(author.role, input.kind === "hypothesis" ? "formulate_hypothesis" : "conduct_research");
  const [c] = await db
    .insert(researchCandidates)
    .values({
      id: crypto.randomUUID(),
      universityId: input.universityId,
      projectId: input.projectId,
      authorAgentId: input.authorAgentId,
      kind: input.kind,
      statement: input.statement,
      argument: input.argument ?? "",
      leanSource: input.leanSource ?? null,
      pythonSource: input.pythonSource ?? null,
      artifactSha256: input.artifactSha256 ?? null,
      revision: input.revision ?? 0,
    })
    .returning();
  await addProjectMember(db, { projectId: input.projectId, agentId: input.authorAgentId, role: "author" });
  await appendResearchEvent(db, {
    universityId: input.universityId,
    projectId: input.projectId,
    agentId: input.authorAgentId,
    kind: `candidate_${input.kind}`,
    summary: input.statement.slice(0, 240),
    payload: { candidateId: c!.id, revision: c!.revision },
  });
  return c!;
}

export async function setCandidateStatus(
  db: DbOrTx,
  candidateId: string,
  status: "submitted" | "verified" | "refuted" | "superseded",
): Promise<void> {
  await db.update(researchCandidates).set({ status }).where(eq(researchCandidates.id, candidateId));
}

export async function listCandidates(db: DbOrTx, projectId: string) {
  return db
    .select()
    .from(researchCandidates)
    .where(eq(researchCandidates.projectId, projectId))
    .orderBy(desc(researchCandidates.createdAt));
}

export type VerificationRecordInput = {
  universityId: string;
  projectId: string;
  candidateId: string;
  verifierAgentId: string;
  method: VerificationMethod;
  tool: string;
  toolVersion: string;
  status: VerificationStatus;
  artifactSha256: string;
  inputArtifacts: unknown[];
  outputArtifacts: unknown[];
  logs: string;
  reproducibility: Record<string, unknown>;
  failureReasons: string[];
  axioms: string[];
  durationMs: number;
  startedAt: Date;
  finishedAt: Date;
};

/** Persist an instrument result. Verifiers cannot verify their own work. */
export async function recordVerificationRun(
  db: DbOrTx,
  input: VerificationRecordInput,
): Promise<VerificationRunRow> {
  const verifier = await agentOrThrow(db, input.verifierAgentId);
  assertRoleCan(verifier.role, "run_verification");
  const [cand] = await db.select().from(researchCandidates).where(eq(researchCandidates.id, input.candidateId));
  if (!cand) throw new UniversityError("candidate_not_found", "candidate not found");
  assertNotSelfDealing({
    actorAgentId: verifier.id,
    action: "run_verification",
    authorAgentIds: cand.authorAgentId ? [cand.authorAgentId] : [],
  });
  if (input.status === "passed" && input.failureReasons.length > 0) {
    throw new UniversityError("verification_inconsistent", "a passed run cannot carry failure reasons");
  }
  const [row] = await db
    .insert(verificationRuns)
    .values({ id: crypto.randomUUID(), ...input })
    .returning();
  await addProjectMember(db, { projectId: input.projectId, agentId: verifier.id, role: "verifier" });
  await appendResearchEvent(db, {
    universityId: input.universityId,
    projectId: input.projectId,
    agentId: verifier.id,
    kind: input.status === "passed" ? "verification_passed" : "verification_failed",
    summary: `${input.tool} ${input.toolVersion}: ${input.status}${input.failureReasons.length ? ` — ${input.failureReasons.join("; ")}` : ""}`,
    payload: { verificationId: row!.id, candidateId: input.candidateId, method: input.method },
  });
  return row!;
}

export async function listVerificationRuns(db: DbOrTx, projectId: string) {
  return db
    .select()
    .from(verificationRuns)
    .where(eq(verificationRuns.projectId, projectId))
    .orderBy(desc(verificationRuns.startedAt));
}

export async function getVerificationRun(db: DbOrTx, id: string) {
  const [v] = await db.select().from(verificationRuns).where(eq(verificationRuns.id, id));
  return v ?? null;
}

/**
 * Record a peer review. Self-review is refused outright; independence and
 * model correlation are computed here, not supplied by the caller.
 */
export async function recordPeerReview(
  db: DbOrTx,
  input: {
    universityId: string;
    projectId: string;
    candidateId: string;
    reviewerAgentId: string;
    outcome: ReviewOutcome;
    criteria: Record<string, string>;
    summary: string;
  },
): Promise<PeerReviewRow> {
  if (!isReviewOutcome(input.outcome)) {
    throw new UniversityError("review_invalid_outcome", input.outcome);
  }
  const reviewer = await agentOrThrow(db, input.reviewerAgentId);
  assertRoleCan(reviewer.role, "peer_review");
  const [cand] = await db.select().from(researchCandidates).where(eq(researchCandidates.id, input.candidateId));
  if (!cand) throw new UniversityError("candidate_not_found", "candidate not found");
  const authors = cand.authorAgentId
    ? await db.select().from(academicAgents).where(eq(academicAgents.id, cand.authorAgentId))
    : [];
  assertNotSelfDealing({
    actorAgentId: reviewer.id,
    action: "peer_review",
    authorAgentIds: authors.map((a) => a.id),
  });
  const check = checkReviewerIndependence({
    reviewerAgentId: reviewer.id,
    reviewerModel: { provider: reviewer.provider, model: reviewer.model },
    authors: authors.map((a) => ({ agentId: a.id, model: { provider: a.provider, model: a.model } })),
  });
  const [row] = await db
    .insert(peerReviews)
    .values({
      id: crypto.randomUUID(),
      universityId: input.universityId,
      projectId: input.projectId,
      candidateId: input.candidateId,
      reviewerAgentId: reviewer.id,
      outcome: input.outcome,
      criteria: input.criteria,
      summary: input.summary,
      independent: check.independent,
      correlatedModel: check.correlatedModel,
      provider: reviewer.provider,
      model: reviewer.model,
    })
    .returning();
  await addProjectMember(db, { projectId: input.projectId, agentId: reviewer.id, role: "reviewer" });
  for (const a of authors) {
    await recordAgentRelationship(db, {
      universityId: input.universityId,
      fromAgentId: reviewer.id,
      toAgentId: a.id,
      kind: "reviewed",
      projectId: input.projectId,
    });
  }
  await appendResearchEvent(db, {
    universityId: input.universityId,
    projectId: input.projectId,
    agentId: reviewer.id,
    kind: "peer_review",
    summary: `${input.outcome}: ${input.summary.slice(0, 200)}`,
    payload: { reviewId: row!.id, candidateId: input.candidateId, correlatedModel: check.correlatedModel },
  });
  return row!;
}

export async function listPeerReviews(db: DbOrTx, projectId: string, candidateId?: string) {
  const conds = [eq(peerReviews.projectId, projectId)];
  if (candidateId) conds.push(eq(peerReviews.candidateId, candidateId));
  return db.select().from(peerReviews).where(and(...conds)).orderBy(desc(peerReviews.createdAt));
}

/** Epistemic status of a candidate, derived from its persisted evidence. */
export async function deriveCandidateStatus(db: DbOrTx, candidateId: string): Promise<EpistemicStatus> {
  const [runs, reviews] = await Promise.all([
    db.select().from(verificationRuns).where(eq(verificationRuns.candidateId, candidateId)),
    db.select().from(peerReviews).where(eq(peerReviews.candidateId, candidateId)),
  ]);
  return deriveEpistemicStatus({
    verifications: runs.map((v) => ({
      id: v.id,
      method: v.method as VerificationMethod,
      status: v.status as VerificationStatus,
      artifactSha256: v.artifactSha256,
      verifierAgentId: v.verifierAgentId,
    })),
    reviews: reviews.map((r) => ({
      reviewerAgentId: r.reviewerAgentId,
      outcome: r.outcome as ReviewOutcome,
      independent: r.independent,
    })),
  });
}

/** Aggregate independent reviews for a candidate (non-independent are ignored). */
export async function aggregateReviewsForCandidate(
  db: DbOrTx,
  projectId: string,
  candidateId: string,
  minAccepts = 1,
): Promise<ReviewDecision> {
  const reviews = await listPeerReviews(db, projectId, candidateId);
  return aggregateReviews(
    reviews.map((r) => ({ outcome: r.outcome as ReviewOutcome, independent: r.independent })),
    minAccepts,
  );
}
