/**
 * Education — programs, courses, terms, enrollments, assessments and grading
 * (docs/university/EDUCATION.md).
 *
 * The rule is the same as for research: a grade is never a model's opinion.
 * Every answer key is checked by an independent verifier with Lean or SymPy
 * before an item may be set, and every student answer is graded by the same
 * instruments. Items whose key fails verification are excluded, never set.
 */

export class EducationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EducationError";
  }
}

export const PROGRAM_LEVELS = ["bachelor", "master"] as const;
export type ProgramLevel = (typeof PROGRAM_LEVELS)[number];

/** proposed → approved (a human) → archived. Only approved courses run. */
export const COURSE_STATES = ["proposed", "approved", "archived"] as const;
export type CourseState = (typeof COURSE_STATES)[number];

export const TERM_STATES = ["active", "closed"] as const;
export type TermState = (typeof TERM_STATES)[number];

export const ENROLLMENT_STATES = ["enrolled", "completed", "failed", "withdrawn"] as const;
export type EnrollmentState = (typeof ENROLLMENT_STATES)[number];

export const ASSESSMENT_KINDS = ["assignment", "exam"] as const;
export type AssessmentKind = (typeof ASSESSMENT_KINDS)[number];

/**
 * draft (items written, keys unchecked) → open (every key checked; at least
 * one item verified) → graded. An assessment with no verifiable item is
 * `void` and never counts towards a grade.
 */
export const ASSESSMENT_STATES = ["draft", "open", "graded", "void"] as const;
export type AssessmentState = (typeof ASSESSMENT_STATES)[number];

const ASSESSMENT_EDGES: Record<AssessmentState, readonly AssessmentState[]> = {
  draft: ["open", "void"],
  open: ["graded"],
  graded: [],
  void: [],
};

export function canTransitionAssessment(from: AssessmentState, to: AssessmentState): boolean {
  return ASSESSMENT_EDGES[from].includes(to);
}

export type ItemKeyStatus = "pending" | "verified" | "rejected";

export function assertAssessmentTransition(
  from: AssessmentState,
  to: AssessmentState,
  ctx: { keyStatuses?: ItemKeyStatus[]; allAttemptsGraded?: boolean } = {},
): void {
  if (!canTransitionAssessment(from, to)) {
    throw new EducationError(`assessment cannot go from ${from} to ${to}`);
  }
  const keys = ctx.keyStatuses ?? [];
  if (to === "open") {
    if (keys.some((k) => k === "pending")) throw new EducationError("every answer key must be checked before opening");
    if (!keys.includes("verified")) throw new EducationError("an assessment needs at least one verified item to open");
  }
  if (to === "void" && keys.includes("verified") && !keys.includes("pending")) {
    throw new EducationError("an assessment with verified items is opened, not voided");
  }
  if (to === "graded" && !ctx.allAttemptsGraded) {
    throw new EducationError("every attempt must be graded before the assessment is graded");
  }
}

/**
 * How an item is answered and graded.
 *  - lean_proof:   the answer is Lean source that must prove `statement`
 *                  (verbatim) under `theoremName`, with no sorry/admit/axioms.
 *  - sympy_value:  the answer is a closed-form expression compared to the key
 *                  symbolically with SymPy.
 *  - code_tests:   the answer is Python source implementing the published
 *                  stub (`statement`); it is run against hidden tests
 *                  (`keyCheck`), which students never see. The key is a
 *                  reference solution that must pass the same tests.
 */
export const ANSWER_KINDS = ["lean_proof", "sympy_value", "code_tests"] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

/** Grading outcome of one attempt. `error` = the instrument failed, not the student. */
export const ATTEMPT_STATUSES = ["submitted", "passed", "failed", "error"] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

// ---------------------------------------------------------------------------
// Separation of duties

export type EducationActor = { agentId: string; role: string };

/** Nobody grades their own work; the key author never grades; students never grade. */
export function assertCanGrade(grader: EducationActor, ctx: { studentAgentId: string; keyAuthorAgentId: string }): void {
  if (grader.role === "student") throw new EducationError("students cannot grade");
  if (grader.agentId === ctx.studentAgentId) throw new EducationError("an agent cannot grade its own attempt");
  if (grader.agentId === ctx.keyAuthorAgentId) throw new EducationError("the author of an answer key cannot grade against it");
}

/** The key author cannot be the one who verifies the key. */
export function assertCanVerifyKey(verifier: EducationActor, keyAuthorAgentId: string): void {
  if (verifier.role === "student") throw new EducationError("students cannot verify answer keys");
  if (verifier.agentId === keyAuthorAgentId) throw new EducationError("an answer key cannot be verified by its author");
}

/** Students never see answer keys or other students' attempts. */
export function canReadAnswerKey(reader: EducationActor): boolean {
  return reader.role !== "student";
}

/** Only professors (and above) teach; course approval is human-only. */
export const TEACHING_ROLES = ["professor", "dean", "rector"] as const;
export function canTeach(role: string): boolean {
  return (TEACHING_ROLES as readonly string[]).includes(role);
}

// ---------------------------------------------------------------------------
// Enrollment

export const DEFAULT_TERM_CREDIT_LIMIT = 30;

export function prerequisitesMet(prerequisites: readonly string[], completedCourseCodes: readonly string[]): boolean {
  const done = new Set(completedCourseCodes);
  return prerequisites.every((p) => done.has(p));
}

export function checkEnrollment(input: {
  courseState: CourseState;
  prerequisites: readonly string[];
  completedCourseCodes: readonly string[];
  alreadyEnrolledOrPassed: boolean;
  termCreditsTaken: number;
  courseCredits: number;
  termCreditLimit?: number;
}): { ok: true } | { ok: false; reason: string } {
  if (input.courseState !== "approved") return { ok: false, reason: "course is not approved" };
  if (input.alreadyEnrolledOrPassed) return { ok: false, reason: "already enrolled or passed" };
  if (!prerequisitesMet(input.prerequisites, input.completedCourseCodes)) {
    return { ok: false, reason: "prerequisites not met" };
  }
  const limit = input.termCreditLimit ?? DEFAULT_TERM_CREDIT_LIMIT;
  if (input.termCreditsTaken + input.courseCredits > limit) return { ok: false, reason: "term credit limit reached" };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Grades

/** Turkish university letter scale (out of 100). */
export const LETTER_GRADES = [
  { letter: "AA", min: 90, points: 4.0 },
  { letter: "BA", min: 85, points: 3.5 },
  { letter: "BB", min: 80, points: 3.0 },
  { letter: "CB", min: 75, points: 2.5 },
  { letter: "CC", min: 70, points: 2.0 },
  { letter: "DC", min: 60, points: 1.5 },
  { letter: "DD", min: 50, points: 1.0 },
  { letter: "FF", min: 0, points: 0.0 },
] as const;
export type LetterGrade = (typeof LETTER_GRADES)[number]["letter"];

/** A course is passed at DD or better. */
export const PASSING_SCORE = 50;

export function letterGrade(score: number): { letter: LetterGrade; points: number } {
  const s = Math.max(0, Math.min(100, score));
  const g = LETTER_GRADES.find((x) => s >= x.min) ?? LETTER_GRADES[LETTER_GRADES.length - 1]!;
  return { letter: g.letter, points: g.points };
}

export type GradedAssessment = {
  state: AssessmentState;
  weight: number;
  /** Sum of points of verified items. */
  maxPoints: number;
  awardedPoints: number;
};

/**
 * Course score out of 100: weighted mean over graded assessments. Void
 * assessments drop out and the remaining weights are renormalised. Returns
 * null when nothing has been graded.
 */
export function courseScore(assessments: readonly GradedAssessment[]): number | null {
  const graded = assessments.filter((a) => a.state === "graded" && a.maxPoints > 0 && a.weight > 0);
  const totalWeight = graded.reduce((s, a) => s + a.weight, 0);
  if (totalWeight === 0) return null;
  const raw = graded.reduce((s, a) => s + (a.weight * a.awardedPoints) / a.maxPoints, 0) / totalWeight;
  return Math.round(raw * 1000) / 10;
}

/** Credit-weighted grade point average over completed (passed or failed) courses. */
export function gpa(courses: readonly { credits: number; points: number }[]): number | null {
  const credits = courses.reduce((s, c) => s + c.credits, 0);
  if (credits === 0) return null;
  return Math.round((courses.reduce((s, c) => s + c.credits * c.points, 0) / credits) * 100) / 100;
}

// ---------------------------------------------------------------------------
// Answers

const SYMPY_TOKEN = /\s*(\d+(?:\.\d+)?|[a-z]|binomial|factorial|sqrt|\*\*|[-+*/^(),])/y;

/**
 * A `sympy_value` answer is evaluated by SymPy, so only a small closed-form
 * vocabulary is accepted: numbers, single-letter variables, + - * / ^ **,
 * parentheses, binomial, factorial, sqrt. Anything else is refused before it
 * reaches an instrument.
 */
export function validateSympyAnswer(answer: string): { ok: true } | { ok: false; reason: string } {
  const s = answer.trim();
  if (!s) return { ok: false, reason: "empty answer" };
  if (s.length > 200) return { ok: false, reason: "answer too long" };
  SYMPY_TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < s.length) {
    SYMPY_TOKEN.lastIndex = pos;
    const m = SYMPY_TOKEN.exec(s);
    if (!m || m.index !== pos) return { ok: false, reason: `unexpected input at position ${pos}` };
    pos = SYMPY_TOKEN.lastIndex;
    while (pos < s.length && s[pos] === " ") pos++;
  }
  return { ok: true };
}

/**
 * A `lean_proof` answer must prove exactly the set statement: it has to
 * contain the item's statement verbatim (whitespace-normalised), so a student
 * cannot pass by proving something easier.
 */
export function leanAnswerProvesStatement(answer: string, statement: string): boolean {
  const norm = (x: string) => x.replace(/\s+/g, " ").trim();
  return norm(answer).includes(norm(statement));
}

/**
 * A `code_tests` answer must define the function named in the stub and stay
 * within a size bound; the instrument's static policy does the rest.
 */
export function validateCodeAnswer(answer: string, stub: string | null | undefined): { ok: true } | { ok: false; reason: string } {
  if (!answer.trim()) return { ok: false, reason: "empty answer" };
  if (answer.length > 20_000) return { ok: false, reason: "answer too long" };
  const name = /def\s+([A-Za-z_]\w*)\s*\(/.exec(stub ?? "")?.[1];
  if (name && !new RegExp(`(^|\\n)def\\s+${name}\\s*\\(`).test(answer)) {
    return { ok: false, reason: `answer does not define ${name}` };
  }
  return { ok: true };
}
