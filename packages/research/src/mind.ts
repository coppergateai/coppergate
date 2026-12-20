/**
 * AcademicMind — the reasoning port of an academic agent.
 *
 * A mind proposes, argues and reviews. It never decides truth: everything it
 * produces is a candidate that instruments and independent reviewers check.
 * Every call reports its cost so the grant ledger can charge it.
 */
import type { NoveltyAssessment, ResearchArea, ReviewOutcome } from "@coppergate/university";

export type MindUsage = {
  tokens: number;
  costMicros: number;
  provider: string;
  model: string;
  /** True for calls billed by an external model provider. */
  paid?: boolean;
};

/** Shared by every mind that may cost real money. */
export interface PaidCapable {
  /** True when calls go to a paid provider; the engine then checks the paid-LLM policy first. */
  readonly paid?: boolean;
  /** Worst-case cost of the next call, used before the call is made. */
  estimateMaxCostMicros?(): number;
}

/** Raised by a paid mind when a call failed after it was billed (refusal, truncation). */
export class BilledCallError extends Error {
  constructor(message: string, readonly usage: MindUsage) {
    super(message);
    this.name = "BilledCallError";
  }
}

export type MindAgent = {
  id: string;
  name: string;
  role: string;
  rank: string;
  provider: string;
  model: string;
  interests: string[];
};

export type LibraryEntry = {
  id: string;
  kind: string;
  title: string;
  body: string;
  epistemicStatus: string;
};

export type KnownProject = { title: string; question: string; state: string; epistemicStatus: string };

export type ProposalContext = {
  agent: MindAgent;
  approvedScope: string[];
  library: LibraryEntry[];
  knownProjects: KnownProject[];
  parent?: { title: string; question: string; result: string } | null;
};

export type Proposal = { title: string; question: string; area: ResearchArea; rationale: string };

export type ProjectContext = {
  agent: MindAgent;
  title: string;
  question: string;
  area: string;
  library: LibraryEntry[];
  hypothesis?: string | null;
  /** Feedback from failed verification / reviews for revisions. */
  feedback?: string[];
  revision: number;
};

export type Feasibility = { feasible: boolean; rationale: string };

export type LiteratureReview = {
  /** Only ids from ctx.library. Anything else is discarded by the engine. */
  relatedRecordIds: string[];
  novelty: NoveltyAssessment;
  notes: string;
  alreadyEstablished: boolean;
};

export type Hypothesis = { statement: string; approach: string };

export type CandidateDraft = {
  kind: "proof" | "experiment" | "counterexample" | "informal_argument";
  statement: string;
  argument: string;
  /** Formal proof; required for theorem claims. */
  leanSource?: string | null;
  /** Theorem names in leanSource the claim rests on. */
  theorems?: string[];
  /** Experiment that asserts the claim and prints {"verdict": ...}. */
  pythonSource?: string | null;
};

export type ReviewDraft = {
  outcome: ReviewOutcome;
  criteria: Record<string, string>;
  summary: string;
};

export type PaperDraft = {
  title: string;
  abstract: string;
  relatedWork: string;
  methodology: string;
  results: string;
  limitations: string;
};

export type MindResult<T> = { value: T; usage: MindUsage };

export interface AcademicMind extends PaidCapable {
  proposeQuestion(ctx: ProposalContext): Promise<MindResult<Proposal | null>>;
  assessFeasibility(ctx: ProjectContext): Promise<MindResult<Feasibility>>;
  reviewLiterature(ctx: ProjectContext): Promise<MindResult<LiteratureReview>>;
  formulateHypothesis(ctx: ProjectContext): Promise<MindResult<Hypothesis>>;
  produceCandidate(ctx: ProjectContext): Promise<MindResult<CandidateDraft>>;
  review(ctx: ProjectContext & { candidate: CandidateDraft; evidence: string[] }): Promise<MindResult<ReviewDraft>>;
  writePaper(ctx: ProjectContext & { candidate: CandidateDraft; evidence: string[] }): Promise<MindResult<PaperDraft>>;
}

/** Resolve the mind for an agent's configured provider. */
export type MindResolver = (agent: MindAgent) => AcademicMind;
