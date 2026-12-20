/**
 * Academic roles, permissions and constraints — docs/university/GOVERNANCE.md.
 *
 * Agents hold roles; human administrators hold `HUMAN_ONLY_ACTIONS`. No role
 * can ever be granted a human-only action, and no agent action can modify
 * roles or permissions.
 */

export const ACADEMIC_ROLES = [
  "rector",
  "dean",
  "professor",
  "researcher",
  "student",
  "reviewer",
  "verifier",
  "librarian",
] as const;
export type AcademicRole = (typeof ACADEMIC_ROLES)[number];

export function isAcademicRole(v: string): v is AcademicRole {
  return (ACADEMIC_ROLES as readonly string[]).includes(v);
}

export const AGENT_ACTIONS = [
  "propose_research",
  "assess_feasibility",
  "approve_research",
  "assign_agents",
  "conduct_research",
  "formulate_hypothesis",
  "run_experiment",
  "peer_review",
  "run_verification",
  "approve_publication",
  "curate_library",
  "allocate_grant",
  "suspend_research",
  "resolve_conflict",
] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];

export const HUMAN_ONLY_ACTIONS = [
  "set_global_spend_limit",
  "grant_infrastructure_access",
  "send_external_communication",
  "deploy",
  "change_security_policy",
  "change_agent_permissions",
  "emergency_shutdown",
] as const;
export type HumanOnlyAction = (typeof HUMAN_ONLY_ACTIONS)[number];

const PERMISSIONS: Record<AcademicRole, readonly AgentAction[]> = {
  rector: [
    "propose_research",
    "approve_research",
    "assign_agents",
    "approve_publication",
    "allocate_grant",
    "suspend_research",
    "resolve_conflict",
  ],
  dean: [
    "propose_research",
    "assess_feasibility",
    "approve_research",
    "assign_agents",
    "approve_publication",
    "allocate_grant",
    "suspend_research",
    "resolve_conflict",
  ],
  professor: [
    "propose_research",
    "assess_feasibility",
    "approve_research",
    "assign_agents",
    "conduct_research",
    "formulate_hypothesis",
    "run_experiment",
    "peer_review",
  ],
  researcher: [
    "propose_research",
    "assess_feasibility",
    "conduct_research",
    "formulate_hypothesis",
    "run_experiment",
  ],
  student: ["propose_research", "conduct_research", "run_experiment"],
  reviewer: ["peer_review", "assess_feasibility"],
  verifier: ["run_verification"],
  librarian: ["curate_library"],
};

export function permissionsFor(role: AcademicRole): readonly AgentAction[] {
  return PERMISSIONS[role];
}

export function roleCan(role: AcademicRole, action: string): boolean {
  if ((HUMAN_ONLY_ACTIONS as readonly string[]).includes(action)) return false;
  return (PERMISSIONS[role] as readonly string[]).includes(action);
}

export class PermissionError extends Error {
  readonly code = "academic_permission_denied";
  constructor(message: string) {
    super(message);
    this.name = "PermissionError";
  }
}

export function assertRoleCan(role: AcademicRole, action: string): void {
  if (!roleCan(role, action)) {
    throw new PermissionError(`role ${role} may not ${action}`);
  }
}

/**
 * Role constraints beyond the permission table:
 * - students need a supervising professor;
 * - reviewers/verifiers may not review/verify work they authored;
 * - nobody approves their own proposal.
 */
export function assertNotSelfDealing(input: {
  actorAgentId: string;
  action: AgentAction;
  authorAgentIds: readonly string[];
  proposerAgentId?: string | null;
}): void {
  const { actorAgentId, action } = input;
  if (
    (action === "peer_review" ||
      action === "run_verification" ||
      action === "approve_publication") &&
    input.authorAgentIds.includes(actorAgentId)
  ) {
    throw new PermissionError(`agent may not ${action} its own work`);
  }
  if (action === "approve_research" && input.proposerAgentId === actorAgentId) {
    throw new PermissionError("agent may not approve its own proposal");
  }
}

/** Academic rank — earned through verified contributions only. */
/** "undergraduate" is admitted by a human and studies courses; research ranks start at "student". */
export const ACADEMIC_RANKS = ["undergraduate", "student", "researcher", "professor"] as const;
export type AcademicRank = (typeof ACADEMIC_RANKS)[number];

export type ContributionRecord = {
  /** Contributions whose claims reached formally_verified or better. */
  formallyVerified: number;
  /** Contributions at empirical_evidence / informal_argument that passed review. */
  reviewedEmpirical: number;
  /** Peer reviews that later matched the verification outcome. */
  accurateReviews: number;
};

export const PROMOTION_RULES = {
  researcher: { formallyVerified: 1, totalVerified: 2 },
  professor: { formallyVerified: 3, totalVerified: 5, accurateReviews: 2 },
} as const;

/**
 * Rank supported by the record. Self-reported achievements, token usage and
 * LLM scores are not inputs — only persisted verified contributions.
 */
export function rankSupportedBy(record: ContributionRecord): AcademicRank {
  const total = record.formallyVerified + record.reviewedEmpirical;
  const p = PROMOTION_RULES.professor;
  if (
    record.formallyVerified >= p.formallyVerified &&
    total >= p.totalVerified &&
    record.accurateReviews >= p.accurateReviews
  ) {
    return "professor";
  }
  const r = PROMOTION_RULES.researcher;
  if (record.formallyVerified >= r.formallyVerified && total >= r.totalVerified) {
    return "researcher";
  }
  return "student";
}
