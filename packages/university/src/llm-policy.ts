/**
 * Paid LLM spend policy.
 *
 * A paid model call happens only when every gate is open:
 *   1. the operator turned paid calls on for the deployment (LLM_PAID_ENABLED=1),
 *   2. a human set a monthly cap for the university (default 0 = off),
 *   3. the worst-case cost of the call fits in what is left of that cap,
 *   4. the grant hierarchy can pay for it (checked separately by the ledger).
 * Agents cannot change any of these: only human administrators set the cap.
 */

export const AGENT_PROVIDERS = ["deterministic", "anthropic", "openai-compatible"] as const;
export type AgentProvider = (typeof AGENT_PROVIDERS)[number];

export function isAgentProvider(v: string): v is AgentProvider {
  return (AGENT_PROVIDERS as readonly string[]).includes(v);
}

export function isPaidProvider(provider: string): boolean {
  return provider !== "deterministic";
}

/** Hard ceiling a human may set per month, so a typo cannot authorise a fortune ($500). */
export const MAX_MONTHLY_LLM_CAP_MICROS = 500_000_000;

export type LlmBudgetCheck =
  | { ok: true; remainingMicros: number }
  | { ok: false; code: "paid_llm_disabled" | "monthly_cap_unset" | "monthly_cap_reached"; message: string };

export function checkLlmBudget(input: {
  paidEnabled: boolean;
  monthlyCapMicros: number;
  spentThisMonthMicros: number;
  estimateMicros: number;
}): LlmBudgetCheck {
  if (!input.paidEnabled) {
    return { ok: false, code: "paid_llm_disabled", message: "paid LLM calls are turned off for this deployment" };
  }
  if (!(input.monthlyCapMicros > 0)) {
    return { ok: false, code: "monthly_cap_unset", message: "no monthly LLM cap is set for this university" };
  }
  const remaining = input.monthlyCapMicros - input.spentThisMonthMicros;
  if (remaining < input.estimateMicros) {
    return {
      ok: false,
      code: "monthly_cap_reached",
      message: `monthly LLM cap reached (${input.spentThisMonthMicros} of ${input.monthlyCapMicros} micros used, call may cost ${input.estimateMicros})`,
    };
  }
  return { ok: true, remainingMicros: remaining };
}

/** Start of the calendar month (UTC) that `now` falls in. */
export function monthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function monthlyCapFromLimits(limits: unknown): number {
  const v = (limits as { monthlyLlmCapMicros?: unknown } | null)?.monthlyLlmCapMicros;
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? Math.min(v, MAX_MONTHLY_LLM_CAP_MICROS) : 0;
}
