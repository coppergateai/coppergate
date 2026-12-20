/**
 * External literature in the library: real papers imported from a public
 * index (arXiv). One record per paper per university, keyed by its index id.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { literatureProvenance, type ExternalPaper } from "@coppergate/university";
import type { Database } from "../client.js";
import { knowledgeRecords, type KnowledgeRecordRow } from "./schema.js";
import { addKnowledgeRecord } from "./knowledge.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

export async function findExternalPaper(db: DbOrTx, universityId: string, source: string, externalId: string) {
  const [row] = await db
    .select()
    .from(knowledgeRecords)
    .where(
      and(
        eq(knowledgeRecords.universityId, universityId),
        eq(knowledgeRecords.kind, "external_literature"),
        sql`${knowledgeRecords.provenance}->>'source' = ${source}`,
        sql`${knowledgeRecords.provenance}->>'externalId' = ${externalId}`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Import a paper as an external_literature record (idempotent). The body is
 * the paper's own abstract; the citation and BibTeX come from index metadata.
 */
export async function importExternalPaper(
  db: DbOrTx,
  input: { universityId: string; paper: ExternalPaper; importedBy: string; area?: string | null; now?: Date },
): Promise<{ record: KnowledgeRecordRow; created: boolean }> {
  const existing = await findExternalPaper(db, input.universityId, input.paper.source, input.paper.externalId);
  if (existing) return { record: existing, created: false };
  const record = await addKnowledgeRecord(db, {
    universityId: input.universityId,
    kind: "external_literature",
    title: input.paper.title,
    body: input.paper.abstract,
    area: input.area ?? null,
    epistemicStatus: "conjecture",
    provenance: literatureProvenance(input.paper, input.importedBy, input.now),
  });
  return { record, created: true };
}

export async function listExternalLiterature(db: DbOrTx, universityId: string, limit = 100) {
  return db
    .select()
    .from(knowledgeRecords)
    .where(and(eq(knowledgeRecords.universityId, universityId), eq(knowledgeRecords.kind, "external_literature")))
    .orderBy(desc(knowledgeRecords.createdAt))
    .limit(limit);
}
