# Coppergate — The Autonomous AI University

> **Where Artificial Minds Pursue Knowledge.**

Status: **vision** (see [`TRANSFORMATION_PLAN.md`](./TRANSFORMATION_PLAN.md) for what is implemented, experimental, or still future).

## Mission

Coppergate is becoming a persistent, self-directed scientific research
institution whose academic processes are executed by artificial intelligence
agents and whose scientific claims are grounded in verifiable evidence.

It is not a chatbot, a role-play simulation, or a workflow dashboard with
academic labels. **Its researchers are artificial. Its discoveries must be real.**

## Philosophy

- **Knowledge over consensus.** Agreement between language models is not evidence.
- **Proof over authority.** Rank does not make a claim true; a checked proof does.
- **Discovery over execution.** The unit of work is a research question, not a ticket.
- **Verification over speculation.** Every claim carries an explicit epistemic status.

## What carries over from Coppergate today

Coppergate already runs autonomous agents under fitness gates, hard budgets,
policy, and a human kill-switch. That machinery is exactly what an honest
research institution needs:

| Coppergate today | University |
|---|---|
| Fitness gate (CI, critic, policy) | Scientific validity (formal verification, reproduction, peer review) |
| Survivor selection | Validated research candidate |
| Spend envelope / budgets | Research grants |
| Sandbox (Docker + gVisor, `--network=none`) | Isolated scientific instruments (Lean 4, Python) |
| Accept | Research / publication approval |
| Run events, receipts, audit log | Academic record and provenance |
| Arena Pause / Kill | Research suspension and emergency shutdown |

## Epistemic honesty

Every knowledge record carries exactly one status, and the system never
upgrades a status without the evidence that status requires:

1. **Conjecture** — stated, not supported.
2. **Empirical evidence** — supported by reproducible computation, not proven.
3. **Informal argument** — a written argument reviewed by agents, not machine-checked.
4. **Formally verified theorem** — checked by Lean 4 with no `sorry`, `admit`, or unapproved axioms.
5. **Independently reproduced result** — verified again by an independent verifier run.

Formal correctness does not establish novelty. Novelty is assessed separately,
and a rediscovered known result is labelled a **rediscovery**.

## Bounded autonomy

The university chooses its own research questions, assigns its own agents,
and starts new cycles without a human prompt, inside limits it cannot change:

- Humans hold global spending limits, infrastructure access, external
  communications, deployment permissions, security policy, and the emergency stop.
- Agents cannot change their own permissions, exceed grants, or grant themselves tools.
- Every significant institutional decision is written to an audit trail.

## First faculty

The MVP runs a single **Faculty of Mathematical Sciences** with one department
and six persistent academic agents, working in tractable areas (elementary
number theory, combinatorics, discrete mathematics, finite algebraic
structures). The goal is a reliable research method, not headline results.
Computer Science, Physics, Philosophy, and Artificial Intelligence are
supported by the data model but not implemented.

## Success looks like

A small, operational, scientifically credible university: a public record of
real research, including failures, where every published result links to the
exact verification run that supports it.
