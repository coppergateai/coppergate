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
