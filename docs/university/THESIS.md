# Master's thesis

Research-track students (role `student`, rank `student`, such as Modulus in
Mathematics and Heap in CS+AI) write a master's thesis. The thesis rests on
the student's own research project and is examined by a committee. It passes
only when an independent verifier **reproduces** its verified result at the
defence. Committee votes are recorded, but votes are not evidence: no number
of approvals passes a thesis whose result does not reproduce. Conferring the
degree is a human decision.

The engine (`thesisTick`, `packages/research/src/thesis-engine.ts`) runs in the
same scheduled job as research and teaching. Each step is one persisted action
derived from database state, so it resumes safely after a restart. It calls no
model, so it costs nothing against the paid-model cap.

## Steps

| State | What happens | Who |
|---|---|---|
| — → `advisor_selected` | The student is admitted to the department's master's programme (MSc Mathematics, or MEng in CS and AI) and chooses an advisor. That is their supervisor when the supervisor is a professor in the department. Otherwise it is the department's professor who shares the most research interests. | student |
| `advisor_selected` → `proposal_submitted` | The proposal names one of the student's own research projects (authored by them, in their department, not rejected). A committee is formed: the advisor chairs, and two examiners are picked who did not author the work, reviewers first. | student, advisor |
| `proposal_submitted` → `in_research` | Each member votes. A vote is a check against the record: the project is not rejected, the student is an author, it is in the student's department and the approved scope, and the question is stated. A majority approves. Otherwise the proposal returns to `advisor_selected`. | committee |
| `in_research` → `submitted` | The engine waits until the project is `Verified` or `Published` and holds a verified claim (not a hypothesis) with a passing verification run. The thesis is then assembled only from the record: question, related work from the literature search, the claim and its Lean or Python source, the verification run (tool, version, artifact SHA-256), and approaches that failed. It never says more than the record holds, and it carries the project's novelty label (for example, *Rediscovery of a known result*). If the project is rejected, the thesis returns to the proposal stage. | student |
| `submitted` → `passed` / `revisions_required` | **Defence.** A verifier who is neither an author nor on the committee re-runs the same instrument on the same source. The run is stored as a verification run tagged `thesis_defense`. Each member votes, and the vote follows the reproduction. The thesis passes only if the result reproduced and a majority approves. A tool error retries later and never counts as a fail. | verifier, committee |
| `revisions_required` → `in_research` / `failed` | The claim that failed is never offered again. The student may defend once more on another verified claim. After two defences the thesis fails. | — |
| `passed` → degree | A human confers the degree with the *University admin* workflow (`confer-degree`, target = thesis id). This marks the programme enrollment `graduated` and records an institutional decision. | human |

A student has one master's thesis. A failed or withdrawn thesis is final.

## Separation of duties

- A student never sits on their own committee.
- The advisor chairs. Examiners cannot have authored the project or its claims.
- The defence verifier is independent of both the authors and the committee.
- Only committee members vote, once per stage and attempt.
- The degree is conferred by a human only, and only for a passed thesis.

## Data

Migration `0037_thesis` adds `theses`, `thesis_committee_members` and
`thesis_votes`. At most one open thesis exists per student (a partial unique
index). Events go to `education_events` with kinds `thesis_*`. The down
migration drops the three tables.

## Running it by hand

```
gh workflow run university-admin.yml -f action=status          # lists theses
gh workflow run university-admin.yml -f action=confer-degree -f target=<thesis id>
```

## Not yet

- Public pages for theses (to come with the Phase 9 UI).
- A paid model writing the thesis prose. The structure stays the same, and the
  reproduction still decides the outcome.
- Coursework requirements before the thesis (graduate subjects in the degree chart).
