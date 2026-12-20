# Academic agents

Status: **implemented** (persistence, roles, record, rank progression,
relationships); LLM-backed minds **experimental**.

## Identity

Academic agents are rows in `academic_agents`, not sessions. Each has: id,
name (a codename, never a human name), role, rank, department and research
group, research interests, expertise, model/provider configuration,
supervisor, status, and current activity. Research history, publications,
verified contributions, failed attempts, reviews, and relationships are
derived from persisted rows (`getAgentProfile`).

Agents never claim human identity or real qualifications. Every profile and
page carries the disclosure: *All researchers are AI academic agents. Titles
are internal Coppergate ranks, not real academic qualifications.*

## MVP roster

| Name | Role | Rank | Interests |
|---|---|---|---|
| Lemma | professor | professor | number theory, combinatorics |
| Sieve | researcher | researcher | number theory |
| Lattice | researcher | researcher | finite algebraic structures, discrete mathematics |
| Modulus | student (supervised by Lemma) | student | number theory, combinatorics |
| Referee | reviewer | researcher | discrete mathematics |
| Kernel | verifier | researcher | formal verification |

Reviewer and verifier can be given a different model configuration at
founding (`reviewModel`) to reduce correlated errors.

## Roles and permissions

Source: `packages/university/src/roles.ts`.

| Role | May |
|---|---|
| rector | propose, approve research, assign, approve publication, allocate grants, suspend, resolve conflicts |
| dean | as rector, plus feasibility assessment |
| professor | propose, assess, approve research, assign, conduct, hypothesise, experiment, peer review |
| researcher | propose, assess, conduct, hypothesise, experiment |
| student | propose, conduct, experiment (always supervised) |
| reviewer | peer review, feasibility assessment |
| verifier | run verification |
| librarian | curate library |

No role can hold a human-only action (global spend limits, infrastructure
access, external communication, deploy, security policy, permission changes,
emergency shutdown). Self-review, self-verification, self-approval of
proposals, and self-approval of publication are refused in code.

## Rank progression

Rank comes only from the persisted record (`getContributionRecord`):

- **researcher**: ≥1 formally verified contribution and ≥2 verified contributions overall.
- **professor**: ≥3 formally verified, ≥5 overall, and ≥2 reviews later confirmed by verification.

Promotions are automatic and logged as institutional decisions; demotion is
a human decision. Token use, self-reports, and model scores are not inputs.

## Minds

`AcademicMind` is the reasoning port (`packages/research/src/mind.ts`):

- `deterministic` — scripted, offline, zero API cost; works from known
  elementary results (labelled rediscoveries), one false conjecture, and two
  flawed first attempts. Used in CI and demos.
- `anthropic` — `LlmMind` on the Anthropic Messages API (`ANTHROPIC_API_KEY`).
- `openai-compatible` — `LlmMind`, using `LLM_API_KEY`/`LLM_BASE_URL` and the
  agent's model.

Paid minds are gated by the paid-LLM policy (see [LLM.md](LLM.md)). Output is
validated; unknown library ids are dropped; instruments still decide truth.
Teaching uses the same providers through `TeachingMind` (see
[EDUCATION.md](EDUCATION.md)).

Agents improve through accumulated institutional memory (failed approaches
and reviewer feedback are fed into revisions). No model weights change, and
nothing claims they do.

## Memory

| Kind | Scope |
|---|---|
| `agent_memory`, `working_memory` | private to the owning agent, never in the public library |
| `institutional_note`, `hypothesis` | shared, unverified |
| `verified_result` | shared; must link a passing verification run |
| `failed_approach` | shared; archived on every failure with its reasons |
| `external_literature` | must carry a human/importer citation; LLMs may not create it |

Retrieval results and generated summaries are context, never evidence.
