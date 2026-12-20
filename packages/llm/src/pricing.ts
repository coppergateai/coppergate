/**
 * Per-model token prices in micro-dollars per 1M tokens (1 USD = 1_000_000 micros).
 *
 * A paid call is only allowed for a model that has a price here (or in the
 * LLM_PRICES_JSON override), so spend can always be computed and capped.
 * Anthropic rates: first-party API list prices, cached 2026-11-03.
 */
export type ModelPrice = { inputPerMTok: number; outputPerMTok: number; cacheReadPerMTok?: number; cacheWritePerMTok?: number };

const usd = (n: number) => Math.round(n * 1_000_000);

export const DEFAULT_MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-opus-5-5": { inputPerMTok: usd(4), outputPerMTok: usd(20), cacheReadPerMTok: usd(0.2), cacheWritePerMTok: usd(5) },
  "claude-sonnet-5-5": { inputPerMTok: usd(2), outputPerMTok: usd(10), cacheReadPerMTok: usd(0.1), cacheWritePerMTok: usd(2.5) },
  "claude-haiku-5-5": { inputPerMTok: usd(0.1), outputPerMTok: usd(0.5), cacheReadPerMTok: usd(0.01), cacheWritePerMTok: usd(0.125) },
  "claude-fable-5-2": { inputPerMTok: usd(8), outputPerMTok: usd(40), cacheReadPerMTok: usd(0.2), cacheWritePerMTok: usd(10) },
};

/** Parse LLM_PRICES_JSON: {"model": {"inputUsdPerMTok": 1, "outputUsdPerMTok": 5}}. Bad entries are ignored. */
export function parsePriceOverrides(raw: string | undefined): Record<string, ModelPrice> {
  if (!raw?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  const out: Record<string, ModelPrice> = {};
  if (!parsed || typeof parsed !== "object") return out;
  for (const [model, v] of Object.entries(parsed as Record<string, unknown>)) {
    const p = v as { inputUsdPerMTok?: unknown; outputUsdPerMTok?: unknown };
    if (typeof p?.inputUsdPerMTok === "number" && typeof p.outputUsdPerMTok === "number" && p.inputUsdPerMTok >= 0 && p.outputUsdPerMTok >= 0) {
      out[model] = { inputPerMTok: usd(p.inputUsdPerMTok), outputPerMTok: usd(p.outputUsdPerMTok) };
    }
  }
  return out;
}

export function priceTable(env: NodeJS.ProcessEnv = process.env): Record<string, ModelPrice> {
  return { ...DEFAULT_MODEL_PRICES, ...parsePriceOverrides(env.LLM_PRICES_JSON) };
}

export type TokenUsage = { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number };

/** Exact cost of a finished call, rounded up to whole micros. */
export function costMicros(price: ModelPrice, u: TokenUsage): number {
  const m =
    u.inputTokens * price.inputPerMTok +
    u.outputTokens * price.outputPerMTok +
    (u.cacheReadTokens ?? 0) * (price.cacheReadPerMTok ?? price.inputPerMTok) +
    (u.cacheWriteTokens ?? 0) * (price.cacheWritePerMTok ?? price.inputPerMTok);
  return Math.ceil(m / 1_000_000);
}

/** Worst-case cost of one call before it is made (rough 3 chars per input token). */
export function maxCallCostMicros(price: ModelPrice, input: { promptChars: number; maxOutputTokens: number }): number {
  return costMicros(price, { inputTokens: Math.ceil(input.promptChars / 3), outputTokens: input.maxOutputTokens });
}
