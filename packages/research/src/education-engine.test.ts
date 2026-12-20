/**
 * End-to-end MATH101 term with the deterministic teaching mind and REAL Lean
 * and SymPy instruments. Also checks the paid-LLM gates without any network.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  admitUndergraduateCohort,
  approveCourse,
  closeDb,
  createDb,
  createWorkspaceWithOwner,
  foundUniversity,
  getTranscript,
  insertTestUser,
  listAssessments,
  listCourses,
  listEnrollments,
  listItems,
  listTerms,
  recordGrantSpend,
  getFacultyGrant,
  departments,
  setMonthlyLlmCap,
  setUniversityState,
  llmSpendThisMonth,
  openDepartment,
  type Database,
} from "@coppergate/db";
import { CodeTestsInstrument, LeanInstrument, LocalInstrumentExecutor, PythonInstrument } from "@coppergate/instruments";
import type { LlmProvider } from "@coppergate/llm";
import { and, eq } from "drizzle-orm";
import { educationTick, type EducationDeps } from "./education-engine.js";
import { createPaidLlmGuard, LlmBudgetError } from "./paid-llm.js";
import { DeterministicTeachingMind, LlmTeachingMind } from "./teaching-mind.js";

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
const skipDb = !url ? "no DATABASE_URL" : false;
const skip = skipDb || (!has(LEAN_BIN, ["--version"]) ? "lean not installed" : !has("python3", ["-c", "import sympy"]) ? "sympy not installed" : false);

async function setup(db: Database) {
  const user = await insertTestUser(db);
  const ws = (await createWorkspaceWithOwner(db, { name: "Edu WS", ownerUserId: user.id })).workspace.id;
  const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 50_000_000 });
  await setUniversityState(db, { universityId: university.id, to: "running", humanUserId: user.id });
  return { userId: user.id, universityId: university.id };
}

describe("education engine", () => {
  let db: Database;
  before(() => {
    if (url) db = createDb(url);
  });
  after(async () => {
    if (db) await closeDb(db);
  });

  it("teaches MATH101 end to end with instrument grading", { skip, timeout: 900_000 }, async () => {
    const { userId, universityId } = await setup(db);
    const exec = new LocalInstrumentExecutor();
    const deps: EducationDeps = {
      db,
      teachingMindFor: () => new DeterministicTeachingMind(),
      lean: new LeanInstrument(exec, { leanBin: LEAN_BIN }),
      python: new PythonInstrument(exec),
      code: new CodeTestsInstrument(exec),
    };

    // No undergraduates yet: nothing to teach.
    assert.deepEqual((await educationTick(deps, universityId)).actions, []);
    const names = await admitUndergraduateCohort(db, { universityId, humanUserId: userId, size: 3 });
    assert.deepEqual(names, ["Axiom", "Bijection", "Cardinal"]);

    // The professor proposes MATH101; it waits for a human.
    let r = await educationTick(deps, universityId, { maxActions: 20 });
    assert.ok(r.actions.includes("propose MATH101"), r.actions.join(", "));
    const [course] = await listCourses(db, universityId);
    assert.equal(course!.state, "proposed");
    assert.deepEqual((await educationTick(deps, universityId)).actions, []);
    await approveCourse(db, { universityId, courseId: course!.id, humanUserId: userId });

    for (let i = 0; i < 40; i++) {
      r = await educationTick(deps, universityId, { maxActions: 25 });
      if (r.actions.length === 0) break;
    }
    const [term] = await listTerms(db, universityId);
    assert.equal(term!.state, "closed");

    // The wrong instructor key was rejected by the verifier; the rest verified.
    const as = await listAssessments(db, { courseId: course!.id, termId: term!.id });
    assert.deepEqual(as.map((a) => [a.key, a.state]).sort(), [["A1", "graded"], ["A2", "graded"], ["FINAL", "graded"]]);
    const a2 = await listItems(db, as.find((a) => a.key === "A2")!.id);
    assert.deepEqual(a2.map((i) => i.keyStatus), ["verified", "rejected", "verified"]);
    assert.ok(a2[1]!.keyFailureReasons.length > 0);

    // Every student has a final letter grade backed by instrument results.
    const roster = await listEnrollments(db, { courseId: course!.id, termId: term!.id });
    assert.equal(roster.length, 3);
    for (const e of roster) {
      assert.ok(e.state === "completed" || e.state === "failed");
      assert.ok(e.letterGrade);
      const t = await getTranscript(db, { universityId, studentAgentId: e.studentAgentId });
      assert.equal(t.courses.length, 1);
    }
    // Not everybody is perfect: sorry-proofs and wrong closed forms were failed by the tools.
    assert.ok(roster.some((e) => Number(e.score) < 100), JSON.stringify(roster));

    // Nothing new to teach: no second term opens on its own.
    assert.deepEqual((await educationTick(deps, universityId, { maxActions: 5 })).actions, []);

    // A human opens the computing department; its professor proposes CSAI.1000.
    const opened = await openDepartment(db, { universityId, departmentKey: "computer-science-ai", humanActorId: userId });
    assert.deepEqual(opened.agentsAdded, ["Recursion", "Invariant", "Gradient", "Heap"]);
    r = await educationTick(deps, universityId, { maxActions: 5 });
    assert.ok(r.actions.includes("propose CSAI.1000"), r.actions.join(", "));
    const csai = (await listCourses(db, universityId)).find((c) => c.code === "CSAI.1000")!;
    assert.equal(csai.state, "proposed");
    assert.deepEqual((await educationTick(deps, universityId)).actions, []);
    await approveCourse(db, { universityId, courseId: csai.id, humanUserId: userId });

    const actions: string[] = [];
    for (let i = 0; i < 40; i++) {
      r = await educationTick(deps, universityId, { maxActions: 25 });
      actions.push(...r.actions);
      if (r.actions.length === 0) break;
    }
    const terms = await listTerms(db, universityId);
    assert.equal(terms.length, 2);
    assert.ok(terms.every((t) => t.state === "closed"));
    // MATH101 is not taught again to students who passed it.
    assert.ok(!actions.some((a) => a.startsWith("lecture MATH101")), actions.join(", "));
    const t2 = terms.find((t) => t.id !== term!.id)!;
    const cas = await listAssessments(db, { courseId: csai.id, termId: t2.id });
    assert.deepEqual(cas.map((a) => [a.key, a.state]).sort(), [["A1", "graded"], ["A2", "graded"], ["FINAL", "graded"]]);
    // The deliberately wrong reference solution failed its hidden tests.
    const ca2 = await listItems(db, cas.find((a) => a.key === "A2")!.id);
    assert.deepEqual(ca2.map((i) => i.keyStatus), ["verified", "rejected", "verified"]);
    const csRoster = await listEnrollments(db, { courseId: csai.id, termId: t2.id });
    assert.equal(csRoster.length, 3);
    assert.ok(csRoster.every((e) => e.letterGrade));
    assert.ok(csRoster.some((e) => Number(e.score) < 100), "buggy submissions fail hidden tests");
    const tr = await getTranscript(db, { universityId, studentAgentId: csRoster[0]!.studentAgentId });
    assert.equal(tr.courses.length, 2);
  });

  it("paid minds never run unless the switch, cap and remaining budget allow it", { skip: skipDb }, async () => {
    const { userId, universityId } = await setup(db);
    const fake: LlmProvider = {
      name: "anthropic",
      model: "claude-opus-5-5",
      maxOutputTokens: 1000,
      estimateMaxCostMicros: () => 50_000,
      complete: async () => {
        throw new Error("must not be called");
      },
    };
    const mind = new LlmTeachingMind(fake);
    const off = createPaidLlmGuard(db, {});
    await assert.rejects(off.check(universityId, mind.estimateMaxCostMicros()), (e: unknown) => e instanceof LlmBudgetError && e.code === "paid_llm_disabled");
    const on = createPaidLlmGuard(db, { LLM_PAID_ENABLED: "1" });
    await assert.rejects(on.check(universityId, 1), (e: unknown) => e instanceof LlmBudgetError && e.code === "monthly_cap_unset");
    await setMonthlyLlmCap(db, { universityId, humanUserId: userId, capMicros: 100_000 });
    await on.check(universityId, 50_000);

    // Paid spend this month counts against the cap.
    const [dept] = await db
      .select()
      .from(departments)
      .where(and(eq(departments.universityId, universityId), eq(departments.key, "mathematics")));
    const fg = await getFacultyGrant(db, universityId, dept!.facultyId);
    await recordGrantSpend(db, { universityId, grantId: fg!.id, costMicros: 60_000, kind: "llm_tokens", idempotencyKey: "t1", meta: { paid: true } });
    await recordGrantSpend(db, { universityId, grantId: fg!.id, costMicros: 999, kind: "llm_tokens", idempotencyKey: "t2", meta: { paid: false } });
    assert.equal(await llmSpendThisMonth(db, { universityId }), 60_000);
    await assert.rejects(on.check(universityId, 50_000), (e: unknown) => e instanceof LlmBudgetError && e.code === "monthly_cap_reached");

    // The engine waits instead of calling the provider.
    await admitUndergraduateCohort(db, { universityId, humanUserId: userId, size: 1 });
    const r = await educationTick(
      { db, teachingMindFor: () => mind, paidLlm: on, lean: null as never, python: null as never },
      universityId,
    );
    assert.match(r.waiting ?? "", /monthly LLM cap reached/);
  });
});
