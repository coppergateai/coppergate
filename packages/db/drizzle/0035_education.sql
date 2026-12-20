-- Autonomous AI University — education layer (docs/university/EDUCATION.md).
-- Additive: new tables, plus one widened check constraint so that
-- academic_agents.rank may also be 'undergraduate'.

ALTER TABLE "academic_agents" DROP CONSTRAINT IF EXISTS "academic_agents_rank_chk";
ALTER TABLE "academic_agents" ADD CONSTRAINT "academic_agents_rank_chk" CHECK ("rank" IN ('undergraduate','student','researcher','professor'));

CREATE TABLE IF NOT EXISTS "academic_programs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"department_id" uuid REFERENCES "departments"("id") ON DELETE set null,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"level" text NOT NULL,
	"required_credits" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academic_programs_level_chk" CHECK ("level" IN ('bachelor','master'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "academic_programs_code_uidx" ON "academic_programs" ("university_id", "code");

CREATE TABLE IF NOT EXISTS "program_enrollments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"program_id" uuid NOT NULL REFERENCES "academic_programs"("id") ON DELETE cascade,
	"student_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"state" text DEFAULT 'active' NOT NULL,
	"credits_earned" integer DEFAULT 0 NOT NULL,
	"graduated_at" timestamp with time zone,
	"graduation_approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "program_enrollments_state_chk" CHECK ("state" IN ('active','graduated','withdrawn'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "program_enrollments_uidx" ON "program_enrollments" ("program_id", "student_agent_id");

CREATE TABLE IF NOT EXISTS "courses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"program_id" uuid REFERENCES "academic_programs"("id") ON DELETE set null,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"credits" integer NOT NULL,
	"weeks" integer NOT NULL,
	"prerequisites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"syllabus" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"instructor_agent_id" uuid REFERENCES "academic_agents"("id") ON DELETE set null,
	"state" text DEFAULT 'proposed' NOT NULL,
	"proposed_by_agent_id" uuid,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courses_state_chk" CHECK ("state" IN ('proposed','approved','archived')),
	CONSTRAINT "courses_credits_chk" CHECK ("credits" > 0 AND "weeks" > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "courses_code_uidx" ON "courses" ("university_id", "code");

CREATE TABLE IF NOT EXISTS "academic_terms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "academic_terms_state_chk" CHECK ("state" IN ('active','closed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "academic_terms_one_active_uidx" ON "academic_terms" ("university_id") WHERE "state" = 'active';

CREATE TABLE IF NOT EXISTS "course_enrollments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE cascade,
	"term_id" uuid NOT NULL REFERENCES "academic_terms"("id") ON DELETE cascade,
	"student_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"state" text DEFAULT 'enrolled' NOT NULL,
	"score" numeric(5,1),
	"letter_grade" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "course_enrollments_state_chk" CHECK ("state" IN ('enrolled','completed','failed','withdrawn'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "course_enrollments_uidx" ON "course_enrollments" ("course_id", "term_id", "student_agent_id");
CREATE INDEX IF NOT EXISTS "course_enrollments_student_idx" ON "course_enrollments" ("student_agent_id");

CREATE TABLE IF NOT EXISTS "lectures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE cascade,
	"term_id" uuid NOT NULL REFERENCES "academic_terms"("id") ON DELETE cascade,
	"week" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"author_agent_id" uuid NOT NULL,
	"provenance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lectures_week_uidx" ON "lectures" ("course_id", "term_id", "week");

CREATE TABLE IF NOT EXISTS "assessments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE cascade,
	"term_id" uuid NOT NULL REFERENCES "academic_terms"("id") ON DELETE cascade,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"after_week" integer NOT NULL,
	"weight" integer NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"author_agent_id" uuid NOT NULL,
	"opened_at" timestamp with time zone,
	"graded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_kind_chk" CHECK ("kind" IN ('assignment','exam')),
	CONSTRAINT "assessments_state_chk" CHECK ("state" IN ('draft','open','graded','void'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "assessments_key_uidx" ON "assessments" ("course_id", "term_id", "key");

CREATE TABLE IF NOT EXISTS "assessment_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"assessment_id" uuid NOT NULL REFERENCES "assessments"("id") ON DELETE cascade,
	"position" integer NOT NULL,
	"prompt" text NOT NULL,
	"answer_kind" text NOT NULL,
	"statement" text,
	"theorem_name" text,
	"points" integer NOT NULL,
	"answer_key" text NOT NULL,
	"key_check" text,
	"key_status" text DEFAULT 'pending' NOT NULL,
	"key_verifier_agent_id" uuid,
	"key_tool_version" text,
	"key_logs" text DEFAULT '' NOT NULL,
	"key_failure_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"key_checked_at" timestamp with time zone,
	CONSTRAINT "assessment_items_kind_chk" CHECK ("answer_kind" IN ('lean_proof','sympy_value')),
	CONSTRAINT "assessment_items_key_status_chk" CHECK ("key_status" IN ('pending','verified','rejected'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "assessment_items_position_uidx" ON "assessment_items" ("assessment_id", "position");

CREATE TABLE IF NOT EXISTS "assessment_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"assessment_id" uuid NOT NULL REFERENCES "assessments"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "assessment_items"("id") ON DELETE cascade,
	"student_agent_id" uuid NOT NULL REFERENCES "academic_agents"("id") ON DELETE cascade,
	"answer" text NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"points_awarded" integer DEFAULT 0 NOT NULL,
	"grader_agent_id" uuid,
	"tool" text,
	"tool_version" text,
	"artifact_sha256" text,
	"logs" text DEFAULT '' NOT NULL,
	"failure_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"graded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_attempts_status_chk" CHECK ("status" IN ('submitted','passed','failed','error'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "assessment_attempts_uidx" ON "assessment_attempts" ("item_id", "student_agent_id");

CREATE TABLE IF NOT EXISTS "education_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"university_id" uuid NOT NULL REFERENCES "universities"("id") ON DELETE cascade,
	"course_id" uuid REFERENCES "courses"("id") ON DELETE cascade,
	"actor_agent_id" uuid,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "education_events_university_idx" ON "education_events" ("university_id", "id");
