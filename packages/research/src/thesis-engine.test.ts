/**
 * Master's thesis end to end with REAL Lean: advisor, proposal, committee,
 * submission on a verified claim, reproduction at the defence, and the human
 * conferring the degree. A claim whose recorded "pass" does not reproduce
 * never passes, whatever the committee would like.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { and, eq } from "drizzle-orm";
import {
  academicAgents,
  closeDb,
  conferMasterDegree,
  createDb,
  createWorkspaceWithOwner,
  foundUniversity,
  getThesis,
  insertTestUser,
  listThesisCommittee,
  programEnrollments,
  proposeResearchProject,
  recordVerificationRun,
  researchProjects,
  setCandidateStatus,
  setUniversityState,
  submitCandidate,
  theses,
  type Database,
} from "@coppergate/db";
import { LeanInstrument, LocalInstrumentExecutor, PythonInstrument } from "@coppergate/instruments";
import { thesisTick, type ThesisDeps } from "./thesis-engine.js";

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
const skip = !url ? "no DATABASE_URL" : !has(LEAN_BIN, ["--version"]) ? "lean not installed" : false;

async function setup(db: Database) {
  const user = await insertTestUser(db);
  const ws = (await createWorkspaceWithOwner(db, { name: "Thesis WS", ownerUserId: user.id })).workspace.id;
  const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 50_000_000 });
  await setUniversityState(db, { universityId: university.id, to: "running", humanUserId: user.id });
  const agents = await db.select().from(academicAgents).where(eq(academicAgents.universityId, university.id));
  const id = (n: string) => agents.find((a) => a.name === n)!.id;
  return { userId: user.id, universityId: university.id, departmentId: agents.find((a) => a.name === "Modulus")!.departmentId!, id };
}

async function drain(deps: ThesisDeps, universityId: string) {
  const all: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = await thesisTick(deps, universityId, { maxActions: 20 });
    all.push(...r.actions);
    if (r.waiting) all.push(`waiting: ${r.waiting}`);
    if (r.actions.length === 0) break;
  }
  return all;
}

/** A Lean candidate by Modulus, with a verification run recorded as `recorded`. */
async function claim(
  deps: ThesisDeps,
  s: Awaited<ReturnType<typeof setup>>,
  projectId: string,
  source: string,
  theorem: string,
  opts: { forgePass?: boolean } = {},
) {
  const c = await submitCandidate(deps.db, {
    universityId: s.universityId,
    projectId,
    authorAgentId: s.id("Modulus"),
    kind: "proof",
    statement: `Lean theorem ${theorem}`,
    argument: `Proof by computation.\n\n[theorems] ${theorem}`,
    leanSource: source,
  });
  const r = await deps.lean.run({ source, theorems: [theorem] });
  // forgePass simulates a tampered record: it claims a pass Lean never gave.
  const forged = opts.forgePass ? { status: "passed" as const, failureReasons: [] } : {};
  await recordVerificationRun(deps.db, { universityId: s.universityId, projectId, candidateId: c.id, verifierAgentId: s.id("Kernel"), ...r, ...forged });
  await setCandidateStatus(deps.db, c.id, "verified");
  await deps.db.update(researchProjects).set({ state: "Verified" }).where(eq(researchProjects.id, projectId));
  return { candidate: c, result: r };
}

describe("thesis engine", { skip }, () => {
  let db: Database;
  let deps: ThesisDeps;
  before(() => {
    db = createDb(url!);
    const exec = new LocalInstrumentExecutor();
    deps = { db, lean: new LeanInstrument(exec, { leanBin: LEAN_BIN }), python: new PythonInstrument(exec) };
  });
  after(async () => {
    await closeDb(db);
  });

  it("takes a student from advisor to degree on a reproduced result", { timeout: 300_000 }, async () => {
    const s = await setup(db);

    // Advisor first; without a research project the thesis waits.
    let actions = await drain(deps, s.universityId);
    assert.deepEqual(actions, ["advisor Modulus → Lemma"]);

    const p = await proposeResearchProject(db, {
      universityId: s.universityId,
      departmentId: s.departmentId,
      proposerAgentId: s.id("Modulus"),
      title: "Adding zero on the right",
      question: "Is n + 0 = n for every natural number n?",
      area: "elementary-number-theory",
    });
    assert.ok(p.created);
    const projectId = p.project.id;

    actions = await drain(deps, s.universityId);
    assert.equal(actions[0], "propose Modulus: Adding zero on the right");
    assert.ok(actions.includes("proposal approved Modulus"), actions.join("\n"));
    const t0 = (await db.select().from(theses).where(eq(theses.studentAgentId, s.id("Modulus"))))[0]!;
    assert.equal(t0.state, "in_research");
    const committee = await listThesisCommittee(db, t0.id);
    assert.deepEqual(committee.map((c) => `${c.role}:${c.name}`).sort(), ["chair:Lemma", "examiner:Lattice", "examiner:Referee"]);

    // A hypothesis-stage project cannot be submitted.
    assert.deepEqual(await drain(deps, s.universityId), []);

    const { result } = await claim(deps, s, projectId, "theorem add_zero_right (n : Nat) : n + 0 = n := rfl", "add_zero_right");
    assert.equal(result.status, "passed", result.failureReasons.join("; "));

    actions = await drain(deps, s.universityId);
    assert.equal(actions[0], "submit thesis Modulus");
    assert.equal(actions[1], "reproduce Modulus (passed)");
    assert.ok(actions.includes("thesis passed Modulus"), actions.join("\n"));
    const t = (await getThesis(db, t0.id))!;
    assert.equal(t.state, "passed");
    assert.match(t.body, /add_zero_right/);
    assert.match(t.body, /Verification run/);

    // The degree is a human decision.
    const enr = async () =>
      (await db.select().from(programEnrollments).where(and(eq(programEnrollments.programId, t.programId), eq(programEnrollments.studentAgentId, s.id("Modulus")))))[0]!;
    assert.equal((await enr()).state, "active");
    await conferMasterDegree(db, { universityId: s.universityId, thesisId: t.id, humanActorId: "github:test", humanUserId: s.userId });
    assert.equal((await enr()).state, "graduated");
    assert.deepEqual(await drain(deps, s.universityId), []);
  });

  it("does not pass a thesis whose recorded pass does not reproduce", { timeout: 300_000 }, async () => {
    const s = await setup(db);
    const p = await proposeResearchProject(db, {
      universityId: s.universityId,
      departmentId: s.departmentId,
      proposerAgentId: s.id("Modulus"),
      title: "A false arithmetic claim",
      question: "Is 2 + 2 equal to 5 in the natural numbers?",
      area: "elementary-number-theory",
    });
    assert.ok(p.created);
    await drain(deps, s.universityId);
    const { result } = await claim(deps, s, p.project.id, "theorem two_two_five : 2 + 2 = 5 := by decide", "two_two_five", { forgePass: true });
    assert.notEqual(result.status, "passed");

    const actions = await drain(deps, s.universityId);
    assert.ok(actions.includes("reproduce Modulus (failed)"), actions.join("\n"));
    assert.ok(actions.includes("thesis revisions Modulus"), actions.join("\n"));
    assert.ok(!actions.includes("thesis passed Modulus"));
    const [t] = await db.select().from(theses).where(eq(theses.studentAgentId, s.id("Modulus")));
    // Back to research: the forged claim is never tried again.
    assert.equal(t!.state, "in_research");
    assert.equal(t!.triedCandidateIds.length, 1);
    await assert.rejects(conferMasterDegree(db, { universityId: s.universityId, thesisId: t!.id, humanActorId: "github:test" }), /passed its defence/);
  });
});
