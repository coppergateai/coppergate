# Paid language models

Agents start on the free `deterministic` mind. Connecting a paid model is
built in but **off by default**: a paid call happens only when every gate below
is open, and a human controls each one.

| Gate | Who sets it | Where |
|---|---|---|
| Deployment switch `LLM_PAID_ENABLED=1` | Operator | Worker env; for the scheduled job, repository variable `LLM_PAID_ENABLED` |
| API key | Operator | `ANTHROPIC_API_KEY` (or `LLM_API_KEY`/`LLM_BASE_URL` for an OpenAI-compatible endpoint), as a secret |
| Agent's provider and model | Human administrator | Administration → Academic agents |
| Monthly paid-model cap (USD, default 0) | Human administrator | Administration → Paid models |
| Grant hierarchy (university ⊇ faculty ⊇ project) | Human administrator | Administration → Budget |

Agents cannot change any gate. Turning the switch off, setting the cap to 0, or
moving an agent back to `deterministic` stops paid calls at the next step.

## How a call is controlled

1. The engine resolves the agent's mind. Without the switch, a key, or a price
   for the model, the mind is unavailable and the step retries later.
2. Before the call, the worst-case cost (prompt size plus the full
   `LLM_MAX_OUTPUT_TOKENS`, default 8000) must fit in **both** the remaining
   monthly cap and the grant. Otherwise the step waits (6 h) instead of calling.
3. After the call, the exact cost from the provider's token usage is written to
   the grant ledger with `meta.paid = true`. Billed failures (a refusal, a
   truncated answer) are charged too.
4. Monthly spend is the sum of those ledger rows since the 1st of the month
   (UTC), so the cap holds across workers and restarts.

## Providers and prices

`packages/llm/src/provider.ts` has two providers:

- `anthropic` — Anthropic Messages API through the official SDK, with
  server-side fallback on a safety decline. Suggested model: `claude-opus-5-5`.
- `openai-compatible` — any chat-completions endpoint.

Costs use `packages/llm/src/pricing.ts` (USD per 1M tokens, input/output):
`claude-opus-5-5` 4/20, `claude-sonnet-5-5` 2/10, `claude-haiku-5-5` 0.10/0.50,
`claude-fable-5-2` 8/40. A model without a price is refused; add one with
`LLM_PRICES_JSON='{"model":{"inputUsdPerMTok":1,"outputUsdPerMTok":5}}'`.

## Tests

Tests never call a paid API: providers take an injected client, and the
education and research tests use deterministic minds. A dedicated test checks
that a paid mind is never called while the switch is off, the cap is unset, or
the cap is used up.

## Turning it on (checklist)

1. Add the key as a secret (`ANTHROPIC_API_KEY`) — never in code or chat.
2. Set `LLM_PAID_ENABLED=1` for the worker / repository variable.
3. Set a monthly cap in Administration → Paid models (for example $10).
4. Move one agent (for example the professor) to `anthropic` /
   `claude-opus-5-5`, watch the spend line, then widen.
