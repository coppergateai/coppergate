/**
 * LlmProvider — one JSON-producing completion, with exact token usage and cost.
 *
 * Providers never decide whether a call may happen: callers check the spend
 * policy (kill switch, monthly cap, grants) with `estimateMaxCostMicros`
 * before calling `complete`, and charge `costMicros` afterwards.
 */
import Anthropic from "@anthropic-ai/sdk";
import { chatCompletionJson, resolveLlmChatConfig } from "./openai-chat.js";
import { costMicros, maxCallCostMicros, priceTable, type ModelPrice } from "./pricing.js";

export const LLM_PROVIDER_NAMES = ["anthropic", "openai-compatible"] as const;
export type LlmProviderName = (typeof LLM_PROVIDER_NAMES)[number];

export type LlmCompletion = {
  content: string;
  provider: LlmProviderName;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
};

export interface LlmProvider {
  readonly name: LlmProviderName;
  readonly model: string;
  readonly maxOutputTokens: number;
  estimateMaxCostMicros(input: { system: string; user: string }): number;
  complete(input: { system: string; user: string }): Promise<LlmCompletion>;
}

export class LlmProviderError extends Error {
  constructor(
    readonly code: "no_api_key" | "unpriced_model" | "refusal" | "truncated" | "empty" | "unsupported_provider",
    message: string,
  ) {
    super(message);
    this.name = "LlmProviderError";
  }
}

/** Minimal surface of the Anthropic client we use; injectable for tests. */
export type AnthropicMessagesClient = Pick<Anthropic, "beta">;

export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic" as const;
  constructor(
    private readonly client: AnthropicMessagesClient,
    readonly model: string,
    private readonly price: ModelPrice,
    private readonly prices: Record<string, ModelPrice>,
    readonly maxOutputTokens = 8_000,
    private readonly effort?: "low" | "medium" | "high" | "xhigh" | "max",
  ) {}

  estimateMaxCostMicros(input: { system: string; user: string }): number {
    return maxCallCostMicros(this.price, { promptChars: input.system.length + input.user.length, maxOutputTokens: this.maxOutputTokens });
  }

  async complete(input: { system: string; user: string }): Promise<LlmCompletion> {
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: this.maxOutputTokens,
      // On a safety decline the API re-runs the request on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: input.system,
      messages: [{ role: "user", content: input.user }],
      ...(this.effort ? { output_config: { effort: this.effort } } : {}),
    });
    const u = res.usage;
    // Price by the model that actually served the request; never below the requested model.
    const served = this.prices[res.model] ?? this.price;
    const usage = {
      inputTokens: u.input_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    };
    const cost = Math.max(costMicros(served, usage), costMicros(this.price, usage));
    const base = { provider: this.name, model: res.model, inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens, outputTokens: usage.outputTokens, costMicros: cost };
    if (res.stop_reason === "refusal") throw Object.assign(new LlmProviderError("refusal", "model declined the request"), { completion: base });
    if (res.stop_reason === "max_tokens") throw Object.assign(new LlmProviderError("truncated", "output hit max_tokens"), { completion: base });
    const text = res.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("")
      .trim();
    if (!text) throw Object.assign(new LlmProviderError("empty", "no text in response"), { completion: base });
    return { ...base, content: text };
  }
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name = "openai-compatible" as const;
  constructor(
    private readonly config: NonNullable<ReturnType<typeof resolveLlmChatConfig>>,
    readonly model: string,
    private readonly price: ModelPrice,
    readonly maxOutputTokens = 8_000,
  ) {}

  estimateMaxCostMicros(input: { system: string; user: string }): number {
    return maxCallCostMicros(this.price, { promptChars: input.system.length + input.user.length, maxOutputTokens: this.maxOutputTokens });
  }

  async complete(input: { system: string; user: string }): Promise<LlmCompletion> {
    const r = await chatCompletionJson({ ...this.config, model: this.model }, { ...input, maxTokens: this.maxOutputTokens });
    const inputTokens = r.inputTokens ?? r.totalTokens;
    const outputTokens = r.outputTokens ?? 0;
    return {
      content: r.content,
      provider: this.name,
      model: r.model,
      inputTokens,
      outputTokens,
      costMicros: costMicros(this.price, { inputTokens, outputTokens }),
    };
  }
}

/**
 * Build a provider from environment. Returns an error code instead of a
 * provider when the call could not be priced or authenticated.
 *
 *   ANTHROPIC_API_KEY             key for provider "anthropic"
 *   LLM_API_KEY / LLM_BASE_URL    key and endpoint for "openai-compatible"
 *   LLM_PRICES_JSON               prices for models not in the built-in table
 *   LLM_MAX_OUTPUT_TOKENS         per-call output ceiling (default 8000)
 *   LLM_EFFORT                    optional effort for Anthropic models
 */
export function createLlmProvider(
  spec: { provider: string; model: string },
  env: NodeJS.ProcessEnv = process.env,
  deps: { anthropic?: AnthropicMessagesClient } = {},
): { ok: true; provider: LlmProvider } | { ok: false; code: LlmProviderError["code"]; message: string } {
  const prices = priceTable(env);
  const price = prices[spec.model];
  const maxOut = Math.max(256, Math.min(64_000, Number(env.LLM_MAX_OUTPUT_TOKENS ?? 8_000) || 8_000));
  if (spec.provider === "anthropic") {
    if (!price) return { ok: false, code: "unpriced_model", message: `no price for ${spec.model}; add it to LLM_PRICES_JSON` };
    if (!deps.anthropic && !env.ANTHROPIC_API_KEY?.trim()) return { ok: false, code: "no_api_key", message: "ANTHROPIC_API_KEY is not set" };
    const client = deps.anthropic ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY!.trim(), timeout: 300_000 });
    const effort = (["low", "medium", "high", "xhigh", "max"] as const).find((e) => e === env.LLM_EFFORT);
    return { ok: true, provider: new AnthropicProvider(client, spec.model, price, prices, maxOut, effort) };
  }
  if (spec.provider === "openai-compatible" || spec.provider === "openai") {
    if (!price) return { ok: false, code: "unpriced_model", message: `no price for ${spec.model}; add it to LLM_PRICES_JSON` };
    const cfg = resolveLlmChatConfig({ model: spec.model, timeoutMs: 120_000 });
    if (!cfg) return { ok: false, code: "no_api_key", message: "LLM_API_KEY is not set" };
    return { ok: true, provider: new OpenAiCompatibleProvider(cfg, spec.model, price, maxOut) };
  }
  return { ok: false, code: "unsupported_provider", message: `unsupported provider ${spec.provider}` };
}
