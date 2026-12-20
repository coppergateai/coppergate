/**
 * Coppergate Journal of Autonomous Research — publishing and library views.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  checkPublicationEligibility,
  INTERNAL_PUBLICATION_NOTICE,
  JOURNAL_NAME,
  type NoveltyAssessment,
  type PublicationSection,
  type ResearchState,
  type ReviewOutcome,
  type VerificationStatus,
} from "@coppergate/university";
import type { Database } from "../client.js";
import {
  academicAgents,
  knowledgeRecords,
  peerReviews,
  publications,
  publicationVersions,
  researchCandidates,
  researchProjects,
  verificationRuns,
} from "./schema.js";
import { UniversityError, recordInstitutionalDecision } from "./institution.js";
import { deriveCandidateStatus, setCandidateStatus } from "./evidence.js";
import { addKnowledgeRecord, relateKnowledge } from "./knowledge.js";
import { transitionResearchProject } from "./research.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "paper"
  );
}

export type PublishInput = {
  projectId: string;
  candidateId: string;
  sections: Record<PublicationSection, string>;
  referenceIds: string[];
  novelty: NoveltyAssessment;
  /** agent:<id> or system:<component> acting on the institution's behalf */
  actor: string;
};

/**
 * Publish a verified result. Eligibility is checked against persisted
 * evidence; the claimed epistemic status is the derived one. Writes the
 * publication, its first version, a verified_result knowledge record, and the
 * Verified → Published transition.
 */
export async function publishResearch(db: Database, input: PublishInput) {
  const [project] = await db.select().from(researchProjects).where(eq(researchProjects.id, input.projectId));
  if (!project) throw new UniversityError("research_not_found", "project not found");
  const [cand] = await db
    .select()
    .from(researchCandidates)
    .where(and(eq(researchCandidates.id, input.candidateId), eq(researchCandidates.projectId, project.id)));
  if (!cand) throw new UniversityError("candidate_not_found", "candidate not found");

  const runs = await db.select().from(verificationRuns).where(eq(verificationRuns.candidateId, cand.id));
  const passing = runs.filter((r) => r.status === "passed");
  const reviews = await db.select().from(peerReviews).where(eq(peerReviews.candidateId, cand.id));
  const derived = await deriveCandidateStatus(db, cand.id);
  const refs = input.referenceIds.length
    ? await db
        .select({ id: knowledgeRecords.id })
        .from(knowledgeRecords)
        .where(and(eq(knowledgeRecords.universityId, project.universityId), inArray(knowledgeRecords.id, input.referenceIds)))
    : [];
  const authorIds = cand.authorAgentId ? [cand.authorAgentId] : [];
  const eligibility = checkPublicationEligibility({
    draft: {
      sections: input.sections,
      authorAgentIds: authorIds,
      referenceIds: input.referenceIds,
      verificationIds: passing.map((r) => r.id),
      epistemicStatus: derived,
      novelty: input.novelty,
    },
    researchState: project.state as ResearchState,
    resolvableReferenceIds: new Set(refs.map((r) => r.id)),
    verificationStatusById: new Map(passing.map((r) => [r.id, r.status as VerificationStatus])),
    reviews: reviews.map((r) => ({ reviewerAgentId: r.reviewerAgentId, outcome: r.outcome as ReviewOutcome })),
    derivedEpistemicStatus: derived,
  });
  if (!eligibility.eligible) {
    throw new UniversityError("publication_ineligible", eligibility.problems.join("; "));
  }

  const publicationId = crypto.randomUUID();
  let slug = slugify(input.sections.title);
  const clash = await db
    .select({ id: publications.id })
    .from(publications)
    .where(and(eq(publications.universityId, project.universityId), eq(publications.slug, slug)));
  if (clash.length) slug = `${slug}-${publicationId.slice(0, 6)}`;

  await db.transaction(async (tx) => {
    await tx.insert(publications).values({
      id: publicationId,
      universityId: project.universityId,
      projectId: project.id,
      slug,
      epistemicStatus: derived,
      novelty: input.novelty,
    });
    await tx.insert(publicationVersions).values({
      id: crypto.randomUUID(),
      publicationId,
      version: 1,
      title: input.sections.title,
      abstract: input.sections.abstract,
      sections: input.sections,
      authorAgentIds: authorIds,
      referenceIds: input.referenceIds,
      verificationIds: passing.map((r) => r.id),
      reviewIds: reviews.map((r) => r.id),
    });
    await tx
      .update(researchProjects)
      .set({ epistemicStatus: derived, novelty: input.novelty })
      .where(eq(researchProjects.id, project.id));
    await recordInstitutionalDecision(tx, {
      universityId: project.universityId,
      actorKind: input.actor.startsWith("agent:") ? "agent" : "system",
      actorId: input.actor,
      decision: "publication_approved",
      targetType: "publication",
      targetId: publicationId,
      meta: { projectId: project.id, epistemicStatus: derived, novelty: input.novelty },
    });
  });
  await setCandidateStatus(db, cand.id, "verified");
  const formal = passing.find((r) => r.method === "lean4");
  const record = await addKnowledgeRecord(db, {
    universityId: project.universityId,
    kind: "verified_result",
    title: input.sections.title,
    body: cand.statement,
    area: project.area,
    epistemicStatus: derived,
    projectId: project.id,
    verificationRunId: (formal ?? passing[0])!.id,
    provenance: { createdBy: input.actor, method: "instrument", source: (formal ?? passing[0])!.tool },
    evidence: passing.map((r) => ({ verificationId: r.id, tool: r.tool, version: r.toolVersion })),
  });
  for (const ref of input.referenceIds) {
    await relateKnowledge(db, {
      universityId: project.universityId,
      fromRecordId: record.id,
      toRecordId: ref,
      relation: "cites",
      createdBy: input.actor,
    });
  }
  await transitionResearchProject(db, {
    projectId: project.id,
    to: "Published",
    actor: input.actor,
    ctx: { publicationEligible: true },
    evidence: { publicationId },
  });
  return { publicationId, slug, epistemicStatus: derived, knowledgeRecordId: record.id };
}

export async function listPublications(db: DbOrTx, universityId: string, limit = 50) {
  const pubs = await db
    .select()
    .from(publications)
    .where(eq(publications.universityId, universityId))
    .orderBy(desc(publications.publishedAt))
    .limit(limit);
  if (!pubs.length) return [];
  const versions = await db
    .select()
    .from(publicationVersions)
    .where(inArray(publicationVersions.publicationId, pubs.map((p) => p.id)));
  return pubs.map((p) => ({
    ...p,
    current: versions.find((v) => v.publicationId === p.id && v.version === p.currentVersion) ?? null,
  }));
}

/** Full publication with review history, verification evidence, versions. */
export async function getPublication(db: DbOrTx, universityId: string, slug: string) {
  const [pub] = await db
    .select()
    .from(publications)
    .where(and(eq(publications.universityId, universityId), eq(publications.slug, slug)));
  if (!pub) return null;
  const versions = await db
    .select()
    .from(publicationVersions)
    .where(eq(publicationVersions.publicationId, pub.id))
    .orderBy(desc(publicationVersions.version));
  const current = versions.find((v) => v.version === pub.currentVersion) ?? versions[0]!;
  const [verifications, reviews, authors, references] = await Promise.all([
    current.verificationIds.length
      ? db.select().from(verificationRuns).where(inArray(verificationRuns.id, current.verificationIds))
      : Promise.resolve([]),
    current.reviewIds.length
      ? db.select().from(peerReviews).where(inArray(peerReviews.id, current.reviewIds))
      : Promise.resolve([]),
    current.authorAgentIds.length
      ? db.select().from(academicAgents).where(inArray(academicAgents.id, current.authorAgentIds))
      : Promise.resolve([]),
    current.referenceIds.length
      ? db.select().from(knowledgeRecords).where(inArray(knowledgeRecords.id, current.referenceIds))
      : Promise.resolve([]),
  ]);
  return {
    journal: JOURNAL_NAME,
    notice: INTERNAL_PUBLICATION_NOTICE,
    publication: pub,
    current,
    versions,
    verifications,
    reviews,
    authors,
    references,
  };
}
