/**
 * Master's thesis tables — migration 0037_thesis.
 */
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { academicAgents, researchProjects, universities } from "./schema.js";
import { academicPrograms } from "./education-schema.js";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();

export const theses = pgTable(
  "theses",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    programId: uuid("program_id")
      .notNull()
      .references(() => academicPrograms.id, { onDelete: "cascade" }),
    studentAgentId: uuid("student_agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    advisorAgentId: uuid("advisor_agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => researchProjects.id, { onDelete: "set null" }),
    candidateId: uuid("candidate_id"),
    verificationRunId: uuid("verification_run_id"),
    reproductionRunId: uuid("reproduction_run_id"),
    /** ThesisState (packages/university/src/thesis.ts) */
    state: text("state").notNull().default("advisor_selected"),
    title: text("title").notNull().default(""),
    proposal: text("proposal").notNull().default(""),
    body: text("body").notNull().default(""),
    proposalAttempts: integer("proposal_attempts").notNull().default(0),
    defenseAttempts: integer("defense_attempts").notNull().default(0),
    triedCandidateIds: jsonb("tried_candidate_ids").$type<string[]>().notNull().default([]),
    outcomeReasons: jsonb("outcome_reasons").$type<string[]>().notNull().default([]),
    submittedAt: ts("submitted_at"),
    defendedAt: ts("defended_at"),
    conferredBy: text("conferred_by"),
    conferredAt: ts("conferred_at"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("theses_one_open_uidx").on(t.studentAgentId).where(sql`"state" NOT IN ('failed','withdrawn')`),
    index("theses_university_idx").on(t.universityId, t.createdAt),
  ],
);

export const thesisCommitteeMembers = pgTable(
  "thesis_committee_members",
  {
    thesisId: uuid("thesis_id")
      .notNull()
      .references(() => theses.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    /** chair | examiner */
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: "thesis_committee_members_pk", columns: [t.thesisId, t.agentId] })],
);

export const thesisVotes = pgTable(
  "thesis_votes",
  {
    id: uuid("id").primaryKey(),
    thesisId: uuid("thesis_id")
      .notNull()
      .references(() => theses.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    /** proposal | defense */
    stage: text("stage").notNull(),
    attempt: integer("attempt").notNull(),
    /** approve | revise */
    decision: text("decision").notNull(),
    reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("thesis_votes_uidx").on(t.thesisId, t.agentId, t.stage, t.attempt)],
);

export type Thesis = typeof theses.$inferSelect;
export type ThesisCommitteeMember = typeof thesisCommitteeMembers.$inferSelect;
export type ThesisVote = typeof thesisVotes.$inferSelect;
