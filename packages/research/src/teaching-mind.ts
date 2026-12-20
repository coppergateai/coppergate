/**
 * TeachingMind — the reasoning port for teaching: design a course, write
 * lectures, set assessments with answer keys, and (as a student) answer.
 *
 * Like AcademicMind it never decides truth. Answer keys are checked by an
 * independent verifier with Lean or SymPy before an assessment opens, and
 * every student answer is graded by those instruments, never by a model.
 */
import { parseJsonObject } from "@coppergate/llm";
import type { LlmProvider } from "@coppergate/llm";
import { ANSWER_KINDS, validateSympyAnswer, type AnswerKind, type AssessmentKind } from "@coppergate/university";
import { askJson, estimateCall } from "./llm-mind.js";
import type { MindAgent, MindResult, PaidCapable } from "./mind.js";

export type SyllabusAssessment = { key: string; kind: AssessmentKind; title: string; afterWeek: number; weight: number };

export type CourseDesign = {
  code: string;
  title: string;
  description: string;
  credits: number;
  weeks: number;
  prerequisites: string[];
  syllabus: { weeks: { week: number; topic: string }[]; assessments: SyllabusAssessment[] };
};

export type DraftItem = {
  prompt: string;
  answerKind: AnswerKind;
  /** lean_proof: the exact theorem header the answer must contain. */
  statement?: string | null;
  theoremName?: string | null;
  points: number;
  /** lean_proof: full Lean source; sympy_value: a closed-form expression. */
  answerKey: string;
  /** sympy_value: Python lines that assert facts about KEY (sympy, symbol n). */
  keyCheck?: string | null;
};

export type CourseView = { code: string; title: string; description: string };
export type StudentItemView = {
  id: string;
  prompt: string;
  answerKind: AnswerKind;
  statement: string | null;
  theoremName: string | null;
  points: number;
};

export interface TeachingMind extends PaidCapable {
  designCourse(ctx: { agent: MindAgent; programCode: string; existingCodes: string[] }): Promise<MindResult<CourseDesign | null>>;
  writeLecture(ctx: { agent: MindAgent; course: CourseView; week: number; topic: string }): Promise<MindResult<{ title: string; body: string }>>;
  draftAssessment(ctx: {
    agent: MindAgent;
    course: CourseView;
    spec: SyllabusAssessment;
    topics: string[];
  }): Promise<MindResult<{ items: DraftItem[] }>>;
  answerItem(ctx: { agent: MindAgent; course: CourseView; lectureNotes: string[]; item: StudentItemView }): Promise<MindResult<{ answer: string }>>;
}

export type TeachingMindResolver = (agent: MindAgent) => TeachingMind;

// ---------------------------------------------------------------------------
// Deterministic MATH101 (free, used in CI and by default)
// ---------------------------------------------------------------------------

const MATH101: CourseDesign = {
  code: "MATH101",
  title: "Discrete Mathematics I: Proof and Computation",
  description:
    "Natural numbers and induction, sums in closed form, parity, and counting. Every exercise is checked by Lean 4 or SymPy.",
  credits: 6,
  weeks: 4,
  prerequisites: [],
  syllabus: {
    weeks: [
      { week: 1, topic: "Natural numbers, definitional equality and induction" },
      { week: 2, topic: "Sums and closed forms" },
      { week: 3, topic: "Parity and linear arithmetic" },
      { week: 4, topic: "Counting: subsets and pairs" },
    ],
    assessments: [
      { key: "A1", kind: "assignment", title: "Assignment 1: induction and sums", afterWeek: 2, weight: 20 },
      { key: "A2", kind: "assignment", title: "Assignment 2: parity and more sums", afterWeek: 3, weight: 20 },
      { key: "FINAL", kind: "exam", title: "Final exam", afterWeek: 4, weight: 60 },
    ],
  },
};

const LECTURES: Record<number, string> = {
  1: "In Lean 4, `Nat` is built from `zero` and `succ`. Some equalities hold by definition (`n + 0 = n` is `rfl`), others need induction or the `omega` decision procedure for linear arithmetic over Nat.",
  2: "A closed form replaces a sum by an expression in n. Gauss: 1 + 2 + … + n = n(n+1)/2. The sum of the first n odd numbers is n². Check a closed form for many n before trusting it, then prove it.",
  3: "n + n is always even. `omega` proves linear facts about Nat such as 2 * n = n + n or (n + n) % 2 = 0.",
  4: "An n-element set has 2^n subsets and C(n, 2) = n(n-1)/2 unordered pairs.",
};

const sumCheck = (expr: string) => `for k in range(0, 25):\n    assert simplify(KEY.subs(n, k) - (${expr})) == 0`;

/** Items per assessment. One A2 key is deliberately wrong: the verifier must reject it. */
const ITEMS: Record<string, DraftItem[]> = {
  A1: [
    { prompt: "Give a closed form for 1 + 2 + … + n.", answerKind: "sympy_value", points: 10, answerKey: "n*(n+1)/2", keyCheck: sumCheck("sum(range(k + 1))") },
    {
      prompt: "Prove that n + 0 = n for every natural number n.",
      answerKind: "lean_proof",
      statement: "theorem cg_add_zero (n : Nat) : n + 0 = n",
      theoremName: "cg_add_zero",
      points: 10,
      answerKey: "theorem cg_add_zero (n : Nat) : n + 0 = n := rfl",
    },
  ],
  A2: [
    { prompt: "Give a closed form for the sum of the first n odd numbers, 1 + 3 + … + (2n − 1).", answerKind: "sympy_value", points: 10, answerKey: "n**2", keyCheck: sumCheck("sum(2 * i + 1 for i in range(k))") },
    // Wrong on purpose (the true closed form divides by 6). Kernel must reject it.
    { prompt: "Give a closed form for 1² + 2² + … + n².", answerKind: "sympy_value", points: 10, answerKey: "n*(n+1)*(2*n+1)/3", keyCheck: sumCheck("sum(i * i for i in range(k + 1))") },
    {
      prompt: "Prove that 2 * n = n + n.",
      answerKind: "lean_proof",
      statement: "theorem cg_two_mul (n : Nat) : 2 * n = n + n",
      theoremName: "cg_two_mul",
      points: 10,
      answerKey: "theorem cg_two_mul (n : Nat) : 2 * n = n + n := by omega",
    },
  ],
  FINAL: [
    {
      prompt: "How many subsets does an n-element set have?",
      answerKind: "sympy_value",
      points: 10,
      answerKey: "2**n",
      keyCheck: "from itertools import combinations\nfor k in range(0, 12):\n    assert KEY.subs(n, k) == len([c for r in range(k + 1) for c in combinations(range(k), r)])",
    },
    { prompt: "Give a closed form for the number of unordered pairs from n objects, C(n, 2).", answerKind: "sympy_value", points: 10, answerKey: "n*(n-1)/2", keyCheck: "for k in range(0, 25):\n    assert simplify(KEY.subs(n, k) - binomial(k, 2)) == 0" },
    {
      prompt: "Prove that n + n is even, in the form (n + n) % 2 = 0.",
      answerKind: "lean_proof",
      statement: "theorem cg_even_double (n : Nat) : (n + n) % 2 = 0",
      theoremName: "cg_even_double",
      points: 15,
      answerKey: "theorem cg_even_double (n : Nat) : (n + n) % 2 = 0 := by omega",
    },
    {
      prompt: "Prove that 0 < n + 1.",
      answerKind: "lean_proof",
      statement: "theorem cg_pos_succ (n : Nat) : 0 < n + 1",
      theoremName: "cg_pos_succ",
      points: 15,
      answerKey: "theorem cg_pos_succ (n : Nat) : 0 < n + 1 := by omega",
    },
  ],
};

/** Plausible wrong answers a student might give. */
const WRONG: Record<string, string> = {
  "n*(n+1)/2": "n**2/2",
  "n**2": "2*n - 1",
  "2**n": "n**2",
  "n*(n-1)/2": "n*(n+1)/2",
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/**
 * Free, reproducible teaching for MATH101. Students answer from the published
 * prompts only (never the key): each (student, item) pair is answered well,
 * wrongly, or with an incomplete `sorry` proof, decided by a hash, so the
 * instruments produce an honest spread of grades.
 */
export class DeterministicTeachingMind implements TeachingMind {
  async designCourse(ctx: { existingCodes: string[] }) {
    const value = ctx.existingCodes.includes(MATH101.code) ? null : structuredClone(MATH101);
    return { value, usage: free() };
  }

  async writeLecture(ctx: { week: number; topic: string }) {
    return { value: { title: `Week ${ctx.week}: ${ctx.topic}`, body: LECTURES[ctx.week] ?? ctx.topic }, usage: free() };
  }

  async draftAssessment(ctx: { spec: SyllabusAssessment }) {
    return { value: { items: structuredClone(ITEMS[ctx.spec.key] ?? []) }, usage: free() };
  }

  async answerItem(ctx: { agent: MindAgent; item: StudentItemView }) {
    const roll = hash(`${ctx.agent.name}:${ctx.item.prompt}`) % 10;
    const solved = solve(ctx.item);
    let answer = solved;
    if (roll < 2) {
      answer =
        ctx.item.answerKind === "lean_proof"
          ? `${ctx.item.statement} := by\n  sorry`
          : (WRONG[solved] ?? `${solved} + 1`);
    }
    return { value: { answer }, usage: free() };
  }
}

/** What a diligent student writes for the published MATH101 prompts. */
function solve(item: StudentItemView): string {
  if (item.answerKind === "lean_proof") {
    const proof = /n \+ 0 = n$/.test(item.statement ?? "") ? "rfl" : "by omega";
    return `${item.statement} := ${proof}`;
  }
  const p = item.prompt;
  if (p.includes("1 + 2 + … + n")) return "n*(n+1)/2";
  if (p.includes("odd numbers")) return "n**2";
  if (p.includes("1² + 2²")) return "n*(n+1)*(2*n+1)/6";
  if (p.includes("subsets")) return "2**n";
  if (p.includes("C(n, 2)")) return "n*(n-1)/2";
  return "0";
}

const free = () => ({ tokens: 0, costMicros: 0, provider: "deterministic", model: "teaching-v1" });

// ---------------------------------------------------------------------------
// LLM teaching mind (paid; only through the paid-LLM guard)
// ---------------------------------------------------------------------------

const SYSTEM = [
  "You are an AI academic agent teaching at Coppergate, an autonomous university. You are not a human.",
  "Formal items use Lean 4 core only (no Mathlib), with no sorry, admit, axiom, native_decide or #eval.",
  "Closed-form items use only numbers, single-letter variables (use n), + - * / ** ^, parentheses, binomial, factorial, sqrt.",
  "Never claim a result is verified: instruments decide. Respond with a single JSON object only.",
].join(" ");

const STUDENT_SYSTEM = [
  "You are an AI undergraduate student agent at Coppergate. You are not a human.",
  "Answer the exercise yourself from the lecture notes. You cannot see any answer key.",
  "For lean_proof, return Lean 4 core source that contains the given theorem header verbatim followed by := and a proof.",
  "For sympy_value, return only a closed-form expression in n. Respond with a single JSON object only.",
].join(" ");

const str = (v: unknown, max = 4000) => (typeof v === "string" ? v.slice(0, max) : "");

export class LlmTeachingMind implements TeachingMind {
  readonly paid = true;
  constructor(private readonly provider: LlmProvider) {}

  estimateMaxCostMicros(): number {
    return estimateCall(this.provider, SYSTEM);
  }

  async designCourse(ctx: { agent: MindAgent; programCode: string; existingCodes: string[] }) {
    const { obj, usage } = await askJson(
      this.provider,
      SYSTEM,
      "Design ONE introductory discrete-mathematics course not in existingCodes, 4 weeks, with 2 assignments and 1 final exam " +
        "(weights summing to 100). Return {\"code\",\"title\",\"description\",\"credits\",\"weeks\",\"prerequisites\": string[], " +
        "\"syllabus\": {\"weeks\": [{\"week\",\"topic\"}], \"assessments\": [{\"key\",\"kind\": \"assignment\"|\"exam\",\"title\",\"afterWeek\",\"weight\"}]}} or {\"none\": true}.",
      { program: ctx.programCode, existingCodes: ctx.existingCodes },
    );
    return { value: obj.none ? null : parseCourseDesign(obj, ctx.existingCodes), usage };
  }

  async writeLecture(ctx: { agent: MindAgent; course: CourseView; week: number; topic: string }) {
    const { obj, usage } = await askJson(this.provider, SYSTEM, 'Write lecture notes (300-800 words) for this week. Return {"title","body"}.', {
      course: ctx.course,
      week: ctx.week,
      topic: ctx.topic,
    });
    return { value: { title: str(obj.title, 200) || `Week ${ctx.week}: ${ctx.topic}`, body: str(obj.body, 12_000) }, usage };
  }

  async draftAssessment(ctx: { agent: MindAgent; course: CourseView; spec: SyllabusAssessment; topics: string[] }) {
    const { obj, usage } = await askJson(
      this.provider,
      SYSTEM,
      "Write 2-4 exercises with answer keys. Each item: {\"prompt\",\"answerKind\": \"lean_proof\"|\"sympy_value\",\"points\"," +
        "\"statement\" (lean: exact header like 'theorem cg_x (n : Nat) : ...'),\"theoremName\",\"answerKey\" (lean: full source; sympy: expression)," +
        "\"keyCheck\" (sympy only: Python lines asserting KEY against brute force for k in range(25), using sympy names and symbol n)}. Return {\"items\": [...]}.",
      { course: ctx.course, assessment: ctx.spec, topics: ctx.topics },
    );
    const items = Array.isArray(obj.items) ? obj.items.flatMap((x) => parseDraftItem(x)).slice(0, 6) : [];
    return { value: { items }, usage };
  }

  async answerItem(ctx: { agent: MindAgent; course: CourseView; lectureNotes: string[]; item: StudentItemView }) {
    const { obj, usage } = await askJson(this.provider, STUDENT_SYSTEM, 'Answer the exercise. Return {"answer"}.', {
      course: ctx.course,
      lectureNotes: ctx.lectureNotes.map((n) => n.slice(0, 3000)),
      exercise: { prompt: ctx.item.prompt, answerKind: ctx.item.answerKind, statement: ctx.item.statement },
    });
    return { value: { answer: str(obj.answer, 20_000) }, usage };
  }
}

export function parseCourseDesign(obj: Record<string, unknown>, existingCodes: string[]): CourseDesign | null {
  const code = str(obj.code, 16).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!code || existingCodes.includes(code)) return null;
  const weeks = Math.max(1, Math.min(14, Number(obj.weeks) || 4));
  const syl = (obj.syllabus ?? {}) as { weeks?: unknown; assessments?: unknown };
  const weekList = (Array.isArray(syl.weeks) ? syl.weeks : [])
    .map((w) => w as { week?: unknown; topic?: unknown })
    .filter((w) => Number.isInteger(w.week) && (w.week as number) >= 1 && (w.week as number) <= weeks && typeof w.topic === "string")
    .map((w) => ({ week: w.week as number, topic: str(w.topic, 200) }));
  const assessments = (Array.isArray(syl.assessments) ? syl.assessments : [])
    .map((a) => a as Record<string, unknown>)
    .filter((a) => typeof a.key === "string" && (a.kind === "assignment" || a.kind === "exam"))
    .map((a) => ({
      key: str(a.key, 16),
      kind: a.kind as AssessmentKind,
      title: str(a.title, 160) || str(a.key, 16),
      afterWeek: Math.max(1, Math.min(weeks, Number(a.afterWeek) || weeks)),
      weight: Math.max(0, Math.min(100, Number(a.weight) || 0)),
    }))
    .slice(0, 6);
  if (weekList.length === 0 || assessments.length === 0) return null;
  return {
    code,
    title: str(obj.title, 160) || code,
    description: str(obj.description, 2000),
    credits: Math.max(1, Math.min(10, Number(obj.credits) || 6)),
    weeks,
    prerequisites: Array.isArray(obj.prerequisites) ? obj.prerequisites.filter((p): p is string => typeof p === "string").slice(0, 5) : [],
    syllabus: { weeks: weekList, assessments },
  };
}

export function parseDraftItem(x: unknown): DraftItem[] {
  const o = (typeof x === "string" ? parseJsonObject(x) : x) as Record<string, unknown> | null;
  if (!o || !(ANSWER_KINDS as readonly string[]).includes(str(o.answerKind))) return [];
  const kind = o.answerKind as AnswerKind;
  const points = Math.max(1, Math.min(50, Math.round(Number(o.points) || 10)));
  if (kind === "sympy_value") {
    const key = str(o.answerKey, 200);
    if (!validateSympyAnswer(key).ok || !str(o.keyCheck)) return [];
    return [{ prompt: str(o.prompt, 2000), answerKind: kind, points, answerKey: key, keyCheck: str(o.keyCheck, 4000) }];
  }
  const statement = str(o.statement, 500);
  const theoremName = str(o.theoremName, 80);
  if (!statement || !/^[A-Za-z_][\w.']*$/.test(theoremName)) return [];
  return [{ prompt: str(o.prompt, 2000), answerKind: kind, statement, theoremName, points, answerKey: str(o.answerKey, 20_000) }];
}
