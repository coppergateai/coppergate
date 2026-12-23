/**
 * A paid-model agent proposes at most one new research question per week.
 * No network and no paid API: the "paid" mind is the deterministic mind
 * marked as paid, and the paid-LLM guard always allows.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import {
  academicAgents,
  closeDb,
  createDb,
  createWorkspaceWithOwner,
  foundUniversity,
  insertTestUser,
  researchEvents,
  researchProjects,
  setUniversityState,
  universities,
  type Database,
} from "@coppergate/db";
import { DeterministicMind } from "./deterministic-mind.js";
import { PAID_PROPOSAL_INTERVAL_MS, universityTick, type EngineDeps } from "./engine.js";
import type { AcademicMind } from "./mind.js";

const url = process.env.DATABASE_URL;

function paid(inner: AcademicMind): AcademicMind {
  return {
    paid: true,
    estimateMaxCostMicros: () => 1,
    proposeQuestion: async (c) => {
      const r = await inner.proposeQuestion(c);
      return { ...r, usage: { ...r.usage, paid: true } };
    },
    assessFeasibility: (c) => inner.assessFeasibility(c),
    reviewLiterature: (c) => inner.reviewLiterature(c),
    formulateHypothesis: (c) => inner.formulateHypothesis(c),
    produceCandidate: (c) => inner.produceCandidate(c),
    review: (c) => inner.review(c),
    writePaper: (c) => inner.writePaper(c),
  };
}

describe("paid proposal cadence", { skip: !url ? "no DATABASE_URL" : false }, () => {
  let db: Database;
  before(() => {
    db = createDb(url!);
  });
  after(async () => {
    await closeDb(db);
  });

  it("lets each paid proposer propose once per week", async () => {
    const user = await insertTestUser(db);
    const ws = (await createWorkspaceWithOwner(db, { name: "Cadence WS", ownerUserId: user.id })).workspace.id;
    const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 50_000_000 });
    await db
      .update(universities)
      .set({ limits: { maxConcurrentProjects: 50, maxProjectsProposedPerDay: 50, maxAttemptsPerStep: 3, maxRevisionCycles: 3, diminishingReturnWindow: 3, maxActiveAgentsPerProject: 4 } })
      .where(eq(universities.id, university.id));
    await setUniversityState(db, { universityId: university.id, to: "running", humanUserId: user.id });

    // Rows are stamped by the database clock, so the test clock starts at now.
    const clock = { t: Date.now() };
    const mind = paid(new DeterministicMind());
    const deps: EngineDeps = {
      db,
      workerId: "cadence",
      mindFor: () => mind,
      paidLlm: { check: async () => {} },
      lean: null as never,
      python: null as never,
      now: () => new Date(clock.t),
    };
    const count = async () => (await db.select().from(researchProjects).where(eq(researchProjects.universityId, university.id))).length;
    const proposers = async () =>
      new Set((await db.select().from(researchProjects).where(eq(researchProjects.universityId, university.id))).map((p) => p.proposerAgentId)).size;

    for (let i = 0; i < 8; i++) await universityTick(deps, university.id, { maxSteps: 0 });
    const firstWeek = await count();
    assert.ok(firstWeek >= 1, "someone proposed");
    // Never more than one proposal per proposer within the week.
    assert.equal(firstWeek, await proposers());

    clock.t += 3 * 86_400_000;
    for (let i = 0; i < 4; i++) await universityTick(deps, university.id, { maxSteps: 0 });
    assert.equal(await count(), firstWeek, "no extra proposals mid-week");

    clock.t += PAID_PROPOSAL_INTERVAL_MS;
    await universityTick(deps, university.id, { maxSteps: 0 });
    assert.ok((await count()) > firstWeek, "a new week allows a new proposal");
  });

  it("gives a due paid proposer the first slot over free agents", async () => {
    const user = await insertTestUser(db);
    const ws = (await createWorkspaceWithOwner(db, { name: "Priority WS", ownerUserId: user.id })).workspace.id;
    const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 50_000_000 });
    await setUniversityState(db, { universityId: university.id, to: "running", humanUserId: user.id });
    const free = new DeterministicMind();
    const paidMind = paid(free);
    // Sieve is alphabetically last among proposers and has no projects: it would never go first by rotation alone.
    const deps: EngineDeps = {
      db,
      workerId: "priority",
      mindFor: (a) => (a.name === "Sieve" ? paidMind : free),
      paidLlm: { check: async () => {} },
      lean: null as never,
      python: null as never,
    };
    await universityTick(deps, university.id, { maxSteps: 0 });
    const [first] = await db
      .select({ name: academicAgents.name })
      .from(researchProjects)
      .innerJoin(academicAgents, eq(academicAgents.id, researchProjects.proposerAgentId))
      .where(eq(researchProjects.universityId, university.id));
    assert.equal(first?.name, "Sieve");
  });
  it("does not count projects proposed before the agent moved to a paid model", async () => {
    const user = await insertTestUser(db);
    const ws = (await createWorkspaceWithOwner(db, { name: "Switch WS", ownerUserId: user.id })).workspace.id;
    const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 50_000_000 });
    await db
      .update(universities)
      .set({ limits: { maxConcurrentProjects: 50, maxProjectsProposedPerDay: 50, maxAttemptsPerStep: 3, maxRevisionCycles: 3, diminishingReturnWindow: 3, maxActiveAgentsPerProject: 4 } })
      .where(eq(universities.id, university.id));
    await setUniversityState(db, { universityId: university.id, to: "running", humanUserId: user.id });
    const free = new DeterministicMind();
    const sieveProjects = async () =>
      (
        await db
          .select({ id: researchProjects.id })
          .from(researchProjects)
          .innerJoin(academicAgents, eq(academicAgents.id, researchProjects.proposerAgentId))
          .where(and(eq(researchProjects.universityId, university.id), eq(academicAgents.name, "Sieve")))
      ).length;
    // Before the switch: everyone is free, so Sieve proposes like anyone else.
    const base = { db, paidLlm: { check: async () => {} }, lean: null as never, python: null as never };
    for (let i = 0; i < 6 && (await sieveProjects()) === 0; i++) {
      await universityTick({ ...base, workerId: "switch-free", mindFor: () => free }, university.id, { maxSteps: 0 });
    }
    assert.equal(await sieveProjects(), 1, "Sieve proposed while free");
    // After the switch: Sieve's free project from today does not block its first paid proposal.
    const paidMind = paid(free);
    await universityTick({ ...base, workerId: "switch-paid", mindFor: (a) => (a.name === "Sieve" ? paidMind : free) }, university.id, { maxSteps: 0 });
    assert.equal(await sieveProjects(), 2, "Sieve made its first paid proposal");
  });
  it("has a paid proposal judged by a paid agent, not by a scripted mind", async () => {
    const user = await insertTestUser(db);
    const ws = (await createWorkspaceWithOwner(db, { name: "Judge WS", ownerUserId: user.id })).workspace.id;
    const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 50_000_000 });
    await setUniversityState(db, { universityId: university.id, to: "running", humanUserId: user.id });
    const free = new DeterministicMind();
    const paidMind = paid(free);
    const deps: EngineDeps = {
      db,
      workerId: "judge",
      mindFor: (a) => (a.name === "Sieve" || a.name === "Lemma" ? paidMind : free),
      paidLlm: { check: async () => {} },
      lean: null as never,
      python: null as never,
    };
    await universityTick(deps, university.id, { maxSteps: 3 });
    const [ev] = await db
      .select({ name: academicAgents.name })
      .from(researchEvents)
      .innerJoin(academicAgents, eq(academicAgents.id, researchEvents.agentId))
      .where(and(eq(researchEvents.universityId, university.id), eq(researchEvents.kind, "feasibility_assessed")));
    assert.equal(ev?.name, "Lemma");
  });
});
