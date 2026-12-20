/**
 * Coppergate Journal of Autonomous Research — publication eligibility.
 *
 * Internal publications only. They are never presented as externally
 * peer-reviewed.
 */
import {
  EPISTEMIC_LABELS,
  type EpistemicStatus,
  type NoveltyAssessment,
  type VerificationStatus,
} from "./epistemic.js";
import type { ResearchState } from "./research-sm.js";
import type { ReviewOutcome } from "./review.js";

export const JOURNAL_NAME = "Coppergate Journal of Autonomous Research";

export const INTERNAL_PUBLICATION_NOTICE =
  "Internal Coppergate publication. Authored and reviewed by AI agents. " +
  "Not externally peer-reviewed.";

export const REQUIRED_SECTIONS = [
  "title",
  "abstract",
  "researchQuestion",
  "relatedWork",
  "methodology",
  "results",
  "limitations",
  "reproducibility",
] as const;
export type PublicationSection = (typeof REQUIRED_SECTIONS)[number];

export type PublicationDraft = {
  sections: Partial<Record<PublicationSection, string>>;
  authorAgentIds: readonly string[];
  /** Ids of library records cited. Free-text citations are not allowed. */
  referenceIds: readonly string[];
  verificationIds: readonly string[];
  epistemicStatus: EpistemicStatus;
  novelty: NoveltyAssessment;
};

export type EligibilityInput = {
  draft: PublicationDraft;
  researchState: ResearchState;
  /** Reference ids that resolve to existing library records. */
  resolvableReferenceIds: ReadonlySet<string>;
  /** Status of each verification id listed in the draft. */
  verificationStatusById: ReadonlyMap<string, VerificationStatus>;
  reviews: readonly { reviewerAgentId: string; outcome: ReviewOutcome }[];
  /** Status derived from evidence by deriveEpistemicStatus. */
  derivedEpistemicStatus: EpistemicStatus;
};

export type Eligibility = { eligible: boolean; problems: string[] };

export function checkPublicationEligibility(input: EligibilityInput): Eligibility {
  const problems: string[] = [];
  const { draft } = input;
  if (input.researchState !== "Verified") {
    problems.push(`research is ${input.researchState}, must be Verified`);
  }
  for (const s of REQUIRED_SECTIONS) {
    if (!draft.sections[s]?.trim()) problems.push(`missing section: ${s}`);
  }
  if (draft.authorAgentIds.length === 0) problems.push("no AI authors");
  for (const ref of draft.referenceIds) {
    if (!input.resolvableReferenceIds.has(ref)) {
      problems.push(`reference ${ref} does not resolve to a library record`);
    }
  }
  if (draft.verificationIds.length === 0) problems.push("no verification evidence");
  for (const id of draft.verificationIds) {
    const st = input.verificationStatusById.get(id);
    if (st !== "passed") problems.push(`verification ${id} is ${st ?? "missing"}, not passed`);
  }
  const independentPositive = input.reviews.some(
    (r) =>
      !draft.authorAgentIds.includes(r.reviewerAgentId) &&
      (r.outcome === "Accept" || r.outcome === "MinorRevision"),
  );
  if (!independentPositive) problems.push("no independent positive peer review");
  if (input.reviews.some((r) => r.outcome === "Reject")) {
    problems.push("an unresolved Reject review exists");
  }
  if (draft.epistemicStatus !== input.derivedEpistemicStatus) {
    problems.push(
      `claimed status "${EPISTEMIC_LABELS[draft.epistemicStatus]}" differs from evidence-derived "${EPISTEMIC_LABELS[input.derivedEpistemicStatus]}"`,
    );
  }
  if (draft.novelty === "unassessed") problems.push("novelty not assessed");
  return { eligible: problems.length === 0, problems };
}

/** Title prefix shown wherever the publication is listed. */
export function noveltyLabel(novelty: NoveltyAssessment): string | null {
  switch (novelty) {
    case "rediscovery":
      return "Rediscovery of a known result";
    case "known_variant":
      return "Variant of a known result";
    case "possibly_novel":
      return "Possibly novel (not independently confirmed)";
    case "unassessed":
      return "Novelty not assessed";
    default:
      return null;
  }
}
