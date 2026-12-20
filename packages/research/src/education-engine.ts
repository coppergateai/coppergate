/**
 * Education engine — one small, persisted action at a time.
 *
 *   program → course proposal → (human approves) → term → enrollment →
 *   lectures → assessments with keys → independent key check (Lean/SymPy) →
 *   students answer (never seeing keys) → instrument grading → course grade →
 *   term closes.
 *
 * Every action is derived from database state, so a crash or restart simply
 * resumes. Models write and answer; only instruments decide correctness.
 */
import {
  academicAgents,
  addLecture,
  courseEnrollments,
  admitToProgram,
  closeTerm,
  createAssessment,
  enrollStudent,
  ensureProgram,
  finalizeAssessmentIfComplete,
  finalizeEnrollment,
  getActiveTerm,
  getFacultyGrant,
  getUniversity,
  departments,
  listAssessments,
  listAttempts,
  listCourses,
  listEnrollments,
  listItems,
  listItemsForStudent,
  listLectures,
  listTerms,
  openTerm,
  proposeCourse,
  recordAttemptGrade,
  recordEducationEvent,
  recordGrantSpend,
  recordKeyCheck,
  settleAssessmentKeys,
  submitAttempt,
  type AcademicAgentRow,
  type Database,
} from "@coppergate/db";
import type { CodeTestsInput, InstrumentResult, LeanInput, PythonInput, ScientificInstrument } from "@coppergate/instruments";
import {
  canTeach,
  leanAnswerProvesStatement,
  validateCodeAnswer,
  validateSympyAnswer,
  type AnswerKind,
} from "@coppergate/university";
import { and, asc, eq } from "drizzle-orm";
import { BilledCallError, type MindAgent, type MindUsage } from "./mind.js";
import { checkPaidLlm, WaitError } from "./engine.js";
import type { PaidLlmGuard } from "./paid-llm.js";
import type { CourseView, SyllabusAssessment, TeachingMindResolver } from "./teaching-mind.js";

export type EducationDeps = {
  db: Database;
  teachingMindFor: TeachingMindResolver;
  lean: ScientificInstrument<LeanInput>;
  python: ScientificInstrument<PythonInput>;
  /** Grades `code_tests` items; without it such items wait. */
  code?: ScientificInstrument<CodeTestsInput>;
  paidLlm?: PaidLlmGuard;
  now?: () => Date;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
};

export type EducationReport = { actions: string[]; waiting?: string };

export const BSC_PROGRAM = { code: "BSC-MATH", name: "BSc Mathematics", level: "bachelor" as const, requiredCredits: 240 };

/** The bachelor's programme a department's courses belong to. */
export const DEPARTMENT_PROGRAMS: Record<string, { code: string; name: string; level: "bachelor"; requiredCredits: number }> = {
  mathematics: BSC_PROGRAM,
  "computer-science-ai": {
    code: "CSAI-CS",
    name: "BSc Computer Science and Engineering",
    level: "bachelor",
    requiredCredits: 240,
  },
};

function toMindAgent(a: AcademicAgentRow): MindAgent {
  return { id: a.id, name: a.name, role: a.role, rank: a.rank, provider: a.provider, model: a.model, interests: a.researchInterests };
}

/** Python program that asserts facts about an answer key. */
export function keyCheckProgram(key: string, check: string): string {
  return [
    "import json",
    "from sympy import *",
    "n = Symbol('n')",
    `KEY = sympify(${JSON.stringify(key)})`,
    check,
    'print(json.dumps({"verdict": "pass"}))',
  ].join("\n");
}

/** Python program that checks a student's closed form against the key. */
export function gradeSympyProgram(answer: string, key: string): string {
  return [
    "import json",
    "from sympy import *",
    `A = sympify(${JSON.stringify(answer)})`,
    `K = sympify(${JSON.stringify(key)})`,
    "assert simplify(A - K) == 0",
    'print(json.dumps({"verdict": "pass"}))',
  ].join("\n");
}

type Verdict = { outcome: "passed" | "failed" | "error"; result: InstrumentResult | null; reasons: string[] };

/** Check an answer of `kind` with the right instrument. `error` means the tool, not the answer, failed. */
export async function checkAnswer(
  deps: Pick<EducationDeps, "lean" | "python" | "code">,
  input: {
    kind: AnswerKind;
    answer: string;
    statement?: string | null;
    theoremName?: string | null;
    sympyProgram?: string;
    /** code_tests: the hidden tests. */
    tests?: string | null;
  },
): Promise<Verdict> {
  if (input.kind === "code_tests") {
    if (!deps.code) return { outcome: "error", result: null, reasons: ["code-tests instrument unavailable"] };
    if (!input.tests?.trim()) return { outcome: "failed", result: null, reasons: ["item has no tests"] };
    const v = validateCodeAnswer(input.answer, input.statement);
    if (!v.ok) return { outcome: "failed", result: null, reasons: [v.reason] };
    const r = await deps.code.run({ solution: input.answer, tests: input.tests });
    // Code that runs out of time is the answer's fault, not the instrument's.
    if (r.status === "timeout") return { outcome: "failed", result: r, reasons: r.failureReasons };
    return classify(r);
  }
  if (input.kind === "lean_proof") {
    if (!input.statement || !input.theoremName) return { outcome: "failed", result: null, reasons: ["item has no statement"] };
    if (!leanAnswerProvesStatement(input.answer, input.statement)) {
      return { outcome: "failed", result: null, reasons: ["answer does not contain the set theorem statement"] };
    }
    const r = await deps.lean.run({ source: input.answer, theorems: [input.theoremName] });
    return classify(r);
  }
  const v = validateSympyAnswer(input.answer);
  if (!v.ok) return { outcome: "failed", result: null, reasons: [v.reason] };
  const r = await deps.python.run({ source: input.sympyProgram ?? "", method: "sympy" });
  return classify(r);
}

function classify(r: InstrumentResult): Verdict {
  if (r.status === "passed") return { outcome: "passed", result: r, reasons: [] };
  if (r.status === "error" || r.status === "timeout") return { outcome: "error", result: r, reasons: r.failureReasons };
  return { outcome: "failed", result: r, reasons: r.failureReasons };
}

async function offeredCourseIds(db: Database, universityId: string): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ id: courseEnrollments.courseId })
    .from(courseEnrollments)
    .where(eq(courseEnrollments.universityId, universityId));
  return new Set(rows.map((r) => r.id));
}

function termName(now: Date, index: number): string {
  const m = now.getUTCMonth();
  const season = m < 5 ? "Spring" : m < 8 ? "Summer" : "Fall";
  return `${now.getUTCFullYear()} ${season} · Term ${index}`;
}

/**
 * Run up to `maxActions` education actions for a running university.
 */
export async function educationTick(deps: EducationDeps, universityId: string, opts: { maxActions?: number } = {}): Promise<EducationReport> {
  const report: EducationReport = { actions: [] };
  const university = await getUniversity(deps.db, universityId);
  if (!university || university.state !== "running") return report;
  const max = opts.maxActions ?? 8;
  for (let i = 0; i < max; i++) {
    try {
      const a = await nextAction(deps, universityId);
      if (!a) break;
      report.actions.push(a);
    } catch (e) {
      if (e instanceof WaitError) {
        report.waiting = e.message;
        break;
      }
      throw e;
    }
  }
  return report;
}

async function nextAction(deps: EducationDeps, universityId: string): Promise<string | null> {
  const db = deps.db;
  const now = deps.now?.() ?? new Date();
  const agents = await db
    .select()
    .from(academicAgents)
    .where(and(eq(academicAgents.universityId, universityId), eq(academicAgents.status, "active")))
    .orderBy(asc(academicAgents.name));
  const depts = await db.select().from(departments).where(eq(departments.universityId, universityId));
  const deptOf = (a: AcademicAgentRow) => depts.find((d) => d.id === a.departmentId);
  // Teachers in operational departments; each department teaches its own courses.
  const teachers = agents.filter((a) => canTeach(a.role) && deptOf(a)?.operational && DEPARTMENT_PROGRAMS[deptOf(a)!.key]);
  const instructor = teachers.find((a) => deptOf(a)?.key === "mathematics") ?? teachers[0];
  const verifier = agents.find((a) => a.role === "verifier");
  const undergrads = agents.filter((a) => a.role === "student" && a.rank === "undergraduate");
  if (!instructor || !verifier || undergrads.length === 0) return null;

  // Spend helper: a model's cost goes to its own department's faculty grant.
  const grants = new Map<string, Awaited<ReturnType<typeof getFacultyGrant>>>();
  const facultyGrant = async (facultyId: string | undefined) => {
    if (!facultyId) return null;
    if (!grants.has(facultyId)) grants.set(facultyId, await getFacultyGrant(db, universityId, facultyId));
    return grants.get(facultyId) ?? null;
  };
  // A school without its own grant spends from the mathematics grant, so every
  // paid call is still recorded against the monthly cap.
  const grantFor = async (agent: AcademicAgentRow) =>
    (await facultyGrant(deptOf(agent)?.facultyId)) ?? (await facultyGrant(deptOf(instructor)?.facultyId));
  const charge = async (op: string, agent: AcademicAgentRow, usage: MindUsage) => {
    const grant = usage.costMicros > 0 ? await grantFor(agent) : null;
    if (!grant) return;
    const r = await recordGrantSpend(db, {
      universityId,
      grantId: grant.id,
      costMicros: usage.costMicros,
      kind: "llm_tokens",
      idempotencyKey: `edu:${op}:${now.toISOString()}`,
      agentId: agent.id,
      quantity: String(usage.tokens),
      meta: { provider: usage.provider, model: usage.model, op, paid: usage.paid === true },
    });
    if (!r.ok) throw new WaitError(`Teaching budget exhausted (${r.code})`, 6 * 60 * 60_000);
  };
  const think = async <T>(agent: AcademicAgentRow, op: string, fn: (m: ReturnType<TeachingMindResolver>) => Promise<{ value: T; usage: MindUsage }>) => {
    const mind = deps.teachingMindFor(toMindAgent(agent));
    await checkPaidLlm(deps, universityId, mind);
    try {
      const r = await fn(mind);
      await charge(op, agent, r.usage);
      return r.value;
    } catch (e) {
      if (e instanceof BilledCallError) await charge(op, agent, e.usage);
      if (e instanceof WaitError) throw e;
      throw new WaitError(`${agent.name} ${op} failed: ${(e as Error).message.slice(0, 200)}`, 30 * 60_000);
    }
  };

  // 1. Program and admissions (undergraduates read for the mathematics BSc and
  //    may cross-register for other departments' courses).
  const program = await ensureProgram(db, { universityId, departmentId: instructor.departmentId, ...DEPARTMENT_PROGRAMS[deptOf(instructor)!.key]! });
  for (const s of undergrads) {
    if (await admitToProgram(db, { universityId, programId: program.id, studentAgentId: s.id })) {
      await recordEducationEvent(db, { universityId, actorAgentId: s.id, kind: "admitted", summary: `${s.name} admitted to ${program.name}` });
      return `admit ${s.name}`;
    }
  }

  // 2. Curriculum: each teacher proposes one course; a human approves it.
  const allCourses = await listCourses(db, universityId);
  for (const teacher of teachers) {
    if (allCourses.some((c) => c.instructorAgentId === teacher.id || c.proposedByAgentId === teacher.id)) continue;
    // Only the first course of a department comes from its first teacher.
    const dept = deptOf(teacher)!;
    const deptTeachers = teachers.filter((t) => t.departmentId === dept.id);
    if (deptTeachers[0]?.id !== teacher.id) continue;
    const deptProgram = await ensureProgram(db, { universityId, departmentId: dept.id, ...DEPARTMENT_PROGRAMS[dept.key]! });
    const design = await think(teacher, "design_course", (m) =>
      m.designCourse({ agent: toMindAgent(teacher), programCode: deptProgram.code, existingCodes: allCourses.map((c) => c.code) }),
    );
    if (!design) continue;
    const c = await proposeCourse(db, {
      universityId,
      programId: deptProgram.id,
      ...design,
      instructorAgentId: teacher.id,
      proposedByAgentId: teacher.id,
    });
    if (c) return `propose ${c.code}`;
  }
  const approved = allCourses.filter((c) => c.state === "approved");
  if (approved.length === 0) return null; // waiting for a human to approve

  // 3. Term.
  let term = await getActiveTerm(db, universityId);
  if (!term) {
    const terms = await listTerms(db, universityId);
    // A new term opens only when an approved course has never been offered.
    const offered = await offeredCourseIds(db, universityId);
    if (!approved.some((c) => !offered.has(c.id))) return null;
    term = await openTerm(db, { universityId, name: termName(now, terms.length + 1) });
    await recordEducationEvent(db, { universityId, kind: "term_opened", summary: `${term.name} opened` });
    return `open term ${term.name}`;
  }

  for (const course of approved) {
    const view: CourseView = { code: course.code, title: course.title, description: course.description };
    const teacher = agents.find((a) => a.id === course.instructorAgentId) ?? instructor;

    // 4. Enrollment.
    const enrolled = await listEnrollments(db, { courseId: course.id, termId: term.id });
    for (const s of undergrads) {
      if (enrolled.some((e) => e.studentAgentId === s.id)) continue;
      const r = await enrollStudent(db, { universityId, courseId: course.id, termId: term.id, studentAgentId: s.id });
      if (r.ok) {
        await recordEducationEvent(db, { universityId, courseId: course.id, actorAgentId: s.id, kind: "enrolled", summary: `${s.name} enrolled in ${course.code}` });
        return `enroll ${s.name} in ${course.code}`;
      }
    }
    const enrollments = await listEnrollments(db, { courseId: course.id, termId: term.id });
    // Not offered this term (nobody could enrol): no lectures, no assessments.
    if (enrollments.length === 0) continue;
    const roster = enrollments.filter((e) => e.state === "enrolled");
    const rosterIds = roster.map((e) => e.studentAgentId);

    // 5. Lectures, in order.
    const lectures = await listLectures(db, { courseId: course.id, termId: term.id });
    const weeks = course.syllabus.weeks ?? [];
    const nextWeek = weeks.find((w) => !lectures.some((l) => l.week === w.week));
    const assessmentsNow = await listAssessments(db, { courseId: course.id, termId: term.id });
    const taughtWeeks = new Set(lectures.map((l) => l.week));

    // 6. Assessments whose weeks have been taught.
    for (const spec of (course.syllabus.assessments ?? []) as SyllabusAssessment[]) {
      if (assessmentsNow.some((a) => a.key === spec.key)) continue;
      const covered = weeks.filter((w) => w.week <= spec.afterWeek);
      if (!covered.every((w) => taughtWeeks.has(w.week))) continue;
      const draft = await think(teacher, `draft_${course.code}_${spec.key}`, (m) =>
        m.draftAssessment({ agent: toMindAgent(teacher), course: view, spec, topics: covered.map((w) => w.topic) }),
      );
      if (draft.items.length === 0) {
        await recordEducationEvent(db, { universityId, courseId: course.id, actorAgentId: teacher.id, kind: "assessment_empty", summary: `${spec.title}: no usable items` });
        throw new WaitError(`${course.code} ${spec.key}: draft had no usable items`, 60 * 60_000);
      }
      await createAssessment(db, {
        universityId,
        courseId: course.id,
        termId: term.id,
        key: spec.key,
        kind: spec.kind,
        title: spec.title,
        afterWeek: spec.afterWeek,
        weight: spec.weight,
        authorAgentId: teacher.id,
        items: draft.items,
      });
      await recordEducationEvent(db, { universityId, courseId: course.id, actorAgentId: teacher.id, kind: "assessment_drafted", summary: `${spec.title} drafted with ${draft.items.length} items` });
      return `draft ${course.code} ${spec.key}`;
    }

    for (const a of assessmentsNow) {
      // 7. Independent key check before anything opens.
      if (a.state === "draft") {
        const items = await listItems(db, a.id);
        const pending = items.find((i) => i.keyStatus === "pending");
        if (pending) {
          const v = await checkAnswer(deps, {
            kind: pending.answerKind as AnswerKind,
            answer: pending.answerKey,
            statement: pending.statement,
            theoremName: pending.theoremName,
            sympyProgram: pending.answerKind === "sympy_value" ? keyCheckProgram(pending.answerKey, pending.keyCheck ?? "assert False") : undefined,
            tests: pending.keyCheck,
          });
          if (v.outcome === "error") throw new WaitError(`instrument error checking a key: ${v.reasons.join("; ").slice(0, 200)}`, 15 * 60_000);
          await recordKeyCheck(db, {
            itemId: pending.id,
            verifier: { agentId: verifier.id, role: verifier.role },
            keyAuthorAgentId: a.authorAgentId,
            passed: v.outcome === "passed",
            toolVersion: v.result ? `${v.result.tool} ${v.result.toolVersion}` : "policy",
            logs: v.result?.logs ?? "",
            failureReasons: v.reasons,
          });
          await recordEducationEvent(db, {
            universityId,
            courseId: course.id,
            actorAgentId: verifier.id,
            kind: v.outcome === "passed" ? "key_verified" : "key_rejected",
            summary: `${verifier.name} ${v.outcome === "passed" ? "verified" : "rejected"} the key for ${a.title} #${pending.position}`,
            payload: { reasons: v.reasons },
          });
          return `check key ${a.key}#${pending.position}`;
        }
        const state = await settleAssessmentKeys(db, a.id);
        if (state) {
          await recordEducationEvent(db, { universityId, courseId: course.id, kind: `assessment_${state}`, summary: `${a.title} is ${state === "open" ? "open" : "void (no verified items)"}` });
          return `${state} ${a.key}`;
        }
        continue;
      }
      if (a.state !== "open") continue;

      // 8. Students answer, seeing prompts and statements only.
      const items = await listItemsForStudent(db, a.id);
      const attempts = await listAttempts(db, a.id);
      const notes = lectures.filter((l) => l.week <= a.afterWeek).map((l) => `${l.title}\n${l.body}`);
      for (const s of undergrads.filter((u) => rosterIds.includes(u.id))) {
        const item = items.find((it) => !attempts.some((t) => t.itemId === it.id && t.studentAgentId === s.id));
        if (!item) continue;
        const ans = await think(s, `answer_${a.id}_${item.id}`, (m) =>
          m.answerItem({
            agent: toMindAgent(s),
            course: view,
            lectureNotes: notes,
            item: { id: item.id, prompt: item.prompt, answerKind: item.answerKind as AnswerKind, statement: item.statement, theoremName: item.theoremName, points: item.points },
          }),
        );
        await submitAttempt(db, { assessmentId: a.id, itemId: item.id, studentAgentId: s.id, answer: ans.answer.slice(0, 20_000) });
        return `answer ${a.key}#${item.position} by ${s.name}`;
      }

      // 9. Grading by instrument.
      const allItems = await listItems(db, a.id);
      const toGrade = attempts.find((t) => t.status === "submitted");
      if (toGrade) {
        const item = allItems.find((i) => i.id === toGrade.itemId)!;
        const v = await checkAnswer(deps, {
          kind: item.answerKind as AnswerKind,
          answer: toGrade.answer,
          statement: item.statement,
          theoremName: item.theoremName,
          sympyProgram: item.answerKind === "sympy_value" ? gradeSympyProgram(toGrade.answer, item.answerKey) : undefined,
          tests: item.keyCheck,
        });
        if (v.outcome === "error") throw new WaitError(`instrument error while grading: ${v.reasons.join("; ").slice(0, 200)}`, 15 * 60_000);
        await recordAttemptGrade(db, {
          attemptId: toGrade.id,
          grader: { agentId: verifier.id, role: verifier.role },
          studentAgentId: toGrade.studentAgentId,
          keyAuthorAgentId: a.authorAgentId,
          status: v.outcome,
          points: item.points,
          tool: v.result?.tool ?? "policy",
          toolVersion: v.result?.toolVersion ?? "",
          artifactSha256: v.result?.artifactSha256 ?? "",
          logs: v.result?.logs ?? "",
          failureReasons: v.reasons,
        });
        return `grade ${a.key}#${item.position} (${v.outcome})`;
      }
      if (await finalizeAssessmentIfComplete(db, { assessmentId: a.id, studentAgentIds: rosterIds })) {
        await recordEducationEvent(db, { universityId, courseId: course.id, kind: "assessment_graded", summary: `${a.title} graded` });
        return `finalize ${a.key}`;
      }
    }

    // Teach the next week only once the open assessments before it are settled.
    if (nextWeek) {
      const blocking = assessmentsNow.some((a) => (a.state === "draft" || a.state === "open") && a.afterWeek < nextWeek.week);
      if (!blocking) {
        const lec = await think(teacher, `lecture_${course.code}_${nextWeek.week}`, (m) =>
          m.writeLecture({ agent: toMindAgent(teacher), course: view, week: nextWeek.week, topic: nextWeek.topic }),
        );
        await addLecture(db, {
          universityId,
          courseId: course.id,
          termId: term.id,
          week: nextWeek.week,
          title: lec.title,
          body: lec.body,
          authorAgentId: teacher.id,
          provenance: { provider: teacher.provider, model: teacher.model },
        });
        await recordEducationEvent(db, { universityId, courseId: course.id, actorAgentId: teacher.id, kind: "lecture", summary: `${teacher.name} taught ${course.code} week ${nextWeek.week}: ${nextWeek.topic}` });
        return `lecture ${course.code} w${nextWeek.week}`;
      }
    }

    // 10. Course grades.
    for (const e of roster) {
      const g = await finalizeEnrollment(db, { enrollmentId: e.id });
      if (g) {
        await recordEducationEvent(db, {
          universityId,
          courseId: course.id,
          actorAgentId: e.studentAgentId,
          kind: g.passed ? "course_passed" : "course_failed",
          summary: `${e.studentName}: ${course.code} ${g.letter}${g.score === null ? "" : ` (${g.score})`}`,
        });
        return `final grade ${e.studentName} ${g.letter}`;
      }
    }
  }

  // 11. Close the term when every enrollment in it is settled.
  let open = 0;
  for (const c of approved) open += (await listEnrollments(db, { courseId: c.id, termId: term.id })).filter((e) => e.state === "enrolled").length;
  const any = (await Promise.all(approved.map((c) => listEnrollments(db, { courseId: c.id, termId: term!.id })))).flat().length;
  if (open === 0 && any > 0) {
    await closeTerm(db, { universityId, termId: term.id });
    await recordEducationEvent(db, { universityId, kind: "term_closed", summary: `${term.name} closed` });
    return `close term ${term.name}`;
  }
  return null;
}
