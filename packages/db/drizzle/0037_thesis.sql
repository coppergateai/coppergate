-- Master's thesis: advisor, proposal, committee, defence (docs/university/THESIS.md).
-- Additive: three new tables and a 'master' programme per department is created by the engine.

CREATE TABLE IF NOT EXISTS "theses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"program_id" uuid NOT NULL REFERENCES "academic_programs"("id") ON DELETE cascade,
	"student_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"advisor_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"project_id" uuid REFERENCES "research_projects"("id") ON DELETE set null,
	"candidate_id" uuid,
	"verification_run_id" uuid,
	"reproduction_run_id" uuid,
	"state" text DEFAULT 'advisor_selected' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"proposal" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"proposal_attempts" integer DEFAULT 0 NOT NULL,
	"defense_attempts" integer DEFAULT 0 NOT NULL,
	"tried_candidate_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outcome_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"submitted_at" timestamp with time zone,
	"defended_at" timestamp with time zone,
	"conferred_by" text,
	"conferred_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "theses_state_chk" CHECK ("state" IN ('advisor_selected','proposal_submitted','in_research','submitted','revisions_required','passed','failed','withdrawn'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "theses_one_open_uidx" ON "theses" ("student_agent_id") WHERE "state" NOT IN ('failed','withdrawn');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "theses_university_idx" ON "theses" ("university_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "thesis_committee_members" (
	"thesis_id" uuid NOT NULL REFERENCES "theses"("id") ON DELETE cascade,
	"agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thesis_committee_members_pk" PRIMARY KEY ("thesis_id", "agent_id"),
	CONSTRAINT "thesis_committee_members_role_chk" CHECK ("role" IN ('chair','examiner'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "thesis_votes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"thesis_id" uuid NOT NULL REFERENCES "theses"("id") ON DELETE cascade,
	"agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"stage" text NOT NULL,
	"attempt" integer NOT NULL,
	"decision" text NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thesis_votes_stage_chk" CHECK ("stage" IN ('proposal','defense')),
	CONSTRAINT "thesis_votes_decision_chk" CHECK ("decision" IN ('approve','revise'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "thesis_votes_uidx" ON "thesis_votes" ("thesis_id", "agent_id", "stage", "attempt");
