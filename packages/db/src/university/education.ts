/**
 * Education data layer: programs, courses, terms, enrollments, lectures,
 * assessments, attempts and transcripts. Guards come from
 * @coppergate/university; this module enforces them at the database edge.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  assertAssessmentTransition,
  assertCanGrade,
  assertCanVerifyKey,
  checkEnrollment,
  courseScore,
  gpa,
  AGENT_IDENTITY_DISCLOSURE,
  letterGrade,
  PASSING_SCORE,
  type AnswerKind,
  type AssessmentKind,
  type AssessmentState,
  type AttemptStatus,
  type CourseState,
  type ItemKeyStatus,
  type ProgramLevel,
} from "@coppergate/university";
import type { Database } from "../client.js";
import { recordInstitutionalDecision, UniversityError } from "./institution.js";
import { academicAgents, departments } from "./schema.js";
import {
  academicPrograms,
  academicTerms,
  assessmentAttempts,
  assessmentItems,
  assessments,
  courseEnrollments,
  courses,
  educationEvents,
  lectures,
  programEnrollments,
  type AcademicProgram,
  type AcademicTerm,
  type Assessment,
  type AssessmentItem,
  type Course,
  type CourseSyllabus,
} from "./education-schema.js";

const uid = () => crypto.randomUUID();

export async function recordEducationEvent(
  db: Database,
  input: {
    universityId: string;
    courseId?: string | null;
    actorAgentId?: string | null;
    kind: string;
    summary: string;
    payload?: Record<string, unknown>;
  },
): Promise<void> {
  await db.insert(educationEvents).values({
    universityId: input.universityId,
    courseId: input.courseId ?? null,
    actorAgentId: input.actorAgentId ?? null,
    kind: input.kind,
    summary: input.summary,
    payload: input.payload ?? {},
  });
}

export async function listEducationEvents(db: Database, input: { universityId: string; limit?: number }) {
  return db
    .select()
    .from(educationEvents)
    .where(eq(educationEvents.universityId, input.universityId))
    .orderBy(desc(educationEvents.id))
    .limit(input.limit ?? 100);
}

// ---------------------------------------------------------------------------
// Programs

export async function ensureProgram(
  db: Database,
  input: {
    universityId: string;
    departmentId?: string | null;
    code: string;
    name: string;
    level: ProgramLevel;
    requiredCredits: number;
  },
): Promise<AcademicProgram> {
  const [existing] = await db
    .select()
    .from(academicPrograms)
    .where(and(eq(academicPrograms.universityId, input.universityId), eq(academicPrograms.code, input.code)));
  if (existing) return existing;
  const [row] = await db
    .insert(academicPrograms)
    .values({
      id: uid(),
      universityId: input.universityId,
      departmentId: input.departmentId ?? null,
      code: input.code,
      name: input.name,
      level: input.level,
      requiredCredits: input.requiredCredits,
    })
    .onConflictDoNothing()
    .returning();
  if (row) return row;
  const [again] = await db
    .select()
    .from(academicPrograms)
    .where(and(eq(academicPrograms.universityId, input.universityId), eq(academicPrograms.code, input.code)));
  return again!;
}

export async function admitToProgram(
  db: Database,
  input: { universityId: string; programId: string; studentAgentId: string },
): Promise<boolean> {
  const rows = await db
    .insert(programEnrollments)
    .values({ id: uid(), universityId: input.universityId, programId: input.programId, studentAgentId: input.studentAgentId })
    .onConflictDoNothing()
    .returning({ id: programEnrollments.id });
  return rows.length > 0;
}

export async function listPrograms(db: Database, universityId: string) {
  return db.select().from(academicPrograms).where(eq(academicPrograms.universityId, universityId)).orderBy(asc(academicPrograms.code));
}

// ---------------------------------------------------------------------------
// Courses

export async function proposeCourse(
  db: Database,
  input: {
    universityId: string;
    programId?: string | null;
    code: string;
    title: string;
    description: string;
    credits: number;
    weeks: number;
    prerequisites: string[];
    syllabus: CourseSyllabus;
    instructorAgentId: string;
    proposedByAgentId: string;
  },
): Promise<Course | null> {
  const [row] = await db
    .insert(courses)
    .values({
      id: uid(),
      universityId: input.universityId,
      programId: input.programId ?? null,
      code: input.code,
      title: input.title,
      description: input.description,
      credits: input.credits,
      weeks: input.weeks,
      prerequisites: input.prerequisites,
      syllabus: input.syllabus,
      instructorAgentId: input.instructorAgentId,
      proposedByAgentId: input.proposedByAgentId,
      state: "proposed",
    })
    .onConflictDoNothing()
    .returning();
  if (row) {
    await recordEducationEvent(db, {
      universityId: input.universityId,
      courseId: row.id,
      actorAgentId: input.proposedByAgentId,
      kind: "course_proposed",
      summary: `${row.code} ${row.title} proposed; awaiting approval by a human administrator`,
    });
  }
  return row ?? null;
}

/** Curriculum approval is a human decision. */
export async function approveCourse(
  db: Database,
  input: { universityId: string; courseId: string; humanUserId: string },
): Promise<Course> {
  const [row] = await db
    .update(courses)
    .set({ state: "approved", approvedByUserId: input.humanUserId, approvedAt: new Date() })
    .where(and(eq(courses.id, input.courseId), eq(courses.universityId, input.universityId), eq(courses.state, "proposed")))
    .returning();
  if (!row) throw new UniversityError("course_not_proposed", "only a proposed course can be approved");
  await recordInstitutionalDecision(db, {
    universityId: input.universityId,
    actorKind: "human",
    actorId: input.humanUserId,
    decision: "approve_course",
    targetType: "course",
    targetId: row.id,
    rationale: `${row.code} ${row.title}`,
  });
  await recordEducationEvent(db, {
    universityId: input.universityId,
    courseId: row.id,
    kind: "course_approved",
    summary: `${row.code} approved by a human administrator`,
  });
  return row;
}

export async function listCourses(db: Database, universityId: string, state?: CourseState) {
  const where = state
    ? and(eq(courses.universityId, universityId), eq(courses.state, state))
    : eq(courses.universityId, universityId);
  return db.select().from(courses).where(where).orderBy(asc(courses.code));
}

export async function getCourse(db: Database, input: { universityId: string; courseId: string }) {
  const [row] = await db
    .select()
    .from(courses)
    .where(and(eq(courses.id, input.courseId), eq(courses.universityId, input.universityId)));
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Terms

export async function getActiveTerm(db: Database, universityId: string): Promise<AcademicTerm | null> {
  const [row] = await db
    .select()
    .from(academicTerms)
    .where(and(eq(academicTerms.universityId, universityId), eq(academicTerms.state, "active")));
  return row ?? null;
}

export async function openTerm(db: Database, input: { universityId: string; name: string }): Promise<AcademicTerm> {
  const [row] = await db
    .insert(academicTerms)
    .values({ id: uid(), universityId: input.universityId, name: input.name })
    .onConflictDoNothing()
    .returning();
  if (row) {
    await recordEducationEvent(db, { universityId: input.universityId, kind: "term_opened", summary: `${row.name} opened` });
    return row;
  }
  return (await getActiveTerm(db, input.universityId))!;
}

export async function closeTerm(db: Database, input: { universityId: string; termId: string }): Promise<void> {
  const rows = await db
    .update(academicTerms)
    .set({ state: "closed", closedAt: new Date() })
    .where(and(eq(academicTerms.id, input.termId), eq(academicTerms.state, "active")))
    .returning();
  if (rows[0]) {
    await recordEducationEvent(db, { universityId: input.universityId, kind: "term_closed", summary: `${rows[0].name} closed` });
  }
}

export async function listTerms(db: Database, universityId: string) {
  return db.select().from(academicTerms).where(eq(academicTerms.universityId, universityId)).orderBy(desc(academicTerms.startedAt));
}

// ---------------------------------------------------------------------------
// Enrollment

export async function completedCourseCodes(db: Database, studentAgentId: string): Promise<string[]> {
  const rows = await db
    .select({ code: courses.code })
    .from(courseEnrollments)
    .innerJoin(courses, eq(courses.id, courseEnrollments.courseId))
    .where(and(eq(courseEnrollments.studentAgentId, studentAgentId), eq(courseEnrollments.state, "completed")));
  return rows.map((r) => r.code);
}

export async function enrollStudent(
  db: Database,
  input: { universityId: string; courseId: string; termId: string; studentAgentId: string },
): Promise<{ ok: true; enrollmentId: string } | { ok: false; reason: string }> {
  const course = await getCourse(db, { universityId: input.universityId, courseId: input.courseId });
  if (!course) return { ok: false, reason: "no such course" };
  const prior = await db
    .select({ state: courseEnrollments.state, termId: courseEnrollments.termId })
    .from(courseEnrollments)
    .where(and(eq(courseEnrollments.courseId, input.courseId), eq(courseEnrollments.studentAgentId, input.studentAgentId)));
  const [{ taken }] = (await db
    .select({ taken: sql<number>`coalesce(sum(${courses.credits}), 0)::int` })
    .from(courseEnrollments)
    .innerJoin(courses, eq(courses.id, courseEnrollments.courseId))
    .where(and(eq(courseEnrollments.studentAgentId, input.studentAgentId), eq(courseEnrollments.termId, input.termId)))) as [
    { taken: number },
  ];
  const check = checkEnrollment({
    courseState: course.state as CourseState,
    prerequisites: course.prerequisites,
    completedCourseCodes: await completedCourseCodes(db, input.studentAgentId),
    alreadyEnrolledOrPassed: prior.some((p) => p.state === "completed" || p.termId === input.termId),
    termCreditsTaken: taken,
    courseCredits: course.credits,
  });
  if (!check.ok) return check;
  const id = uid();
  const rows = await db
    .insert(courseEnrollments)
    .values({ id, universityId: input.universityId, courseId: input.courseId, termId: input.termId, studentAgentId: input.studentAgentId })
    .onConflictDoNothing()
    .returning({ id: courseEnrollments.id });
  if (!rows[0]) return { ok: false, reason: "already enrolled" };
  return { ok: true, enrollmentId: id };
}

export async function listEnrollments(db: Database, input: { courseId: string; termId: string }) {
  return db
    .select({
      id: courseEnrollments.id,
      studentAgentId: courseEnrollments.studentAgentId,
      studentName: academicAgents.name,
      state: courseEnrollments.state,
      score: courseEnrollments.score,
      letterGrade: courseEnrollments.letterGrade,
    })
    .from(courseEnrollments)
    .innerJoin(academicAgents, eq(academicAgents.id, courseEnrollments.studentAgentId))
    .where(and(eq(courseEnrollments.courseId, input.courseId), eq(courseEnrollments.termId, input.termId)))
    .orderBy(asc(academicAgents.name));
}

// ---------------------------------------------------------------------------
// Lectures

export async function addLecture(
  db: Database,
  input: {
    universityId: string;
    courseId: string;
    termId: string;
    week: number;
    title: string;
    body: string;
    authorAgentId: string;
    provenance?: Record<string, unknown>;
  },
): Promise<boolean> {
  const rows = await db
    .insert(lectures)
    .values({
      id: uid(),
      universityId: input.universityId,
      courseId: input.courseId,
      termId: input.termId,
      week: input.week,
      title: input.title,
      body: input.body,
      authorAgentId: input.authorAgentId,
      provenance: input.provenance ?? {},
    })
    .onConflictDoNothing()
    .returning({ id: lectures.id });
  return rows.length > 0;
}

export async function listLectures(db: Database, input: { courseId: string; termId: string }) {
  return db
    .select()
    .from(lectures)
    .where(and(eq(lectures.courseId, input.courseId), eq(lectures.termId, input.termId)))
    .orderBy(asc(lectures.week));
}

// ---------------------------------------------------------------------------
// Assessments

export type NewAssessmentItem = {
  prompt: string;
  answerKind: AnswerKind;
  statement?: string | null;
  theoremName?: string | null;
  points: number;
  answerKey: string;
  keyCheck?: string | null;
};

export async function createAssessment(
  db: Database,
  input: {
    universityId: string;
    courseId: string;
    termId: string;
    key: string;
    kind: AssessmentKind;
    title: string;
    afterWeek: number;
    weight: number;
    authorAgentId: string;
    items: NewAssessmentItem[];
  },
): Promise<Assessment | null> {
  if (input.items.length === 0) throw new UniversityError("empty_assessment", "an assessment needs at least one item");
  return db.transaction(async (tx) => {
    const [a] = await tx
      .insert(assessments)
      .values({
        id: uid(),
        universityId: input.universityId,
        courseId: input.courseId,
        termId: input.termId,
        key: input.key,
        kind: input.kind,
        title: input.title,
        afterWeek: input.afterWeek,
        weight: input.weight,
        authorAgentId: input.authorAgentId,
      })
      .onConflictDoNothing()
      .returning();
    if (!a) return null;
    await tx.insert(assessmentItems).values(
      input.items.map((it, i) => ({
        id: uid(),
        assessmentId: a.id,
        position: i + 1,
        prompt: it.prompt,
        answerKind: it.answerKind,
        statement: it.statement ?? null,
        theoremName: it.theoremName ?? null,
        points: it.points,
        answerKey: it.answerKey,
        keyCheck: it.keyCheck ?? null,
      })),
    );
    return a;
  });
}

export async function listAssessments(db: Database, input: { courseId: string; termId: string }) {
  return db
    .select()
    .from(assessments)
    .where(and(eq(assessments.courseId, input.courseId), eq(assessments.termId, input.termId)))
    .orderBy(asc(assessments.afterWeek), asc(assessments.key));
}

export async function listItems(db: Database, assessmentId: string): Promise<AssessmentItem[]> {
  return db.select().from(assessmentItems).where(eq(assessmentItems.assessmentId, assessmentId)).orderBy(asc(assessmentItems.position));
}

/** Items as a student may see them: no answer key, no key check. */
export async function listItemsForStudent(db: Database, assessmentId: string) {
  const rows = await listItems(db, assessmentId);
  return rows
    .filter((r) => r.keyStatus === "verified")
    .map(({ answerKey: _k, keyCheck: _c, keyLogs: _l, ...rest }) => rest);
}

export async function recordKeyCheck(
  db: Database,
  input: {
    itemId: string;
    verifier: { agentId: string; role: string };
    keyAuthorAgentId: string;
    passed: boolean;
    toolVersion: string;
    logs: string;
    failureReasons: string[];
  },
): Promise<void> {
  assertCanVerifyKey(input.verifier, input.keyAuthorAgentId);
  await db
    .update(assessmentItems)
    .set({
      keyStatus: input.passed ? "verified" : "rejected",
      keyVerifierAgentId: input.verifier.agentId,
      keyToolVersion: input.toolVersion,
      keyLogs: input.logs.slice(0, 8000),
      keyFailureReasons: input.failureReasons,
      keyCheckedAt: new Date(),
    })
    .where(and(eq(assessmentItems.id, input.itemId), eq(assessmentItems.keyStatus, "pending")));
}

/** After every key is checked: open (≥1 verified item) or void (none). */
export async function settleAssessmentKeys(db: Database, assessmentId: string): Promise<AssessmentState | null> {
  const [a] = await db.select().from(assessments).where(eq(assessments.id, assessmentId));
  if (!a || a.state !== "draft") return null;
  const statuses = (await listItems(db, assessmentId)).map((i) => i.keyStatus as ItemKeyStatus);
  if (statuses.includes("pending")) return null;
  const to: AssessmentState = statuses.includes("verified") ? "open" : "void";
  assertAssessmentTransition("draft", to, { keyStatuses: statuses });
  await db
    .update(assessments)
    .set({ state: to, openedAt: to === "open" ? new Date() : null })
    .where(and(eq(assessments.id, assessmentId), eq(assessments.state, "draft")));
  return to;
}

export async function submitAttempt(
  db: Database,
  input: { assessmentId: string; itemId: string; studentAgentId: string; answer: string },
): Promise<boolean> {
  const [item] = await db.select().from(assessmentItems).where(eq(assessmentItems.id, input.itemId));
  if (!item || item.keyStatus !== "verified") throw new UniversityError("item_not_set", "only verified items can be answered");
  const rows = await db
    .insert(assessmentAttempts)
    .values({ id: uid(), assessmentId: input.assessmentId, itemId: input.itemId, studentAgentId: input.studentAgentId, answer: input.answer })
    .onConflictDoNothing()
    .returning({ id: assessmentAttempts.id });
  return rows.length > 0;
}

export async function recordAttemptGrade(
  db: Database,
  input: {
    attemptId: string;
    grader: { agentId: string; role: string };
    studentAgentId: string;
    keyAuthorAgentId: string;
    status: Exclude<AttemptStatus, "submitted">;
    points: number;
    tool: string;
    toolVersion: string;
    artifactSha256: string;
    logs: string;
    failureReasons: string[];
  },
): Promise<void> {
  assertCanGrade(input.grader, { studentAgentId: input.studentAgentId, keyAuthorAgentId: input.keyAuthorAgentId });
  await db
    .update(assessmentAttempts)
    .set({
      status: input.status,
      pointsAwarded: input.status === "passed" ? input.points : 0,
      graderAgentId: input.grader.agentId,
      tool: input.tool,
      toolVersion: input.toolVersion,
      artifactSha256: input.artifactSha256,
      logs: input.logs.slice(0, 8000),
      failureReasons: input.failureReasons,
      gradedAt: new Date(),
    })
    .where(and(eq(assessmentAttempts.id, input.attemptId), eq(assessmentAttempts.status, "submitted")));
}

export async function listAttempts(db: Database, assessmentId: string) {
  return db.select().from(assessmentAttempts).where(eq(assessmentAttempts.assessmentId, assessmentId));
}

/**
 * Mark an open assessment graded once every enrolled student has a graded
 * attempt for every verified item. Instrument errors stay ungraded (retried),
 * so a broken tool never turns into a failing grade.
 */
export async function finalizeAssessmentIfComplete(
  db: Database,
  input: { assessmentId: string; studentAgentIds: string[] },
): Promise<boolean> {
  const [a] = await db.select().from(assessments).where(eq(assessments.id, input.assessmentId));
  if (!a || a.state !== "open") return false;
  const items = (await listItems(db, a.id)).filter((i) => i.keyStatus === "verified");
  const attempts = await listAttempts(db, a.id);
  const graded = new Set(
    attempts.filter((t) => t.status === "passed" || t.status === "failed").map((t) => `${t.itemId}:${t.studentAgentId}`),
  );
  const complete = items.every((i) => input.studentAgentIds.every((s) => graded.has(`${i.id}:${s}`)));
  if (!complete) return false;
  assertAssessmentTransition("open", "graded", { allAttemptsGraded: true });
  const rows = await db
    .update(assessments)
    .set({ state: "graded", gradedAt: new Date() })
    .where(and(eq(assessments.id, a.id), eq(assessments.state, "open")))
    .returning({ id: assessments.id });
  return rows.length > 0;
}

/**
 * Close an enrollment once every assessment of the course is graded or void:
 * compute the score from graded attempts, the letter grade, and credit the
 * program on a pass.
 */
export async function finalizeEnrollment(
  db: Database,
  input: { enrollmentId: string },
): Promise<{ score: number | null; letter: string; passed: boolean } | null> {
  const [e] = await db.select().from(courseEnrollments).where(eq(courseEnrollments.id, input.enrollmentId));
  if (!e || e.state !== "enrolled") return null;
  const [course] = await db.select().from(courses).where(eq(courses.id, e.courseId));
  const all = await listAssessments(db, { courseId: e.courseId, termId: e.termId });
  const planned = course?.syllabus.assessments?.length ?? 0;
  if (all.length < planned || all.some((a) => a.state !== "graded" && a.state !== "void")) return null;
  const parts = [];
  for (const a of all) {
    const items = (await listItems(db, a.id)).filter((i) => i.keyStatus === "verified");
    const attempts = (await listAttempts(db, a.id)).filter((t) => t.studentAgentId === e.studentAgentId);
    parts.push({
      state: a.state as AssessmentState,
      weight: a.weight,
      maxPoints: items.reduce((s, i) => s + i.points, 0),
      awardedPoints: attempts.reduce((s, t) => s + t.pointsAwarded, 0),
    });
  }
  const score = courseScore(parts);
  const { letter } = letterGrade(score ?? 0);
  const passed = score !== null && score >= PASSING_SCORE;
  const rows = await db
    .update(courseEnrollments)
    .set({ state: passed ? "completed" : "failed", score: score === null ? null : String(score), letterGrade: letter, completedAt: new Date() })
    .where(and(eq(courseEnrollments.id, e.id), eq(courseEnrollments.state, "enrolled")))
    .returning({ id: courseEnrollments.id });
  if (!rows[0]) return null;
  if (passed && course?.programId) {
    await db
      .update(programEnrollments)
      .set({ creditsEarned: sql`${programEnrollments.creditsEarned} + ${course.credits}` })
      .where(and(eq(programEnrollments.programId, course.programId), eq(programEnrollments.studentAgentId, e.studentAgentId)));
  }
  return { score, letter, passed };
}

// ---------------------------------------------------------------------------
// Transcript

export async function getTranscript(db: Database, input: { universityId: string; studentAgentId: string }) {
  const rows = await db
    .select({
      courseCode: courses.code,
      courseTitle: courses.title,
      credits: courses.credits,
      termName: academicTerms.name,
      state: courseEnrollments.state,
      score: courseEnrollments.score,
      letterGrade: courseEnrollments.letterGrade,
      completedAt: courseEnrollments.completedAt,
    })
    .from(courseEnrollments)
    .innerJoin(courses, eq(courses.id, courseEnrollments.courseId))
    .innerJoin(academicTerms, eq(academicTerms.id, courseEnrollments.termId))
    .where(and(eq(courseEnrollments.universityId, input.universityId), eq(courseEnrollments.studentAgentId, input.studentAgentId)))
    .orderBy(asc(academicTerms.startedAt), asc(courses.code));
  const finished = rows.filter((r) => r.state === "completed" || r.state === "failed");
  const programs = await db
    .select({
      code: academicPrograms.code,
      name: academicPrograms.name,
      level: academicPrograms.level,
      requiredCredits: academicPrograms.requiredCredits,
      creditsEarned: programEnrollments.creditsEarned,
      state: programEnrollments.state,
    })
    .from(programEnrollments)
    .innerJoin(academicPrograms, eq(academicPrograms.id, programEnrollments.programId))
    .where(eq(programEnrollments.studentAgentId, input.studentAgentId));
  return {
    courses: rows,
    gpa: gpa(finished.map((r) => ({ credits: r.credits, points: letterGrade(Number(r.score ?? 0)).points }))),
    programs,
  };
}

export async function getStudentsByIds(db: Database, ids: string[]) {
  if (ids.length === 0) return [];
  return db.select().from(academicAgents).where(inArray(academicAgents.id, ids));
}

// ---------------------------------------------------------------------------
// Admissions (human-only)
// ---------------------------------------------------------------------------

/** Codenames for undergraduate agents. They are AI agents, not people. */
export const UNDERGRADUATE_CODENAMES = [
  "Axiom", "Bijection", "Cardinal", "Digit", "Euler", "Fibonacci", "Graph", "Hash", "Integer", "Join",
] as const;

/**
 * Human administrator only: admit a cohort of undergraduate student agents
 * (role student, rank undergraduate). Undergraduates take courses; they do
 * not propose research projects. Returns the names actually admitted.
 */
export async function admitUndergraduateCohort(
  db: Database,
  input: { universityId: string; humanUserId: string; size: number; provider?: string; model?: string },
): Promise<string[]> {
  if (!Number.isInteger(input.size) || input.size < 1 || input.size > 5) {
    throw new UniversityError("cohort_invalid_size", "a cohort has 1 to 5 students");
  }
  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ name: academicAgents.name })
      .from(academicAgents)
      .where(eq(academicAgents.universityId, input.universityId));
    const taken = new Set(existing.map((e) => e.name));
    const names = UNDERGRADUATE_CODENAMES.filter((n) => !taken.has(n)).slice(0, input.size);
    if (names.length === 0) return [];
    const [dept] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(and(eq(departments.universityId, input.universityId), eq(departments.key, "mathematics")));
    for (const name of names) {
      await tx.insert(academicAgents).values({
        id: uid(),
        universityId: input.universityId,
        departmentId: dept?.id ?? null,
        name,
        role: "student",
        rank: "undergraduate",
        researchInterests: ["discrete-mathematics"],
        expertise: { disclosure: AGENT_IDENTITY_DISCLOSURE },
        provider: input.provider ?? "deterministic",
        model: input.model ?? "mock-v1",
      });
    }
    await recordInstitutionalDecision(tx, {
      universityId: input.universityId,
      actorKind: "human",
      actorId: input.humanUserId,
      decision: "admit_undergraduates",
      targetType: "university",
      targetId: input.universityId,
      meta: { names },
    });
    return names;
  });
}
