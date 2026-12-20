import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  RESEARCH_STATES,
  ResearchTransitionError,
  allowedResearchTransitions,
  assertResearchTransition,
  canTransitionResearch,
  deriveEpistemicStatus,
  roleCan,
  assertRoleCan,
  assertNotSelfDealing,
  PermissionError,
  HUMAN_ONLY_ACTIONS,
  ACADEMIC_ROLES,
  rankSupportedBy,
  aggregateReviews,
  finalDecision,
  checkReviewerIndependence,
  assertCanAllocate,
  checkSpendAlongPath,
  isDiminishingReturn,
  GrantError,
  checkPublicationEligibility,
  type GrantView,
  type PublicationDraft,
} from "./index.js";

describe("research state machine", () => {
  it("walks the happy path with guards", () => {
    const path = [
      ["Proposed", "FeasibilityAssessment", {}],
      ["FeasibilityAssessment", "LiteratureReview", {}],
      ["LiteratureReview", "Approved", { approvedBy: "agent-prof" }],
      ["Approved", "Investigating", {}],
      ["Investigating", "HypothesisFormulated", {}],
      ["HypothesisFormulated", "Experimenting", {}],
      ["Experimenting", "UnderReview", {}],
      ["UnderReview", "UnderVerification", {}],
      ["UnderVerification", "Verified", { passingVerificationId: "v1" }],
      ["Verified", "Published", { publicationEligible: true }],
    ] as const;
    for (const [from, to, ctx] of path) assertResearchTransition(from, to, ctx);
  });

  it("refuses Verified without a passing verification", () => {
    assert.throws(
      () => assertResearchTransition("UnderVerification", "Verified", {}),
      ResearchTransitionError,
    );
  });

  it("refuses Published without eligibility", () => {
    assert.equal(canTransitionResearch("Verified", "Published", {}), false);
  });

  it("refuses skipping review", () => {
    assert.equal(
      canTransitionResearch("Experimenting", "Verified", { passingVerificationId: "v" }),
      false,
    );
  });

  it("terminal states have no exits and cannot be suspended", () => {
    assert.deepEqual(allowedResearchTransitions("Published"), []);
    assert.deepEqual(allowedResearchTransitions("Rejected"), []);
  });

  it("suspension needs a reason and resumes only to the prior state", () => {
    assert.throws(() => assertResearchTransition("Experimenting", "Suspended", {}));
    assertResearchTransition("Experimenting", "Suspended", { reason: "grant exhausted" });
    assert.deepEqual(
      allowedResearchTransitions("Suspended", { suspendedFrom: "Experimenting" }).sort(),
      ["Experimenting", "Rejected"],
    );
    assert.equal(
      canTransitionResearch("Suspended", "Verified", {
        suspendedFrom: "Experimenting",
        passingVerificationId: "v",
      }),
      false,
    );
  });

  it("every non-terminal state can be suspended", () => {
    for (const s of RESEARCH_STATES) {
      if (s === "Published" || s === "Rejected" || s === "Suspended") continue;
      assert.ok(allowedResearchTransitions(s).includes("Suspended"), s);
    }
  });
});

describe("epistemic status derivation", () => {
  const v = (
    method: "lean4" | "python",
    status: "passed" | "failed" | "rejected_shortcut",
    sha = "a",
    who: string | null = "ver1",
  ) => ({ id: `${method}-${status}-${sha}-${who}`, method, status, artifactSha256: sha, verifierAgentId: who });

  it("no evidence is a conjecture", () => {
    assert.equal(deriveEpistemicStatus({ verifications: [], reviews: [] }), "conjecture");
  });

  it("LLM agreement alone is at most an informal argument", () => {
    assert.equal(
      deriveEpistemicStatus({
        verifications: [],
        reviews: [
          { reviewerAgentId: "r1", outcome: "Accept", independent: true },
          { reviewerAgentId: "r2", outcome: "Accept", independent: true },
        ],
      }),
      "informal_argument",
    );
  });

  it("non-independent reviews do not count", () => {
    assert.equal(
      deriveEpistemicStatus({
        verifications: [],
        reviews: [{ reviewerAgentId: "a", outcome: "Accept", independent: false }],
      }),
      "conjecture",
    );
  });

  it("python run is empirical evidence", () => {
    assert.equal(
      deriveEpistemicStatus({ verifications: [v("python", "passed")], reviews: [] }),
      "empirical_evidence",
    );
  });

  it("failed or shortcut Lean is never formally verified", () => {
    assert.equal(
      deriveEpistemicStatus({
        verifications: [v("lean4", "failed"), v("lean4", "rejected_shortcut")],
        reviews: [],
      }),
      "conjecture",
    );
  });

  it("passing Lean is formally verified; two verifiers on same artifact reproduce", () => {
    assert.equal(
      deriveEpistemicStatus({ verifications: [v("lean4", "passed")], reviews: [] }),
      "formally_verified",
    );
    assert.equal(
      deriveEpistemicStatus({
        verifications: [v("lean4", "passed", "a", "x"), v("lean4", "passed", "a", "x")],
        reviews: [],
      }),
      "formally_verified",
    );
    assert.equal(
      deriveEpistemicStatus({
        verifications: [v("lean4", "passed", "a", "x"), v("lean4", "passed", "a", "y")],
        reviews: [],
      }),
      "independently_reproduced",
    );
  });
});

describe("roles and permissions", () => {
  it("no role holds a human-only action", () => {
    for (const role of ACADEMIC_ROLES) {
      for (const action of HUMAN_ONLY_ACTIONS) assert.equal(roleCan(role, action), false);
    }
  });

  it("students cannot approve; verifiers cannot review", () => {
    assert.throws(() => assertRoleCan("student", "approve_research"), PermissionError);
    assert.equal(roleCan("verifier", "peer_review"), false);
    assert.equal(roleCan("verifier", "run_verification"), true);
  });

  it("no self review, self verification or self approval", () => {
    assert.throws(() =>
      assertNotSelfDealing({ actorAgentId: "a", action: "peer_review", authorAgentIds: ["a"] }),
    );
    assert.throws(() =>
      assertNotSelfDealing({ actorAgentId: "a", action: "run_verification", authorAgentIds: ["a", "b"] }),
    );
    assert.throws(() =>
      assertNotSelfDealing({ actorAgentId: "a", action: "approve_research", authorAgentIds: [], proposerAgentId: "a" }),
    );
    assertNotSelfDealing({ actorAgentId: "r", action: "peer_review", authorAgentIds: ["a"] });
  });

  it("rank comes only from verified contributions", () => {
    assert.equal(rankSupportedBy({ formallyVerified: 0, reviewedEmpirical: 10, accurateReviews: 10 }), "student");
    assert.equal(rankSupportedBy({ formallyVerified: 1, reviewedEmpirical: 1, accurateReviews: 0 }), "researcher");
    assert.equal(rankSupportedBy({ formallyVerified: 3, reviewedEmpirical: 2, accurateReviews: 2 }), "professor");
  });
});

describe("peer review", () => {
  it("flags author reviewers and correlated models", () => {
    const m = { provider: "openai", model: "x" };
    const c = checkReviewerIndependence({
      reviewerAgentId: "r",
      reviewerModel: m,
      authors: [{ agentId: "a", model: m }],
    });
    assert.equal(c.independent, true);
    assert.equal(c.correlatedModel, true);
    assert.equal(
      checkReviewerIndependence({ reviewerAgentId: "a", reviewerModel: m, authors: [{ agentId: "a", model: m }] })
        .independent,
      false,
    );
  });

  it("aggregates", () => {
    assert.equal(aggregateReviews([]), "needs_more_reviews");
    assert.equal(aggregateReviews([{ outcome: "Accept", independent: false }]), "needs_more_reviews");
    assert.equal(aggregateReviews([{ outcome: "Accept", independent: true }]), "proceed_to_verification");
    assert.equal(
      aggregateReviews([
        { outcome: "Accept", independent: true },
        { outcome: "MinorRevision", independent: true },
      ]),
      "revision_required",
    );
    assert.equal(
      aggregateReviews([
        { outcome: "Accept", independent: true },
        { outcome: "Reject", independent: true },
      ]),
      "rejected",
    );
  });

  it("review cannot override failed verification", () => {
    assert.equal(finalDecision({ review: "proceed_to_verification", verification: "failed" }), "revision_required");
    assert.equal(
      finalDecision({ review: "proceed_to_verification", verification: "rejected_shortcut" }),
      "revision_required",
    );
    assert.equal(finalDecision({ review: "proceed_to_verification", verification: "timeout" }), "pending");
    assert.equal(finalDecision({ review: "proceed_to_verification", verification: null }), "pending");
    assert.equal(finalDecision({ review: "proceed_to_verification", verification: "passed" }), "verified");
  });
});

describe("grants", () => {
  const g = (over: Partial<GrantView>): GrantView => ({
    id: "g",
    scope: "grant",
    parentId: null,
    capMicros: 1_000_000,
    spentMicros: 0,
    allocatedToChildrenMicros: 0,
    status: "active",
    deadline: null,
    ...over,
  });

  it("refuses over-allocation", () => {
    assertCanAllocate(g({}), 1_000_000);
    assert.throws(() => assertCanAllocate(g({ allocatedToChildrenMicros: 600_000 }), 500_000), GrantError);
    assert.throws(() => assertCanAllocate(g({ status: "suspended" }), 1), GrantError);
  });

  it("checks every grant on the path", () => {
    const path = [g({ id: "agent", scope: "agent", capMicros: 100 }), g({ id: "uni", scope: "university", capMicros: 50, spentMicros: 40 })];
    const r = checkSpendAlongPath(path, 20);
    assert.deepEqual(r, { ok: false, code: "grant_exhausted", scope: "university", grantId: "uni" });
    assert.deepEqual(checkSpendAlongPath(path, 10), { ok: true });
    assert.equal(
      checkSpendAlongPath([g({ deadline: new Date("2020-01-01") })], 1).ok,
      false,
    );
  });

  it("detects diminishing returns", () => {
    const flat = [
      { epistemicRank: 1, newPassingVerifications: 1 },
      { epistemicRank: 1, newPassingVerifications: 0 },
      { epistemicRank: 1, newPassingVerifications: 0 },
      { epistemicRank: 0, newPassingVerifications: 0 },
    ];
    assert.equal(isDiminishingReturn(flat, 3), true);
    assert.equal(isDiminishingReturn(flat.slice(0, 3), 3), false);
    const progress = [...flat.slice(0, 3), { epistemicRank: 3, newPassingVerifications: 1 }];
    assert.equal(isDiminishingReturn(progress, 3), false);
  });
});

describe("publication eligibility", () => {
  const draft: PublicationDraft = {
    sections: {
      title: "t",
      abstract: "a",
      researchQuestion: "q",
      relatedWork: "r",
      methodology: "m",
      results: "res",
      limitations: "l",
      reproducibility: "rep",
    },
    authorAgentIds: ["a1"],
    referenceIds: ["lib1"],
    verificationIds: ["v1"],
    epistemicStatus: "formally_verified",
    novelty: "rediscovery",
  };
  const base = {
    draft,
    researchState: "Verified" as const,
    resolvableReferenceIds: new Set(["lib1"]),
    verificationStatusById: new Map([["v1", "passed" as const]]),
    reviews: [{ reviewerAgentId: "r1", outcome: "Accept" as const }],
    derivedEpistemicStatus: "formally_verified" as const,
  };

  it("accepts a complete, verified, independently reviewed draft", () => {
    assert.deepEqual(checkPublicationEligibility(base), { eligible: true, problems: [] });
  });

  it("rejects fabricated references, failed verification, self review, overclaimed status", () => {
    const r = checkPublicationEligibility({
      ...base,
      draft: { ...draft, referenceIds: ["made-up"], epistemicStatus: "independently_reproduced" },
      verificationStatusById: new Map([["v1", "failed" as const]]),
      reviews: [{ reviewerAgentId: "a1", outcome: "Accept" }],
    });
    assert.equal(r.eligible, false);
    assert.ok(r.problems.some((p) => p.includes("made-up")));
    assert.ok(r.problems.some((p) => p.includes("v1")));
    assert.ok(r.problems.some((p) => p.includes("independent")));
    assert.ok(r.problems.some((p) => p.includes("differs")));
  });

  it("requires novelty assessment", () => {
    const r = checkPublicationEligibility({ ...base, draft: { ...draft, novelty: "unassessed" } });
    assert.equal(r.eligible, false);
  });
});
