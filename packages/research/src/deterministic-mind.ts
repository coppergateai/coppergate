/**
 * DeterministicMind — a scripted mind for CI, demos and offline runs.
 *
 * It works from a fixed catalogue of KNOWN elementary results (so every
 * success is honestly labelled a rediscovery), plus a false conjecture and
 * two flawed first attempts so the failure paths are exercised for real:
 * the Lean and Python instruments still run and decide every outcome.
 * It costs a small fixed amount per call so grant accounting is exercised.
 */
import type { ResearchArea } from "@coppergate/university";
import { keyTerms } from "@coppergate/university";
import type {
  AcademicMind,
  CandidateDraft,
  MindResult,
  MindUsage,
  ProjectContext,
  ProposalContext,
} from "./mind.js";

type CatalogueItem = {
  key: string;
  title: string;
  question: string;
  area: ResearchArea;
  hypothesis: string;
  /** One draft per revision; the last one is reused if revisions exceed it. */
  drafts: CandidateDraft[];
  related: string;
};

const pyVerdict = "print(json.dumps({'verdict': 'pass', 'checked': N}))";

export const DETERMINISTIC_CATALOGUE: readonly CatalogueItem[] = [
  {
    key: "sum-odd",
    title: "Sum of the first n odd numbers",
    question: "Is the sum of the first n odd natural numbers equal to n squared for every n?",
    area: "elementary-number-theory",
    hypothesis: "For all n, 1 + 3 + … + (2n − 1) = n².",
    related: "Classical identity; induction on n.",
    drafts: [
      {
        kind: "proof",
        statement: "For every natural number n, the sum of the first n odd numbers equals n·n.",
        argument: "Induction on n: the (n+1)-th odd number 2n+1 extends n² to (n+1)².",
        leanSource: [
          "def sumOdd : Nat → Nat",
          "  | 0 => 0",
          "  | n + 1 => sumOdd n + (2 * n + 1)",
          "",
          "theorem sumOdd_eq_sq (n : Nat) : sumOdd n = n * n := by",
          "  induction n with",
          "  | zero => rfl",
          "  | succ k ih =>",
          "    simp only [sumOdd, ih, Nat.add_mul, Nat.mul_add, Nat.mul_one, Nat.one_mul]",
          "    omega",
          "",
        ].join("\n"),
        theorems: ["sumOdd_eq_sq"],
        pythonSource: [
          "import json",
          "N = 2000",
          "s = 0",
          "for n in range(1, N + 1):",
          "    s += 2 * n - 1",
          "    assert s == n * n, n",
          pyVerdict,
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "gauss-sum",
    title: "Twice the triangular number",
    question: "Does 2·(0 + 1 + … + n) equal n·(n + 1) for every natural number n?",
    area: "combinatorics",
    hypothesis: "2·T(n) = n(n+1) where T(n) is the n-th triangular number.",
    related: "Classical identity attributed in folklore to a pairing argument.",
    drafts: [
      {
        kind: "proof",
        statement: "For every natural number n, 2·Σ_{i≤n} i = n·(n+1).",
        argument: "Induction on n.",
        leanSource: [
          "def sumTo : Nat → Nat",
          "  | 0 => 0",
          "  | n + 1 => sumTo n + (n + 1)",
          "",
          "theorem two_mul_sumTo (n : Nat) : 2 * sumTo n = n * (n + 1) := by",
          "  induction n with",
          "  | zero => rfl",
          "  | succ k ih =>",
          "    simp only [sumTo, Nat.mul_add, ih, Nat.add_mul, Nat.mul_one, Nat.one_mul]",
          "    omega",
          "",
        ].join("\n"),
        theorems: ["two_mul_sumTo"],
        pythonSource: [
          "import json",
          "N = 2000",
          "for n in range(N):",
          "    assert 2 * sum(range(n + 1)) == n * (n + 1), n",
          pyVerdict,
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "euler-41",
    title: "Primality of n² + n + 41",
    question: "Is n² + n + 41 prime for every natural number n?",
    area: "elementary-number-theory",
    hypothesis: "n² + n + 41 is prime for all n ≥ 0.",
    related: "Known prime-generating polynomial; known to fail.",
    drafts: [
      {
        kind: "experiment",
        statement: "n² + n + 41 is prime for every n in 0..100.",
        argument: "Exhaustive check over a finite range before attempting a proof.",
        // Notebook cells (percent format): opens in Colab as three cells.
        pythonSource: [
          "# %% [markdown]",
          "# Check Euler's polynomial n^2 + n + 41 for primality, n = 0..100.",
          "# %%",
          "import json",
          "from sympy import isprime",
          "N = 100",
          "values = [(n, n * n + n + 41) for n in range(N + 1)]",
          "# %%",
          "for n, v in values:",
          "    assert isprime(v), f'counterexample n={n}: {v}'",
          "# %%",
          pyVerdict,
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "squares-mod-4",
    title: "Squares modulo 4",
    question: "Is every perfect square congruent to 0 or 1 modulo 4?",
    area: "elementary-number-theory",
    hypothesis: "n² mod 4 ∈ {0, 1} for every natural number n.",
    related: "Standard residue argument.",
    drafts: [
      {
        kind: "proof",
        statement: "For every natural number n, n·n mod 4 is 0 or 1.",
        argument: "Case analysis on n mod 4 (first attempt relies on a Mathlib-only tactic).",
        leanSource: [
          "theorem sq_mod_four (n : Nat) : n * n % 4 = 0 ∨ n * n % 4 = 1 := by",
          "  rw [Nat.mul_mod]",
          "  interval_cases (n % 4) <;> simp",
          "",
        ].join("\n"),
        theorems: ["sq_mod_four"],
        pythonSource: ["import json", "N = 5000", "for n in range(N):", "    assert n * n % 4 in (0, 1)", pyVerdict, ""].join("\n"),
      },
      {
        kind: "proof",
        statement: "For every natural number n, n·n mod 4 is 0 or 1.",
        argument: "Case analysis on n mod 4 using omega to enumerate residues.",
        leanSource: [
          "theorem sq_mod_four (n : Nat) : n * n % 4 = 0 ∨ n * n % 4 = 1 := by",
          "  rw [Nat.mul_mod]",
          "  have h : n % 4 = 0 ∨ n % 4 = 1 ∨ n % 4 = 2 ∨ n % 4 = 3 := by omega",
          "  rcases h with h | h | h | h <;> simp [h]",
          "",
        ].join("\n"),
        theorems: ["sq_mod_four"],
        pythonSource: ["import json", "N = 5000", "for n in range(N):", "    assert n * n % 4 in (0, 1)", pyVerdict, ""].join("\n"),
      },
    ],
  },
  {
    key: "cube-mod-3",
    title: "Cubes modulo 3",
    question: "Is n³ congruent to n modulo 3 for every natural number n?",
    area: "elementary-number-theory",
    hypothesis: "n³ ≡ n (mod 3), a special case of Fermat's little theorem.",
    related: "Special case of Fermat's little theorem.",
    drafts: [
      {
        kind: "proof",
        statement: "For every natural number n, n·n·n mod 3 = n mod 3.",
        argument: "Draft proof left incomplete.",
        leanSource: "theorem cube_mod_three (n : Nat) : n * n * n % 3 = n % 3 := by\n  sorry\n",
        theorems: ["cube_mod_three"],
        pythonSource: ["import json", "N = 5000", "for n in range(N):", "    assert n ** 3 % 3 == n % 3", pyVerdict, ""].join("\n"),
      },
      {
        kind: "proof",
        statement: "For every natural number n, n·n·n mod 3 = n mod 3.",
        argument: "Reduce modulo 3 and check the three residues.",
        leanSource: [
          "theorem cube_mod_three (n : Nat) : n * n * n % 3 = n % 3 := by",
          "  rw [Nat.mul_mod, Nat.mul_mod n n]",
          "  have h : n % 3 = 0 ∨ n % 3 = 1 ∨ n % 3 = 2 := by omega",
          "  rcases h with h | h | h <;> simp [h]",
          "",
        ].join("\n"),
        theorems: ["cube_mod_three"],
        pythonSource: ["import json", "N = 5000", "for n in range(N):", "    assert n ** 3 % 3 == n % 3", pyVerdict, ""].join("\n"),
      },
    ],
  },
  {
    key: "consecutive-even",
    title: "Product of consecutive naturals is even",
    question: "Is n·(n + 1) even for every natural number n?",
    area: "discrete-mathematics",
    hypothesis: "One of two consecutive naturals is even, so their product is even.",
    related: "Parity argument.",
    drafts: [
      {
        kind: "proof",
        statement: "For every natural number n, n·(n+1) mod 2 = 0.",
        argument: "Case analysis on n mod 2.",
        leanSource: [
          "theorem mul_succ_even (n : Nat) : n * (n + 1) % 2 = 0 := by",
          "  rcases Nat.mod_two_eq_zero_or_one n with h | h <;>",
          "    simp [Nat.mul_mod, Nat.add_mod, h]",
          "",
        ].join("\n"),
        theorems: ["mul_succ_even"],
        pythonSource: ["import json", "N = 5000", "for n in range(N):", "    assert n * (n + 1) % 2 == 0", pyVerdict, ""].join("\n"),
      },
    ],
  },
  // Computer science (CSAI): algorithm and program correctness in Lean 4 core.
  {
    key: "isort-length",
    title: "Insertion sort preserves length",
    question: "Does insertion sort always return a list of the same length as its input?",
    area: "theory-of-computation",
    hypothesis: "For every list l, length (isort l) = length l.",
    related: "Standard correctness property of insertion sort; structural induction.",
    drafts: [
      {
        kind: "proof",
        statement: "For every list l of naturals, insertion sort returns a list of length |l|.",
        argument: "Inserting one element adds exactly one; induction over the list.",
        leanSource: [
          "def ins (x : Nat) : List Nat → List Nat",
          "  | [] => [x]",
          "  | y :: ys => if x ≤ y then x :: y :: ys else y :: ins x ys",
          "",
          "def isort : List Nat → List Nat",
          "  | [] => []",
          "  | x :: xs => ins x (isort xs)",
          "",
          "theorem ins_length (x : Nat) (l : List Nat) : (ins x l).length = l.length + 1 := by",
          "  induction l with",
          "  | nil => rfl",
          "  | cons y ys ih => by_cases h : x ≤ y <;> simp [ins, h, ih]",
          "",
          "theorem isort_length (l : List Nat) : (isort l).length = l.length := by",
          "  induction l with",
          "  | nil => rfl",
          "  | cons x xs ih => simp [isort, ins_length, ih]",
          "",
        ].join("\n"),
        theorems: ["ins_length", "isort_length"],
        pythonSource: [
          "import json, random",
          "random.seed(0)",
          "N = 2000",
          "def ins(x, l):",
          "    for i, y in enumerate(l):",
          "        if x <= y:",
          "            return l[:i] + [x] + l[i:]",
          "    return l + [x]",
          "def isort(l):",
          "    out = []",
          "    for x in reversed(l):",
          "        out = ins(x, out)",
          "    return out",
          "for _ in range(N):",
          "    l = [random.randrange(50) for _ in range(random.randrange(30))]",
          "    r = isort(l)",
          "    assert len(r) == len(l) and r == sorted(l), l",
          "print(json.dumps({'verdict': 'pass', 'checked': N}))",
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "fib-pair",
    title: "Iterative Fibonacci is correct",
    question: "Does the iterative pair-stepping Fibonacci algorithm compute the same values as the recursive definition?",
    area: "theory-of-computation",
    hypothesis: "Stepping (a, b) ↦ (b, a + b) from (0, 1) n times yields (fib n, fib (n + 1)).",
    related: "Classical loop invariant for linear-time Fibonacci.",
    drafts: [
      {
        kind: "proof",
        statement: "For every n, the first component of the n-fold pair step equals fib n.",
        argument: "Invariant: after n steps the pair is (fib n, fib (n+1)); induction on n.",
        leanSource: [
          "def fib : Nat → Nat",
          "  | 0 => 0",
          "  | 1 => 1",
          "  | n + 2 => fib n + fib (n + 1)",
          "",
          "def fibPair : Nat → Nat × Nat",
          "  | 0 => (0, 1)",
          "  | n + 1 => let p := fibPair n; (p.2, p.1 + p.2)",
          "",
          "theorem fibPair_eq (n : Nat) : fibPair n = (fib n, fib (n + 1)) := by",
          "  induction n with",
          "  | zero => rfl",
          "  | succ k ih => simp [fibPair, ih, fib]",
          "",
          "theorem fibIter_correct (n : Nat) : (fibPair n).1 = fib n := by",
          "  simp [fibPair_eq]",
          "",
        ].join("\n"),
        theorems: ["fibPair_eq", "fibIter_correct"],
        pythonSource: [
          "import json",
          "from functools import lru_cache",
          "N = 300",
          "@lru_cache(maxsize=None)",
          "def fib(n):",
          "    return n if n < 2 else fib(n - 2) + fib(n - 1)",
          "a, b = 0, 1",
          "for n in range(N):",
          "    assert a == fib(n), n",
          "    a, b = b, a + b",
          "print(json.dumps({'verdict': 'pass', 'checked': N}))",
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "no-11-strings",
    title: "Binary strings without two consecutive ones",
    question: "Is the number of binary strings of length n with no two consecutive 1s equal to n + 1 for every n ≥ 1?",
    area: "theory-of-computation",
    hypothesis: "The count of length-n binary strings avoiding the factor 11 is n + 1 (true for n = 1 and n = 2).",
    related: "Known to be false: the count is the Fibonacci number F(n+2), a standard regular-language counting result.",
    drafts: [
      {
        kind: "experiment",
        statement: "For n = 1..20, the number of length-n binary strings avoiding 11 equals n + 1.",
        argument: "Exhaustive enumeration before attempting a proof.",
        pythonSource: [
          "# %% [markdown]",
          "# Count binary strings of length n that avoid the factor 11, n = 1..20.",
          "# %%",
          "import json",
          "from itertools import product",
          "N = 20",
          "# %%",
          "for n in range(1, N + 1):",
          "    count = sum(1 for w in product('01', repeat=n) if '11' not in ''.join(w))",
          "    assert count == n + 1, f'counterexample n={n}: {count} != {n + 1}'",
          "# %%",
          "print(json.dumps({'verdict': 'pass', 'checked': N}))",
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "acc-sum",
    title: "Accumulator sum equals recursive sum",
    question: "Does the tail-recursive accumulator version of list sum compute the same result as the naive recursive version?",
    area: "programming-languages",
    hypothesis: "For every list xs and accumulator a, sumAcc xs a = a + sumRec xs; so sumAcc xs 0 = sumRec xs.",
    related: "Standard accumulator-generalisation argument for tail-recursion elimination.",
    drafts: [
      {
        kind: "proof",
        statement: "For every list of naturals xs, sumAcc xs 0 = sumRec xs.",
        argument: "Generalise the accumulator, then induction on xs.",
        leanSource: [
          "def sumAcc : List Nat → Nat → Nat",
          "  | [], acc => acc",
          "  | x :: xs, acc => sumAcc xs (acc + x)",
          "",
          "def sumRec : List Nat → Nat",
          "  | [] => 0",
          "  | x :: xs => x + sumRec xs",
          "",
          "theorem sumAcc_eq (xs : List Nat) (acc : Nat) : sumAcc xs acc = acc + sumRec xs := by",
          "  induction xs generalizing acc with",
          "  | nil => simp [sumAcc, sumRec]",
          "  | cons x xs ih => simp only [sumAcc, sumRec, ih]; omega",
          "",
          "theorem sumAcc_zero (xs : List Nat) : sumAcc xs 0 = sumRec xs := by",
          "  simp [sumAcc_eq]",
          "",
        ].join("\n"),
        theorems: ["sumAcc_eq", "sumAcc_zero"],
        pythonSource: [
          "import json, random",
          "random.seed(0)",
          "N = 2000",
          "def sum_acc(xs, acc=0):",
          "    for x in xs:",
          "        acc += x",
          "    return acc",
          "def sum_rec(xs):",
          "    return 0 if not xs else xs[0] + sum_rec(xs[1:])",
          "for _ in range(N):",
          "    xs = [random.randrange(1000) for _ in range(random.randrange(40))]",
          "    assert sum_acc(xs) == sum_rec(xs), xs",
          "print(json.dumps({'verdict': 'pass', 'checked': N}))",
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "rev-rev",
    title: "Reversing a list twice",
    question: "Does reversing a list twice always give back the original list?",
    area: "programming-languages",
    hypothesis: "rev (rev xs) = xs for every finite list xs.",
    related: "Textbook functional-programming lemma; needs rev (xs ++ ys) = rev ys ++ rev xs.",
    drafts: [
      {
        kind: "proof",
        statement: "For every finite list xs, rev (rev xs) = xs, where rev is naive reverse.",
        argument: "Prove rev distributes over append (reversing order), then induction.",
        leanSource: [
          "def rev {α : Type} : List α → List α",
          "  | [] => []",
          "  | x :: xs => rev xs ++ [x]",
          "",
          "theorem rev_append {α : Type} (xs ys : List α) : rev (xs ++ ys) = rev ys ++ rev xs := by",
          "  induction xs with",
          "  | nil => simp [rev]",
          "  | cons x xs ih => simp [rev, ih, List.append_assoc]",
          "",
          "theorem rev_rev {α : Type} (xs : List α) : rev (rev xs) = xs := by",
          "  induction xs with",
          "  | nil => rfl",
          "  | cons x xs ih => simp [rev, rev_append, ih]",
          "",
        ].join("\n"),
        theorems: ["rev_append", "rev_rev"],
        pythonSource: [
          "import json, random",
          "random.seed(0)",
          "N = 2000",
          "def rev(xs):",
          "    return [] if not xs else rev(xs[1:]) + [xs[0]]",
          "for _ in range(N):",
          "    xs = [random.randrange(100) for _ in range(random.randrange(40))]",
          "    assert rev(rev(xs)) == xs, xs",
          "print(json.dumps({'verdict': 'pass', 'checked': N}))",
          "",
        ].join("\n"),
      },
    ],
  },
  {
    key: "map-fusion",
    title: "Map fusion",
    question: "Is mapping f and then g over a list always the same as mapping their composition once?",
    area: "programming-languages",
    hypothesis: "map g (map f xs) = map (g ∘ f) xs for every list xs.",
    related: "Map fusion, a standard program-transformation law.",
    drafts: [
      {
        kind: "proof",
        statement: "For all f, g and every list xs, mapL g (mapL f xs) = mapL (g ∘ f) xs.",
        argument: "Draft proof left incomplete.",
        leanSource: [
          "def mapL {α β : Type} (f : α → β) : List α → List β",
          "  | [] => []",
          "  | x :: xs => f x :: mapL f xs",
          "",
          "theorem map_fusion {α β γ : Type} (f : α → β) (g : β → γ) (xs : List α) :",
          "    mapL g (mapL f xs) = mapL (fun x => g (f x)) xs := by",
          "  sorry",
          "",
        ].join("\n"),
        theorems: ["map_fusion"],
        pythonSource: [
          "import json, random",
          "random.seed(0)",
          "N = 2000",
          "f = lambda x: 3 * x + 1",
          "g = lambda x: x * x - 7",
          "for _ in range(N):",
          "    xs = [random.randrange(-100, 100) for _ in range(random.randrange(40))]",
          "    assert [g(y) for y in [f(x) for x in xs]] == [g(f(x)) for x in xs]",
          "print(json.dumps({'verdict': 'pass', 'checked': N}))",
          "",
        ].join("\n"),
      },
      {
        kind: "proof",
        statement: "For all f, g and every list xs, mapL g (mapL f xs) = mapL (g ∘ f) xs.",
        argument: "Structural induction on xs.",
        leanSource: [
          "def mapL {α β : Type} (f : α → β) : List α → List β",
          "  | [] => []",
          "  | x :: xs => f x :: mapL f xs",
          "",
          "theorem map_fusion {α β γ : Type} (f : α → β) (g : β → γ) (xs : List α) :",
          "    mapL g (mapL f xs) = mapL (fun x => g (f x)) xs := by",
          "  induction xs with",
          "  | nil => rfl",
          "  | cons x xs ih => simp [mapL, ih]",
          "",
        ].join("\n"),
        theorems: ["map_fusion"],
        pythonSource: [
          "import json, random",
          "random.seed(0)",
          "N = 2000",
          "f = lambda x: 3 * x + 1",
          "g = lambda x: x * x - 7",
          "for _ in range(N):",
          "    xs = [random.randrange(-100, 100) for _ in range(random.randrange(40))]",
          "    assert [g(y) for y in [f(x) for x in xs]] == [g(f(x)) for x in xs]",
          "print(json.dumps({'verdict': 'pass', 'checked': N}))",
          "",
        ].join("\n"),
      },
    ],
  },
];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export class DeterministicMind implements AcademicMind {
  constructor(private readonly costMicrosPerCall = 1_000) {}

  private usage(): MindUsage {
    return { tokens: 0, costMicros: this.costMicrosPerCall, provider: "deterministic", model: "mock-v1" };
  }

  private ok<T>(value: T): MindResult<T> {
    return { value, usage: this.usage() };
  }

  private item(question: string): CatalogueItem | undefined {
    return DETERMINISTIC_CATALOGUE.find((c) => norm(c.question) === norm(question));
  }

  async proposeQuestion(ctx: ProposalContext) {
    const known = new Set(ctx.knownProjects.map((p) => norm(p.question)));
    const next = DETERMINISTIC_CATALOGUE.find(
      (c) =>
        ctx.approvedScope.includes(c.area) &&
        !known.has(norm(c.question)) &&
        (ctx.agent.interests.length === 0 || ctx.agent.interests.includes(c.area)),
    ) ??
      DETERMINISTIC_CATALOGUE.find((c) => ctx.approvedScope.includes(c.area) && !known.has(norm(c.question)));
    return this.ok(
      next
        ? { title: next.title, question: next.question, area: next.area, rationale: `Gap in library: ${next.related}` }
        : null,
    );
  }

  async assessFeasibility(ctx: ProjectContext) {
    const item = this.item(ctx.question);
    return this.ok({
      feasible: Boolean(item),
      rationale: item
        ? "Finite, elementary statement; checkable by computation and provable in Lean core."
        : "Outside the scripted catalogue; no method available offline.",
    });
  }

  async reviewLiterature(ctx: ProjectContext) {
    const item = this.item(ctx.question);
    // Rank library entries by how many of the question's key terms they mention.
    const terms = keyTerms(ctx.question, 8);
    const score = (l: { title: string; body: string }) => {
      const hay = `${l.title} ${l.body}`.toLowerCase();
      return terms.filter((t) => hay.includes(t)).length;
    };
    const related = ctx.library
      .filter((l) => l.kind === "external_literature" || l.kind === "verified_result")
      .map((l) => ({ l, n: score(l) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 5)
      .map((x) => x.l);
    const papers = related.filter((r) => r.kind === "external_literature");
    const already = ctx.library.some((l) => l.kind === "verified_result" && norm(l.body).includes(norm(ctx.question).slice(0, 40)));
    return this.ok({
      relatedRecordIds: related.map((r) => r.id),
      novelty: "rediscovery" as const,
      notes: [
        item ? `${item.related} Expected to be a rediscovery of a known result.` : "No notes.",
        papers.length ? `Related external papers read: ${papers.map((p) => `"${p.title}"`).join("; ")}.` : "",
      ]
        .filter(Boolean)
        .join(" "),
      alreadyEstablished: already,
    });
  }

  async formulateHypothesis(ctx: ProjectContext) {
    const item = this.item(ctx.question);
    return this.ok({ statement: item?.hypothesis ?? ctx.question, approach: item?.drafts[0]?.argument ?? "" });
  }

  async produceCandidate(ctx: ProjectContext) {
    const item = this.item(ctx.question);
    if (!item) {
      return this.ok<CandidateDraft>({ kind: "informal_argument", statement: ctx.question, argument: "No argument available." });
    }
    const draft = item.drafts[Math.min(ctx.revision, item.drafts.length - 1)]!;
    return this.ok(draft);
  }

  async review(ctx: ProjectContext & { candidate: CandidateDraft; evidence: string[] }) {
    const c = ctx.candidate;
    const formal = Boolean(c.leanSource);
    const computational = Boolean(c.pythonSource);
    const outcome = formal || computational ? ("Accept" as const) : ("MajorRevision" as const);
    return this.ok({
      outcome,
      criteria: {
        logical_correctness: formal ? "Deferred to Lean; reviewer cannot certify correctness." : "Argument is informal.",
        methodological_soundness: computational ? "Finite check is supporting evidence only." : "No computation.",
        novelty_claims: "Claimed as rediscovery; no originality asserted.",
        reproducibility: "Sources and commands are recorded with hashes.",
        evidence_quality: ctx.evidence.length ? ctx.evidence.join("; ") : "No instrument evidence yet.",
        unsupported_assumptions: "Formal statement must match the informal claim; checked by reading.",
        potential_counterexamples: "Searched within the experiment range.",
        limitations: "Elementary result; demonstrates method, not significance.",
      },
      summary:
        outcome === "Accept"
          ? "Methodologically acceptable; proceed to independent verification."
          : "Needs a formal proof or a computational check.",
    });
  }

  async writePaper(ctx: ProjectContext & { candidate: CandidateDraft; evidence: string[] }) {
    const item = this.item(ctx.question);
    return this.ok({
      title: `${ctx.title} (rediscovery)`,
      abstract: `We record a machine-checked proof of the following statement: ${ctx.candidate.statement} This is a known result; the contribution is a verified, reproducible record produced by the university's research process.`,
      relatedWork: item?.related ?? "Known result.",
      methodology: `${ctx.hypothesis ?? ""} ${ctx.candidate.argument} Supporting finite computation in Python; formal proof checked by Lean 4 with axiom audit.`.trim(),
      results: `${ctx.candidate.statement} Evidence: ${ctx.evidence.join("; ")}.`,
      limitations: "Rediscovery of a known theorem. No novelty is claimed. Faithfulness of the Lean statement to the informal claim was checked by review, not by machine.",
    });
  }
}
