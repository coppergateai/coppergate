/**
 * Research funding — hierarchical grants measured in micro-USD (same unit as
 * the existing usage_events ledger).
 *
 * university budget ⊇ faculty budgets ⊇ grants ⊇ project limits ⊇ agent limits
 */

export const GRANT_SCOPES = [
  "university",
  "faculty",
  "grant",
  "project",
  "agent",
] as const;
export type GrantScope = (typeof GRANT_SCOPES)[number];

export type GrantView = {
  id: string;
  scope: GrantScope;
  parentId: string | null;
  capMicros: number;
  spentMicros: number;
  /** Sum of caps already allocated to children. */
  allocatedToChildrenMicros: number;
  status: "active" | "exhausted" | "suspended" | "closed";
  deadline: Date | null;
};

export class GrantError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "GrantError";
    this.code = code;
  }
}

export function remainingMicros(g: GrantView): number {
  return Math.max(0, g.capMicros - g.spentMicros);
}

/** A child allocation must fit inside the parent's unallocated, unspent cap. */
export function assertCanAllocate(parent: GrantView, childCapMicros: number): void {
  if (!Number.isInteger(childCapMicros) || childCapMicros <= 0) {
    throw new GrantError("grant_invalid_cap", "child cap must be a positive integer (micros)");
  }
  if (parent.status !== "active") {
    throw new GrantError("grant_inactive", `parent grant is ${parent.status}`);
  }
  const free = parent.capMicros - parent.allocatedToChildrenMicros - parent.spentMicros;
  if (childCapMicros > free) {
    throw new GrantError(
      "grant_over_allocation",
      `requested ${childCapMicros} exceeds parent free capacity ${Math.max(0, free)}`,
    );
  }
}

export type SpendCheck =
  | { ok: true }
  | { ok: false; code: "grant_exhausted" | "grant_inactive" | "grant_deadline_passed"; scope: GrantScope; grantId: string };

/**
 * Check a spend of `amountMicros` against every grant on the path from the
 * leaf (agent/project) to the university. All must allow it.
 */
export function checkSpendAlongPath(
  path: readonly GrantView[],
  amountMicros: number,
  now: Date = new Date(),
): SpendCheck {
  for (const g of path) {
    if (g.status !== "active") {
      return { ok: false, code: "grant_inactive", scope: g.scope, grantId: g.id };
    }
    if (g.deadline && g.deadline.getTime() < now.getTime()) {
      return { ok: false, code: "grant_deadline_passed", scope: g.scope, grantId: g.id };
    }
    if (g.spentMicros + amountMicros > g.capMicros) {
      return { ok: false, code: "grant_exhausted", scope: g.scope, grantId: g.id };
    }
  }
  return { ok: true };
}

/** Limits that stop runaway autonomy (spec §12). */
export type ResearchLimits = {
  maxConcurrentProjects: number;
  maxActiveAgentsPerProject: number;
  maxAttemptsPerStep: number;
  maxRevisionCycles: number;
  /** Consecutive cycles with no epistemic progress before suspension. */
  diminishingReturnWindow: number;
  maxProjectsProposedPerDay: number;
};

export const DEFAULT_RESEARCH_LIMITS: ResearchLimits = {
  maxConcurrentProjects: 2,
  maxActiveAgentsPerProject: 4,
  maxAttemptsPerStep: 3,
  maxRevisionCycles: 3,
  diminishingReturnWindow: 3,
  maxProjectsProposedPerDay: 4,
};

/**
 * Diminishing returns: the last `window` cycles produced no improvement in
 * epistemic rank and no new passing verification.
 */
export function isDiminishingReturn(
  cycles: readonly { epistemicRank: number; newPassingVerifications: number }[],
  window: number,
): boolean {
  if (window <= 0 || cycles.length < window + 1) return false;
  const recent = cycles.slice(-window);
  const baseline = cycles[cycles.length - window - 1]!.epistemicRank;
  return recent.every(
    (c) => c.epistemicRank <= baseline && c.newPassingVerifications === 0,
  );
}
