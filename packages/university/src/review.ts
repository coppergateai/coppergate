/**
 * Peer review rules — independence and decision aggregation.
 */
import type { VerificationStatus } from "./epistemic.js";

export const REVIEW_OUTCOMES = [
  "Accept",
  "MinorRevision",
  "MajorRevision",
  "Reject",
  "Inconclusive",
] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export function isReviewOutcome(v: string): v is ReviewOutcome {
  return (REVIEW_OUTCOMES as readonly string[]).includes(v);
}

/** Criteria every review must address (spec §8). */
export const REVIEW_CRITERIA = [
  "logical_correctness",
  "methodological_soundness",
  "novelty_claims",
  "reproducibility",
  "evidence_quality",
  "unsupported_assumptions",
  "potential_counterexamples",
  "limitations",
] as const;
export type ReviewCriterion = (typeof REVIEW_CRITERIA)[number];

export type ModelConfig = { provider: string; model: string };

export type ReviewerAssignmentCheck = {
  independent: boolean;
  /** Same provider+model as an author — errors may be correlated. */
  correlatedModel: boolean;
  reasons: string[];
};

/**
 * A reviewer is independent when they are not an author. Sharing a model
 * configuration with an author does not break independence but is flagged so
 * the scheduler can prefer a different provider when one exists.
 */
export function checkReviewerIndependence(input: {
  reviewerAgentId: string;
  reviewerModel: ModelConfig;
  authors: readonly { agentId: string; model: ModelConfig }[];
}): ReviewerAssignmentCheck {
  const reasons: string[] = [];
  const isAuthor = input.authors.some((a) => a.agentId === input.reviewerAgentId);
  if (isAuthor) reasons.push("reviewer is an author");
  const correlatedModel = input.authors.some(
    (a) =>
      a.model.provider === input.reviewerModel.provider &&
      a.model.model === input.reviewerModel.model,
  );
  if (correlatedModel) reasons.push("reviewer shares model configuration with an author");
  return { independent: !isAuthor, correlatedModel, reasons };
}

export type ReviewDecision =
  | "proceed_to_verification"
  | "revision_required"
  | "rejected"
  | "needs_more_reviews";

/**
 * Aggregate independent reviews. Non-independent reviews are ignored.
 * - any Reject → rejected
 * - any MajorRevision/MinorRevision → revision_required
 * - all Inconclusive or none → needs_more_reviews
 * - otherwise (≥ minAccepts Accepts) → proceed_to_verification
 */
export function aggregateReviews(
  reviews: readonly { outcome: ReviewOutcome; independent: boolean }[],
  minAccepts = 1,
): ReviewDecision {
  const counted = reviews.filter((r) => r.independent);
  if (counted.some((r) => r.outcome === "Reject")) return "rejected";
  if (
    counted.some(
      (r) => r.outcome === "MajorRevision" || r.outcome === "MinorRevision",
    )
  ) {
    return "revision_required";
  }
  const accepts = counted.filter((r) => r.outcome === "Accept").length;
  return accepts >= minAccepts ? "proceed_to_verification" : "needs_more_reviews";
}

/**
 * Peer review cannot override verification: a failed (or shortcut-rejected)
 * verification forces revision whatever the reviewers said, and nothing is
 * "verified" without a passing run of the instrument the claim requires
 * (Lean for theorems, Python/SymPy for empirical claims).
 */
export function finalDecision(input: {
  review: ReviewDecision;
  verification: VerificationStatus | null;
}): "verified" | "revision_required" | "rejected" | "pending" {
  const v = input.verification;
  if (input.review === "rejected") return "rejected";
  if (v === "rejected_shortcut" || v === "failed") return "revision_required";
  // error/timeout are instrument failures, not refutations: retry, never pass.
  if (input.review === "revision_required") return "revision_required";
  if (v !== "passed") return "pending";
  if (input.review === "needs_more_reviews") return "pending";
  return "verified";
}
