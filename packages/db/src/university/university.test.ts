import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { ResearchTransitionError } from "@coppergate/university";
import { closeDb, createDb, type Database } from "../client.js";
import { createWorkspaceWithOwner, insertTestUser } from "../workspaces.js";
import {
  academicAgents,
  departments,
  faculties,
  institutionalDecisions,
  researchGroups,
  researchGrants,
  researchProjects,
} from "./schema.js";
import {
  foundUniversity,
  getUniversityCounts,
  setUniversityState,
  openDepartment,
  syncInstitutionCatalog,
  UniversityError,
} from "./institution.js";
import {
  claimNextResearchStep,
  listResearchTransitions,
  proposeResearchProject,
  questionFingerprint,
  releaseResearchLease,
  transitionResearchProject,
} from "./research.js";
import { allocateGrant, getFacultyGrant, getRootGrant, recordGrantSpend } from "./grants.js";

const url = process.env.DATABASE_URL;

describe("question fingerprint", () => {
  it("collides on trivial rewording", () => {
    assert.equal(
      questionFingerprint("Is n^2 + n even for every integer n?"),
      questionFingerprint("  is N^2 + n   EVEN for every integer n "),
    );
    assert.notEqual(questionFingerprint("is n^2 + n even"), questionFingerprint("is n^2 + 1 even"));
  });
});

describe("university persistence", { skip: !url }, () => {
  let db: Database;
  let userId: string;
  let workspaceId: string;
  let universityId: string;
  let deptId: string;
  let proposerId: string;

  before(async () => {
    db = createDb(url!);
    const user = await insertTestUser(db);
    userId = user.id;
    workspaceId = (await createWorkspaceWithOwner(db, { name: "Uni WS", ownerUserId: userId })).workspace.id;
    const { university, created } = await foundUniversity(db, {
      workspaceId,
      founderUserId: userId,
      budgetMicros: 5_000_000,
    });
    assert.equal(created, true);
    universityId = university.id;
    const [dept] = await db
      .select()
      .from(departments)
      .where(and(eq(departments.universityId, universityId), eq(departments.key, "mathematics")));
    deptId = dept!.id;
    const agents = await db.select().from(academicAgents).where(eq(academicAgents.universityId, universityId));
    proposerId = agents.find((a) => a.name === "Sieve")!.id;
  });

  after(async () => {
    await closeDb(db);
  });

  it("founds one university per workspace with the MVP structure", async () => {
    const again = await foundUniversity(db, { workspaceId, founderUserId: userId, budgetMicros: 1 });
    assert.equal(again.created, false);
    assert.equal(again.university.id, universityId);
    assert.equal(again.university.state, "paused");

    const agents = await db.select().from(academicAgents).where(eq(academicAgents.universityId, universityId));
    assert.equal(agents.length, 6);
    const roles = agents.map((a) => a.role).sort();
    assert.deepEqual(roles, ["professor", "researcher", "researcher", "reviewer", "student", "verifier"]);
    const student = agents.find((a) => a.role === "student")!;
    assert.equal(student.supervisorAgentId, agents.find((a) => a.role === "professor")!.id);

    const depts = await db.select().from(departments).where(eq(departments.universityId, universityId));
    assert.deepEqual(
      depts.filter((d) => d.operational).map((d) => d.key),
      ["mathematics"],
      "only the mathematics department is operational",
    );
    assert.ok(depts.some((d) => d.key === "computer-science-ai" && !d.operational));
    const groups = await db.select().from(researchGroups).where(eq(researchGroups.universityId, universityId));
    const mvp = groups.find((g) => g.key === "discrete-structures");
    assert.equal(mvp?.departmentId, deptId);
    assert.ok(agents.every((a) => a.researchGroupId === mvp!.id));
    const root = await getRootGrant(db, universityId);
    assert.equal(root?.capMicros, 5_000_000);
    const counts = await getUniversityCounts(db, universityId);
    assert.equal(counts.agents, 6);
    assert.equal(counts.projects, 0);
  });

  it("detects duplicate research questions and refuses out-of-scope areas", async () => {
    const first = await proposeResearchProject(db, {
      universityId,
      departmentId: deptId,
      proposerAgentId: proposerId,
      title: "Parity of n(n+1)",
      question: "Is n(n+1) even for every natural number n?",
      area: "elementary-number-theory",
    });
    assert.equal(first.created, true);
    const dup = await proposeResearchProject(db, {
      universityId,
      departmentId: deptId,
      proposerAgentId: proposerId,
      title: "dup",
      question: "is n(n+1) EVEN for every natural number n",
      area: "elementary-number-theory",
    });
    assert.equal(dup.created, false);
    await assert.rejects(
      proposeResearchProject(db, {
        universityId,
        departmentId: deptId,
        proposerAgentId: proposerId,
        title: "Riemann",
        question: "Prove the Riemann hypothesis",
        area: "analytic-number-theory",
      }),
      (e: unknown) => e instanceof UniversityError && e.code === "research_out_of_scope",
    );
  });

  it("enforces guarded transitions and records history", async () => {
    const r = await proposeResearchProject(db, {
      universityId,
      departmentId: deptId,
      proposerAgentId: proposerId,
      title: "Sum of first n odds",
      question: "Is the sum of the first n odd numbers equal to n^2?",
      area: "elementary-number-theory",
    });
    assert.ok(r.created);
    const id = r.project.id;
    await transitionResearchProject(db, { projectId: id, to: "FeasibilityAssessment", actor: "agent:x" });
    await assert.rejects(
      transitionResearchProject(db, { projectId: id, to: "Verified", actor: "agent:x" }),
      ResearchTransitionError,
    );
    await transitionResearchProject(db, {
      projectId: id,
      to: "Suspended",
      actor: "system",
      ctx: { reason: "grant exhausted" },
    });
    await assert.rejects(
      transitionResearchProject(db, { projectId: id, to: "LiteratureReview", actor: "system" }),
      ResearchTransitionError,
    );
    const resumed = await transitionResearchProject(db, {
      projectId: id,
      to: "FeasibilityAssessment",
      actor: "system",
    });
    assert.equal(resumed.state, "FeasibilityAssessment");
    assert.equal(resumed.suspendedFrom, null);
    const history = await listResearchTransitions(db, id);
    assert.deepEqual(
      history.map((h) => h.toState),
      ["FeasibilityAssessment", "Suspended", "FeasibilityAssessment"],
    );
  });

  it("claims only while running; expired leases are reclaimable (restart recovery)", async () => {
    const none = await claimNextResearchStep(db, { universityId, workerId: "w1", leaseMs: 60_000 });
    assert.equal(none, null, "paused university schedules nothing");
    await setUniversityState(db, { universityId, to: "running", humanUserId: userId });

    const c1 = await claimNextResearchStep(db, { universityId, workerId: "w1", leaseMs: 60_000 });
    assert.ok(c1);
    // Simulate crash: lease never released. A second worker cannot take it yet…
    const later = new Date(Date.now() + 120_000);
    const claimedByW2: string[] = [];
    for (;;) {
      const c = await claimNextResearchStep(db, { universityId, workerId: "w2", leaseMs: 60_000 });
      if (!c) break;
      claimedByW2.push(c.id);
    }
    assert.ok(!claimedByW2.includes(c1.id));
    // …but after expiry it can.
    const recovered: string[] = [];
    for (;;) {
      const c = await claimNextResearchStep(db, { universityId, workerId: "w3", leaseMs: 60_000, now: later });
      if (!c) break;
      recovered.push(c.id);
      if (recovered.length > 10) break;
    }
    assert.ok(recovered.includes(c1.id));
    for (const id of recovered) await releaseResearchLease(db, { projectId: id, workerId: "w3" });
    for (const id of claimedByW2) await releaseResearchLease(db, { projectId: id, workerId: "w2" });
  });

  it("emergency stop drops all leases and requires paused before running again", async () => {
    const c = await claimNextResearchStep(db, { universityId, workerId: "w9", leaseMs: 60_000 });
    assert.ok(c);
    await setUniversityState(db, { universityId, to: "stopped", humanUserId: userId, reason: "drill" });
    const [p] = await db.select().from(researchProjects).where(eq(researchProjects.id, c.id));
    assert.equal(p!.leaseOwner, null);
    await assert.rejects(
      transitionResearchProject(db, { projectId: c.id, to: "Rejected", actor: "w9", leaseOwner: "w9", ctx: { reason: "x" } }),
      (e: unknown) => e instanceof UniversityError && e.code === "research_lease_lost",
    );
    await assert.rejects(setUniversityState(db, { universityId, to: "running", humanUserId: userId }));
    await setUniversityState(db, { universityId, to: "paused", humanUserId: userId });
    const decisions = await db
      .select()
      .from(institutionalDecisions)
      .where(eq(institutionalDecisions.universityId, universityId));
    assert.ok(decisions.some((d) => d.decision === "emergency_stop" && d.actorKind === "human"));
  });

  it("grants: no over-allocation, spend checks every ancestor, idempotent ledger", async () => {
    const root = (await getRootGrant(db, universityId))!;
    const [dept] = await db.select().from(departments).where(eq(departments.id, deptId));
    const faculty = (await getFacultyGrant(db, universityId, dept!.facultyId))!;
    assert.equal(faculty.parentId, root.id);
    await assert.rejects(
      allocateGrant(db, {
        universityId,
        parentId: faculty.id,
        scope: "grant",
        capMicros: 10_000_000,
        actor: { kind: "system", id: "test" },
      }),
    );
    const grant = await allocateGrant(db, {
      universityId,
      parentId: faculty.id,
      scope: "grant",
      capMicros: 1_000,
      actor: { kind: "system", id: "test" },
    });
    assert.deepEqual(
      await recordGrantSpend(db, { universityId, grantId: grant.id, costMicros: 600, kind: "llm_tokens", idempotencyKey: "k1" }),
      { ok: true },
    );
    const again = await recordGrantSpend(db, {
      universityId,
      grantId: grant.id,
      costMicros: 600,
      kind: "llm_tokens",
      idempotencyKey: "k1",
    });
    assert.equal(again.duplicate, true);
    const over = await recordGrantSpend(db, {
      universityId,
      grantId: grant.id,
      costMicros: 600,
      kind: "llm_tokens",
      idempotencyKey: "k2",
    });
    assert.equal(over.ok, false);
    const [g] = await db.select().from(researchGrants).where(eq(researchGrants.id, grant.id));
    assert.equal(g!.spentMicros, 600);
    assert.equal(g!.status, "exhausted");
    const rootAfter = (await getRootGrant(db, universityId))!;
    assert.equal(rootAfter.spentMicros, 600, "spend rolls up to the university");
  });
});

describe("catalogue sync", { skip: !url }, () => {
  let db: Database;
  before(() => {
    db = createDb(url!);
  });
  after(async () => {
    await closeDb(db);
  });

  it("brings an older charter in line, removes only empty retired schools, and is idempotent", async () => {
    const user = await insertTestUser(db);
    const ws = (await createWorkspaceWithOwner(db, { name: "Sync WS", ownerUserId: user.id })).workspace.id;
    const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 1_000_000 });
    // Simulate a university founded under the old charter.
    const [computing] = await db
      .select()
      .from(faculties)
      .where(and(eq(faculties.universityId, university.id), eq(faculties.key, "computer-science")));
    await db.delete(departments).where(eq(departments.facultyId, computing!.id));
    await db.update(faculties).set({ name: "Faculty of Computer Science" }).where(eq(faculties.id, computing!.id));
    await db.insert(faculties).values({
      id: crypto.randomUUID(),
      universityId: university.id,
      key: "artificial-intelligence",
      name: "Faculty of Artificial Intelligence",
      operational: false,
    });

    const r = await syncInstitutionCatalog(db, { universityId: university.id });
    assert.deepEqual(r.schoolsRenamed, ["computer-science"]);
    assert.deepEqual(r.departmentsAdded, ["computer-science-ai"]);
    assert.ok(r.groupsAdded.includes("computer-science-ai/theory-of-computation"));
    assert.deepEqual(r.schoolsRemoved, ["artificial-intelligence"]);
    assert.deepEqual(r.unlisted, []);

    const [dept] = await db
      .select()
      .from(departments)
      .where(and(eq(departments.universityId, university.id), eq(departments.key, "computer-science-ai")));
    assert.equal(dept?.operational, false, "sync never opens a department");
    const kept = await db.select().from(faculties).where(eq(faculties.universityId, university.id));
    assert.ok(!kept.some((f) => f.key === "artificial-intelligence"));
    assert.equal(kept.length, 4, "every catalogue school is kept");

    // A retired school that holds something is never removed, and neither is an unknown one.
    const busy = crypto.randomUUID();
    await db.insert(faculties).values({ id: busy, universityId: university.id, key: "artificial-intelligence", name: "AI", operational: false });
    await db.insert(departments).values({ id: crypto.randomUUID(), universityId: university.id, facultyId: busy, key: "x", name: "X", operational: false });
    await db.insert(faculties).values({ id: crypto.randomUUID(), universityId: university.id, key: "custom", name: "Custom", operational: false });
    const held = await syncInstitutionCatalog(db, { universityId: university.id });
    assert.deepEqual(held.schoolsRemoved, []);
    assert.deepEqual(held.unlisted.sort(), ["artificial-intelligence", "custom"]);

    const again = await syncInstitutionCatalog(db, { universityId: university.id });
    assert.equal(
      again.schoolsAdded.length + again.schoolsRenamed.length + again.departmentsAdded.length + again.groupsAdded.length,
      0,
    );
    const decisions = await db
      .select()
      .from(institutionalDecisions)
      .where(and(eq(institutionalDecisions.universityId, university.id), eq(institutionalDecisions.decision, "catalog_synced")));
    assert.equal(decisions.length, 1, "no-op syncs record nothing");
  });
});

describe("opening a department", { skip: !url }, () => {
  let db: Database;
  before(() => {
    db = createDb(url!);
  });
  after(async () => {
    await closeDb(db);
  });

  it("is a recorded human decision that seeds codenamed deterministic faculty, once", async () => {
    const user = await insertTestUser(db);
    const ws = (await createWorkspaceWithOwner(db, { name: "Open WS", ownerUserId: user.id })).workspace.id;
    const { university } = await foundUniversity(db, { workspaceId: ws, founderUserId: user.id, budgetMicros: 1_000_000 });
    await assert.rejects(openDepartment(db, { universityId: university.id, departmentKey: "physics", humanActorId: user.id }), UniversityError);

    const r = await openDepartment(db, { universityId: university.id, departmentKey: "computer-science-ai", humanActorId: user.id });
    assert.equal(r.opened, true);
    assert.equal(r.schoolOpened, true);
    const [dept] = await db
      .select()
      .from(departments)
      .where(and(eq(departments.universityId, university.id), eq(departments.key, "computer-science-ai")));
    assert.equal(dept?.operational, true);
    const agents = await db.select().from(academicAgents).where(eq(academicAgents.departmentId, dept!.id));
    assert.deepEqual(agents.map((a) => a.name).sort(), ["Gradient", "Heap", "Invariant", "Recursion"]);
    assert.ok(agents.every((a) => a.provider === "deterministic" && a.researchGroupId));
    const heap = agents.find((a) => a.name === "Heap")!;
    assert.equal(heap.supervisorAgentId, agents.find((a) => a.name === "Recursion")!.id);

    const again = await openDepartment(db, { universityId: university.id, departmentKey: "computer-science-ai", humanActorId: user.id });
    assert.deepEqual(again, { opened: false, schoolOpened: false, agentsAdded: [] });
    const decisions = await db
      .select()
      .from(institutionalDecisions)
      .where(and(eq(institutionalDecisions.universityId, university.id), eq(institutionalDecisions.decision, "open_department")));
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0]!.actorKind, "human");
  });
});
