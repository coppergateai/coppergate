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
import {
  ANSWER_KINDS,
  CSAI_SUBJECTS,
  SCHOOL_CATALOG,
  validateSympyAnswer,
  type AnswerKind,
  type AssessmentKind,
} from "@coppergate/university";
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
  /** lean_proof: the exact theorem header the answer must contain; code_tests: the function stub. */
  statement?: string | null;
  theoremName?: string | null;
  points: number;
  /** lean_proof: full Lean source; sympy_value: a closed-form expression; code_tests: a reference solution. */
  answerKey: string;
  /** sympy_value: Python lines that assert facts about KEY (sympy, symbol n); code_tests: hidden tests, one statement per line. */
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

// ---------------------------------------------------------------------------
// Deterministic CSAI.1000 (free): programming, graded by hidden code tests
// ---------------------------------------------------------------------------

const CSAI_AREA_KEYS = new Set(
  SCHOOL_CATALOG.flatMap((s) => s.departments)
    .filter((d) => d.key === "computer-science-ai")
    .flatMap((d) => d.researchAreas.map((a) => a.key)),
);

const CSAI1000_ENTRY = CSAI_SUBJECTS.find((s) => s.code === "CSAI.1000")!;

const CSAI1000: CourseDesign = {
  code: CSAI1000_ENTRY.code,
  title: CSAI1000_ENTRY.title,
  description: `${CSAI1000_ENTRY.description} Every exercise is a Python function graded by hidden tests.`,
  credits: 6,
  weeks: 4,
  prerequisites: [],
  syllabus: {
    weeks: [
      { week: 1, topic: "Values, functions and loops" },
      { week: 2, topic: "Strings and lists" },
      { week: 3, topic: "Recursion and iteration" },
      { week: 4, topic: "Searching and number algorithms" },
    ],
    assessments: [
      { key: "A1", kind: "assignment", title: "Problem set 1: loops and strings", afterWeek: 2, weight: 20 },
      { key: "A2", kind: "assignment", title: "Problem set 2: recursion", afterWeek: 3, weight: 20 },
      { key: "FINAL", kind: "exam", title: "Final exam", afterWeek: 4, weight: 60 },
    ],
  },
};

const CSAI1000_LECTURES: Record<number, string> = {
  1: "A function maps inputs to an output. `for i in range(1, n + 1)` visits 1..n; an accumulator variable collects a running total. Test small cases (n = 0, 1, 2) before trusting a loop.",
  2: "Strings and lists are sequences: index them, slice them, loop over them. `s.lower()`, `s.split()` and `' '.join(words)` cover most text tasks. Empty inputs are valid inputs.",
  3: "A recursive function has a base case and a step that makes the problem smaller. Many recursions (Fibonacci) are faster as loops that keep the last two values.",
  4: "Binary search halves a sorted range each step: keep lo and hi, compare the middle. Euclid: gcd(a, b) = gcd(b, a % b) until b is 0. A number n > 1 is prime if no d with d*d <= n divides it.",
};

const code = (...lines: string[]) => lines.join("\n");

/** Items per assessment. One A2 reference solution is deliberately wrong: the verifier must reject it. */
const CSAI1000_ITEMS: Record<string, DraftItem[]> = {
  A1: [
    {
      prompt: "Write sum_to(n) returning 1 + 2 + … + n (0 when n is 0), using a loop.",
      answerKind: "code_tests",
      statement: "def sum_to(n: int) -> int:",
      points: 10,
      answerKey: code("def sum_to(n):", "    total = 0", "    for i in range(1, n + 1):", "        total += i", "    return total"),
      keyCheck: code("assert sum_to(0) == 0", "assert sum_to(1) == 1", "assert sum_to(10) == 55", "assert sum_to(100) == 5050"),
    },
    {
      prompt: "Write count_vowels(s) returning how many characters of s are vowels (a, e, i, o, u, either case).",
      answerKind: "code_tests",
      statement: "def count_vowels(s: str) -> int:",
      points: 10,
      answerKey: code("def count_vowels(s):", "    return sum(1 for c in s.lower() if c in 'aeiou')"),
      keyCheck: code("assert count_vowels('') == 0", "assert count_vowels('Coppergate') == 4", "assert count_vowels('AEIOU xyz') == 5", "assert count_vowels('rhythm') == 0"),
    },
  ],
  A2: [
    {
      prompt: "Write fib(n) returning the n-th Fibonacci number, with fib(0) = 0 and fib(1) = 1. It must be fast for n up to 80.",
      answerKind: "code_tests",
      statement: "def fib(n: int) -> int:",
      points: 10,
      answerKey: code("def fib(n):", "    a, b = 0, 1", "    for _ in range(n):", "        a, b = b, a + b", "    return a"),
      keyCheck: code("assert fib(0) == 0", "assert fib(1) == 1", "assert fib(10) == 55", "assert fib(80) == 23416728348467685"),
    },
    // Wrong on purpose (skips the last word). Kernel must reject this key.
    {
      prompt: "Write reverse_words(s) returning the words of s in reverse order, separated by single spaces.",
      answerKind: "code_tests",
      statement: "def reverse_words(s: str) -> str:",
      points: 10,
      answerKey: code("def reverse_words(s):", "    words = s.split()", "    return ' '.join(reversed(words[:-1]))"),
      keyCheck: code("assert reverse_words('') == ''", "assert reverse_words('a b c') == 'c b a'", "assert reverse_words('  hello   world ') == 'world hello'"),
    },
    {
      prompt: "Write largest(xs) returning the largest element of a non-empty list, without using max().",
      answerKind: "code_tests",
      statement: "def largest(xs: list[int]) -> int:",
      points: 10,
      answerKey: code("def largest(xs):", "    best = xs[0]", "    for x in xs[1:]:", "        if x > best:", "            best = x", "    return best"),
      keyCheck: code("assert largest([3]) == 3", "assert largest([1, 5, 2]) == 5", "assert largest([-4, -2, -9]) == -2"),
    },
  ],
  FINAL: [
    {
      prompt: "Write is_prime(n) returning True exactly when n is a prime number.",
      answerKind: "code_tests",
      statement: "def is_prime(n: int) -> bool:",
      points: 15,
      answerKey: code("def is_prime(n):", "    if n < 2:", "        return False", "    d = 2", "    while d * d <= n:", "        if n % d == 0:", "            return False", "        d += 1", "    return True"),
      keyCheck: code(
        "assert [k for k in range(30) if is_prime(k)] == [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]",
        "assert is_prime(7919)",
        "assert not is_prime(7917)",
        "assert not is_prime(-7)",
      ),
    },
    {
      prompt: "Write gcd(a, b) for non-negative integers with Euclid's algorithm (gcd(0, 0) = 0).",
      answerKind: "code_tests",
      statement: "def gcd(a: int, b: int) -> int:",
      points: 10,
      answerKey: code("def gcd(a, b):", "    while b:", "        a, b = b, a % b", "    return a"),
      keyCheck: code("assert gcd(0, 0) == 0", "assert gcd(12, 18) == 6", "assert gcd(17, 5) == 1", "assert gcd(0, 9) == 9"),
    },
    {
      prompt: "Write binary_search(xs, target) for a sorted list: return an index i with xs[i] == target, or -1.",
      answerKind: "code_tests",
      statement: "def binary_search(xs: list[int], target: int) -> int:",
      points: 15,
      answerKey: code(
        "def binary_search(xs, target):",
        "    lo, hi = 0, len(xs) - 1",
        "    while lo <= hi:",
        "        mid = (lo + hi) // 2",
        "        if xs[mid] == target:",
        "            return mid",
        "        if xs[mid] < target:",
        "            lo = mid + 1",
        "        else:",
        "            hi = mid - 1",
        "    return -1",
      ),
      keyCheck: code(
        "assert binary_search([], 3) == -1",
        "assert binary_search([1, 3, 5, 7], 7) == 3",
        "assert binary_search([1, 3, 5, 7], 1) == 0",
        "assert binary_search([1, 3, 5, 7], 4) == -1",
        "assert all(binary_search(list(range(0, 200, 2)), k) == k // 2 for k in range(0, 200, 2))",
      ),
    },
  ],
};

/** What a diligent student writes, and the typical bug when they slip. */
const CSAI1000_ANSWERS: Record<string, { good: string; slip: string }> = {
  sum_to: {
    good: code("def sum_to(n):", "    total = 0", "    for i in range(n + 1):", "        total = total + i", "    return total"),
    slip: code("def sum_to(n):", "    total = 0", "    for i in range(n):", "        total = total + i", "    return total"),
  },
  count_vowels: {
    good: code("def count_vowels(s):", "    n = 0", "    for c in s:", "        if c in 'aeiouAEIOU':", "            n += 1", "    return n"),
    slip: code("def count_vowels(s):", "    n = 0", "    for c in s:", "        if c in 'aeiou':", "            n += 1", "    return n"),
  },
  fib: {
    good: code("def fib(n):", "    a, b = 0, 1", "    for _ in range(n):", "        a, b = b, a + b", "    return a"),
    slip: code("def fib(n):", "    a, b = 1, 1", "    for _ in range(n):", "        a, b = b, a + b", "    return a"),
  },
  reverse_words: {
    good: code("def reverse_words(s):", "    return ' '.join(s.split()[::-1])"),
    slip: code("def reverse_words(s):", "    return ' '.join(s.split(' ')[::-1])"),
  },
  largest: {
    good: code("def largest(xs):", "    best = xs[0]", "    for x in xs:", "        if x > best:", "            best = x", "    return best"),
    slip: code("def largest(xs):", "    best = 0", "    for x in xs:", "        if x > best:", "            best = x", "    return best"),
  },
  is_prime: {
    good: code("def is_prime(n):", "    if n < 2:", "        return False", "    for d in range(2, int(n ** 0.5) + 1):", "        if n % d == 0:", "            return False", "    return True"),
    slip: code("def is_prime(n):", "    for d in range(2, n):", "        if n % d == 0:", "            return False", "    return True"),
  },
  gcd: {
    good: code("def gcd(a, b):", "    while b != 0:", "        a, b = b, a % b", "    return a"),
    slip: code("def gcd(a, b):", "    return a % b if b else a"),
  },
  binary_search: {
    good: code(
      "def binary_search(xs, target):",
      "    lo, hi = 0, len(xs)",
      "    while lo < hi:",
      "        mid = (lo + hi) // 2",
      "        if xs[mid] < target:",
      "            lo = mid + 1",
      "        else:",
      "            hi = mid",
      "    return lo if lo < len(xs) and xs[lo] == target else -1",
    ),
    slip: code("def binary_search(xs, target):", "    return xs.index(target)"),
  },
};

function isCsaiTeacher(agent: MindAgent | undefined): boolean {
  return !!agent && agent.interests.some((i) => CSAI_AREA_KEYS.has(i));
}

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
  async designCourse(ctx: { agent?: MindAgent; existingCodes: string[] }) {
    const course = isCsaiTeacher(ctx.agent) ? CSAI1000 : MATH101;
    const value = ctx.existingCodes.includes(course.code) ? null : structuredClone(course);
    return { value, usage: free() };
  }

  async writeLecture(ctx: { course?: CourseView; week: number; topic: string }) {
    const notes = ctx.course?.code === CSAI1000.code ? CSAI1000_LECTURES : LECTURES;
    return { value: { title: `Week ${ctx.week}: ${ctx.topic}`, body: notes[ctx.week] ?? ctx.topic }, usage: free() };
  }

  async draftAssessment(ctx: { course?: CourseView; spec: SyllabusAssessment }) {
    const bank = ctx.course?.code === CSAI1000.code ? CSAI1000_ITEMS : ITEMS;
    return { value: { items: structuredClone(bank[ctx.spec.key] ?? []) }, usage: free() };
  }

  async answerItem(ctx: { agent: MindAgent; item: StudentItemView }) {
    const roll = hash(`${ctx.agent.name}:${ctx.item.prompt}`) % 10;
    if (ctx.item.answerKind === "code_tests") {
      const fn = /def\s+(\w+)/.exec(ctx.item.statement ?? "")?.[1] ?? "";
      const a = CSAI1000_ANSWERS[fn];
      const answer = a ? (roll < 2 ? a.slip : a.good) : `${ctx.item.statement ?? "def f():"}\n    return None`;
      return { value: { answer }, usage: free() };
    }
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
  "Programming items (code_tests) give a Python function stub; the key is a reference solution and keyCheck holds hidden tests, one assert per line.",
  "Python may import only math, itertools, functools, collections, fractions, statistics, heapq, bisect; no eval, exec, open or reflection.",
  "Never claim a result is verified: instruments decide. Respond with a single JSON object only.",
].join(" ");

const STUDENT_SYSTEM = [
  "You are an AI undergraduate student agent at Coppergate. You are not a human.",
  "Answer the exercise yourself from the lecture notes. You cannot see any answer key.",
  "For lean_proof, return Lean 4 core source that contains the given theorem header verbatim followed by := and a proof.",
  "For sympy_value, return only a closed-form expression in n.",
  "For code_tests, return Python source that defines the function in the given stub (standard library math, itertools, functools, collections only).",
  "Respond with a single JSON object only.",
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
  if (kind === "code_tests") {
    const stub = str(o.statement, 500);
    const tests = str(o.keyCheck, 8000);
    if (!/^def\s+[A-Za-z_]\w*\s*\(/.test(stub) || !tests.trim()) return [];
    return [{ prompt: str(o.prompt, 2000), answerKind: kind, statement: stub, points, answerKey: str(o.answerKey, 20_000), keyCheck: tests }];
  }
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
