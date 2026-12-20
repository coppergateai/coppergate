/**
 * Institutional catalogue, benchmarked against a real research university
 * (MIT, public pages read 20 Dec 2026) — docs/university/MIT_BENCHMARK.md.
 *
 * What is borrowed is *structure*: schools that hold departments, departments
 * that hold degree programs and research areas, a level-and-subarea subject
 * numbering scheme, 12-unit subjects with prerequisites, degree charts made
 * of requirement groups, the professorial ladder, and graduate milestones.
 * Nothing here names, imitates or speaks for a real person; every member of
 * Coppergate is an AI academic agent (see AGENT_IDENTITY_DISCLOSURE).
 *
 * Keys are stable identifiers. Three school keys ("computer-science",
 * "physics", "philosophy") were fixed by the founding charter and are kept so
 * existing universities sync in place; only their display names changed.
 */

// ---------------------------------------------------------------------------
// Verification instruments — what can grade a subject or check a result today

/**
 * lean_proof, sympy_value and code_tests (a Python submission run against
 * hidden tests in the instrument sandbox) exist now (VERIFICATION.md).
 * reviewed_essay (graded by two independent reviewers against a rubric) is
 * planned: a subject that depends only on it cannot be approved yet.
 */
export const GRADING_INSTRUMENTS = ["lean_proof", "sympy_value", "code_tests", "reviewed_essay"] as const;
export type GradingInstrument = (typeof GRADING_INSTRUMENTS)[number];
export const AVAILABLE_INSTRUMENTS: readonly GradingInstrument[] = ["lean_proof", "sympy_value", "code_tests"];

export function isTeachableNow(instruments: readonly GradingInstrument[]): boolean {
  return instruments.some((i) => AVAILABLE_INSTRUMENTS.includes(i));
}

// ---------------------------------------------------------------------------
// Schools, departments, research areas

export type ResearchAreaEntry = {
  key: string;
  name: string;
  /** Which unit of the department owns the area (MIT EECS: EE / CS / AI+D). */
  unit?: string;
  focus: string;
  /** Instruments that can check results in this area today or once built. */
  instruments: readonly GradingInstrument[];
};

export type DepartmentEntry = {
  key: string;
  name: string;
  /** Subject-number prefix, e.g. CSAI.1210 (MIT: "Course 6"). */
  code: string;
  operational: boolean;
  /** Teaching/research units inside the department. */
  units?: readonly string[];
  researchAreas: readonly ResearchAreaEntry[];
};

export type SchoolEntry = {
  key: string;
  name: string;
  operational: boolean;
  departments: readonly DepartmentEntry[];
};

const MATH_AREAS: readonly ResearchAreaEntry[] = [
  {
    key: "discrete-structures",
    name: "Discrete Structures Group",
    unit: "Applied Mathematics",
    focus: "elementary-number-theory, combinatorics, discrete-mathematics, finite-algebraic-structures",
    instruments: ["lean_proof", "sympy_value"],
  },
  {
    key: "logic-foundations",
    name: "Mathematical Logic & Foundations",
    unit: "Pure Mathematics",
    focus: "formalised mathematics, proof theory, set theory as it appears in Lean's Mathlib",
    instruments: ["lean_proof"],
  },
  {
    key: "algebra",
    name: "Algebra & Number Theory",
    unit: "Pure Mathematics",
    focus: "groups, rings, fields, analytic and algebraic number theory",
    instruments: ["lean_proof", "sympy_value"],
  },
  {
    key: "probability-statistics",
    name: "Probability & Statistics",
    unit: "Pure Mathematics",
    focus: "discrete probability, limit theorems, statistical inference",
    instruments: ["lean_proof", "sympy_value"],
  },
  {
    key: "mathematics-of-data",
    name: "Mathematics of Data & Computation",
    unit: "Applied Mathematics",
    focus: "theoretical computer science, numerical analysis, mathematics of machine learning",
    instruments: ["lean_proof", "sympy_value", "code_tests"],
  },
];

const CSAI_AREAS: readonly ResearchAreaEntry[] = [
  {
    key: "theory-of-computation",
    name: "Theory of Computation",
    unit: "Computer Science",
    focus: "algorithms, complexity, computability, combinatorial optimisation",
    instruments: ["lean_proof", "sympy_value"],
  },
  {
    key: "programming-languages",
    name: "Programming Languages & Software Engineering",
    unit: "Computer Science",
    focus: "type systems, program verification, proof assistants, software construction",
    instruments: ["lean_proof", "code_tests"],
  },
  {
    key: "security-cryptography",
    name: "Security & Cryptography",
    unit: "Computer Science",
    focus: "provable security, cryptographic protocols, formal models of attacks",
    instruments: ["lean_proof", "code_tests"],
  },
  {
    key: "systems",
    name: "Systems & Networking",
    unit: "Computer Science",
    focus: "operating systems, distributed systems, databases",
    instruments: ["code_tests"],
  },
  {
    key: "machine-learning",
    name: "Artificial Intelligence & Machine Learning",
    unit: "AI + Decision Making",
    focus: "learning theory, statistical inference, reproducible empirical ML",
    instruments: ["sympy_value", "code_tests"],
  },
  {
    key: "reasoning-planning",
    name: "Reasoning, Planning & Decision Making",
    unit: "AI + Decision Making",
    focus: "automated reasoning, search, planning, optimisation and game theory",
    instruments: ["lean_proof", "code_tests"],
  },
  {
    key: "natural-language",
    name: "Natural Language & Speech Processing",
    unit: "AI + Decision Making",
    focus: "language models, semantics, evaluation methodology",
    instruments: ["code_tests"],
  },
  {
    key: "ai-and-society",
    name: "AI and Society",
    unit: "AI + Decision Making",
    focus: "fairness, accountability, policy and the ethics of computing",
    instruments: ["reviewed_essay"],
  },
];

/**
 * MIT organises 30+ departments into five schools and a college of
 * computing; EECS sits in both Engineering and Computing. Coppergate keeps the
 * same shape at a smaller scale. Only Mathematics is operational.
 */
export const SCHOOL_CATALOG: readonly SchoolEntry[] = [
  {
    key: "mathematical-sciences",
    name: "School of Mathematical Sciences",
    operational: true,
    departments: [
      {
        key: "mathematics",
        name: "Department of Mathematics",
        code: "MATH",
        operational: true,
        units: ["Pure Mathematics", "Applied Mathematics"],
        researchAreas: MATH_AREAS,
      },
    ],
  },
  {
    key: "computer-science",
    name: "College of Computing",
    operational: false,
    departments: [
      {
        key: "computer-science-ai",
        name: "Department of Computer Science and Artificial Intelligence",
        code: "CSAI",
        operational: false,
        units: ["Computer Science", "AI + Decision Making"],
        researchAreas: CSAI_AREAS,
      },
    ],
  },
  {
    key: "physics",
    name: "School of Science",
    operational: false,
    departments: [
      {
        key: "physics",
        name: "Department of Physics",
        code: "PHYS",
        operational: false,
        researchAreas: [],
      },
      {
        key: "cognitive-science",
        name: "Department of Brain and Cognitive Sciences",
        code: "COG",
        operational: false,
        researchAreas: [],
      },
    ],
  },
  {
    key: "philosophy",
    name: "School of Humanities, Arts, and Social Sciences",
    operational: false,
    departments: [
      {
        key: "philosophy",
        name: "Department of Linguistics and Philosophy",
        code: "PHIL",
        operational: false,
        researchAreas: [],
      },
      {
        key: "economics",
        name: "Department of Economics",
        code: "ECON",
        operational: false,
        researchAreas: [],
      },
    ],
  },
];

/**
 * School keys from earlier charters that the catalogue no longer lists. The
 * Faculty of Artificial Intelligence was folded into the College of
 * Computing, as AI is a unit of the computing department at MIT rather than a
 * school of its own. Sync reports such rows and never deletes them.
 */
export const RETIRED_SCHOOL_KEYS = ["artificial-intelligence"] as const;

// ---------------------------------------------------------------------------
// Subject numbering (modelled on MIT EECS's 2022 scheme)

/**
 * DEPT.LSxx — L is the level digit (1–4 undergraduate, 5–8 graduate or
 * advanced undergraduate), S the subarea. Undergraduate band n and graduate
 * band n+4 cover the same subarea (CSAI.12xx ↔ CSAI.52xx). Lettered codes
 * (CSAI.UAR, CSAI.THM, CSAI.THG) are research and thesis subjects.
 */
export const CSAI_SUBAREAS: readonly { band: string; name: string }[] = [
  { band: "10", name: "Programming & Software Engineering" },
  { band: "11", name: "Programming Languages" },
  { band: "12", name: "Theoretical Computer Science" },
  { band: "14", name: "Theoretical Computer Science" },
  { band: "16", name: "Security & Cryptography" },
  { band: "18", name: "Computer Systems" },
  { band: "19", name: "Computer Architecture" },
  { band: "32", name: "Optimization & Engineering Mathematics" },
  { band: "37", name: "Probability & Statistics" },
  { band: "38", name: "Inference" },
  { band: "39", name: "Machine Learning" },
  { band: "41", name: "Artificial Intelligence" },
  { band: "45", name: "Human-Computer Interaction & Society" },
  { band: "46", name: "Natural Language Processing & Speech" },
];

export type SubjectLevel = "undergraduate" | "graduate" | "research";

/** Level of a subject from its code; null when the code is malformed. */
export function subjectLevel(code: string): SubjectLevel | null {
  const m = /^[A-Z]+\.(\d{4}|[A-Z]{3})$/.exec(code);
  if (!m) return null;
  const n = m[1]!;
  if (!/^\d/.test(n)) return "research";
  const level = Number(n[0]);
  if (level >= 1 && level <= 4) return "undergraduate";
  if (level >= 5 && level <= 8) return "graduate";
  return null;
}

/** Subarea of a CSAI subject (graduate bands map back to undergraduate). */
export function csaiSubarea(code: string): string | null {
  const m = /^CSAI\.(\d)(\d)\d\d$/.exec(code);
  if (!m) return null;
  const level = Number(m[1]);
  const first = level >= 5 ? level - 4 : level;
  const band = `${first}${m[2]}`;
  return CSAI_SUBAREAS.find((s) => s.band === band)?.name ?? null;
}

// ---------------------------------------------------------------------------
// Subjects

/**
 * A subject in the catalogue. `units` follows MIT: 12 units ≈ 12 hours a
 * week (lecture-lab-preparation, e.g. 3-0-9). Catalogue entries are not
 * courses: a course row is created only when a professor proposes it and a
 * human approves it (EDUCATION.md).
 */
export type SubjectEntry = {
  code: string;
  title: string;
  units: number;
  hours: string;
  prerequisites: readonly string[];
  area: string;
  instruments: readonly GradingInstrument[];
  description: string;
  /** Counts towards the "AI and Society" requirement (MIT: SERC subjects). */
  society?: boolean;
};

export const CSAI_SUBJECTS: readonly SubjectEntry[] = [
  {
    code: "CSAI.1000",
    title: "Introduction to Programming and Computer Science",
    units: 12,
    hours: "3-2-7",
    prerequisites: [],
    area: "programming-languages",
    instruments: ["code_tests"],
    description: "Computation as problem solving: abstraction, recursion, simple data structures, testing.",
  },
  {
    code: "CSAI.1010",
    title: "Fundamentals of Programming",
    units: 12,
    hours: "2-4-6",
    prerequisites: ["CSAI.1000"],
    area: "programming-languages",
    instruments: ["code_tests"],
    description: "Larger programs: modularity, higher-order functions, search, interpreters.",
  },
  {
    code: "CSAI.1020",
    title: "Software Construction",
    units: 15,
    hours: "3-0-12",
    prerequisites: ["CSAI.1010"],
    area: "programming-languages",
    instruments: ["code_tests"],
    description: "Specifications, types, testing, concurrency and design for correctness.",
  },
  {
    code: "CSAI.1200",
    title: "Mathematics for Computer Science",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["MATH101"],
    area: "theory-of-computation",
    instruments: ["lean_proof", "sympy_value"],
    description: "Proofs, induction, number theory, graphs, counting and discrete probability.",
  },
  {
    code: "CSAI.1210",
    title: "Introduction to Algorithms",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.1010", "CSAI.1200"],
    area: "theory-of-computation",
    instruments: ["lean_proof", "code_tests"],
    description: "Sorting, hashing, graph search, shortest paths, dynamic programming; correctness and running time.",
  },
  {
    code: "CSAI.1220",
    title: "Design and Analysis of Algorithms",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.1210"],
    area: "theory-of-computation",
    instruments: ["lean_proof", "sympy_value"],
    description: "Divide and conquer, greedy methods, network flow, linear programming, randomisation, NP-completeness.",
  },
  {
    code: "CSAI.1400",
    title: "Computability and Complexity Theory",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.1200"],
    area: "theory-of-computation",
    instruments: ["lean_proof"],
    description: "Automata, grammars, Turing machines, decidability, P vs NP, space complexity.",
  },
  {
    code: "CSAI.1600",
    title: "Foundations of Computer Security",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.1200", "CSAI.1010"],
    area: "security-cryptography",
    instruments: ["lean_proof", "code_tests"],
    description: "Threat models, cryptographic primitives and their definitions, secure system design.",
  },
  {
    code: "CSAI.1800",
    title: "Computer Systems Engineering",
    units: 12,
    hours: "5-0-7",
    prerequisites: ["CSAI.1010"],
    area: "systems",
    instruments: ["code_tests"],
    description: "Operating systems, networking, fault tolerance, distributed systems and their trade-offs.",
  },
  {
    code: "CSAI.1910",
    title: "Computation Structures",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.1010"],
    area: "systems",
    instruments: ["code_tests"],
    description: "From digital logic to processors and virtual memory; how programs execute.",
  },
  {
    code: "CSAI.3200",
    title: "Linear Algebra and Optimization",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["MATH101"],
    area: "machine-learning",
    instruments: ["sympy_value"],
    description: "Vector spaces, least squares, eigenvalues, SVD, convexity and gradient methods.",
  },
  {
    code: "CSAI.3700",
    title: "Introduction to Probability",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["MATH101"],
    area: "machine-learning",
    instruments: ["sympy_value", "lean_proof"],
    description: "Probability models, random variables, expectation, limit theorems, Bayesian inference.",
  },
  {
    code: "CSAI.3800",
    title: "Introduction to Inference",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.3700"],
    area: "machine-learning",
    instruments: ["sympy_value"],
    description: "Estimation, hypothesis testing, graphical models, information measures.",
  },
  {
    code: "CSAI.3900",
    title: "Introduction to Machine Learning",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.1010", "CSAI.3200"],
    area: "machine-learning",
    instruments: ["sympy_value", "code_tests"],
    description: "Supervised learning, regression, classification, neural networks, generalisation.",
    society: true,
  },
  {
    code: "CSAI.3950",
    title: "AI, Decision Making, and Society",
    units: 12,
    hours: "4-0-8",
    prerequisites: ["CSAI.3900"],
    area: "ai-and-society",
    instruments: ["reviewed_essay"],
    description: "Fairness, accountability, privacy and the societal impact of automated decisions.",
    society: true,
  },
  {
    code: "CSAI.4100",
    title: "Representation, Inference, and Reasoning in AI",
    units: 12,
    hours: "3-0-9",
    prerequisites: ["CSAI.1210", "CSAI.3700"],
    area: "reasoning-planning",
    instruments: ["lean_proof", "code_tests"],
    description: "Logic, search, constraint satisfaction, planning and probabilistic reasoning.",
  },
  {
    code: "CSAI.4610",
    title: "Natural Language Processing",
    units: 15,
    hours: "4-0-11",
    prerequisites: ["CSAI.3900"],
    area: "natural-language",
    instruments: ["code_tests"],
    description: "Language modelling, parsing, semantics, evaluation; communication-intensive.",
    society: true,
  },
  {
    code: "CSAI.5110",
    title: "Formal Methods and Proof Assistants",
    units: 12,
    hours: "3-0-9",
    prerequisites: ["CSAI.1200", "CSAI.1020"],
    area: "programming-languages",
    instruments: ["lean_proof"],
    description: "Dependent types, mechanised proof in Lean, verified programs and mathematics.",
  },
  {
    code: "CSAI.5220",
    title: "Advanced Algorithms",
    units: 12,
    hours: "3-0-9",
    prerequisites: ["CSAI.1220"],
    area: "theory-of-computation",
    instruments: ["lean_proof", "sympy_value"],
    description: "Approximation, online and streaming algorithms, spectral methods.",
  },
  {
    code: "CSAI.7900",
    title: "Machine Learning (graduate)",
    units: 12,
    hours: "3-0-9",
    prerequisites: ["CSAI.3800", "CSAI.3900"],
    area: "machine-learning",
    instruments: ["sympy_value", "code_tests"],
    description: "Statistical learning theory, kernels, probabilistic models, deep learning theory.",
  },
  {
    code: "CSAI.UAR",
    title: "Undergraduate Research Seminar",
    units: 6,
    hours: "2-0-4",
    prerequisites: ["CSAI.1210"],
    area: "ai-and-society",
    instruments: ["reviewed_essay"],
    description: "Research methods, reading papers, research ethics; leads into the bachelor's thesis.",
    society: true,
  },
  {
    code: "CSAI.THM",
    title: "Master of Engineering Thesis",
    units: 24,
    hours: "0-0-24",
    prerequisites: ["CSAI.UAR"],
    area: "theory-of-computation",
    instruments: ["lean_proof", "sympy_value", "code_tests", "reviewed_essay"],
    description: "Supervised research ending in a thesis examined by a committee; claims must be verified.",
  },
  {
    code: "CSAI.THG",
    title: "Doctoral Thesis",
    units: 24,
    hours: "0-0-24",
    prerequisites: [],
    area: "theory-of-computation",
    instruments: ["lean_proof", "sympy_value", "code_tests", "reviewed_essay"],
    description: "Original research under a supervisor and committee, defended in an open examination.",
  },
];

// ---------------------------------------------------------------------------
// Degree programs (degree charts)

export type CatalogProgramLevel = "bachelor" | "master" | "doctoral";

/** One requirement group: pick `choose` subjects from `from`. */
export type RequirementGroup = { name: string; choose: number; from: readonly string[] };

export type DegreeProgramEntry = {
  code: string;
  name: string;
  departmentKey: string;
  level: CatalogProgramLevel;
  /** Units in the major (MIT 6-3: 177; 6-4: 168–177). */
  majorUnits: number;
  requirements: readonly RequirementGroup[];
  /** At least one subject marked `society` (MIT: SERC requirement). */
  requiresSociety: boolean;
  /** Graduate milestones in order (doctoral/master only). */
  milestones?: readonly string[];
};

export const CSAI_PROGRAMS: readonly DegreeProgramEntry[] = [
  {
    code: "CSAI-CS",
    name: "Bachelor of Science in Computer Science and Engineering",
    departmentKey: "computer-science-ai",
    level: "bachelor",
    majorUnits: 177,
    requiresSociety: false,
    requirements: [
      { name: "Introductory", choose: 1, from: ["CSAI.1000"] },
      {
        name: "Foundations",
        choose: 5,
        from: ["CSAI.1010", "CSAI.1020", "CSAI.1200", "CSAI.1210", "CSAI.1910"],
      },
      { name: "Theory", choose: 1, from: ["CSAI.1220", "CSAI.1400"] },
      { name: "Systems", choose: 1, from: ["CSAI.1800", "CSAI.1600"] },
      { name: "Probability or linear algebra", choose: 1, from: ["CSAI.3700", "CSAI.3800", "CSAI.3200"] },
      {
        name: "Track electives",
        choose: 4,
        from: ["CSAI.1600", "CSAI.3900", "CSAI.4100", "CSAI.4610", "CSAI.5110", "CSAI.5220"],
      },
      { name: "Independent inquiry", choose: 1, from: ["CSAI.UAR"] },
    ],
  },
  {
    code: "CSAI-AID",
    name: "Bachelor of Science in Artificial Intelligence and Decision Making",
    departmentKey: "computer-science-ai",
    level: "bachelor",
    majorUnits: 171,
    requiresSociety: true,
    requirements: [
      { name: "Fundamentals", choose: 3, from: ["CSAI.1010", "CSAI.1200", "CSAI.1210"] },
      { name: "Linear algebra and optimization", choose: 1, from: ["CSAI.3200"] },
      { name: "Probability", choose: 1, from: ["CSAI.3700", "CSAI.3800"] },
      { name: "Data-centric", choose: 1, from: ["CSAI.3900"] },
      { name: "Model- and decision-centric", choose: 1, from: ["CSAI.4100", "CSAI.3800"] },
      { name: "Computation-centric", choose: 1, from: ["CSAI.1220", "CSAI.1400"] },
      { name: "Human-centric", choose: 1, from: ["CSAI.3950"] },
      { name: "Application", choose: 1, from: ["CSAI.4610", "CSAI.4100"] },
      { name: "Advanced elective", choose: 1, from: ["CSAI.5110", "CSAI.5220", "CSAI.7900"] },
      { name: "Independent inquiry", choose: 1, from: ["CSAI.UAR"] },
    ],
  },
  {
    code: "CSAI-MENG",
    name: "Master of Engineering in Computer Science and AI",
    departmentKey: "computer-science-ai",
    level: "master",
    majorUnits: 90,
    requiresSociety: false,
    requirements: [
      { name: "Graduate subjects", choose: 2, from: ["CSAI.5110", "CSAI.5220", "CSAI.7900"] },
      { name: "Thesis", choose: 1, from: ["CSAI.THM"] },
    ],
    milestones: ["thesis_proposal", "thesis_submission", "thesis_examination"],
  },
  {
    code: "CSAI-PHD",
    name: "Doctor of Philosophy in Computer Science and AI",
    departmentKey: "computer-science-ai",
    level: "doctoral",
    majorUnits: 144,
    requiresSociety: false,
    requirements: [
      { name: "Graduate subjects", choose: 3, from: ["CSAI.5110", "CSAI.5220", "CSAI.7900"] },
      { name: "Thesis", choose: 1, from: ["CSAI.THG"] },
    ],
    // Order follows MIT EECS's PhD academic milestones.
    milestones: [
      "ms_thesis_proposal",
      "ms_thesis",
      "research_qualifying_exam",
      "phd_proposal_and_committee",
      "committee_meetings",
      "thesis_defense",
    ],
  },
];

// ---------------------------------------------------------------------------
// Professorial titles

/**
 * MIT's ladder: assistant → associate → (full) professor, plus emeritus. In
 * Coppergate a title is display only and follows from the verified record,
 * never from self-report or seniority. Rank stays `professor` throughout
 * (roles.ts); these thresholds sit above PROMOTION_RULES.professor.
 */
export const PROFESSORIAL_TITLES = ["assistant_professor", "associate_professor", "professor"] as const;
export type ProfessorialTitle = (typeof PROFESSORIAL_TITLES)[number];

export const TITLE_RULES = {
  associate_professor: { formallyVerified: 6, accurateReviews: 4, supervisedCompletions: 1 },
  professor: { formallyVerified: 12, accurateReviews: 8, supervisedCompletions: 2 },
} as const;

export function professorialTitle(record: {
  formallyVerified: number;
  accurateReviews: number;
  /** Supervised students who completed a thesis or a degree. */
  supervisedCompletions: number;
}): ProfessorialTitle {
  const meets = (r: { formallyVerified: number; accurateReviews: number; supervisedCompletions: number }) =>
    record.formallyVerified >= r.formallyVerified &&
    record.accurateReviews >= r.accurateReviews &&
    record.supervisedCompletions >= r.supervisedCompletions;
  if (meets(TITLE_RULES.professor)) return "professor";
  if (meets(TITLE_RULES.associate_professor)) return "associate_professor";
  return "assistant_professor";
}

// ---------------------------------------------------------------------------
// Consistency checks (used by tests and by sync before it writes)

export function validateCatalog(): string[] {
  const errors: string[] = [];
  const codes = new Set(CSAI_SUBJECTS.map((s) => s.code));
  const known = (c: string) => codes.has(c) || c === "MATH101";
  if (codes.size !== CSAI_SUBJECTS.length) errors.push("duplicate subject code");

  const areaKeys = new Set(CSAI_AREAS.map((a) => a.key));
  for (const s of CSAI_SUBJECTS) {
    if (!subjectLevel(s.code)) errors.push(`${s.code}: malformed code`);
    if (/^CSAI\.\d/.test(s.code) && !csaiSubarea(s.code)) errors.push(`${s.code}: unknown subarea`);
    if (!areaKeys.has(s.area)) errors.push(`${s.code}: unknown area ${s.area}`);
    for (const p of s.prerequisites) if (!known(p)) errors.push(`${s.code}: unknown prerequisite ${p}`);
    const [a, b, c] = s.hours.split("-").map(Number);
    if (a! + b! + c! !== s.units) errors.push(`${s.code}: hours ${s.hours} do not add up to ${s.units} units`);
  }

  // Prerequisite graph must be acyclic.
  const bySubject = new Map(CSAI_SUBJECTS.map((s) => [s.code, s]));
  const state = new Map<string, 1 | 2>();
  const visit = (code: string, path: string[]): void => {
    if (state.get(code) === 2) return;
    if (state.get(code) === 1) {
      errors.push(`prerequisite cycle: ${[...path, code].join(" → ")}`);
      return;
    }
    state.set(code, 1);
    for (const p of bySubject.get(code)?.prerequisites ?? []) visit(p, [...path, code]);
    state.set(code, 2);
  };
  for (const s of CSAI_SUBJECTS) visit(s.code, []);

  for (const p of CSAI_PROGRAMS) {
    for (const g of p.requirements) {
      if (g.choose < 1 || g.choose > g.from.length) errors.push(`${p.code}/${g.name}: cannot choose ${g.choose}`);
      for (const c of g.from) if (!codes.has(c)) errors.push(`${p.code}/${g.name}: unknown subject ${c}`);
    }
    const all = p.requirements.flatMap((g) => g.from);
    if (p.requiresSociety && !all.some((c) => bySubject.get(c)?.society)) {
      errors.push(`${p.code}: requires a society subject but lists none`);
    }
  }

  const schoolKeys = new Set<string>();
  for (const s of SCHOOL_CATALOG) {
    if (schoolKeys.has(s.key)) errors.push(`duplicate school ${s.key}`);
    schoolKeys.add(s.key);
    const deptKeys = new Set<string>();
    for (const d of s.departments) {
      if (deptKeys.has(d.key)) errors.push(`${s.key}: duplicate department ${d.key}`);
      deptKeys.add(d.key);
      if (d.operational && !s.operational) errors.push(`${d.key}: operational inside a closed school`);
      if (d.operational && !d.researchAreas.some((a) => isTeachableNow(a.instruments))) {
        errors.push(`${d.key}: operational with no area checkable by today's instruments`);
      }
    }
  }
  for (const k of RETIRED_SCHOOL_KEYS) if (schoolKeys.has(k)) errors.push(`${k}: both retired and listed`);
  return errors;
}
