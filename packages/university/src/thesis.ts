/**
 * Master's thesis — advisor, proposal, committee, defence
 * (docs/university/THESIS.md).
 *
 * A thesis is grounded in the student's own research project. It can only be
 * submitted once that project holds a claim that an instrument (Lean, SymPy,
 * Python, hidden tests) has verified, and it can only pass when an independent
 * verifier reproduces that verification at the defence. Committee votes are
 * recorded, but no number of votes passes a thesis whose result does not
 * reproduce. Conferring the degree is a human decision.
 *
 * Pure: no I/O.
 */

export class ThesisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThesisError";
  }
}

/**
 * advisor_selected → proposal_submitted → in_research → submitted → passed
 *
 *  - proposal_submitted → advisor_selected when the committee asks for a new
 *    proposal (for example, the project it rests on was rejected);
 *  - in_research → advisor_selected when the project is rejected mid-way;
 *  - submitted → revisions_required when the result does not reproduce;
 *  - revisions_required → in_research to wait for another verified result,
 *    or → failed once the defence attempts are used up.
 */
export const THESIS_STATES = [
  "advisor_selected",
  "proposal_submitted",
  "in_research",
  "submitted",
  "revisions_required",
  "passed",
  "failed",
  "withdrawn",
] as const;
export type ThesisState = (typeof THESIS_STATES)[number];

const EDGES: Record<ThesisState, readonly ThesisState[]> = {
  advisor_selected: ["proposal_submitted", "withdrawn"],
  proposal_submitted: ["in_research", "advisor_selected", "withdrawn"],
  in_research: ["submitted", "advisor_selected", "withdrawn"],
  submitted: ["passed", "revisions_required"],
  revisions_required: ["in_research", "failed"],
  passed: [],
  failed: [],
  withdrawn: [],
};

export const TERMINAL_THESIS_STATES: readonly ThesisState[] = ["passed", "failed", "withdrawn"];

export function canTransitionThesis(from: ThesisState, to: ThesisState): boolean {
  return EDGES[from].includes(to);
}

export function isThesisState(v: string): v is ThesisState {
  return (THESIS_STATES as readonly string[]).includes(v);
}

export type ThesisTransitionContext = {
  /** → in_research: committee's proposal votes. */
  proposalVotes?: readonly CommitteeVote[];
  committeeSize?: number;
  /** → submitted: the verified claim the thesis rests on. */
  evidence?: ThesisEvidence | null;
  /** → passed: the defence's reproduction outcome and votes. */
  reproduction?: "passed" | "failed" | null;
  defenseVotes?: readonly CommitteeVote[];
};

export function assertThesisTransition(from: ThesisState, to: ThesisState, ctx: ThesisTransitionContext = {}): void {
  if (!canTransitionThesis(from, to)) throw new ThesisError(`thesis cannot go from ${from} to ${to}`);
  if (to === "in_research") {
    if (from === "proposal_submitted" && !majorityApproves(ctx.proposalVotes ?? [], ctx.committeeSize ?? 0)) {
      throw new ThesisError("the committee has not approved the proposal");
    }
  }
  if (to === "submitted" && !isSubmittableEvidence(ctx.evidence ?? null)) {
    throw new ThesisError("a thesis needs a verified claim with a passing verification run before it is submitted");
  }
  if (to === "passed") {
    if (ctx.reproduction !== "passed") {
      throw new ThesisError("a thesis passes only when its result is reproduced at the defence; votes are not evidence");
    }
    if (!majorityApproves(ctx.defenseVotes ?? [], ctx.committeeSize ?? 0)) {
      throw new ThesisError("a majority of the committee must approve");
    }
  }
}

// ---------------------------------------------------------------------------
// Advisor

export type ThesisAgent = {
  id: string;
  name: string;
  role: string;
  rank: string;
  departmentId: string | null;
  interests: readonly string[];
  supervisorAgentId?: string | null;
};

/** Research-track students (rank `student`) write a master's thesis. */
export function isThesisCandidate(a: ThesisAgent): boolean {
  return a.role === "student" && a.rank === "student";
}

const ADVISOR_ROLES = ["professor", "dean", "rector"];

/**
 * The student's choice of advisor: their current supervisor when that is a
 * professor in the same department; otherwise the professor in the department
 * who shares the most research interests (ties by name). Null when the
 * department has no professor.
 */
export function chooseAdvisor(student: ThesisAgent, agents: readonly ThesisAgent[]): ThesisAgent | null {
  const pool = agents.filter((a) => a.id !== student.id && ADVISOR_ROLES.includes(a.role) && a.departmentId === student.departmentId);
  const sup = pool.find((a) => a.id === student.supervisorAgentId);
  if (sup) return sup;
  const overlap = (a: ThesisAgent) => a.interests.filter((i) => student.interests.includes(i)).length;
  return [...pool].sort((x, y) => overlap(y) - overlap(x) || x.name.localeCompare(y.name))[0] ?? null;
}

// ---------------------------------------------------------------------------
// Committee

export const COMMITTEE_ROLES = ["chair", "examiner"] as const;
export type CommitteeRole = (typeof COMMITTEE_ROLES)[number];
export type CommitteeMember = { agentId: string; role: CommitteeRole };

/** Advisor chairs; at least two examiners. */
export const MIN_EXAMINERS = 2;
const EXAMINER_ROLES = ["reviewer", "professor", "researcher", "dean", "rector"];

/**
 * Pick the committee: the advisor chairs, and examiners are agents who did
 * not author the work (project authors and the student are excluded).
 * Reviewers come first, then professors, then researchers; ties by name.
 */
export function chooseCommittee(input: {
  student: ThesisAgent;
  advisor: ThesisAgent;
  agents: readonly ThesisAgent[];
  /** Agents who authored the project or its candidates. */
  projectAuthorIds: readonly string[];
}): CommitteeMember[] | null {
  const order = (r: string) => (r === "reviewer" ? 0 : r === "professor" ? 1 : 2);
  const examiners = input.agents
    .filter(
      (a) =>
        a.id !== input.student.id &&
        a.id !== input.advisor.id &&
        EXAMINER_ROLES.includes(a.role) &&
        !input.projectAuthorIds.includes(a.id),
    )
    .sort((x, y) => order(x.role) - order(y.role) || x.name.localeCompare(y.name))
    .slice(0, MIN_EXAMINERS);
  if (examiners.length < MIN_EXAMINERS) return null;
  return [{ agentId: input.advisor.id, role: "chair" }, ...examiners.map((e) => ({ agentId: e.id, role: "examiner" as const }))];
}

export function assertValidCommittee(input: {
  studentAgentId: string;
  advisorAgentId: string;
  members: readonly CommitteeMember[];
  projectAuthorIds: readonly string[];
}): void {
  const ids = input.members.map((m) => m.agentId);
  if (new Set(ids).size !== ids.length) throw new ThesisError("committee members must be distinct");
  if (ids.includes(input.studentAgentId)) throw new ThesisError("a student cannot sit on their own committee");
  const chair = input.members.filter((m) => m.role === "chair");
  if (chair.length !== 1 || chair[0]!.agentId !== input.advisorAgentId) throw new ThesisError("the advisor chairs the committee");
  const examiners = input.members.filter((m) => m.role === "examiner");
  if (examiners.length < MIN_EXAMINERS) throw new ThesisError(`a committee needs at least ${MIN_EXAMINERS} examiners`);
  if (examiners.some((e) => input.projectAuthorIds.includes(e.agentId))) {
    throw new ThesisError("an examiner cannot have authored the work under examination");
  }
}

// ---------------------------------------------------------------------------
// Votes and evidence

export type VoteDecision = "approve" | "revise";
export type CommitteeVote = { agentId: string; decision: VoteDecision; reasons: string[] };

export function majorityApproves(votes: readonly CommitteeVote[], committeeSize: number): boolean {
  if (committeeSize <= 0) return false;
  const approvals = new Set(votes.filter((v) => v.decision === "approve").map((v) => v.agentId)).size;
  return approvals * 2 > committeeSize;
}

/** What the proposal stands on; votes are checks against this, not opinions. */
export type ProposalFacts = {
  projectState: string;
  projectDepartmentId: string;
  studentDepartmentId: string | null;
  studentIsAuthor: boolean;
  question: string;
  areaInScope: boolean;
};

export function proposalChecks(f: ProposalFacts): string[] {
  const problems: string[] = [];
  if (f.projectState === "Rejected") problems.push("the research project was rejected");
  if (!f.studentIsAuthor) problems.push("the student is not an author of the project");
  if (f.projectDepartmentId !== f.studentDepartmentId) problems.push("the project belongs to another department");
  if (f.question.trim().length < 10) problems.push("the research question is not stated");
  if (!f.areaInScope) problems.push("the area is outside the university's approved scope");
  return problems;
}

export type ThesisEvidence = {
  candidateId: string;
  candidateStatus: string;
  kind: string;
  /** Lean source or Python source that the instrument ran. */
  hasSource: boolean;
  verificationRunId: string;
  verificationStatus: string;
};

export function isSubmittableEvidence(e: ThesisEvidence | null): boolean {
  return !!e && e.candidateStatus === "verified" && e.verificationStatus === "passed" && e.hasSource && e.kind !== "hypothesis";
}

/** Project states in which a verified claim may exist. */
export const THESIS_READY_PROJECT_STATES = ["Verified", "Published"];

/** Defence attempts before a thesis fails. */
export const MAX_DEFENSE_ATTEMPTS = 2;

/** An examiner's defence vote follows the reproduction, never the other way round. */
export function defenseVote(agentId: string, reproduction: "passed" | "failed", reasons: readonly string[]): CommitteeVote {
  return reproduction === "passed"
    ? { agentId, decision: "approve", reasons: ["the verified result was reproduced by an independent verifier"] }
    : { agentId, decision: "revise", reasons: ["the result did not reproduce", ...reasons] };
}

// ---------------------------------------------------------------------------
// The thesis document

export type ThesisDocumentInput = {
  title: string;
  student: string;
  advisor: string;
  committee: readonly { name: string; role: CommitteeRole }[];
  program: string;
  university: string;
  question: string;
  area: string;
  noveltyLabel: string | null;
  claim: { statement: string; argument: string; kind: string; source: string; language: "lean" | "python" };
  verification: { id: string; tool: string; toolVersion: string; artifactSha256: string; method: string };
  literature: readonly { title: string; authors: readonly string[]; url: string | null }[];
  failedApproaches: readonly string[];
  disclosure: string;
};

const fence = (lang: string, body: string) => `\`\`\`${lang}\n${body.trim()}\n\`\`\``;

/**
 * Render the thesis as Markdown, assembled only from the persisted record:
 * the question, the verified claim with its source, the verification run, the
 * literature the project read and the approaches that failed. Nothing is
 * added that the record does not hold.
 */
export function renderThesis(t: ThesisDocumentInput): string {
  const out: string[] = [];
  out.push(`# ${t.title}`, "");
  out.push(`A thesis submitted by **${t.student}** for the degree of ${t.program}, ${t.university}.`, "");
  out.push(`Advisor: ${t.advisor}. Committee: ${t.committee.map((c) => `${c.name} (${c.role})`).join(", ")}.`, "");
  out.push(`> ${t.disclosure}`, "");
  if (t.noveltyLabel) out.push(`**Novelty:** ${t.noveltyLabel}.`, "");
  out.push("## 1. Research question", "", t.question, "", `Area: ${t.area}.`, "");
  out.push("## 2. Related work", "");
  if (t.literature.length === 0) out.push("The project's literature review found no external papers.", "");
  else for (const p of t.literature) out.push(`- ${p.title}${p.authors.length ? `, ${p.authors.join(", ")}` : ""}${p.url ? ` (${p.url})` : ""}`);
  if (t.literature.length) out.push("");
  out.push("## 3. Result", "", `**${t.claim.kind}.** ${t.claim.statement}`, "");
  const argument = t.claim.argument.replace(/\n\n\[theorems\][\s\S]*$/, "").trim();
  if (argument) out.push(argument, "");
  out.push(fence(t.claim.language, t.claim.source), "");
  out.push("## 4. Verification", "");
  out.push(
    `The result was checked by ${t.verification.tool} ${t.verification.toolVersion} (method: ${t.verification.method}).`,
    `Verification run \`${t.verification.id}\`, artifact SHA-256 \`${t.verification.artifactSha256}\`.`,
    "At the defence an independent verifier runs the same source again; the thesis passes only if it reproduces.",
    "",
  );
  out.push("## 5. Approaches that failed", "");
  if (t.failedApproaches.length === 0) out.push("None recorded.", "");
  else {
    for (const f of t.failedApproaches) out.push(`- ${f.replace(/\s+/g, " ").slice(0, 400)}`);
    out.push("");
  }
  return out.join("\n");
}
