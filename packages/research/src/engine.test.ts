/**
 * End-to-end mathematics research scenario (spec §15).
 *
 * Deterministic minds (no paid API); REAL Lean and Python instruments decide
 * every outcome. Skips the full scenario when Lean is not installed.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import {
  closeDb,
  createDb,
  createWorkspaceWithOwner,
  foundUniversity,
  getPublication,
  getRunArtifact,
  insertTestUser,
  openDepartment,
  openResearchScope,
  departments,
  researchGrants,
  listArchive,
  knowledgeRecords,
  listPublications,
  listResearchEvents,
  renderPublicationPaper,
  researchProjects,
  setUniversityState,
  universities,
  verificationRuns,
  type Database,
} from "@coppergate/db";
import { LeanInstrument, LocalInstrumentExecutor, NotebookInstrument, PythonInstrument } from "@coppergate/instruments";
import type { ExternalPaper } from "@coppergate/university";
import type { LiteratureSource } from "./literature.js";
import { DeterministicMind } from "./deterministic-mind.js";
import { universityTick, type EngineDeps } from "./engine.js";
import type { AcademicMind } from "./mind.js";

const url = process.env.DATABASE_URL;
const LEAN_BIN = process.env.LEAN_BIN ?? "lean";
function has(bin: string, args: string[]) {
  try {
    execFileSync(bin, args, { stdio: "ignore", timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
}
const hasLean = has(LEAN_BIN, ["--version"]);
const hasSympy = has("python3", ["-c", "import sympy"]);
const skip = !url ? "no DATABASE_URL" : !hasLean ? "lean not installed" : !hasSympy ? "sympy not installed" : false;

async function setup(db: Database, budgetMicros = 50_000_000) {
  const user = await insertTestUser(db);
  const ws = (await createWorkspaceWithOwner(db, { name: "Research WS", ownerUserId: user.id })).workspace.id;
  const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros });
  await db
    .update(universities)
    .set({ limits: { maxConcurrentProjects: 3, maxProjectsProposedPerDay: 20, maxAttemptsPerStep: 3, maxRevisionCycles: 3, diminishingReturnWindow: 3, maxActiveAgentsPerProject: 4 } })
    .where(eq(universities.id, university.id));
  return { userId: user.id, universityId: university.id };
}

/** Test fixture standing in for arXiv (no network in tests). */
const FIXTURE_PAPER: ExternalPaper = {
  source: "arxiv",
  externalId: "0000.00001",
  version: "v1",
  title: "Test fixture: sums of odd numbers and squares",
  authors: ["Fixture Author"],
  published: "2020-01-01T00:00:00Z",
  updated: null,
  abstract: "This fixture discusses odd numbers, squares and consecutive naturals. It exists only for tests.",
  url: "https://arxiv.org/abs/0000.00001",
  pdfUrl: null,
  primaryCategory: "math.NT",
  categories: ["math.NT"],
  doi: null,
  journalRef: null,
};
const fixtureLiterature: LiteratureSource = { name: "fixture", search: async () => [FIXTURE_PAPER] };

function deps(db: Database, workerId: string, clock: { t: number }, mind: AcademicMind = new DeterministicMind()): EngineDeps {
  const exec = new LocalInstrumentExecutor();
  return {
    db,
    workerId,
    mindFor: () => mind,
    lean: new LeanInstrument(exec, { leanBin: LEAN_BIN }),
    python: new PythonInstrument(exec),
    notebook: new NotebookInstrument(exec),
    literature: fixtureLiterature,
    now: () => new Date(clock.t),
    leaseMs: 5 * 60_000,
    projectGrantMicros: 500_000,
  };
}

describe("autonomous research engine — mathematics MVP", { skip }, () => {
  let db: Database;
  before(() => {
    db = createDb(url!);
  });
  after(async () => {
    await closeDb(db);
  });

  it("runs the full research method without a human prompt", { timeout: 600_000 }, async () => {
    const { userId, universityId } = await setup(db);
    const clock = { t: Date.now() };

    // Paused university does nothing.
    let r = await universityTick(deps(db, "w1", clock), universityId);
    assert.equal(r.proposed + r.steps.length, 0);

    await setUniversityState(db, { universityId, to: "running", humanUserId: userId });

    // Worker 1 runs a few ticks, then "crashes" (we simply switch worker ids
    // after its leases expire) — restart recovery.
    for (let i = 0; i < 6; i++) {
      clock.t += 60_000;
      await universityTick(deps(db, "w1", clock), universityId, { maxSteps: 3 });
    }
    clock.t += 10 * 60_000; // leases of w1 expire
    for (let i = 0; i < 200; i++) {
      clock.t += 60_000;
      r = await universityTick(deps(db, "w2", clock), universityId, { maxSteps: 6 });
      const projects = await db.select().from(researchProjects).where(eq(researchProjects.universityId, universityId));
      const done = projects.filter((p) => ["Published", "Rejected", "Suspended"].includes(p.state));
      if (projects.length >= 6 && done.length === projects.length) break;
    }

    const projects = await db.select().from(researchProjects).where(eq(researchProjects.universityId, universityId));
    const byTitle = new Map(projects.map((p) => [p.title, p]));
    const summary = projects.map((p) => `${p.title}: ${p.state}/${p.epistemicStatus}`).join("\n");

    // Agents proposed the questions themselves.
    assert.ok(projects.length >= 6, summary);
    assert.ok(projects.every((p) => p.proposerAgentId), "every project was proposed by an agent");

    // Genuine proofs → published, formally verified, labelled rediscovery.
    for (const t of ["Sum of the first n odd numbers", "Twice the triangular number", "Product of consecutive naturals is even"]) {
      const p = byTitle.get(t);
      assert.equal(p?.state, "Published", `${t}\n${summary}`);
      assert.equal(p?.epistemicStatus, "formally_verified");
      assert.equal(p?.novelty, "rediscovery");
    }

    // A wrong first proof (Mathlib-only tactic) fails Lean, is revised, then passes.
    const sq = byTitle.get("Squares modulo 4")!;
    assert.equal(sq.state, "Published", summary);
    assert.ok(sq.revisionCycles >= 1);
    const sqRuns = await db.select().from(verificationRuns).where(eq(verificationRuns.projectId, sq.id));
    assert.ok(sqRuns.some((v) => v.method === "lean4" && v.status === "failed"), "first Lean attempt failed");
    assert.ok(sqRuns.some((v) => v.method === "lean4" && v.status === "passed"));

    // A `sorry` proof is rejected as a shortcut and never published as proven.
    const cube = byTitle.get("Cubes modulo 3")!;
    const cubeRuns = await db.select().from(verificationRuns).where(eq(verificationRuns.projectId, cube.id));
    assert.ok(cubeRuns.some((v) => v.status === "rejected_shortcut"), "sorry was rejected");
    assert.equal(cube.state, "Published", summary);

    // A false conjecture is refuted by experiment and archived honestly.
    const euler = byTitle.get("Primality of n² + n + 41")!;
    assert.equal(euler.state, "Rejected", summary);
    assert.notEqual(euler.epistemicStatus, "formally_verified");
    const failed = await db.select().from(knowledgeRecords).where(eq(knowledgeRecords.projectId, euler.id));
    assert.ok(failed.some((k) => k.kind === "failed_approach" && /counterexample n=40/.test(k.body)), "counterexample archived");

    // Every publication links real verification evidence and is labelled internal.
    const pubs = await listPublications(db, universityId);
    assert.ok(pubs.length >= 5);
    for (const p of pubs) {
      const full = await getPublication(db, universityId, p.slug);
      assert.ok(full);
      assert.match(full.notice, /Not externally peer-reviewed/);
      assert.ok(full.verifications.length > 0);
      assert.ok(full.verifications.every((v) => v.status === "passed"));
      assert.ok(full.verifications.some((v) => v.method === "lean4" && v.toolVersion !== "unknown"));
      assert.ok(full.reviews.some((rv) => rv.independent));
      assert.match(full.current.title, /rediscovery/i);
    }

    // Literature review imported the (fixture) paper once and recorded reading notes.
    const lit = await db.select().from(knowledgeRecords).where(eq(knowledgeRecords.universityId, universityId));
    const ext = lit.filter((k) => k.kind === "external_literature");
    assert.equal(ext.length, 1, "imported once, deduplicated by index id");
    assert.match(String((ext[0]!.provenance as { citation?: string }).citation), /arXiv:0000\.00001/);

    // Experiments ran as notebooks; the archive serves executed notebooks, failed runs included.
    const archive = await listArchive(db, universityId);
    const nbRuns = archive.runs.filter((x) => x.tool === "python3-notebook");
    assert.ok(nbRuns.length > 0, "python experiments ran as notebooks");
    assert.ok(archive.runs.some((x) => x.status !== "passed"), "failed runs are archived too");
    const executed = nbRuns[0]!.artifacts.find((a) => a.name.endsWith(".executed.ipynb"))!;
    const file = await getRunArtifact(db, universityId, nbRuns[0]!.id, executed.name);
    assert.equal((JSON.parse(file!.content) as { nbformat: number }).nbformat, 4);
    assert.ok(archive.papers.length >= 5);
    assert.equal(archive.literature.length, 1);

    // Papers render as Markdown, LaTeX and BibTeX from persisted records.
    const md = await renderPublicationPaper(db, universityId, archive.papers[0]!.slug, "md");
    assert.match(md!.content, /## Verification evidence/);
    const tex = await renderPublicationPaper(db, universityId, archive.papers[0]!.slug, "tex");
    assert.match(tex!.content, /\\begin\{document\}/);

    // The event stream records the real history.
    const events = await listResearchEvents(db, { universityId, limit: 1000 });
    assert.ok(events.some((e) => e.kind === "verification_failed"));
    assert.ok(events.some((e) => e.kind === "published"));
    assert.ok(events.some((e) => e.kind === "literature_searched"));

    // Pause: nothing further happens.
    await setUniversityState(db, { universityId, to: "paused", humanUserId: userId });
    r = await universityTick(deps(db, "w3", clock), universityId);
    assert.equal(r.proposed + r.steps.length, 0);
  });

  it("researches computer science once a human opens the CSAI scope", { timeout: 600_000 }, async () => {
    const { userId, universityId } = await setup(db);
    const clock = { t: Date.now() };
    // Only the CS scope in this scenario (the mathematics run is covered above).
    await db.update(universities).set({ approvedScope: [] }).where(eq(universities.id, universityId));
    await setUniversityState(db, { universityId, to: "running", humanUserId: userId });

    // The department must be open before its areas can be researched.
    await assert.rejects(
      openResearchScope(db, { universityId, areas: ["theory-of-computation"], humanActorId: userId }),
      /must be open/,
    );
    await assert.rejects(openResearchScope(db, { universityId, areas: ["machine-learning"], humanActorId: userId }), /unknown research area/);
    await openDepartment(db, { universityId, departmentKey: "computer-science-ai", humanActorId: userId });
    // Open but not yet in scope: CS agents teach only.
    assert.equal((await universityTick(deps(db, "w1", clock), universityId)).proposed, 0);
    const report = await openResearchScope(db, {
      universityId,
      areas: ["theory-of-computation", "programming-languages"],
      humanActorId: userId,
    });
    assert.deepEqual(report.areasAdded, ["theory-of-computation", "programming-languages"]);
    assert.deepEqual(report.schoolGrantsAdded, ["computer-science"]);
    const again = await openResearchScope(db, { universityId, areas: ["theory-of-computation"], humanActorId: userId });
    assert.deepEqual(again, { areasAdded: [], schoolGrantsAdded: [] });
    const grants = await db.select().from(researchGrants).where(eq(researchGrants.universityId, universityId));
    assert.equal(grants.filter((g) => g.scope === "faculty").length, 2);

    for (let i = 0; i < 200; i++) {
      clock.t += 60_000;
      await universityTick(deps(db, "w1", clock), universityId, { maxSteps: 6 });
      const projects = await db.select().from(researchProjects).where(eq(researchProjects.universityId, universityId));
      const done = projects.filter((p) => ["Published", "Rejected", "Suspended"].includes(p.state));
      if (projects.length >= 6 && done.length === projects.length) break;
    }
    const projects = await db.select().from(researchProjects).where(eq(researchProjects.universityId, universityId));
    const summary = projects.map((p) => `${p.title} [${p.area}]: ${p.state}/${p.epistemicStatus}`).join("\n");
    assert.equal(projects.length, 6, summary);
    const [csai] = await db.select().from(departments).where(eq(departments.id, projects[0]!.departmentId));
    assert.equal(csai?.key, "computer-science-ai");
    assert.ok(projects.every((p) => p.departmentId === csai!.id && ["theory-of-computation", "programming-languages"].includes(p.area)), summary);
    const byTitle = new Map(projects.map((p) => [p.title, p]));
    for (const t of ["Insertion sort preserves length", "Iterative Fibonacci is correct", "Accumulator sum equals recursive sum", "Reversing a list twice", "Map fusion"]) {
      const p = byTitle.get(t);
      assert.equal(p?.state, "Published", `${t}\n${summary}`);
      assert.equal(p?.epistemicStatus, "formally_verified");
      assert.equal(p?.novelty, "rediscovery");
    }
    const fusionRuns = await db.select().from(verificationRuns).where(eq(verificationRuns.projectId, byTitle.get("Map fusion")!.id));
    assert.ok(fusionRuns.some((v) => v.status === "rejected_shortcut"), "sorry was rejected");
    const no11 = byTitle.get("Binary strings without two consecutive ones")!;
    assert.equal(no11.state, "Rejected", summary);
    const failed = await db.select().from(knowledgeRecords).where(eq(knowledgeRecords.projectId, no11.id));
    assert.ok(failed.some((k) => k.kind === "failed_approach" && /counterexample n=3/.test(k.body)), "counterexample archived");
  });

  it("suspends research gracefully when funding runs out", { timeout: 120_000 }, async () => {
    const { userId, universityId } = await setup(db, 5_000);
    const clock = { t: Date.now() };
    await setUniversityState(db, { universityId, to: "running", humanUserId: userId });
    for (let i = 0; i < 20; i++) {
      clock.t += 60_000;
      await universityTick(deps(db, "w", clock), universityId, { maxSteps: 4 });
    }
    const projects = await db.select().from(researchProjects).where(eq(researchProjects.universityId, universityId));
    assert.ok(projects.length >= 1);
    assert.ok(projects.some((p) => p.state === "Suspended"), projects.map((p) => p.state).join(","));
    const events = await listResearchEvents(db, { universityId, limit: 500 });
    assert.ok(events.some((e) => e.kind === "state_changed" && /Funding exhausted/.test(String((e.payload as { reason?: string }).reason))));
  });

  it("retries provider failures with backoff, then suspends", { timeout: 120_000 }, async () => {
    const { userId, universityId } = await setup(db);
    const clock = { t: Date.now() };
    const base = new DeterministicMind();
    const flaky: AcademicMind = {
      proposeQuestion: (c) => base.proposeQuestion(c),
      assessFeasibility: async () => {
        throw new Error("HTTP 503 provider unavailable");
      },
      reviewLiterature: (c) => base.reviewLiterature(c),
      formulateHypothesis: (c) => base.formulateHypothesis(c),
      produceCandidate: (c) => base.produceCandidate(c),
      review: (c) => base.review(c),
      writePaper: (c) => base.writePaper(c),
    };
    await setUniversityState(db, { universityId, to: "running", humanUserId: userId });
    for (let i = 0; i < 30; i++) {
      clock.t += 2 * 60 * 60_000;
      await universityTick(deps(db, "w", clock, flaky), universityId, { maxSteps: 4 });
    }
    const projects = await db.select().from(researchProjects).where(eq(researchProjects.universityId, universityId));
    assert.ok(projects.length >= 1);
    assert.ok(projects.every((p) => p.state === "Suspended" || p.state === "FeasibilityAssessment"));
    assert.ok(projects.some((p) => p.state === "Suspended"));
    const events = await listResearchEvents(db, { universityId, limit: 500 });
    assert.ok(events.some((e) => e.kind === "step_failed" && /503/.test(e.summary)));
  });
});
