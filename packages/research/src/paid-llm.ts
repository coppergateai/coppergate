/**
 * Paid-LLM guard: the last gate before any call that costs real money.
 *
 *   LLM_PAID_ENABLED=1   operator kill switch for the whole deployment (default off)
 *   university limits.monthlyLlmCapMicros   human-set monthly cap (default 0 = off)
 *
 * Spend is read from the grant ledger (entries with meta.paid = true), so the
 * cap holds across workers, restarts and the web app.
 */
import { getUniversity, llmSpendThisMonth, type Database } from "@coppergate/db";
import { checkLlmBudget, monthlyCapFromLimits, type LlmBudgetCheck } from "@coppergate/university";

export class LlmBudgetError extends Error {
  constructor(
    readonly code: Extract<LlmBudgetCheck, { ok: false }>["code"],
    message: string,
  ) {
    super(message);
    this.name = "LlmBudgetError";
  }
}

export interface PaidLlmGuard {
  /** Throws LlmBudgetError unless a call costing up to `estimateMicros` may start now. */
  check(universityId: string, estimateMicros: number): Promise<void>;
}

export function paidLlmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LLM_PAID_ENABLED === "1";
}

export function createPaidLlmGuard(db: Database, env: NodeJS.ProcessEnv = process.env, now: () => Date = () => new Date()): PaidLlmGuard {
  return {
    async check(universityId, estimateMicros) {
      const u = await getUniversity(db, universityId);
      if (!u) throw new LlmBudgetError("monthly_cap_unset", "university not found");
      const r = checkLlmBudget({
        paidEnabled: paidLlmEnabled(env),
        monthlyCapMicros: monthlyCapFromLimits(u.limits),
        spentThisMonthMicros: await llmSpendThisMonth(db, { universityId, now: now() }),
        estimateMicros,
      });
      if (!r.ok) throw new LlmBudgetError(r.code, r.message);
    },
  };
}
