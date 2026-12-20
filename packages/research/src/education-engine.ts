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
import type { InstrumentResult, LeanInput, PythonInput, ScientificInstrument } from "@coppergate/instruments";
import { canTeach, leanAnswerProvesStatement, validateSympyAnswer, type AnswerKind } from "@coppergate/university";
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
  paidLlm?: PaidLlmGuard;
  now?: () => Date;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
};

export type EducationReport = { actions: string[]; waiting?: string };

export const BSC_PROGRAM = { code: "BSC-MATH", name: "BSc Mathematics", level: "bachelor" as const, requiredCredits: 240 };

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
  deps: Pick<EducationDeps, "lean" | "python">,
  input: { kind: AnswerKind; answer: string; statement?: string | null; theoremName?: string | null; sympyProgram?: string },
): Promise<Verdict> {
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
  const instructor = agents.find((a) => canTeach(a.role));
  const verifier = agents.find((a) => a.role === "verifier");
  const undergrads = agents.filter((a) => a.role === "student" && a.rank === "undergraduate");
  if (!instructor || !verifier || undergrads.length === 0) return null;

  // Spend helper: models' costs go to the faculty grant like research costs.
  const [dept] = instructor.departmentId ? await db.select().from(departments).where(eq(departments.id, instructor.departmentId)) : [];
  const grant = dept ? await getFacultyGrant(db, universityId, dept.facultyId) : null;
  const charge = async (op: string, agentId: string, usage: MindUsage) => {
    if (usage.costMicros <= 0 || !grant) return;
    const r = await recordGrantSpend(db, {
      universityId,
      grantId: grant.id,
      costMicros: usage.costMicros,
      kind: "llm_tokens",
      idempotencyKey: `edu:${op}:${now.toISOString()}`,
      agentId,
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
      await charge(op, agent.id, r.usage);
      return r.value;
    } catch (e) {
      if (e instanceof BilledCallError) await charge(op, agent.id, e.usage);
      if (e instanceof WaitError) throw e;
      throw new WaitError(`${agent.name} ${op} failed: ${(e as Error).message.slice(0, 200)}`, 30 * 60_000);
    }
  };

  // 1. Program and admissions.
  const program = await ensureProgram(db, { universityId, departmentId: instructor.departmentId, ...BSC_PROGRAM });
  for (const s of undergrads) {
    if (await admitToProgram(db, { universityId, programId: program.id, studentAgentId: s.id })) {
      await recordEducationEvent(db, { universityId, actorAgentId: s.id, kind: "admitted", summary: `${s.name} admitted to ${program.name}` });
      return `admit ${s.name}`;
    }
  }

  // 2. Curriculum: the instructor proposes a course; a human approves it.
  const allCourses = await listCourses(db, universityId);
  if (allCourses.length === 0) {
    const design = await think(instructor, "design_course", (m) =>
      m.designCourse({ agent: toMindAgent(instructor), programCode: program.code, existingCodes: [] }),
    );
    if (!design) return null;
    const c = await proposeCourse(db, {
      universityId,
      programId: program.id,
      ...design,
      instructorAgentId: instructor.id,
      proposedByAgentId: instructor.id,
    });
    return c ? `propose ${c.code}` : null;
  }
  const approved = allCourses.filter((c) => c.state === "approved");
  if (approved.length === 0) return null; // waiting for a human to approve

  // 3. Term.
  let term = await getActiveTerm(db, universityId);
  if (!term) {
    const terms = await listTerms(db, universityId);
    // One term per approved course offering in this MVP: do not reopen once taught.
    if (terms.length > 0) return null;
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
    const roster = (await listEnrollments(db, { courseId: course.id, termId: term.id })).filter((e) => e.state === "enrolled");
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
