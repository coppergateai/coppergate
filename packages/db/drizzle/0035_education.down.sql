DROP TABLE IF EXISTS "education_events";
DROP TABLE IF EXISTS "assessment_attempts";
DROP TABLE IF EXISTS "assessment_items";
DROP TABLE IF EXISTS "assessments";
DROP TABLE IF EXISTS "lectures";
DROP TABLE IF EXISTS "course_enrollments";
DROP TABLE IF EXISTS "academic_terms";
DROP TABLE IF EXISTS "courses";
DROP TABLE IF EXISTS "program_enrollments";
DROP TABLE IF EXISTS "academic_programs";

-- Undergraduate agents are kept, as research-track students, so the old constraint holds.
UPDATE "academic_agents" SET "rank" = 'student' WHERE "rank" = 'undergraduate';
ALTER TABLE "academic_agents" DROP CONSTRAINT IF EXISTS "academic_agents_rank_chk";
ALTER TABLE "academic_agents" ADD CONSTRAINT "academic_agents_rank_chk" CHECK ("rank" IN ('student','researcher','professor'));
