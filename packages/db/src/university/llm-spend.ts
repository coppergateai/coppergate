/**
 * Paid LLM spend: monthly totals from the grant ledger and the human-only cap.
 */
import { and, eq, gte, sql } from "drizzle-orm";
import { MAX_MONTHLY_LLM_CAP_MICROS, monthStartUtc } from "@coppergate/university";
import type { Database } from "../client.js";
import { grantLedger, universities } from "./schema.js";
import { recordInstitutionalDecision, UniversityError } from "./institution.js";

/** Micros charged for paid model calls since the start of this UTC month. */
export async function llmSpendThisMonth(db: Database, input: { universityId: string; now?: Date }): Promise<number> {
  const since = monthStartUtc(input.now ?? new Date());
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${grantLedger.costMicros}), 0)::text` })
    .from(grantLedger)
    .where(
      and(
        eq(grantLedger.universityId, input.universityId),
        eq(grantLedger.kind, "llm_tokens"),
        sql`${grantLedger.meta}->>'paid' = 'true'`,
        gte(grantLedger.createdAt, since),
      ),
    );
  return Number(row?.total ?? 0);
}

/** Human administrator only: set the monthly paid-LLM cap (0 turns paid calls off). */
export async function setMonthlyLlmCap(
  db: Database,
  input: { universityId: string; humanUserId: string; capMicros: number },
): Promise<void> {
  if (!Number.isInteger(input.capMicros) || input.capMicros < 0 || input.capMicros > MAX_MONTHLY_LLM_CAP_MICROS) {
    throw new UniversityError("llm_cap_invalid", `monthly cap must be between 0 and ${MAX_MONTHLY_LLM_CAP_MICROS} micros`);
  }
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(universities).where(eq(universities.id, input.universityId)).for("update");
    if (!u) throw new UniversityError("university_not_found", "university not found");
    await tx
      .update(universities)
      .set({ limits: { ...u.limits, monthlyLlmCapMicros: input.capMicros }, updatedAt: new Date() })
      .where(eq(universities.id, u.id));
    await recordInstitutionalDecision(tx, {
      universityId: u.id,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: "set_monthly_llm_cap",
      targetType: "university",
      targetId: u.id,
      meta: { capMicros: input.capMicros, previous: u.limits.monthlyLlmCapMicros ?? 0 },
    });
  });
}
