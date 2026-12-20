/**
 * Research grants — hierarchical funding with an idempotent spend ledger.
 */
import { and, eq, sql } from "drizzle-orm";
import {
  assertCanAllocate,
  checkSpendAlongPath,
  type GrantScope,
  type GrantView,
  type SpendCheck,
} from "@coppergate/university";
import type { Database } from "../client.js";
import { grantLedger, researchGrants, type ResearchGrantRow } from "./schema.js";
import { recordInstitutionalDecision, UniversityError } from "./institution.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

async function allocatedToChildren(db: DbOrTx, grantId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<string>`coalesce(sum(${researchGrants.capMicros}), 0)` })
    .from(researchGrants)
    .where(eq(researchGrants.parentId, grantId));
  return Number(r?.n ?? 0);
}

async function toView(db: DbOrTx, g: ResearchGrantRow): Promise<GrantView> {
  return {
    id: g.id,
    scope: g.scope as GrantScope,
    parentId: g.parentId,
    capMicros: g.capMicros,
    spentMicros: g.spentMicros,
    allocatedToChildrenMicros: await allocatedToChildren(db, g.id),
    status: g.status as GrantView["status"],
    deadline: g.deadline,
  };
}

export async function getRootGrant(db: DbOrTx, universityId: string): Promise<ResearchGrantRow | null> {
  const [g] = await db
    .select()
    .from(researchGrants)
    .where(and(eq(researchGrants.universityId, universityId), eq(researchGrants.scope, "university")));
  return g ?? null;
}

export async function getFacultyGrant(
  db: DbOrTx,
  universityId: string,
  facultyId: string,
): Promise<ResearchGrantRow | null> {
  const [g] = await db
    .select()
    .from(researchGrants)
    .where(
      and(
        eq(researchGrants.universityId, universityId),
        eq(researchGrants.scope, "faculty"),
        eq(researchGrants.facultyId, facultyId),
      ),
    );
  return g ?? null;
}

export async function getProjectGrant(db: DbOrTx, projectId: string): Promise<ResearchGrantRow | null> {
  const [g] = await db
    .select()
    .from(researchGrants)
    .where(and(eq(researchGrants.projectId, projectId), eq(researchGrants.scope, "project")));
  return g ?? null;
}

/** Allocate a child grant under `parentId`, within the parent's free capacity. */
export async function allocateGrant(
  db: Database,
  input: {
    universityId: string;
    parentId: string;
    scope: Exclude<GrantScope, "university">;
    capMicros: number;
    title?: string;
    facultyId?: string | null;
    projectId?: string | null;
    agentId?: string | null;
    deadline?: Date | null;
    actor: { kind: "human" | "agent" | "system"; id: string };
  },
): Promise<ResearchGrantRow> {
  return db.transaction(async (tx) => {
    const [parent] = await tx
      .select()
      .from(researchGrants)
      .where(and(eq(researchGrants.id, input.parentId), eq(researchGrants.universityId, input.universityId)))
      .for("update");
    if (!parent) throw new UniversityError("grant_not_found", "parent grant not found");
    assertCanAllocate(await toView(tx, parent), input.capMicros);
    const [g] = await tx
      .insert(researchGrants)
      .values({
        id: crypto.randomUUID(),
        universityId: input.universityId,
        scope: input.scope,
        parentId: parent.id,
        facultyId: input.facultyId ?? parent.facultyId,
        projectId: input.projectId ?? null,
        agentId: input.agentId ?? null,
        title: input.title ?? "",
        capMicros: input.capMicros,
        deadline: input.deadline ?? null,
      })
      .returning();
    await recordInstitutionalDecision(tx, {
      universityId: input.universityId,
      actorKind: input.actor.kind,
      actorId: input.actor.id,
      decision: "grant_allocated",
      targetType: "grant",
      targetId: g!.id,
      meta: { scope: input.scope, capMicros: input.capMicros, parentId: parent.id },
    });
    return g!;
  });
}

/** Path from a grant up to the university root (leaf first). */
async function grantPath(db: DbOrTx, leafId: string, lock: boolean): Promise<ResearchGrantRow[]> {
  const path: ResearchGrantRow[] = [];
  let id: string | null = leafId;
  for (let depth = 0; id && depth < 8; depth++) {
    const q = db.select().from(researchGrants).where(eq(researchGrants.id, id));
    const [g] = lock ? await q.for("update") : await q;
    if (!g) break;
    path.push(g);
    id = g.parentId;
  }
  return path;
}

export type SpendResult = SpendCheck & { duplicate?: boolean };

/**
 * Charge `costMicros` to a leaf grant and every ancestor. Refuses (no partial
 * write) if any grant on the path would exceed its cap, is inactive, or is
 * past its deadline. Idempotent on (universityId, idempotencyKey).
 */
export async function recordGrantSpend(
  db: Database,
  input: {
    universityId: string;
    grantId: string;
    costMicros: number;
    kind: "llm_tokens" | "tool_execution" | "compute" | "adjustment";
    idempotencyKey: string;
    projectId?: string | null;
    agentId?: string | null;
    quantity?: string;
    meta?: Record<string, unknown>;
  },
): Promise<SpendResult> {
  if (!Number.isInteger(input.costMicros) || input.costMicros < 0) {
    throw new UniversityError("grant_invalid_cost", "cost must be a non-negative integer (micros)");
  }
  return db.transaction(async (tx) => {
    const [dup] = await tx
      .select({ id: grantLedger.id })
      .from(grantLedger)
      .where(and(eq(grantLedger.universityId, input.universityId), eq(grantLedger.idempotencyKey, input.idempotencyKey)));
    if (dup) return { ok: true, duplicate: true };

    const path = await grantPath(tx, input.grantId, true);
    if (path.length === 0) throw new UniversityError("grant_not_found", "grant not found");
    const views = await Promise.all(path.map((g) => toView(tx, g)));
    const check = checkSpendAlongPath(views, input.costMicros);
    if (!check.ok) {
      if (check.code === "grant_exhausted") {
        await tx
          .update(researchGrants)
          .set({ status: "exhausted", updatedAt: new Date() })
          .where(eq(researchGrants.id, check.grantId));
      }
      return check;
    }
    await tx.insert(grantLedger).values({
      id: crypto.randomUUID(),
      universityId: input.universityId,
      grantId: input.grantId,
      projectId: input.projectId ?? null,
      agentId: input.agentId ?? null,
      kind: input.kind,
      costMicros: input.costMicros,
      quantity: input.quantity ?? "0",
      idempotencyKey: input.idempotencyKey,
      meta: input.meta ?? {},
    });
    for (const g of path) {
      await tx
        .update(researchGrants)
        .set({ spentMicros: sql`${researchGrants.spentMicros} + ${input.costMicros}`, updatedAt: new Date() })
        .where(eq(researchGrants.id, g.id));
    }
    return { ok: true };
  });
}

/** Can `amount` still be spent from this grant path? (read-only pre-check) */
export async function canSpend(db: DbOrTx, grantId: string, amountMicros: number): Promise<SpendCheck> {
  const path = await grantPath(db, grantId, false);
  if (path.length === 0) return { ok: false, code: "grant_inactive", scope: "grant", grantId };
  return checkSpendAlongPath(await Promise.all(path.map((g) => toView(db, g))), amountMicros);
}

export async function listGrants(db: DbOrTx, universityId: string) {
  return db.select().from(researchGrants).where(eq(researchGrants.universityId, universityId));
}

/** Human-only: raise a project's grant within its parent's free capacity. */
export async function topUpProjectGrant(
  db: Database,
  input: { projectId: string; amountMicros: number; humanUserId: string },
): Promise<void> {
  if (!Number.isInteger(input.amountMicros) || input.amountMicros <= 0) {
    throw new UniversityError("grant_invalid_cap", "amount must be a positive integer (micros)");
  }
  await db.transaction(async (tx) => {
    const [g] = await tx
      .select()
      .from(researchGrants)
      .where(and(eq(researchGrants.projectId, input.projectId), eq(researchGrants.scope, "project")))
      .for("update");
    if (!g || !g.parentId) throw new UniversityError("grant_not_found", "project grant not found");
    const [parent] = await tx.select().from(researchGrants).where(eq(researchGrants.id, g.parentId)).for("update");
    if (!parent) throw new UniversityError("grant_not_found", "parent grant not found");
    assertCanAllocate({ ...(await toView(tx, parent)), status: "active" }, input.amountMicros);
    await tx
      .update(researchGrants)
      .set({ capMicros: g.capMicros + input.amountMicros, status: "active", updatedAt: new Date() })
      .where(eq(researchGrants.id, g.id));
    await recordInstitutionalDecision(tx, {
      universityId: g.universityId,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: "grant_topped_up",
      targetType: "grant",
      targetId: g.id,
      meta: { amountMicros: input.amountMicros },
    });
  });
}
