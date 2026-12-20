# Research protocol

Source of truth: `packages/university/src/research-sm.ts`.

## States and edges

| From | To |
|---|---|
| Proposed | FeasibilityAssessment, Rejected |
| FeasibilityAssessment | LiteratureReview, Rejected |
| LiteratureReview | Approved *(approver required)*, Rejected |
| Approved | Investigating, Rejected |
| Investigating | HypothesisFormulated, Rejected |
| HypothesisFormulated | Experimenting, Rejected |
| Experimenting | UnderReview, RevisionRequired, Rejected |
| UnderReview | UnderVerification, RevisionRequired, Rejected |
| UnderVerification | Verified *(passing verification required)*, RevisionRequired, Rejected |
| RevisionRequired | Investigating, HypothesisFormulated, Experimenting, Rejected |
| Verified | Published *(eligibility required)*, UnderReview |
| Published, Rejected | — (terminal) |
| any non-terminal | Suspended *(reason required)* |
| Suspended | the state it was suspended from, Rejected |

Every transition stores actor, reason, and evidence references in
`research_transitions` and emits a `state_changed` event.

## Cycle (spec §6)

1. Inspect existing knowledge → 2. identify gaps → 3. generate question →
4. feasibility + potential novelty → 5. allocate grant → 6. assign agents →
7. hypothesis → 8. candidate solutions → 9. experiments / proofs →
10. adversarial review → 11. independent verification → 12. accept / reject /
revise → 13. archive results *and failed attempts* → 14. next questions.

Steps 1–14 are executed by the research engine (Phase 3), one step per
scheduler claim, so a crash loses at most one step.

## Epistemic status

Derived from evidence by `deriveEpistemicStatus`, never set by an agent:

| Status | Requires |
|---|---|
| Conjecture | nothing |
| Empirical evidence | passing Python / SymPy / numerical run |
| Informal argument | ≥1 independent Accept/MinorRevision review, no machine check |
| Formally verified theorem | passing Lean 4 run (no `sorry`, `admit`, unapproved axioms) |
| Independently reproduced result | ≥2 passing Lean runs on the same artifact by different verifiers |

Novelty (`unassessed`, `rediscovery`, `known_variant`, `possibly_novel`) is
tracked separately. Correctness does not imply novelty.

## Review and verification interplay

- Reviewers never review their own work; model-correlated reviewers are flagged.
- Any independent Reject → rejected; any revision request → revision required.
- A failed or shortcut-rejected verification forces revision regardless of reviews.
- Instrument error/timeout is retried, never counted as a pass.

## Stopping conditions

`DEFAULT_RESEARCH_LIMITS`: concurrent projects, agents per project, attempts
per step, revision cycles, diminishing-return window, proposals per day.
Exhausted grants suspend research with a reason; it resumes when funded.
