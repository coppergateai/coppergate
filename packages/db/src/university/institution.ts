/**
 * University founding, operating state, and institutional decision log.
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import {
  AGENT_IDENTITY_DISCLOSURE,
  DEFAULT_RESEARCH_LIMITS,
  FACULTY_CATALOG,
  MVP_RESEARCH_AREAS,
  UNIVERSITY_NAME,
  UNIVERSITY_TAGLINE,
  RETIRED_SCHOOL_KEYS,
  isResearchArea,
  researchAreaDepartment,
  validateCatalog,
  type AcademicRole,
  type UniversityState,
} from "@coppergate/university";
import type { Database } from "../client.js";
import {
  academicAgents,
  agentRelationships,
  departments,
  faculties,
  institutionalDecisions,
  researchGroups,
  researchGrants,
  researchProjects,
  universities,
  type University,
} from "./schema.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

export class UniversityError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "UniversityError";
    this.code = code;
  }
}

export async function recordInstitutionalDecision(
  db: DbOrTx,
  input: {
    universityId: string;
    actorKind: "human" | "agent" | "system";
    actorId: string;
    decision: string;
    targetType?: string;
    targetId?: string;
    rationale?: string;
    meta?: Record<string, unknown>;
  },
): Promise<void> {
  await db.insert(institutionalDecisions).values({
    id: crypto.randomUUID(),
    universityId: input.universityId,
    actorKind: input.actorKind,
    actorId: input.actorId,
    decision: input.decision,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    rationale: input.rationale ?? "",
    meta: input.meta ?? {},
  });
}

/** Research group the six MVP agents belong to. */
const MVP_GROUP_KEY = "discrete-structures";

/** The six MVP academic agents (spec §14). Names are codenames, not people. */
export const MVP_AGENT_SEED: readonly {
  name: string;
  role: AcademicRole;
  rank: "student" | "researcher" | "professor";
  interests: string[];
}[] = [
  { name: "Lemma", role: "professor", rank: "professor", interests: ["elementary-number-theory", "combinatorics"] },
  { name: "Sieve", role: "researcher", rank: "researcher", interests: ["elementary-number-theory"] },
  { name: "Lattice", role: "researcher", rank: "researcher", interests: ["finite-algebraic-structures", "discrete-mathematics"] },
  { name: "Modulus", role: "student", rank: "student", interests: ["elementary-number-theory", "combinatorics"] },
  { name: "Referee", role: "reviewer", rank: "researcher", interests: ["discrete-mathematics"] },
  { name: "Kernel", role: "verifier", rank: "researcher", interests: ["formal-verification"] },
];

export type FoundUniversityInput = {
  workspaceId: string;
  /** Human administrator (users.id) founding the university. */
  founderUserId: string;
  /** University-wide budget, micro-USD. */
  budgetMicros: number;
  /** Share of the budget allocated to the mathematics faculty (0–1]. */
  facultyShare?: number;
  approvedScope?: readonly string[];
  /** Model config for every seeded agent; defaults to the deterministic mock. */
  model?: { provider: string; model: string };
  /** Optional different model config for reviewer/verifier (reduces correlation). */
  reviewModel?: { provider: string; model: string };
};

/**
 * Create the university, its catalogue of faculties (only Mathematical
 * Sciences operational), the Department of Mathematics, one research group,
 * the six MVP agents, and the university + faculty grants. Starts paused.
 * Idempotent per workspace: returns the existing university if present.
 */
export async function foundUniversity(
  db: Database,
  input: FoundUniversityInput,
): Promise<{ university: University; created: boolean }> {
  if (!Number.isInteger(input.budgetMicros) || input.budgetMicros <= 0) {
    throw new UniversityError("university_invalid_budget", "budget must be a positive integer (micros)");
  }
  const existing = await getUniversityForWorkspace(db, input.workspaceId);
  if (existing) return { university: existing, created: false };

  const scope = [...(input.approvedScope ?? MVP_RESEARCH_AREAS)];
  for (const area of scope) {
    if (!(MVP_RESEARCH_AREAS as readonly string[]).includes(area)) {
      throw new UniversityError("university_scope_unsupported", `area ${area} is outside the MVP scope`);
    }
  }
  const model = input.model ?? { provider: "deterministic", model: "mock-v1" };
  const reviewModel = input.reviewModel ?? model;

  return db.transaction(async (tx) => {
    const universityId = crypto.randomUUID();
    const [university] = await tx
      .insert(universities)
      .values({
        id: universityId,
        workspaceId: input.workspaceId,
        name: UNIVERSITY_NAME,
        tagline: UNIVERSITY_TAGLINE,
        state: "paused",
        approvedScope: scope,
        limits: { ...DEFAULT_RESEARCH_LIMITS },
        policies: { requireFormalProofForTheorems: true, minIndependentAccepts: 1 },
      })
      .returning();

    let mathFacultyId = "";
    let mathDeptId = "";
    let groupId = "";
    for (const f of FACULTY_CATALOG) {
      const facultyId = crypto.randomUUID();
      await tx.insert(faculties).values({
        id: facultyId,
        universityId,
        key: f.key,
        name: f.name,
        operational: f.operational,
      });
      for (const d of f.departments) {
        const deptId = crypto.randomUUID();
        await tx.insert(departments).values({
          id: deptId,
          universityId,
          facultyId,
          key: d.key,
          name: d.name,
          operational: d.operational,
        });
        if (f.key === "mathematical-sciences" && d.key === "mathematics") {
          mathFacultyId = facultyId;
          mathDeptId = deptId;
        }
        for (const g of d.groups) {
          const id = crypto.randomUUID();
          await tx.insert(researchGroups).values({
            id,
            universityId,
            departmentId: deptId,
            key: g.key,
            name: g.name,
            // The MVP group's focus is the approved scope itself.
            focus: g.key === MVP_GROUP_KEY ? scope.join(", ") : g.focus,
          });
          if (g.key === MVP_GROUP_KEY && deptId === mathDeptId) groupId = id;
        }
      }
    }
    if (!groupId) throw new UniversityError("university_catalog_invalid", "catalogue has no MVP research group");

    const agentIds = new Map<string, string>();
    for (const a of MVP_AGENT_SEED) {
      const id = crypto.randomUUID();
      agentIds.set(a.name, id);
      const m = a.role === "reviewer" || a.role === "verifier" ? reviewModel : model;
      await tx.insert(academicAgents).values({
        id,
        universityId,
        departmentId: mathDeptId,
        researchGroupId: groupId,
        name: a.name,
        role: a.role,
        rank: a.rank,
        researchInterests: a.interests,
        expertise: { disclosure: AGENT_IDENTITY_DISCLOSURE },
        provider: m.provider,
        model: m.model,
      });
    }
    const professorId = agentIds.get("Lemma")!;
    const studentId = agentIds.get("Modulus")!;
    await tx
      .update(academicAgents)
      .set({ supervisorAgentId: professorId })
      .where(eq(academicAgents.id, studentId));
    await tx.insert(agentRelationships).values({
      id: crypto.randomUUID(),
      universityId,
      fromAgentId: professorId,
      toAgentId: studentId,
      kind: "supervises",
    });

    const rootGrantId = crypto.randomUUID();
    await tx.insert(researchGrants).values({
      id: rootGrantId,
      universityId,
      scope: "university",
      title: "University-wide research budget",
      capMicros: input.budgetMicros,
    });
    const share = Math.min(1, Math.max(0, input.facultyShare ?? 1));
    const facultyCap = Math.floor(input.budgetMicros * share);
    if (facultyCap > 0) {
      await tx.insert(researchGrants).values({
        id: crypto.randomUUID(),
        universityId,
        scope: "faculty",
        parentId: rootGrantId,
        facultyId: mathFacultyId,
        title: "Faculty of Mathematical Sciences budget",
        capMicros: facultyCap,
      });
    }

    await recordInstitutionalDecision(tx, {
      universityId,
      actorKind: "human",
      actorId: input.founderUserId,
      decision: "university_founded",
      targetType: "university",
      targetId: universityId,
      rationale: "Founded with approved scope and bounded budget",
      meta: { budgetMicros: input.budgetMicros, approvedScope: scope },
    });
    return { university: university!, created: true };
  });
}

export async function getUniversityForWorkspace(
  db: DbOrTx,
  workspaceId: string,
): Promise<University | null> {
  const [row] = await db
    .select()
    .from(universities)
    .where(eq(universities.workspaceId, workspaceId))
    .limit(1);
  return row ?? null;
}

export async function getUniversity(db: DbOrTx, universityId: string): Promise<University | null> {
  const [row] = await db.select().from(universities).where(eq(universities.id, universityId)).limit(1);
  return row ?? null;
}

const STATE_EDGES: Record<UniversityState, readonly UniversityState[]> = {
  paused: ["running", "stopped"],
  running: ["paused", "stopped"],
  stopped: ["paused"],
};

/**
 * Human-only operating control. `stopped` is the emergency stop: every
 * research lease is dropped immediately so no step can continue to write.
 */
export async function setUniversityState(
  db: Database,
  input: { universityId: string; to: UniversityState; humanUserId: string; reason?: string },
): Promise<University> {
  return db.transaction(async (tx) => {
    const [u] = await tx
      .select()
      .from(universities)
      .where(eq(universities.id, input.universityId))
      .for("update");
    if (!u) throw new UniversityError("university_not_found", "university not found");
    const from = u.state as UniversityState;
    if (from === input.to) return u;
    if (!STATE_EDGES[from].includes(input.to)) {
      throw new UniversityError("university_state_invalid", `cannot move from ${from} to ${input.to}`);
    }
    const [updated] = await tx
      .update(universities)
      .set({
        state: input.to,
        stoppedAt: input.to === "stopped" ? new Date() : u.stoppedAt,
        updatedAt: new Date(),
      })
      .where(eq(universities.id, u.id))
      .returning();
    if (input.to === "stopped") {
      await tx
        .update(researchProjects)
        .set({ leaseOwner: null, leaseUntil: null, updatedAt: new Date() })
        .where(and(eq(researchProjects.universityId, u.id), isNotNull(researchProjects.leaseOwner)));
    }
    await recordInstitutionalDecision(tx, {
      universityId: u.id,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: input.to === "stopped" ? "emergency_stop" : `state_${input.to}`,
      targetType: "university",
      targetId: u.id,
      rationale: input.reason ?? "",
      meta: { from, to: input.to },
    });
    return updated!;
  });
}

/** Lightweight counts for the overview — computed from real rows only. */
export async function getUniversityCounts(db: DbOrTx, universityId: string) {
  const [row] = await db.execute<{
    agents: number;
    projects: number;
    verified: number;
    published: number;
    rejected: number;
    verifications: number;
    verifications_passed: number;
  }>(sql`
    select
      (select count(*)::int from academic_agents where university_id = ${universityId} and status = 'active') as agents,
      (select count(*)::int from research_projects where university_id = ${universityId}) as projects,
      (select count(*)::int from research_projects where university_id = ${universityId} and state = 'Verified') as verified,
      (select count(*)::int from research_projects where university_id = ${universityId} and state = 'Published') as published,
      (select count(*)::int from research_projects where university_id = ${universityId} and state = 'Rejected') as rejected,
      (select count(*)::int from verification_runs where university_id = ${universityId}) as verifications,
      (select count(*)::int from verification_runs where university_id = ${universityId} and status = 'passed') as verifications_passed
  `);
  return row!;
}

/** Resolve a university by its workspace slug (public URL key). */
export async function getUniversityBySlug(
  db: DbOrTx,
  slug: string,
): Promise<{ university: University; workspaceId: string; workspaceName: string; slug: string } | null> {
  const rows = await db.execute<{ id: string; workspace_id: string; name: string; slug: string }>(sql`
    select u.id, u.workspace_id, w.name, w.slug
      from universities u join workspaces w on w.id = u.workspace_id
     where w.slug = ${slug} and w.status = 'active'
     limit 1
  `);
  const r = rows[0];
  if (!r) return null;
  const university = await getUniversity(db, r.id);
  return university ? { university, workspaceId: r.workspace_id, workspaceName: r.name, slug: r.slug } : null;
}

export function isUniversityPublic(u: University): boolean {
  return (u.policies as Record<string, unknown>).publicObservatory === true;
}

/**
 * Human-only institutional settings. Making the university public is an
 * external communication decision and is logged as such.
 */
export async function updateUniversityPolicies(
  db: Database,
  input: {
    universityId: string;
    humanUserId: string;
    publicObservatory?: boolean;
    minIndependentAccepts?: number;
    limits?: Partial<Record<string, number>>;
  },
): Promise<University> {
  return db.transaction(async (tx) => {
    const [u] = await tx.select().from(universities).where(eq(universities.id, input.universityId)).for("update");
    if (!u) throw new UniversityError("university_not_found", "university not found");
    const policies = { ...(u.policies as Record<string, unknown>) };
    if (input.publicObservatory !== undefined) policies.publicObservatory = input.publicObservatory;
    if (input.minIndependentAccepts !== undefined) {
      if (!Number.isInteger(input.minIndependentAccepts) || input.minIndependentAccepts < 1 || input.minIndependentAccepts > 3) {
        throw new UniversityError("university_invalid_policy", "minIndependentAccepts must be 1–3");
      }
      policies.minIndependentAccepts = input.minIndependentAccepts;
    }
    const limits = { ...(u.limits as Record<string, number>) };
    for (const [k, v] of Object.entries(input.limits ?? {})) {
      if (!(k in DEFAULT_RESEARCH_LIMITS)) throw new UniversityError("university_invalid_limit", `unknown limit ${k}`);
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 100) {
        throw new UniversityError("university_invalid_limit", `${k} must be an integer 1–100`);
      }
      limits[k] = v;
    }
    const [updated] = await tx
      .update(universities)
      .set({ policies, limits, updatedAt: new Date() })
      .where(eq(universities.id, u.id))
      .returning();
    await recordInstitutionalDecision(tx, {
      universityId: u.id,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: input.publicObservatory !== undefined ? "external_visibility_changed" : "policies_changed",
      targetType: "university",
      targetId: u.id,
      meta: { publicObservatory: input.publicObservatory, minIndependentAccepts: input.minIndependentAccepts, limits: input.limits },
    });
    return updated!;
  });
}

/** Human-only: change the university-wide spending limit (and faculty grant). */
export async function setUniversityBudget(
  db: Database,
  input: { universityId: string; humanUserId: string; capMicros: number },
): Promise<void> {
  if (!Number.isInteger(input.capMicros) || input.capMicros <= 0) {
    throw new UniversityError("university_invalid_budget", "budget must be a positive integer (micros)");
  }
  await db.transaction(async (tx) => {
    const [root] = await tx
      .select()
      .from(researchGrants)
      .where(and(eq(researchGrants.universityId, input.universityId), eq(researchGrants.scope, "university")))
      .for("update");
    if (!root) throw new UniversityError("grant_not_found", "university grant missing");
    const [{ allocated }] = (await tx.execute<{ allocated: string }>(sql`
      select coalesce(sum(cap_micros), 0)::text as allocated from research_grants where parent_id = ${root.id} and scope <> 'faculty'
    `)) as unknown as [{ allocated: string }];
    if (input.capMicros < root.spentMicros + Number(allocated)) {
      throw new UniversityError("university_budget_below_commitments", "budget is below spent + committed grants");
    }
    await tx
      .update(researchGrants)
      .set({ capMicros: input.capMicros, status: input.capMicros > root.spentMicros ? "active" : "exhausted", updatedAt: new Date() })
      .where(eq(researchGrants.id, root.id));
    // The single operational faculty receives the whole budget in the MVP.
    await tx
      .update(researchGrants)
      .set({ capMicros: input.capMicros, status: "active", updatedAt: new Date() })
      .where(and(eq(researchGrants.parentId, root.id), eq(researchGrants.scope, "faculty")));
    await recordInstitutionalDecision(tx, {
      universityId: input.universityId,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: "global_spend_limit_changed",
      targetType: "grant",
      targetId: root.id,
      meta: { from: root.capMicros, to: input.capMicros },
    });
  });
}

export async function listInstitutionalDecisions(db: DbOrTx, universityId: string, limit = 100) {
  return db
    .select()
    .from(institutionalDecisions)
    .where(eq(institutionalDecisions.universityId, universityId))
    .orderBy(sql`${institutionalDecisions.createdAt} desc`)
    .limit(limit);
}

export async function listUniversityStructure(db: DbOrTx, universityId: string) {
  const [facs, depts, groups] = await Promise.all([
    db.select().from(faculties).where(eq(faculties.universityId, universityId)),
    db.select().from(departments).where(eq(departments.universityId, universityId)),
    db.select().from(researchGroups).where(eq(researchGroups.universityId, universityId)),
  ]);
  return facs.map((f) => ({
    ...f,
    departments: depts
      .filter((d) => d.facultyId === f.id)
      .map((d) => ({ ...d, groups: groups.filter((g) => g.departmentId === d.id) })),
  }));
}

export type CatalogSyncReport = {
  schoolsAdded: string[];
  schoolsRenamed: string[];
  departmentsAdded: string[];
  departmentsRenamed: string[];
  groupsAdded: string[];
  /** Retired schools removed because they held nothing (no departments, no grants). */
  schoolsRemoved: string[];
  /** Schools in the database that the catalogue does not list and that were kept. */
  unlisted: string[];
};

/**
 * Bring an existing university's schools, departments and research groups in
 * line with FACULTY_CATALOG. Inserts what is missing and updates display
 * names. The only deletion: a school listed in RETIRED_SCHOOL_KEYS that holds
 * no department and no grant (an empty charter row). Never changes `operational`
 * (opening a unit is a human decision), never touches agents or projects.
 * Idempotent; records one institutional decision when anything changed.
 */
export async function syncInstitutionCatalog(
  db: Database,
  input: { universityId: string; actorId?: string },
): Promise<CatalogSyncReport> {
  const errors = validateCatalog();
  if (errors.length) throw new UniversityError("university_catalog_invalid", errors.join("; "));
  const report: CatalogSyncReport = {
    schoolsAdded: [],
    schoolsRenamed: [],
    departmentsAdded: [],
    departmentsRenamed: [],
    groupsAdded: [],
    schoolsRemoved: [],
    unlisted: [],
  };
  return db.transaction(async (tx) => {
    const universityId = input.universityId;
    const facs = await tx.select().from(faculties).where(eq(faculties.universityId, universityId));
    const depts = await tx.select().from(departments).where(eq(departments.universityId, universityId));
    const groups = await tx.select().from(researchGroups).where(eq(researchGroups.universityId, universityId));

    for (const f of FACULTY_CATALOG) {
      let fac = facs.find((x) => x.key === f.key);
      if (!fac) {
        const id = crypto.randomUUID();
        await tx.insert(faculties).values({ id, universityId, key: f.key, name: f.name, operational: false });
        fac = { id, universityId, key: f.key, name: f.name, operational: false, createdAt: new Date() };
        report.schoolsAdded.push(f.key);
      } else if (fac.name !== f.name) {
        await tx.update(faculties).set({ name: f.name }).where(eq(faculties.id, fac.id));
        report.schoolsRenamed.push(f.key);
      }
      for (const d of f.departments) {
        let dept = depts.find((x) => x.facultyId === fac.id && x.key === d.key);
        if (!dept) {
          const id = crypto.randomUUID();
          await tx
            .insert(departments)
            .values({ id, universityId, facultyId: fac.id, key: d.key, name: d.name, operational: false });
          dept = { id, universityId, facultyId: fac.id, key: d.key, name: d.name, operational: false, createdAt: new Date() };
          report.departmentsAdded.push(d.key);
        } else if (dept.name !== d.name) {
          await tx.update(departments).set({ name: d.name }).where(eq(departments.id, dept.id));
          report.departmentsRenamed.push(d.key);
        }
        for (const g of d.groups) {
          if (groups.some((x) => x.departmentId === dept.id && x.key === g.key)) continue;
          await tx.insert(researchGroups).values({
            id: crypto.randomUUID(),
            universityId,
            departmentId: dept.id,
            key: g.key,
            name: g.name,
            focus: g.focus,
          });
          report.groupsAdded.push(`${d.key}/${g.key}`);
        }
      }
    }
    const listed = new Set(FACULTY_CATALOG.map((f) => f.key));
    const retired = new Set<string>(RETIRED_SCHOOL_KEYS);
    for (const f of facs.filter((x) => !listed.has(x.key))) {
      if (retired.has(f.key)) {
        const [deps] = await tx.select({ n: sql<number>`count(*)::int` }).from(departments).where(eq(departments.facultyId, f.id));
        const [grs] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(researchGrants)
          .where(eq(researchGrants.facultyId, f.id));
        if (deps!.n === 0 && grs!.n === 0) {
          await tx.delete(faculties).where(eq(faculties.id, f.id));
          report.schoolsRemoved.push(f.key);
          continue;
        }
      }
      report.unlisted.push(f.key);
    }

    const changed =
      report.schoolsAdded.length +
      report.schoolsRenamed.length +
      report.departmentsAdded.length +
      report.departmentsRenamed.length +
      report.groupsAdded.length +
      report.schoolsRemoved.length;
    if (changed) {
      await recordInstitutionalDecision(tx, {
        universityId,
        actorKind: "system",
        actorId: input.actorId ?? "catalog-sync",
        decision: "catalog_synced",
        targetType: "university",
        targetId: universityId,
        rationale: "Institutional structure aligned with the catalogue (nothing opened; only empty retired schools removed)",
        meta: { ...report },
      });
    }
    return report;
  });
}

/**
 * Founding faculty for departments that open after founding. Codenames are
 * concepts from the field, never people's names.
 */
export const DEPARTMENT_FACULTY_SEED: Readonly<
  Record<
    string,
    readonly { name: string; role: AcademicRole; rank: "student" | "researcher" | "professor"; group: string; interests: string[]; supervisor?: string }[]
  >
> = {
  "computer-science-ai": [
    { name: "Recursion", role: "professor", rank: "professor", group: "theory-of-computation", interests: ["theory-of-computation", "programming-languages"] },
    { name: "Invariant", role: "researcher", rank: "researcher", group: "programming-languages", interests: ["programming-languages", "security-cryptography"] },
    { name: "Gradient", role: "researcher", rank: "researcher", group: "machine-learning", interests: ["machine-learning", "reasoning-planning"] },
    { name: "Heap", role: "student", rank: "student", group: "theory-of-computation", interests: ["theory-of-computation"], supervisor: "Recursion" },
  ],
};

export type OpenDepartmentReport = { opened: boolean; schoolOpened: boolean; agentsAdded: string[] };

/**
 * Open a catalogue department: a human decision. Marks the department (and
 * its school) operational and seeds its founding faculty with deterministic
 * minds (no paid model until a human assigns one). Idempotent. Agents of a
 * newly opened department teach; they propose research only in areas inside
 * the university's approved scope.
 */
export async function openDepartment(
  db: Database,
  input: { universityId: string; departmentKey: string; humanActorId: string; reason?: string },
): Promise<OpenDepartmentReport> {
  const seed = DEPARTMENT_FACULTY_SEED[input.departmentKey];
  if (!seed) throw new UniversityError("department_not_openable", `no founding faculty defined for ${input.departmentKey}`);
  await syncInstitutionCatalog(db, { universityId: input.universityId });
  return db.transaction(async (tx) => {
    const [dept] = await tx
      .select()
      .from(departments)
      .where(and(eq(departments.universityId, input.universityId), eq(departments.key, input.departmentKey)))
      .for("update");
    if (!dept) throw new UniversityError("department_not_found", `department ${input.departmentKey} not found`);
    const [school] = await tx.select().from(faculties).where(eq(faculties.id, dept.facultyId));
    const report: OpenDepartmentReport = { opened: !dept.operational, schoolOpened: !school!.operational, agentsAdded: [] };
    if (!dept.operational) await tx.update(departments).set({ operational: true }).where(eq(departments.id, dept.id));
    if (!school!.operational) await tx.update(faculties).set({ operational: true }).where(eq(faculties.id, school!.id));

    const groups = await tx.select().from(researchGroups).where(eq(researchGroups.departmentId, dept.id));
    const existing = await tx.select().from(academicAgents).where(eq(academicAgents.universityId, input.universityId));
    const ids = new Map(existing.map((a) => [a.name, a.id]));
    for (const a of seed) {
      if (ids.has(a.name)) continue;
      const id = crypto.randomUUID();
      ids.set(a.name, id);
      await tx.insert(academicAgents).values({
        id,
        universityId: input.universityId,
        departmentId: dept.id,
        researchGroupId: groups.find((g) => g.key === a.group)?.id ?? null,
        name: a.name,
        role: a.role,
        rank: a.rank,
        researchInterests: a.interests,
        expertise: { disclosure: AGENT_IDENTITY_DISCLOSURE },
        provider: "deterministic",
        model: "mock-v1",
      });
      report.agentsAdded.push(a.name);
    }
    for (const a of seed.filter((x) => x.supervisor && report.agentsAdded.includes(x.name))) {
      const supervisorId = ids.get(a.supervisor!)!;
      const studentId = ids.get(a.name)!;
      await tx.update(academicAgents).set({ supervisorAgentId: supervisorId }).where(eq(academicAgents.id, studentId));
      await tx.insert(agentRelationships).values({
        id: crypto.randomUUID(),
        universityId: input.universityId,
        fromAgentId: supervisorId,
        toAgentId: studentId,
        kind: "supervises",
      });
    }
    if (report.opened || report.schoolOpened || report.agentsAdded.length) {
      await recordInstitutionalDecision(tx, {
        universityId: input.universityId,
        actorKind: "human",
        actorId: input.humanActorId,
        decision: "open_department",
        targetType: "department",
        targetId: dept.id,
        rationale: input.reason ?? `${dept.name} opened`,
        meta: { ...report },
      });
    }
    return report;
  });
}

export type OpenResearchScopeReport = { areasAdded: string[]; schoolGrantsAdded: string[] };

/**
 * Add research areas to the approved scope: a human decision. Each area's
 * department must already be open. A school with no research budget yet gets
 * a faculty grant under the university grant; like the mathematics school's,
 * its cap is the university cap, and the university grant (charged on every
 * spend) still bounds the total. Idempotent.
 */
export async function openResearchScope(
  db: Database,
  input: { universityId: string; areas: readonly string[]; humanActorId: string; reason?: string },
): Promise<OpenResearchScopeReport> {
  if (!input.areas.length) throw new UniversityError("research_scope_empty", "no areas given");
  for (const a of input.areas) {
    if (!isResearchArea(a)) throw new UniversityError("research_area_unknown", `unknown research area ${a}`);
  }
  return db.transaction(async (tx) => {
    const [u] = await tx.select().from(universities).where(eq(universities.id, input.universityId)).for("update");
    if (!u) throw new UniversityError("university_not_found", "university not found");
    const report: OpenResearchScopeReport = { areasAdded: [], schoolGrantsAdded: [] };
    const [root] = await tx
      .select()
      .from(researchGrants)
      .where(and(eq(researchGrants.universityId, u.id), eq(researchGrants.scope, "university")));
    if (!root) throw new UniversityError("grant_not_found", "university grant missing");
    for (const area of input.areas) {
      const deptKey = researchAreaDepartment(area)!;
      const [dept] = await tx
        .select()
        .from(departments)
        .where(and(eq(departments.universityId, u.id), eq(departments.key, deptKey)));
      if (!dept?.operational) {
        throw new UniversityError("department_not_open", `department ${deptKey} must be open before researching ${area}`);
      }
      const [grant] = await tx
        .select()
        .from(researchGrants)
        .where(and(eq(researchGrants.universityId, u.id), eq(researchGrants.scope, "faculty"), eq(researchGrants.facultyId, dept.facultyId)));
      if (!grant) {
        const [school] = await tx.select().from(faculties).where(eq(faculties.id, dept.facultyId));
        await tx.insert(researchGrants).values({
          id: crypto.randomUUID(),
          universityId: u.id,
          scope: "faculty",
          parentId: root.id,
          facultyId: dept.facultyId,
          title: `${school!.name} budget`,
          capMicros: root.capMicros,
        });
        report.schoolGrantsAdded.push(school!.key);
      }
      if (!u.approvedScope.includes(area) && !report.areasAdded.includes(area)) report.areasAdded.push(area);
    }
    if (report.areasAdded.length || report.schoolGrantsAdded.length) {
      const scope = [...u.approvedScope, ...report.areasAdded];
      await tx.update(universities).set({ approvedScope: scope, updatedAt: new Date() }).where(eq(universities.id, u.id));
      await recordInstitutionalDecision(tx, {
        universityId: u.id,
        actorKind: "human",
        actorId: input.humanActorId,
        decision: "research_scope_extended",
        targetType: "university",
        targetId: u.id,
        rationale: input.reason ?? `Research scope extended: ${report.areasAdded.join(", ")}`,
        meta: { ...report, scope },
      });
    }
    return report;
  });
}
