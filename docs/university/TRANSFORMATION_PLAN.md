# Transformation plan — Coppergate → Autonomous AI University

Living document. Updated at the end of every phase.
Vision: [`VISION.md`](./VISION.md).

## Status legend

- **Implemented** — merged, tested in CI.
- **Experimental** — merged, works, not yet hardened or not on by default.
- **Planned** — designed here, not built.

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository audit and migration plan | Implemented (this document) |
| 1 | Academic domain model and persistence | Implemented |
| 2 | Persistent academic agents and institutional memory | Implemented |
| 3 | Autonomous research lifecycle | Implemented |
| 4 | Scientific verification (Lean 4, Python) and peer review | Implemented |
| 5 | Library and publication system | Implemented |
| 6 | University frontend and research observatory | Implemented |
| 7 | End-to-end validation and documentation | Implemented |

---

## 1. Audit of the current repository (Phase 0)

Audited at `main@0ad3898` (2026-11-14). ~121k lines of TypeScript.

### 1.1 Stack

- pnpm 9 + Turborepo monorepo, Node 22, TypeScript (NodeNext ESM).
- `apps/web` — Next.js 15 / React 19 UI + BFF (94 route handlers).
- `apps/worker` — long-running job poller: claim → sandbox → agent → PR delivery, plus maintainer/scout ticks.
- Postgres 16 via Drizzle ORM (`packages/db`), 38 tables, hand-written SQL migrations `0000`–`0033` each with a `.down.sql`; CI runs migrate → test → migrate down → migrate up.
- Tests: `node --test` + `tsx`; DB tests run against a real Postgres (`DATABASE_URL`). Baseline in this container: `@coppergate/db` 371/374 pass; the 3 failures are SSRF tests that need public DNS and are environmental.
- Deploy: Vercel (web), Fly (worker), Docker Compose self-host.

### 1.2 Reusable infrastructure (keep, adapt)

| Component | Where | Reuse in the university |
|---|---|---|
| Workspaces, memberships, GitHub/GitLab OAuth sessions | `packages/auth`, `packages/db/src/workspaces.ts` | A university belongs to one workspace; workspace owners/admins are the human administrators. |
| Sandbox port (`SandboxManager`), Docker + gVisor, `--network=none`, read-only rootfs, cap-drop, exec timeouts | `packages/sandbox` | Isolated execution for Lean 4 and Python instruments. Needs a non-repo "scratch workdir" mode and a math image. |
| Budgets + immutable `usage_events` ledger (micros), reserve/release, monthly roll | `packages/db/src/budgets.ts` | Pattern for the grant ledger (university → faculty → grant → project → agent). |
| Arena status `ARMED/RUNNING/PAUSED/KILLED`, kill-switch, contender budget debit/elimination | `packages/db/src/arena.ts` | Pattern for university operating state and grant exhaustion. |
| Explicit state machines with append-only transition log | `task-sm.ts`, `task_status_transitions` | Pattern for the research lifecycle state machine. |
| Lease-based job claim (`lease_owner`, `lease_until`, reaper) | `runs.ts` | Restart-safe research step execution. |
| Append-only run events | `agent_run_events` | Pattern for research event stream (observatory). |
| Audit log | `audit_events`, `recordAuditEvent` | Institutional decision audit trail. |
| LLM: OpenAI-compatible chat, BYOK credentials, provider failover, token accounting | `packages/llm`, `packages/agents/src/failover.ts`, `credentials.ts` | Model/provider configuration per academic agent; diverse providers for reviewers. |
| Fake/deterministic agents for CI | `packages/agents/src/fake.ts` | Deterministic research mocks; no paid API calls in CI. |
| Telemetry, structured logs, error envelope, env schema | `packages/telemetry`, `errors`, `config` | Unchanged. |
| Approvals table | `approvals` | Human approval of scope, publication policy changes. |

### 1.3 Domain-specific components (product execution — keep running, do not extend)

GitHub/GitLab delivery, PR/CI evidence, issue import, briefs/plans/milestones,
maintainer auto-merge, ship-gate heal, bug/design/community scouts, signals
(Sentry etc.), Stripe billing, pilots/waitlist, OPP ship receipts, marketing
site. These are coupled to SCM delivery and have no university meaning.

**Decision:** they stay in place and keep working (non-destructive). The
university is added beside them as a new bounded context. Nothing is deleted
in this transformation; retirement of the delivery product is a separate,
explicit decision for the owner.

### 1.4 Technical debt and constraints that affect this work

- `schema.ts` is a single 1.3k-line file and `packages/db/src` is flat (~200 files). New university code goes in its own folder (`packages/db/src/university/`) to avoid adding to that.
- Many JSON columns are stored as `text` (e.g. `allowed_paths`). University tables use `jsonb` where the data is structured.
- Migrations are hand-written SQL with a journal; the university migration must follow the same `NNNN_name.sql` + `.down.sql` convention.
- The sandbox command policy is tuned for repository work (denies shells, network clients). Instruments need their own narrower allowlist (`lean`, `python3`), not a loosening of the existing one.
- `DockerSandboxManager` assumes a cloned repo; instruments need a write-only scratch dir with input files.
- Worker `index.ts` runs one loop; the research scheduler will be a separate tick in the same process (no new service for the MVP).
- Lean: `lean` exits 0 on files that use `sorry` (only a warning). The verifier must check `#print axioms` output and reject `sorryAx` and any axiom outside the allowlist — exit code alone is not proof. Verified locally with Lean 4.15.0.
- Mathlib is large (~5 GB with cache) and its cache host is outside some network allowlists. MVP: Lean core is required, Mathlib optional via a prebuilt image (`Dockerfile.lean`); verification records which one was used.
- The architecture/ADR repo (`coppergate-architecture`) is private and was not available for this audit; ADRs for the university live in `docs/university/` until the owner moves them.

## 2. Target architecture (summary)

Full detail lands in `ARCHITECTURE.md` during Phase 1.

```text
packages/
  university/          NEW — pure domain: research state machine, roles &
                       permissions, epistemic status, review rules,
                       publication eligibility, grant arithmetic,
                       verification adapter interface + Lean/Python adapters,
                       research engine (ports: store, llm, instruments)
  db/src/university/   NEW — Drizzle tables + repository functions
  sandbox/             + instrument workdir mode and instrument command policy
apps/
  worker/              + research scheduler tick (lease-based, resumable)
  web/                 + /university public read-only views, /university/admin
```

### 2.1 Concept mapping (semantics, not renames)

| Existing | New | Semantic change |
|---|---|---|
| Task | Research problem (`research_projects`) | Has a hypothesis, epistemic status, novelty assessment; lifecycle ends in Published/Rejected, not Done. |
| Arena | Research and debate | Multiple candidates per problem; selection by verification, then review — never by score alone. |
| Agent profile | Academic agent | Persistent identity, rank, memory, record; not a per-run profile key. |
| Fitness | Scientific validity | Hard gates: formal verification status, reproduction; review cannot override a failed verification. |
| Survivor | Validated research candidate | The candidate whose evidence passes; others are archived as failed attempts, not discarded. |
| Spend envelope | Research grant | Hierarchical, time-bounded, suspends research gracefully when exhausted. |
| CI pipeline | Verification pipeline | Lean / Python instruments with full reproducibility metadata. |
| Adapter | Scientific instrument | Versioned tool + isolated execution. |
| Accept | Research approval | Publication gate with eligibility rules. |
| Run history | Academic record | Per-agent verified contributions drive rank. |

### 2.2 Research lifecycle

States: `Proposed → FeasibilityAssessment → LiteratureReview → Approved →
Investigating → HypothesisFormulated → Experimenting → UnderReview →
UnderVerification → (RevisionRequired ↺) → Verified → Published`, plus
`Rejected` and `Suspended` (resumable). Every transition is persisted with
actor, reason, and evidence refs. Exact edges are defined in code in Phase 1
and documented in `RESEARCH_PROTOCOL.md`.

### 2.3 Non-goals for the MVP

No new datastores (vector DB, graph DB, object store) — Postgres only, with
relation tables for the knowledge graph. No distributed scheduler. No
external publication or communications. No faculties beyond Mathematical
Sciences.

## 3. Phase plan

Each phase ends with: build, relevant tests, update of this document, ADR
notes, and a check that existing delivery tests still pass.

### Phase 1 — Academic domain model and persistence
- `packages/university`: research state machine, roles/permissions, epistemic status, review outcomes, publication eligibility rules, grant arithmetic — all pure and unit-tested.
- Migration `0034_university` (+ down): universities, faculties, departments, research groups, academic agents, research programs, research projects, research transitions, research events, grants + grant ledger, institutional decisions.
- `packages/db/src/university/` repositories with transactional transitions.
- Docs: `ARCHITECTURE.md`, `RESEARCH_PROTOCOL.md`.

### Phase 2 — Persistent academic agents and institutional memory
- Agent identity, rank, model/provider config (reusing BYOK credentials), relationships.
- Knowledge records with provenance + typed relations (`proves`, `disproves`, `extends`, `contradicts`, `depends_on`, `reproduces`, `cites`, `supersedes`); agent memory vs institutional vs working memory vs verified knowledge.
- Rank progression from verified contributions only.
- Docs: `ACADEMIC_AGENTS.md`.

### Phase 3 — Autonomous research lifecycle
- Research engine with ports; scheduler tick in the worker using leases.
- Gap finding → question → feasibility → assignment → hypothesis → candidates.
- Duplicate-question detection, concurrency/retry limits, diminishing-return detection, graceful suspension on grant exhaustion, restart recovery.
- Deterministic LLM mock for CI; real providers optional.

### Phase 4 — Scientific verification and peer review
- Verification adapter interface; Lean 4 adapter (rejects `sorry`, `admit`, unapproved axioms via `#print axioms`); Python/SymPy adapter; resource limits; full reproducibility metadata.
- `Dockerfile.instruments` (Lean core + Python + SymPy; Mathlib optional build arg).
- Independent peer review: no self-review, different model configs where possible, outcomes Accept/MinorRevision/MajorRevision/Reject/Inconclusive; review can never override failed verification.
- Docs: `VERIFICATION.md`.

### Phase 5 — Library and journal
- Library (papers, proofs, results, notebooks, references, reviews, failed attempts, artifacts).
- *Coppergate Journal of Autonomous Research*: versioned publications with required sections; rediscovery labelling; clearly internal, not externally peer-reviewed. No fabricated citations — references must resolve to library records or user-supplied literature.

### Phase 6 — Frontend
- Public read-only: University overview, Faculties, Academic directory, Research observatory, Library, Journal.
- Admin: policies, budgets, providers, agents, execution controls (pause/stop), audit log.
- Editorial typography, neutral background, restrained copper accent; seeded/demo data always labelled; no fabricated statistics.

### Phase 7 — End-to-end validation
- Reproducible end-to-end math scenario in CI (deterministic mocks + real Lean when available).
- All MVP acceptance criteria (spec §15) checked and recorded here.
- Docs: `GOVERNANCE.md`, `MVP.md`, README update.

### Phase 1 result (2026-12-20)

- `packages/university` — pure rules, 26 unit tests.
- Migration `0034_university` (21 tables, additive) + down; migrate down/up verified.
- `packages/db/src/university` — founding (6 MVP agents, faculty catalogue, grants), operating state with emergency stop, guarded transitions, duplicate detection, lease claim with restart recovery, hierarchical idempotent grant spend. 7 DB tests.
- `migrate-down.ts` now also rolls back 0032/0033 (previously missing).
- Existing suites: `@coppergate/db` 378/381 locally; the 3 failures are pre-existing DNS-dependent SSRF tests.

### Phases 2–7 result (2026-12-20)

- Phase 2: `db/src/university/agents.ts`, `knowledge.ts` — record-based rank progression, provenance-mandatory knowledge, typed relations.
- Phase 3: `packages/research` — engine (one step per lease), deterministic + LLM minds, scheduler in the worker, backoff/suspension, duplicate detection, diminishing returns.
- Phase 4: `packages/instruments` — Lean 4 (static scan + `#print axioms` gate) and Python/SymPy; docker/local executors; `db/src/university/evidence.ts` for runs and independent reviews.
- Phase 5: `db/src/university/journal.ts` — eligibility-gated publishing, versions, library search.
- Phase 6: `/university/[slug]` views and owner admin; `next build` passes.
- Phase 7: e2e research scenario in CI with real Lean 4.15.0 + SymPy (green). Acceptance criteria: [`MVP.md`](./MVP.md). Docs: `VERIFICATION.md`, `ACADEMIC_AGENTS.md`, `GOVERNANCE.md`.
- Existing delivery product untouched apart from the worker starting the research scheduler and a sidebar link.

## 4. Safety rails for this transformation

- Non-destructive migrations only; every migration has a down file; no existing table is altered destructively.
- No production deploys, paid research runs, or external communications without the owner's explicit approval.
- CI never calls paid APIs.

## 5. Decision log

| Date | Decision |
|---|---|
| 2026-12-20 | University is a new bounded context beside the existing delivery product; nothing is removed. |
| 2026-12-20 | One university per workspace; workspace owners/admins are human administrators. |
| 2026-12-20 | Postgres only (jsonb + relation tables); no vector/graph DB in the MVP. |
| 2026-12-20 | Lean verification is decided by `#print axioms`, not by exit code. |
| 2026-12-20 | Mathlib optional; Lean core mandatory. Verification records the environment. |
