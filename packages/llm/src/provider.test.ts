import assert from "node:assert/strict";
import { test } from "node:test";
import { costMicros, DEFAULT_MODEL_PRICES, maxCallCostMicros, parsePriceOverrides } from "./pricing.js";
import { createLlmProvider, LlmProviderError, type AnthropicMessagesClient } from "./provider.js";

function fakeAnthropic(reply: Record<string, unknown>, seen: unknown[] = []): AnthropicMessagesClient {
  return { beta: { messages: { create: async (body: unknown) => (seen.push(body), reply) } } } as unknown as AnthropicMessagesClient;
}

test("pricing: exact cost and worst-case estimate", () => {
  const p = DEFAULT_MODEL_PRICES["claude-opus-5-5"]!;
  // 1M input at $4 + 1M output at $20
  assert.equal(costMicros(p, { inputTokens: 1_000_000, outputTokens: 1_000_000 }), 24_000_000);
  assert.equal(costMicros(p, { inputTokens: 1, outputTokens: 0 }), 4);
  assert.ok(maxCallCostMicros(p, { promptChars: 3000, maxOutputTokens: 8000 }) >= 160_000);
  assert.deepEqual(parsePriceOverrides('{"m":{"inputUsdPerMTok":1,"outputUsdPerMTok":2},"bad":{}}'), {
    m: { inputPerMTok: 1_000_000, outputPerMTok: 2_000_000 },
  });
  assert.deepEqual(parsePriceOverrides("not json"), {});
});

test("createLlmProvider refuses without a key or a price", () => {
  assert.deepEqual(createLlmProvider({ provider: "anthropic", model: "claude-opus-5-5" }, {}).ok, false);
  const r = createLlmProvider({ provider: "anthropic", model: "mystery-1" }, { ANTHROPIC_API_KEY: "x" });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "unpriced_model");
  const u = createLlmProvider({ provider: "llama-local", model: "m" }, {});
  assert.equal(!u.ok && u.code, "unsupported_provider");
});

test("anthropic provider reports text, tokens and cost; refusals throw", async () => {
  const seen: unknown[] = [];
  const ok = createLlmProvider(
    { provider: "anthropic", model: "claude-opus-5-5" },
    {},
    {
      anthropic: fakeAnthropic(
        {
          model: "claude-opus-5-5",
          stop_reason: "end_turn",
          content: [{ type: "text", text: '{"a":1}' }],
          usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        },
        seen,
      ),
    },
  );
  assert.ok(ok.ok);
  const c = await ok.provider.complete({ system: "s", user: "u" });
  assert.equal(c.content, '{"a":1}');
  assert.equal(c.costMicros, 1000 * 4 + 500 * 20);
  assert.equal((seen[0] as { model: string }).model, "claude-opus-5-5");

  const refused = createLlmProvider(
    { provider: "anthropic", model: "claude-opus-5-5" },
    {},
    { anthropic: fakeAnthropic({ model: "claude-opus-5-5", stop_reason: "refusal", content: [], usage: { input_tokens: 10, output_tokens: 0 } }) },
  );
  assert.ok(refused.ok);
  await assert.rejects(refused.provider.complete({ system: "s", user: "u" }), (e: unknown) => e instanceof LlmProviderError && e.code === "refusal");
});
