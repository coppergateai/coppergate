import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLlmBudget, isPaidProvider, monthlyCapFromLimits, monthStartUtc, MAX_MONTHLY_LLM_CAP_MICROS } from "./llm-policy.js";

test("paid LLM gates: kill switch, unset cap, cap reached", () => {
  const base = { paidEnabled: true, monthlyCapMicros: 10_000_000, spentThisMonthMicros: 0, estimateMicros: 100 };
  assert.equal(checkLlmBudget({ ...base, paidEnabled: false }).ok, false);
  const unset = checkLlmBudget({ ...base, monthlyCapMicros: 0 });
  assert.equal(!unset.ok && unset.code, "monthly_cap_unset");
  const full = checkLlmBudget({ ...base, spentThisMonthMicros: 9_999_950 });
  assert.equal(!full.ok && full.code, "monthly_cap_reached");
  assert.deepEqual(checkLlmBudget(base), { ok: true, remainingMicros: 10_000_000 });
});

test("cap parsing and provider classification", () => {
  assert.equal(monthlyCapFromLimits({}), 0);
  assert.equal(monthlyCapFromLimits({ monthlyLlmCapMicros: -5 }), 0);
  assert.equal(monthlyCapFromLimits({ monthlyLlmCapMicros: 1e12 }), MAX_MONTHLY_LLM_CAP_MICROS);
  assert.equal(isPaidProvider("deterministic"), false);
  assert.equal(isPaidProvider("anthropic"), true);
  assert.equal(monthStartUtc(new Date("2026-12-20T10:00:00Z")).toISOString(), "2026-12-01T00:00:00.000Z");
});
