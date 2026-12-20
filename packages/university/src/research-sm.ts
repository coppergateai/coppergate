/**
 * Research lifecycle state machine — docs/university/RESEARCH_PROTOCOL.md.
 *
 * Pure: no I/O. The persistence layer calls `assertResearchTransition` inside
 * the same transaction that writes the new state and the transition record.
 */

export const RESEARCH_STATES = [
  "Proposed",
  "FeasibilityAssessment",
  "LiteratureReview",
  "Approved",
  "Investigating",
  "HypothesisFormulated",
  "Experimenting",
  "UnderReview",
  "UnderVerification",
  "RevisionRequired",
  "Verified",
  "Published",
  "Rejected",
  "Suspended",
] as const;

export type ResearchState = (typeof RESEARCH_STATES)[number];

export const TERMINAL_RESEARCH_STATES: readonly ResearchState[] = [
  "Published",
  "Rejected",
];

/**
 * Explicit edges. `Suspended` is reachable from every non-terminal state and
 * resumes only to the state it was suspended from (checked via context).
 */
const BASE_TRANSITIONS: Record<ResearchState, readonly ResearchState[]> = {
  Proposed: ["FeasibilityAssessment", "Rejected"],
  FeasibilityAssessment: ["LiteratureReview", "Rejected"],
  LiteratureReview: ["Approved", "Rejected"],
  Approved: ["Investigating", "Rejected"],
  Investigating: ["HypothesisFormulated", "Rejected"],
  HypothesisFormulated: ["Experimenting", "Rejected"],
  Experimenting: ["UnderReview", "RevisionRequired", "Rejected"],
  UnderReview: ["UnderVerification", "RevisionRequired", "Rejected"],
  UnderVerification: ["Verified", "RevisionRequired", "Rejected"],
  RevisionRequired: [
    "Investigating",
    "HypothesisFormulated",
    "Experimenting",
    "Rejected",
  ],
  Verified: ["Published", "UnderReview"],
  Published: [],
  Rejected: [],
  Suspended: [],
};

export function isResearchState(value: string): value is ResearchState {
  return (RESEARCH_STATES as readonly string[]).includes(value);
}

export function isTerminalResearchState(state: ResearchState): boolean {
  return TERMINAL_RESEARCH_STATES.includes(state);
}

export type ResearchTransitionContext = {
  /** For Suspended → X: the state the project was in when suspended. */
  suspendedFrom?: ResearchState | null;
  /** Required for → Verified: id of a passing verification run. */
  passingVerificationId?: string | null;
  /** Required for → Published: publication eligibility already checked. */
  publicationEligible?: boolean;
  /** Required for → Approved: who approved (role checked by caller). */
  approvedBy?: string | null;
  /** Required for → Rejected and → Suspended. */
  reason?: string | null;
};

export class ResearchTransitionError extends Error {
  readonly code = "research_transition_invalid";
  constructor(
    readonly from: ResearchState,
    readonly to: ResearchState,
    detail: string,
  ) {
    super(`Research transition ${from} → ${to} refused: ${detail}`);
    this.name = "ResearchTransitionError";
  }
}

export function allowedResearchTransitions(
  from: ResearchState,
  ctx: ResearchTransitionContext = {},
): ResearchState[] {
  if (from === "Suspended") {
    return ctx.suspendedFrom && !isTerminalResearchState(ctx.suspendedFrom)
      ? [ctx.suspendedFrom, "Rejected"]
      : ["Rejected"];
  }
  const base = [...BASE_TRANSITIONS[from]];
  if (!isTerminalResearchState(from)) base.push("Suspended");
  return base;
}

export function canTransitionResearch(
  from: ResearchState,
  to: ResearchState,
  ctx: ResearchTransitionContext = {},
): boolean {
  try {
    assertResearchTransition(from, to, ctx);
    return true;
  } catch {
    return false;
  }
}

/** Throws ResearchTransitionError when the edge or its guard fails. */
export function assertResearchTransition(
  from: ResearchState,
  to: ResearchState,
  ctx: ResearchTransitionContext = {},
): void {
  if (!allowedResearchTransitions(from, ctx).includes(to)) {
    throw new ResearchTransitionError(from, to, "edge not allowed");
  }
  if ((to === "Rejected" || to === "Suspended") && !ctx.reason?.trim()) {
    throw new ResearchTransitionError(from, to, "a reason is required");
  }
  if (to === "Approved" && !ctx.approvedBy?.trim()) {
    throw new ResearchTransitionError(from, to, "approver is required");
  }
  if (to === "Verified" && !ctx.passingVerificationId?.trim()) {
    throw new ResearchTransitionError(
      from,
      to,
      "a passing verification run is required; agent agreement is not evidence",
    );
  }
  if (to === "Published" && ctx.publicationEligible !== true) {
    throw new ResearchTransitionError(
      from,
      to,
      "publication eligibility not established",
    );
  }
}

/** States in which an agent may be actively working (scheduler picks these). */
export const ACTIVE_RESEARCH_STATES: readonly ResearchState[] = [
  "Proposed",
  "FeasibilityAssessment",
  "LiteratureReview",
  "Approved",
  "Investigating",
  "HypothesisFormulated",
  "Experimenting",
  "UnderReview",
  "UnderVerification",
  "RevisionRequired",
  "Verified",
];
