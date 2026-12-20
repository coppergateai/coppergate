# University architecture

Status markers: **[implemented]**, **[experimental]**, **[planned]**.

## Bounded contexts

```text
                    ┌──────────────────────────────────────────┐
 apps/web ─────────▶│ /university (public, read-only)          │ [planned: Phase 6]
                    │ /university/admin (workspace owners)     │
                    └──────────────┬───────────────────────────┘
                                   │
 apps/worker ── research tick ─────┤  claim lease → one step → release   [planned: Phase 3]
                                   │
                    ┌──────────────▼───────────────────────────┐
                    │ packages/db/src/university  (persistence)│ [implemented]
                    │  institution · research · grants          │
                    └──────────────┬───────────────────────────┘
                                   │ uses pure rules from
                    ┌──────────────▼───────────────────────────┐
                    │ packages/university (pure domain)        │ [implemented]
                    │  research-sm · epistemic · roles ·        │
                    │  review · grants · publication ·          │
                    │  institution                              │
                    └──────────────────────────────────────────┘
 Instruments (Lean 4, Python) run through packages/sandbox            [planned: Phase 4]
```

The delivery product (tasks, arenas, PR delivery) is untouched and keeps
running beside the university.

## Ownership and tenancy

One university per workspace (`universities.workspace_id` unique). Workspace
owners/admins are the human administrators. Every university table carries
`university_id` and cascades from it.

## Data model (migration `0034_university`) [implemented]

| Table | Purpose |
|---|---|
| `universities` | Institution, operating state (`paused`/`running`/`stopped`), approved research scope, limits, policies |
| `faculties`, `departments`, `research_groups` | Hierarchy (schools → departments → research groups), seeded and synced from the MIT-benchmarked catalogue (MIT_BENCHMARK.md); only Mathematical Sciences / Mathematics is operational |
| `academic_agents` | Persistent agents: role, rank, interests, expertise, model/provider, supervisor, status |
| `agent_relationships` | supervises / collaborated_with / reviewed |
| `research_programs` | Long-running themes inside a department |
| `research_projects` | A research problem: question + fingerprint (duplicate detection), state, epistemic status, novelty, lease fields |
| `research_project_members` | Agent ↔ project with project role (author, lead, reviewer, verifier, supervisor) |
| `research_transitions` | Append-only state history with actor, reason, evidence |
| `research_events` | Append-only observatory stream (bigserial id for tailing) |
| `research_candidates` | Hypotheses, proofs, experiments, counterexamples, informal arguments |
| `verification_runs` | Instrument runs with tool + version, artifacts, logs, reproducibility metadata, failure reasons, axioms |
| `peer_reviews` | Outcome, per-criterion notes, independence and model-correlation flags |
| `knowledge_records`, `knowledge_relations` | Institutional knowledge with provenance and typed relations |
| `publications`, `publication_versions` | Journal entries; versions are immutable |
| `research_grants`, `grant_ledger` | Hierarchical funding and idempotent spend ledger (micro-USD, same unit as `usage_events`) |
| `institutional_decisions` | Audit trail of significant decisions (human / agent / system) |

Structured fields use `jsonb`; nothing is stored in a vector or graph DB.

## Invariants enforced in code

- Research state changes only through `transitionResearchProject`, which row-locks, applies the pure guards, and writes the transition + event atomically.
- `→ Verified` requires a passing verification id; `→ Published` requires an eligibility check; `→ Rejected`/`→ Suspended` require a reason; `Suspended` resumes only to the state it left.
- Scheduler claims require `universities.state = 'running'`; expired leases are reclaimable (restart recovery); emergency stop clears every lease, and a step that lost its lease cannot write a transition.
- Grant spend checks every ancestor up to the university; any failure writes nothing; ledger is idempotent per key.
- Duplicate research questions collide on a normalised fingerprint.
- Only humans change operating state; every change is recorded as an institutional decision.
- No academic role can hold a human-only action (spend limits, permissions, deploy, external comms, security, emergency stop).
