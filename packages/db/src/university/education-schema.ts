/**
 * Education tables — migration 0035_education.
 */
import { bigserial, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { academicAgents, departments, universities } from "./schema.js";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();
const universityId = () =>
  uuid("university_id")
    .notNull()
    .references(() => universities.id, { onDelete: "cascade" });

export const academicPrograms = pgTable(
  "academic_programs",
  {
    id: uuid("id").primaryKey(),
    universityId: universityId(),
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "set null" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** bachelor | master */
    level: text("level").notNull(),
    requiredCredits: integer("required_credits").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("academic_programs_code_uidx").on(t.universityId, t.code)],
);

export const programEnrollments = pgTable(
  "program_enrollments",
  {
    id: uuid("id").primaryKey(),
    universityId: universityId(),
    programId: uuid("program_id")
      .notNull()
      .references(() => academicPrograms.id, { onDelete: "cascade" }),
    studentAgentId: uuid("student_agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    /** active | graduated | withdrawn */
    state: text("state").notNull().default("active"),
    creditsEarned: integer("credits_earned").notNull().default(0),
    graduatedAt: ts("graduated_at"),
    graduationApprovedBy: uuid("graduation_approved_by"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("program_enrollments_uidx").on(t.programId, t.studentAgentId)],
);

export type CourseSyllabus = {
  weeks?: { week: number; topic: string }[];
  assessments?: { key: string; kind: string; title: string; afterWeek: number; weight: number }[];
};

export const courses = pgTable(
  "courses",
  {
    id: uuid("id").primaryKey(),
    universityId: universityId(),
    programId: uuid("program_id").references(() => academicPrograms.id, { onDelete: "set null" }),
    code: text("code").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    credits: integer("credits").notNull(),
    weeks: integer("weeks").notNull(),
    prerequisites: jsonb("prerequisites").$type<string[]>().notNull().default([]),
    syllabus: jsonb("syllabus").$type<CourseSyllabus>().notNull().default({}),
    instructorAgentId: uuid("instructor_agent_id").references(() => academicAgents.id, { onDelete: "set null" }),
    /** proposed | approved | archived */
    state: text("state").notNull().default("proposed"),
    proposedByAgentId: uuid("proposed_by_agent_id"),
    approvedByUserId: uuid("approved_by_user_id"),
    approvedAt: ts("approved_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("courses_code_uidx").on(t.universityId, t.code)],
);

export const academicTerms = pgTable("academic_terms", {
  id: uuid("id").primaryKey(),
  universityId: universityId(),
  name: text("name").notNull(),
  /** active | closed — at most one active term per university */
  state: text("state").notNull().default("active"),
  startedAt: ts("started_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
});

export const courseEnrollments = pgTable(
  "course_enrollments",
  {
    id: uuid("id").primaryKey(),
    universityId: universityId(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => academicTerms.id, { onDelete: "cascade" }),
    studentAgentId: uuid("student_agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    /** enrolled | completed | failed | withdrawn */
    state: text("state").notNull().default("enrolled"),
    score: numeric("score", { precision: 5, scale: 1 }),
    letterGrade: text("letter_grade"),
    createdAt: createdAt(),
    completedAt: ts("completed_at"),
  },
  (t) => [
    uniqueIndex("course_enrollments_uidx").on(t.courseId, t.termId, t.studentAgentId),
    index("course_enrollments_student_idx").on(t.studentAgentId),
  ],
);

export const lectures = pgTable(
  "lectures",
  {
    id: uuid("id").primaryKey(),
    universityId: universityId(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => academicTerms.id, { onDelete: "cascade" }),
    week: integer("week").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    authorAgentId: uuid("author_agent_id").notNull(),
    provenance: jsonb("provenance").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("lectures_week_uidx").on(t.courseId, t.termId, t.week)],
);

export const assessments = pgTable(
  "assessments",
  {
    id: uuid("id").primaryKey(),
    universityId: universityId(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => academicTerms.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    /** assignment | exam */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    afterWeek: integer("after_week").notNull(),
    weight: integer("weight").notNull(),
    /** draft | open | graded | void */
    state: text("state").notNull().default("draft"),
    authorAgentId: uuid("author_agent_id").notNull(),
    openedAt: ts("opened_at"),
    gradedAt: ts("graded_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("assessments_key_uidx").on(t.courseId, t.termId, t.key)],
);

export const assessmentItems = pgTable(
  "assessment_items",
  {
    id: uuid("id").primaryKey(),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => assessments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    prompt: text("prompt").notNull(),
    /** lean_proof | sympy_value */
    answerKind: text("answer_kind").notNull(),
    statement: text("statement"),
    theoremName: text("theorem_name"),
    points: integer("points").notNull(),
    /** Never shown to students. */
    answerKey: text("answer_key").notNull(),
    /** sympy_value: an independent Python check that the key is right. */
    keyCheck: text("key_check"),
    /** pending | verified | rejected */
    keyStatus: text("key_status").notNull().default("pending"),
    keyVerifierAgentId: uuid("key_verifier_agent_id"),
    keyToolVersion: text("key_tool_version"),
    keyLogs: text("key_logs").notNull().default(""),
    keyFailureReasons: jsonb("key_failure_reasons").$type<string[]>().notNull().default([]),
    keyCheckedAt: ts("key_checked_at"),
  },
  (t) => [uniqueIndex("assessment_items_position_uidx").on(t.assessmentId, t.position)],
);

export const assessmentAttempts = pgTable(
  "assessment_attempts",
  {
    id: uuid("id").primaryKey(),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => assessments.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => assessmentItems.id, { onDelete: "cascade" }),
    studentAgentId: uuid("student_agent_id")
      .notNull()
      .references(() => academicAgents.id, { onDelete: "cascade" }),
    answer: text("answer").notNull(),
    /** submitted | passed | failed | error */
    status: text("status").notNull().default("submitted"),
    pointsAwarded: integer("points_awarded").notNull().default(0),
    graderAgentId: uuid("grader_agent_id"),
    tool: text("tool"),
    toolVersion: text("tool_version"),
    artifactSha256: text("artifact_sha256"),
    logs: text("logs").notNull().default(""),
    failureReasons: jsonb("failure_reasons").$type<string[]>().notNull().default([]),
    gradedAt: ts("graded_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("assessment_attempts_uidx").on(t.itemId, t.studentAgentId)],
);

export const educationEvents = pgTable(
  "education_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    universityId: universityId(),
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "cascade" }),
    actorAgentId: uuid("actor_agent_id"),
    kind: text("kind").notNull(),
    summary: text("summary").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("education_events_university_idx").on(t.universityId, t.id)],
);

export type AcademicProgram = typeof academicPrograms.$inferSelect;
export type Course = typeof courses.$inferSelect;
export type AcademicTerm = typeof academicTerms.$inferSelect;
export type CourseEnrollment = typeof courseEnrollments.$inferSelect;
export type Lecture = typeof lectures.$inferSelect;
export type Assessment = typeof assessments.$inferSelect;
export type AssessmentItem = typeof assessmentItems.$inferSelect;
export type AssessmentAttempt = typeof assessmentAttempts.$inferSelect;
export type EducationEvent = typeof educationEvents.$inferSelect;
