/**
 * Autonomous AI University tables — migration 0034_university.
 * Kept apart from ../schema.ts (delivery product) on purpose.
 */
import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { workspaces } from "../schema.js";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();

export const universities = pgTable(
  "universities",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tagline: text("tagline").notNull().default(""),
    /** paused | running | stopped */
    state: text("state").notNull().default("paused"),
    approvedScope: jsonb("approved_scope").$type<string[]>().notNull().default([]),
    limits: jsonb("limits").$type<Record<string, number>>().notNull().default({}),
    policies: jsonb("policies").$type<Record<string, unknown>>().notNull().default({}),
    stoppedAt: ts("stopped_at"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("universities_workspace_uidx").on(t.workspaceId)],
);

export const faculties = pgTable(
  "faculties",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    operational: boolean("operational").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("faculties_university_key_uidx").on(t.universityId, t.key)],
);

export const departments = pgTable(
  "departments",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    facultyId: uuid("faculty_id")
      .notNull()
      .references(() => faculties.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    operational: boolean("operational").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("departments_faculty_key_uidx").on(t.facultyId, t.key)],
);

export const researchGroups = pgTable(
  "research_groups",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    focus: text("focus").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("research_groups_department_key_uidx").on(t.departmentId, t.key)],
);

export const academicAgents = pgTable(
  "academic_agents",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    researchGroupId: uuid("research_group_id").references(() => researchGroups.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    role: text("role").notNull(),
    rank: text("rank").notNull().default("student"),
    researchInterests: jsonb("research_interests").$type<string[]>().notNull().default([]),
    expertise: jsonb("expertise").$type<Record<string, unknown>>().notNull().default({}),
    provider: text("provider").notNull().default("deterministic"),
    model: text("model").notNull().default("mock-v1"),
    credentialId: uuid("credential_id"),
    supervisorAgentId: uuid("supervisor_agent_id"),
    status: text("status").notNull().default("active"),
    currentProjectId: uuid("current_project_id"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("academic_agents_university_name_uidx").on(t.universityId, t.name)],
);

export const agentRelationships = pgTable(
  "agent_relationships",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    fromAgentId: uuid("from_agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    toAgentId: uuid("to_agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    /** supervises | collaborated_with | reviewed */
    kind: text("kind").notNull(),
    projectId: uuid("project_id"),
    createdAt: createdAt(),
  },
  (t) => [index("agent_relationships_from_idx").on(t.fromAgentId)],
);

export const researchPrograms = pgTable("research_programs", {
  id: uuid("id").primaryKey(),
  universityId: uuid("university_id")
    .notNull()
    .references(() => universities.id, { onDelete: "cascade" }),
  departmentId: uuid("department_id")
    .notNull()
    .references(() => departments.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  area: text("area").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: createdAt(),
});

export const researchProjects = pgTable(
  "research_projects",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "cascade" }),
    programId: uuid("program_id").references(() => researchPrograms.id, {
      onDelete: "set null",
    }),
    parentProjectId: uuid("parent_project_id"),
    title: text("title").notNull(),
    question: text("question").notNull(),
    questionFingerprint: text("question_fingerprint").notNull(),
    area: text("area").notNull(),
    state: text("state").notNull().default("Proposed"),
    suspendedFrom: text("suspended_from"),
    epistemicStatus: text("epistemic_status").notNull().default("conjecture"),
    novelty: text("novelty").notNull().default("unassessed"),
    proposerAgentId: uuid("proposer_agent_id"),
    leadAgentId: uuid("lead_agent_id"),
    approvedBy: text("approved_by"),
    revisionCycles: integer("revision_cycles").notNull().default(0),
    stepAttempts: integer("step_attempts").notNull().default(0),
    leaseOwner: text("lease_owner"),
    leaseUntil: ts("lease_until"),
    nextStepAt: ts("next_step_at").notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("research_projects_fingerprint_uidx").on(t.universityId, t.questionFingerprint),
    index("research_projects_claimable_idx").on(t.universityId, t.state, t.nextStepAt),
  ],
);

export const researchProjectMembers = pgTable(
  "research_project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => researchProjects.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    /** author | lead | reviewer | verifier | supervisor */
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.agentId, t.role] })],
);

export const researchTransitions = pgTable(
  "research_transitions",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => researchProjects.id, { onDelete: "cascade" }),
    fromState: text("from_state").notNull(),
    toState: text("to_state").notNull(),
    actor: text("actor").notNull(),
    reason: text("reason"),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("research_transitions_project_idx").on(t.projectId, t.createdAt)],
);

export const researchEvents = pgTable(
  "research_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    projectId: uuid("project_id"),
    agentId: uuid("agent_id"),
    kind: text("kind").notNull(),
    summary: text("summary").notNull().default(""),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("research_events_university_idx").on(t.universityId, t.id),
    index("research_events_project_idx").on(t.projectId, t.id),
  ],
);

export const researchCandidates = pgTable(
  "research_candidates",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => researchProjects.id, { onDelete: "cascade" }),
    authorAgentId: uuid("author_agent_id"),
    /** hypothesis | proof | experiment | counterexample | informal_argument */
    kind: text("kind").notNull(),
    statement: text("statement").notNull(),
    argument: text("argument").notNull().default(""),
    leanSource: text("lean_source"),
    pythonSource: text("python_source"),
    artifactSha256: text("artifact_sha256"),
    /** submitted | verified | refuted | superseded */
    status: text("status").notNull().default("submitted"),
    revision: integer("revision").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("research_candidates_project_idx").on(t.projectId)],
);

export const verificationRuns = pgTable(
  "verification_runs",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => researchProjects.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id").references(() => researchCandidates.id, {
      onDelete: "cascade",
    }),
    verifierAgentId: uuid("verifier_agent_id"),
    method: text("method").notNull(),
    tool: text("tool").notNull(),
    toolVersion: text("tool_version").notNull().default("unknown"),
    status: text("status").notNull(),
    artifactSha256: text("artifact_sha256").notNull(),
    inputArtifacts: jsonb("input_artifacts").$type<unknown[]>().notNull().default([]),
    outputArtifacts: jsonb("output_artifacts").$type<unknown[]>().notNull().default([]),
    logs: text("logs").notNull().default(""),
    reproducibility: jsonb("reproducibility").$type<Record<string, unknown>>().notNull().default({}),
    failureReasons: jsonb("failure_reasons").$type<string[]>().notNull().default([]),
    axioms: jsonb("axioms").$type<string[]>().notNull().default([]),
    durationMs: integer("duration_ms").notNull().default(0),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("verification_runs_project_idx").on(t.projectId)],
);

export const peerReviews = pgTable(
  "peer_reviews",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => researchProjects.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id"),
    reviewerAgentId: uuid("reviewer_agent_id").notNull(),
    outcome: text("outcome").notNull(),
    criteria: jsonb("criteria").$type<Record<string, string>>().notNull().default({}),
    summary: text("summary").notNull().default(""),
    independent: boolean("independent").notNull(),
    correlatedModel: boolean("correlated_model").notNull().default(false),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("peer_reviews_project_idx").on(t.projectId)],
);

export const knowledgeRecords = pgTable(
  "knowledge_records",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    area: text("area"),
    epistemicStatus: text("epistemic_status").notNull().default("conjecture"),
    ownerAgentId: uuid("owner_agent_id"),
    projectId: uuid("project_id"),
    verificationRunId: uuid("verification_run_id"),
    provenance: jsonb("provenance").$type<Record<string, unknown>>().notNull().default({}),
    evidence: jsonb("evidence").$type<unknown[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("knowledge_records_university_kind_idx").on(t.universityId, t.kind),
    index("knowledge_records_owner_idx").on(t.ownerAgentId),
  ],
);

export const knowledgeRelations = pgTable(
  "knowledge_relations",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    fromRecordId: uuid("from_record_id")
      .notNull()
      .references(() => knowledgeRecords.id, { onDelete: "cascade" }),
    toRecordId: uuid("to_record_id")
      .notNull()
      .references(() => knowledgeRecords.id, { onDelete: "cascade" }),
    relation: text("relation").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("knowledge_relations_uidx").on(t.fromRecordId, t.toRecordId, t.relation)],
);

export const publications = pgTable(
  "publications",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => researchProjects.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    currentVersion: integer("current_version").notNull().default(1),
    status: text("status").notNull().default("published"),
    epistemicStatus: text("epistemic_status").notNull(),
    novelty: text("novelty").notNull(),
    publishedAt: ts("published_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("publications_slug_uidx").on(t.universityId, t.slug)],
);

export const publicationVersions = pgTable(
  "publication_versions",
  {
    id: uuid("id").primaryKey(),
    publicationId: uuid("publication_id")
      .notNull()
      .references(() => publications.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    title: text("title").notNull(),
    abstract: text("abstract").notNull(),
    sections: jsonb("sections").$type<Record<string, string>>().notNull(),
    authorAgentIds: jsonb("author_agent_ids").$type<string[]>().notNull(),
    referenceIds: jsonb("reference_ids").$type<string[]>().notNull().default([]),
    verificationIds: jsonb("verification_ids").$type<string[]>().notNull(),
    reviewIds: jsonb("review_ids").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("publication_versions_uidx").on(t.publicationId, t.version)],
);

export const researchGrants = pgTable(
  "research_grants",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    scope: text("scope").notNull(),
    parentId: uuid("parent_id"),
    facultyId: uuid("faculty_id"),
    projectId: uuid("project_id"),
    agentId: uuid("agent_id"),
    title: text("title").notNull().default(""),
    capMicros: bigint("cap_micros", { mode: "number" }).notNull(),
    spentMicros: bigint("spent_micros", { mode: "number" }).notNull().default(0),
    /** active | exhausted | suspended | closed */
    status: text("status").notNull().default("active"),
    deadline: ts("deadline"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("research_grants_university_idx").on(t.universityId, t.scope)],
);

export const grantLedger = pgTable(
  "grant_ledger",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => researchGrants.id, { onDelete: "cascade" }),
    projectId: uuid("project_id"),
    agentId: uuid("agent_id"),
    /** llm_tokens | tool_execution | compute | adjustment */
    kind: text("kind").notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull(),
    quantity: text("quantity").notNull().default("0"),
    idempotencyKey: text("idempotency_key").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("grant_ledger_idem_uidx").on(t.universityId, t.idempotencyKey)],
);

export const institutionalDecisions = pgTable(
  "institutional_decisions",
  {
    id: uuid("id").primaryKey(),
    universityId: uuid("university_id")
      .notNull()
      .references(() => universities.id, { onDelete: "cascade" }),
    /** human | agent | system */
    actorKind: text("actor_kind").notNull(),
    actorId: text("actor_id").notNull(),
    decision: text("decision").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    rationale: text("rationale").notNull().default(""),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("institutional_decisions_university_idx").on(t.universityId, t.createdAt)],
);

export type University = typeof universities.$inferSelect;
export type AcademicAgentRow = typeof academicAgents.$inferSelect;
export type ResearchProjectRow = typeof researchProjects.$inferSelect;
export type ResearchCandidateRow = typeof researchCandidates.$inferSelect;
export type VerificationRunRow = typeof verificationRuns.$inferSelect;
export type PeerReviewRow = typeof peerReviews.$inferSelect;
export type KnowledgeRecordRow = typeof knowledgeRecords.$inferSelect;
export type ResearchGrantRow = typeof researchGrants.$inferSelect;
export type PublicationRow = typeof publications.$inferSelect;
export type PublicationVersionRow = typeof publicationVersions.$inferSelect;
