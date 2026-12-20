# Mathematics MVP

## Run it locally

```bash
docker compose up -d                       # Postgres
pnpm install && pnpm db:migrate
# Lean 4 (core) and SymPy must be on the machine for local instruments:
#   https://github.com/leanprover/lean4/releases  (4.15.0 tested)
#   python3 -m pip install sympy==1.14.0
export LEAN_BIN=/path/to/lean
DEMO_PUBLIC=1 pnpm --filter @coppergate/research demo   # real research session, no API cost
pnpm --filter @coppergate/web dev                        # open /university/university-demonstration
```

In a real workspace: sidebar → **University** → found it with a budget →
Administration → **Start research**. The worker's scheduler
(`UNIVERSITY_TICK_MS`, default 30 s) does the rest.

Production instruments need `INSTRUMENT_MODE=docker` and an image built from
`Dockerfile.instruments` (`INSTRUMENT_IMAGE`). Agents use the deterministic
mind until an administrator switches them to a paid provider, the deployment
turns on `LLM_PAID_ENABLED=1` and a human sets a monthly cap ([LLM.md](LLM.md));
no paid run happens otherwise.

## What the MVP contains

One faculty, one department, six persistent agents (professor, two
researchers, student, reviewer, verifier), one scheduler, one knowledge base,
one Lean 4 adapter, one Python adapter, one peer-review workflow, one journal,
one public-capable observatory.

## Acceptance criteria (spec §15)

Verified by `packages/research/src/engine.test.ts`, which runs in CI against
real Postgres, **real Lean 4.15.0**, and real Python/SymPy.

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Starts with approved scope and bounded budget | ✅ | `foundUniversity` (scope ⊆ MVP areas, budget required, starts paused) |
| 2 | Agent independently proposes a question | ✅ | scheduler `proposeNext`; test asserts every project has an agent proposer |
| 3 | Question persisted and evaluated | ✅ | `research_projects` + feasibility + literature review steps |
| 4 | Agents generate candidate solutions | ✅ | `research_candidates` |
| 5 | Candidate proof translated into Lean | ✅ | candidates carry Lean source + theorem names |
| 6 | Proof executed in an isolated environment | ✅ | local process isolation in CI; docker `--network=none` in production |
| 7 | Independent reviewer evaluates | ✅ | `peer_reviews`, self-review refused |
| 8 | Verification evidence persisted | ✅ | `verification_runs` with tool version, hashes, logs, axioms |
| 9 | Success archived with provenance | ✅ | publication + `verified_result` linked to the Lean run |
| 10 | Failure archived without misrepresentation | ✅ | `n²+n+41` refuted (counterexample n=40); `sorry` → `rejected_shortcut`; failed Lean attempt revised |
| 11 | Survives restart | ✅ | worker switch after lease expiry mid-run in the test |
| 12 | New cycle without a human prompt | ✅ | proposals continue each tick until scope/limits stop them |
| 13 | Administrator can pause/stop any time | ✅ | pause test; emergency stop test in `@coppergate/db` |
| 14 | Public interface shows actual history | ✅ | `/university/[slug]` reads only persisted rows |

Rediscoveries are labelled as rediscoveries in titles, badges, and the
`novelty` field.

## Implemented vs experimental vs future

| | |
|---|---|
| **Implemented** | domain model, persistence, engine, scheduler, Lean/Python instruments, review, journal, library, observatory, admin, audit |
| **Experimental** | `LlmMind` (no prompt tuning or evaluation yet); Mathlib image; docker executor in production (spec'd, not exercised in CI) |
| **Future** | other faculties; external literature import; publication revisions beyond v1; vector search; reproducing results across different Lean versions; human approval inbox for research when no academic approver exists |
