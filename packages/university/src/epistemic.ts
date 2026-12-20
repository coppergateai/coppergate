/**
 * Epistemic status — what a claim is entitled to call itself, given evidence.
 *
 * The status is always *derived* from persisted evidence, never set directly
 * by an agent. Ordered weakest → strongest.
 */

export const EPISTEMIC_STATUSES = [
  "conjecture",
  "empirical_evidence",
  "informal_argument",
  "formally_verified",
  "independently_reproduced",
] as const;

export type EpistemicStatus = (typeof EPISTEMIC_STATUSES)[number];

export const EPISTEMIC_LABELS: Record<EpistemicStatus, string> = {
  conjecture: "Conjecture",
  empirical_evidence: "Empirical evidence",
  informal_argument: "Informal argument",
  formally_verified: "Formally verified theorem",
  independently_reproduced: "Independently reproduced result",
};

export function isEpistemicStatus(v: string): v is EpistemicStatus {
  return (EPISTEMIC_STATUSES as readonly string[]).includes(v);
}

export function epistemicRank(s: EpistemicStatus): number {
  return EPISTEMIC_STATUSES.indexOf(s);
}

export type VerificationMethod = "lean4" | "python" | "sympy" | "numerical";

export type VerificationStatus =
  | "passed"
  | "failed"
  | "error"
  | "timeout"
  | "rejected_shortcut";

/** Minimal evidence view the derivation needs. */
export type EvidenceVerification = {
  id: string;
  method: VerificationMethod;
  status: VerificationStatus;
  /** sha256 of the checked artifact (proof file / script). */
  artifactSha256: string;
  /** Instrument run identity; reproduction needs distinct runs. */
  verifierAgentId: string | null;
};

export type EvidenceReview = {
  reviewerAgentId: string;
  outcome: "Accept" | "MinorRevision" | "MajorRevision" | "Reject" | "Inconclusive";
  independent: boolean;
};

export type EpistemicEvidence = {
  verifications: readonly EvidenceVerification[];
  reviews: readonly EvidenceReview[];
};

/**
 * Strongest status the evidence supports.
 *
 * - formally_verified: a passing lean4 run.
 * - independently_reproduced: ≥2 passing lean4 runs on the same artifact by
 *   different verifier agents.
 * - empirical_evidence: a passing python/sympy/numerical run (no proof).
 * - informal_argument: ≥1 independent Accept/MinorRevision review, no
 *   machine-checked support.
 *
 * A failed formal verification on the *latest* proof artifact caps the claim:
 * nothing above informal_argument can be derived from older passing runs of a
 * different artifact (callers pass only runs relevant to the current claim).
 */
export function deriveEpistemicStatus(ev: EpistemicEvidence): EpistemicStatus {
  const leanPassed = ev.verifications.filter(
    (v) => v.method === "lean4" && v.status === "passed",
  );
  if (leanPassed.length > 0) {
    const byArtifact = new Map<string, Set<string>>();
    for (const v of leanPassed) {
      const set = byArtifact.get(v.artifactSha256) ?? new Set<string>();
      if (v.verifierAgentId) set.add(v.verifierAgentId);
      byArtifact.set(v.artifactSha256, set);
    }
    for (const verifiers of byArtifact.values()) {
      if (verifiers.size >= 2) return "independently_reproduced";
    }
    return "formally_verified";
  }
  const positiveIndependentReview = ev.reviews.some(
    (r) =>
      r.independent && (r.outcome === "Accept" || r.outcome === "MinorRevision"),
  );
  if (positiveIndependentReview) return "informal_argument";
  const empirical = ev.verifications.some(
    (v) => v.method !== "lean4" && v.status === "passed",
  );
  if (empirical) return "empirical_evidence";
  return "conjecture";
}

/**
 * Novelty is separate from correctness. A formally verified rediscovery is
 * still a rediscovery.
 */
export const NOVELTY_ASSESSMENTS = [
  "unassessed",
  "rediscovery",
  "known_variant",
  "possibly_novel",
] as const;
export type NoveltyAssessment = (typeof NOVELTY_ASSESSMENTS)[number];
