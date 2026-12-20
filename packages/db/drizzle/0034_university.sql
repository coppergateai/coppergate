-- Autonomous AI University — docs/university/ARCHITECTURE.md.
-- Additive only: no existing table is changed.

CREATE TABLE IF NOT EXISTS "universities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL REFERENCES "public"."workspaces"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'paused' NOT NULL,
	"approved_scope" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"policies" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stopped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universities_state_chk" CHECK ("state" IN ('paused','running','stopped'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "universities_workspace_uidx" ON "universities" ("workspace_id");

CREATE TABLE IF NOT EXISTS "faculties" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"operational" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "faculties_university_key_uidx" ON "faculties" ("university_id", "key");

CREATE TABLE IF NOT EXISTS "departments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"faculty_id" uuid NOT NULL REFERENCES "faculties"("id") ON DELETE cascade,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"operational" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "departments_faculty_key_uidx" ON "departments" ("faculty_id", "key");

CREATE TABLE IF NOT EXISTS "research_groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"department_id" uuid NOT NULL REFERENCES "departments"("id") ON DELETE cascade,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"focus" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "research_groups_department_key_uidx" ON "research_groups" ("department_id", "key");

CREATE TABLE IF NOT EXISTS "academic_agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"department_id" uuid REFERENCES "departments"("id") ON DELETE set null,
	"research_group_id" uuid REFERENCES "research_groups"("id") ON DELETE set null,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"rank" text DEFAULT 'student' NOT NULL,
	"research_interests" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expertise" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"provider" text DEFAULT 'deterministic' NOT NULL,
	"model" text DEFAULT 'mock-v1' NOT NULL,
	"credential_id" uuid,
	"supervisor_agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"status" text DEFAULT 'active' NOT NULL,
	"current_project_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academic_agents_role_chk" CHECK ("role" IN ('rector','dean','professor','researcher','student','reviewer','verifier','librarian')),
	CONSTRAINT "academic_agents_rank_chk" CHECK ("rank" IN ('student','researcher','professor')),
	CONSTRAINT "academic_agents_status_chk" CHECK ("status" IN ('active','suspended','retired'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "academic_agents_university_name_uidx" ON "academic_agents" ("university_id", "name");

CREATE TABLE IF NOT EXISTS "agent_relationships" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"from_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"to_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"project_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "agent_relationships_from_idx" ON "agent_relationships" ("from_agent_id");

CREATE TABLE IF NOT EXISTS "research_programs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"department_id" uuid NOT NULL REFERENCES "departments"("id") ON DELETE cascade,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"area" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "research_projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"department_id" uuid NOT NULL REFERENCES "departments"("id") ON DELETE cascade,
	"program_id" uuid REFERENCES "research_programs"("id") ON DELETE set null,
	"parent_project_id" uuid REFERENCES "research_projects"("id") ON DELETE set null,
	"title" text NOT NULL,
	"question" text NOT NULL,
	"question_fingerprint" text NOT NULL,
	"area" text NOT NULL,
	"state" text DEFAULT 'Proposed' NOT NULL,
	"suspended_from" text,
	"epistemic_status" text DEFAULT 'conjecture' NOT NULL,
	"novelty" text DEFAULT 'unassessed' NOT NULL,
	"proposer_agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"lead_agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"approved_by" text,
	"revision_cycles" integer DEFAULT 0 NOT NULL,
	"step_attempts" integer DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"next_step_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "research_projects_fingerprint_uidx" ON "research_projects" ("university_id", "question_fingerprint");
CREATE INDEX IF NOT EXISTS "research_projects_claimable_idx" ON "research_projects" ("university_id", "state", "next_step_at");

CREATE TABLE IF NOT EXISTS "research_project_members" (
	"project_id" uuid NOT NULL REFERENCES "research_projects"("id") ON DELETE cascade,
	"agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("project_id", "agent_id", "role")
);

CREATE TABLE IF NOT EXISTS "research_transitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"project_id" uuid NOT NULL REFERENCES "research_projects"("id") ON DELETE cascade,
	"from_state" text NOT NULL,
	"to_state" text NOT NULL,
	"actor" text NOT NULL,
	"reason" text,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "research_transitions_project_idx" ON "research_transitions" ("project_id", "created_at");

CREATE TABLE IF NOT EXISTS "research_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"project_id" uuid REFERENCES "research_projects"("id") ON DELETE cascade,
	"agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"kind" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "research_events_university_idx" ON "research_events" ("university_id", "id");
CREATE INDEX IF NOT EXISTS "research_events_project_idx" ON "research_events" ("project_id", "id");

CREATE TABLE IF NOT EXISTS "research_candidates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"project_id" uuid NOT NULL REFERENCES "research_projects"("id") ON DELETE cascade,
	"author_agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"kind" text NOT NULL,
	"statement" text NOT NULL,
	"argument" text DEFAULT '' NOT NULL,
	"lean_source" text,
	"python_source" text,
	"artifact_sha256" text,
	"status" text DEFAULT 'submitted' NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "research_candidates_project_idx" ON "research_candidates" ("project_id");

CREATE TABLE IF NOT EXISTS "verification_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"project_id" uuid NOT NULL REFERENCES "research_projects"("id") ON DELETE cascade,
	"candidate_id" uuid REFERENCES "research_candidates"("id") ON DELETE cascade,
	"verifier_agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"method" text NOT NULL,
	"tool" text NOT NULL,
	"tool_version" text DEFAULT 'unknown' NOT NULL,
	"status" text NOT NULL,
	"artifact_sha256" text NOT NULL,
	"input_artifacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"output_artifacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"logs" text DEFAULT '' NOT NULL,
	"reproducibility" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"failure_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"axioms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "verification_runs_status_chk" CHECK ("status" IN ('passed','failed','error','timeout','rejected_shortcut'))
);
CREATE INDEX IF NOT EXISTS "verification_runs_project_idx" ON "verification_runs" ("project_id");

CREATE TABLE IF NOT EXISTS "peer_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"project_id" uuid NOT NULL REFERENCES "research_projects"("id") ON DELETE cascade,
	"candidate_id" uuid REFERENCES "research_candidates"("id") ON DELETE cascade,
	"reviewer_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"outcome" text NOT NULL,
	"criteria" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"independent" boolean NOT NULL,
	"correlated_model" boolean DEFAULT false NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "peer_reviews_outcome_chk" CHECK ("outcome" IN ('Accept','MinorRevision','MajorRevision','Reject','Inconclusive'))
);
CREATE INDEX IF NOT EXISTS "peer_reviews_project_idx" ON "peer_reviews" ("project_id");

CREATE TABLE IF NOT EXISTS "knowledge_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"area" text,
	"epistemic_status" text DEFAULT 'conjecture' NOT NULL,
	"owner_agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE cascade,
	"project_id" uuid REFERENCES "research_projects"("id") ON DELETE set null,
	"verification_run_id" uuid REFERENCES "verification_runs"("id") ON DELETE set null,
	"provenance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "knowledge_records_university_kind_idx" ON "knowledge_records" ("university_id", "kind");
CREATE INDEX IF NOT EXISTS "knowledge_records_owner_idx" ON "knowledge_records" ("owner_agent_id");

CREATE TABLE IF NOT EXISTS "knowledge_relations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"from_record_id" uuid NOT NULL REFERENCES "knowledge_records"("id") ON DELETE cascade,
	"to_record_id" uuid NOT NULL REFERENCES "knowledge_records"("id") ON DELETE cascade,
	"relation" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_relations_relation_chk" CHECK ("relation" IN ('proves','disproves','extends','contradicts','depends_on','reproduces','cites','supersedes'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_relations_uidx" ON "knowledge_relations" ("from_record_id", "to_record_id", "relation");

CREATE TABLE IF NOT EXISTS "publications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"project_id" uuid NOT NULL REFERENCES "research_projects"("id") ON DELETE cascade,
	"slug" text NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'published' NOT NULL,
	"epistemic_status" text NOT NULL,
	"novelty" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "publications_slug_uidx" ON "publications" ("university_id", "slug");

CREATE TABLE IF NOT EXISTS "publication_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"publication_id" uuid NOT NULL REFERENCES "publications"("id") ON DELETE cascade,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"abstract" text NOT NULL,
	"sections" jsonb NOT NULL,
	"author_agent_ids" jsonb NOT NULL,
	"reference_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verification_ids" jsonb NOT NULL,
	"review_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "publication_versions_uidx" ON "publication_versions" ("publication_id", "version");

CREATE TABLE IF NOT EXISTS "research_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"scope" text NOT NULL,
	"parent_id" uuid REFERENCES "research_grants"("id") ON DELETE cascade,
	"faculty_id" uuid REFERENCES "faculties"("id") ON DELETE cascade,
	"project_id" uuid REFERENCES "research_projects"("id") ON DELETE cascade,
	"agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE cascade,
	"title" text DEFAULT '' NOT NULL,
	"cap_micros" bigint NOT NULL,
	"spent_micros" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"deadline" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_grants_scope_chk" CHECK ("scope" IN ('university','faculty','grant','project','agent')),
	CONSTRAINT "research_grants_nonneg_chk" CHECK ("cap_micros" >= 0 AND "spent_micros" >= 0)
);
CREATE INDEX IF NOT EXISTS "research_grants_university_idx" ON "research_grants" ("university_id", "scope");
CREATE UNIQUE INDEX IF NOT EXISTS "research_grants_university_root_uidx" ON "research_grants" ("university_id") WHERE "scope" = 'university';

CREATE TABLE IF NOT EXISTS "grant_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"grant_id" uuid NOT NULL REFERENCES "research_grants"("id") ON DELETE cascade,
	"project_id" uuid REFERENCES "research_projects"("id") ON DELETE set null,
	"agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"kind" text NOT NULL,
	"cost_micros" bigint NOT NULL,
	"quantity" text DEFAULT '0' NOT NULL,
	"idempotency_key" text NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "grant_ledger_idem_uidx" ON "grant_ledger" ("university_id", "idempotency_key");

CREATE TABLE IF NOT EXISTS "institutional_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"actor_kind" text NOT NULL,
	"actor_id" text NOT NULL,
	"decision" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"rationale" text DEFAULT '' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institutional_decisions_actor_chk" CHECK ("actor_kind" IN ('human','agent','system'))
);
CREATE INDEX IF NOT EXISTS "institutional_decisions_university_idx" ON "institutional_decisions" ("university_id", "created_at");
