/**
 * Institutional knowledge and memory. Every record has provenance; status is
 * never stronger than its evidence. Generated summaries and retrieval hits are
 * context, not evidence.
 */
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import {
  isEpistemicStatus,
  KNOWLEDGE_KINDS,
  KNOWLEDGE_RELATIONS,
  type EpistemicStatus,
  type KnowledgeKind,
  type KnowledgeRelation,
} from "@coppergate/university";
import type { Database } from "../client.js";
import {
  knowledgeRecords,
  knowledgeRelations,
  verificationRuns,
  type KnowledgeRecordRow,
} from "./schema.js";
import { UniversityError } from "./institution.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

export type Provenance = {
  /** agent:<id> | human:<id> | system:<component> */
  createdBy: string;
  /** How it was produced: llm | instrument | human | import */
  method: "llm" | "instrument" | "human" | "import";
  /** For llm: provider/model. For instrument: tool + version. */
  source?: string;
  /** For external literature: citation supplied by a human or importer. */
  citation?: string;
  /** Importer metadata (index id, url, authors, bibtex, ...). */
  [key: string]: unknown;
};

export async function addKnowledgeRecord(
  db: DbOrTx,
  input: {
    universityId: string;
    kind: KnowledgeKind;
    title: string;
    body?: string;
    area?: string | null;
    epistemicStatus?: EpistemicStatus;
    ownerAgentId?: string | null;
    projectId?: string | null;
    verificationRunId?: string | null;
    provenance: Provenance;
    evidence?: unknown[];
  },
): Promise<KnowledgeRecordRow> {
  if (!(KNOWLEDGE_KINDS as readonly string[]).includes(input.kind)) {
    throw new UniversityError("knowledge_invalid_kind", `unknown kind ${input.kind}`);
  }
  if (!input.provenance?.createdBy || !input.provenance.method) {
    throw new UniversityError("knowledge_no_provenance", "provenance is required");
  }
  const status = input.epistemicStatus ?? "conjecture";
  if (!isEpistemicStatus(status)) {
    throw new UniversityError("knowledge_invalid_status", `unknown status ${status}`);
  }
  if ((input.kind === "agent_memory" || input.kind === "working_memory") && !input.ownerAgentId) {
    throw new UniversityError("knowledge_owner_required", `${input.kind} needs an owning agent`);
  }
  if (input.kind === "external_literature" && !input.provenance.citation) {
    throw new UniversityError(
      "knowledge_citation_required",
      "external literature needs a citation supplied by a human or importer",
    );
  }
  if (input.kind === "external_literature" && input.provenance.method === "llm") {
    throw new UniversityError(
      "knowledge_fabrication_risk",
      "language models may not create external literature records",
    );
  }
  // Statuses above informal argument need a passing instrument run behind them.
  if (status === "formally_verified" || status === "independently_reproduced" || status === "empirical_evidence") {
    if (!input.verificationRunId) {
      throw new UniversityError("knowledge_unverified", `${status} requires a verification run`);
    }
    const [v] = await db
      .select({ status: verificationRuns.status, method: verificationRuns.method })
      .from(verificationRuns)
      .where(eq(verificationRuns.id, input.verificationRunId));
    if (!v || v.status !== "passed") {
      throw new UniversityError("knowledge_unverified", "linked verification did not pass");
    }
    if (status !== "empirical_evidence" && v.method !== "lean4") {
      throw new UniversityError("knowledge_unverified", "formal status needs a Lean verification");
    }
  }
  if (input.kind === "verified_result" && status === "conjecture") {
    throw new UniversityError("knowledge_unverified", "verified_result cannot be a conjecture");
  }
  const [row] = await db
    .insert(knowledgeRecords)
    .values({
      id: crypto.randomUUID(),
      universityId: input.universityId,
      kind: input.kind,
      title: input.title,
      body: input.body ?? "",
      area: input.area ?? null,
      epistemicStatus: status,
      ownerAgentId: input.ownerAgentId ?? null,
      projectId: input.projectId ?? null,
      verificationRunId: input.verificationRunId ?? null,
      provenance: input.provenance,
      evidence: input.evidence ?? [],
    })
    .returning();
  return row!;
}

export async function relateKnowledge(
  db: DbOrTx,
  input: {
    universityId: string;
    fromRecordId: string;
    toRecordId: string;
    relation: KnowledgeRelation;
    createdBy: string;
  },
): Promise<void> {
  if (!(KNOWLEDGE_RELATIONS as readonly string[]).includes(input.relation)) {
    throw new UniversityError("knowledge_invalid_relation", `unknown relation ${input.relation}`);
  }
  if (input.fromRecordId === input.toRecordId) {
    throw new UniversityError("knowledge_self_relation", "a record cannot relate to itself");
  }
  const rows = await db
    .select()
    .from(knowledgeRecords)
    .where(
      and(
        eq(knowledgeRecords.universityId, input.universityId),
        inArray(knowledgeRecords.id, [input.fromRecordId, input.toRecordId]),
      ),
    );
  if (rows.length !== 2) throw new UniversityError("knowledge_not_found", "records not found");
  const from = rows.find((r) => r.id === input.fromRecordId)!;
  // "proves" / "disproves" / "reproduces" are claims of evidence: the source
  // must itself be machine-checked.
  if (
    (input.relation === "proves" || input.relation === "disproves" || input.relation === "reproduces") &&
    !["formally_verified", "independently_reproduced"].includes(from.epistemicStatus)
  ) {
    throw new UniversityError(
      "knowledge_relation_unsupported",
      `${input.relation} requires a formally verified source record`,
    );
  }
  await db
    .insert(knowledgeRelations)
    .values({ id: crypto.randomUUID(), ...input })
    .onConflictDoNothing();
}

/**
 * Context for an agent: its own memories, the institution's verified results
 * and failed approaches in the area, and hypotheses. Labelled by kind so the
 * caller never mistakes memory for evidence.
 */
export async function getAgentContext(
  db: DbOrTx,
  input: { universityId: string; agentId: string; area?: string | null; limit?: number },
) {
  const limit = input.limit ?? 30;
  const areaCond = input.area ? eq(knowledgeRecords.area, input.area) : sql`true`;
  const [own, institutional] = await Promise.all([
    db
      .select()
      .from(knowledgeRecords)
      .where(
        and(
          eq(knowledgeRecords.universityId, input.universityId),
          eq(knowledgeRecords.ownerAgentId, input.agentId),
        ),
      )
      .orderBy(desc(knowledgeRecords.createdAt))
      .limit(limit),
    db
      .select()
      .from(knowledgeRecords)
      .where(
        and(
          eq(knowledgeRecords.universityId, input.universityId),
          inArray(knowledgeRecords.kind, ["verified_result", "failed_approach", "hypothesis", "external_literature", "institutional_note"]),
          areaCond,
        ),
      )
      .orderBy(desc(knowledgeRecords.createdAt))
      .limit(limit),
  ]);
  return { ownMemory: own, institutional };
}

export async function searchKnowledge(
  db: DbOrTx,
  input: { universityId: string; q?: string; kinds?: KnowledgeKind[]; limit?: number },
) {
  const conds = [eq(knowledgeRecords.universityId, input.universityId)];
  // Agent-private memory is not part of the public library.
  conds.push(sql`${knowledgeRecords.kind} not in ('agent_memory','working_memory')`);
  if (input.kinds?.length) conds.push(inArray(knowledgeRecords.kind, input.kinds));
  if (input.q?.trim()) {
    const like = `%${input.q.trim().replace(/[%_]/g, "")}%`;
    conds.push(or(ilike(knowledgeRecords.title, like), ilike(knowledgeRecords.body, like))!);
  }
  return db
    .select()
    .from(knowledgeRecords)
    .where(and(...conds))
    .orderBy(desc(knowledgeRecords.createdAt))
    .limit(input.limit ?? 50);
}

export async function getKnowledgeRecord(db: DbOrTx, id: string) {
  const [r] = await db.select().from(knowledgeRecords).where(eq(knowledgeRecords.id, id));
  if (!r) return null;
  const [outgoing, incoming] = await Promise.all([
    db.select().from(knowledgeRelations).where(eq(knowledgeRelations.fromRecordId, id)),
    db.select().from(knowledgeRelations).where(eq(knowledgeRelations.toRecordId, id)),
  ]);
  return { record: r, outgoing, incoming };
}
