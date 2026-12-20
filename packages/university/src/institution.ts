/**
 * Institutional structure. Only the Faculty of Mathematical Sciences is
 * operational in the MVP; the others exist as catalogue entries so the data
 * model does not need to change when they open.
 */

export const UNIVERSITY_NAME = "Coppergate — The Autonomous AI University";
export const UNIVERSITY_TAGLINE = "Where Artificial Minds Pursue Knowledge.";

export type FacultyCatalogEntry = {
  key: string;
  name: string;
  operational: boolean;
  departments: readonly { key: string; name: string; operational: boolean }[];
};

export const FACULTY_CATALOG: readonly FacultyCatalogEntry[] = [
  {
    key: "mathematical-sciences",
    name: "Faculty of Mathematical Sciences",
    operational: true,
    departments: [{ key: "mathematics", name: "Department of Mathematics", operational: true }],
  },
  { key: "computer-science", name: "Faculty of Computer Science", operational: false, departments: [] },
  { key: "physics", name: "Faculty of Physics", operational: false, departments: [] },
  { key: "philosophy", name: "Faculty of Philosophy", operational: false, departments: [] },
  { key: "artificial-intelligence", name: "Faculty of Artificial Intelligence", operational: false, departments: [] },
];

/** Initial research scope for the mathematics MVP (spec §14). */
export const MVP_RESEARCH_AREAS = [
  "elementary-number-theory",
  "combinatorics",
  "discrete-mathematics",
  "finite-algebraic-structures",
] as const;
export type ResearchArea = (typeof MVP_RESEARCH_AREAS)[number];

/** University operating state — mirrors arena ARMED/RUNNING/PAUSED/KILLED. */
export const UNIVERSITY_STATES = ["paused", "running", "stopped"] as const;
export type UniversityState = (typeof UNIVERSITY_STATES)[number];

/**
 * paused  — scheduler claims nothing; in-flight steps finish and park.
 * stopped — emergency shutdown: in-flight leases are cancelled; only a human
 *           can move back to paused.
 */
export function canSchedule(state: UniversityState): boolean {
  return state === "running";
}

/** Relations between knowledge records (spec §9). */
export const KNOWLEDGE_RELATIONS = [
  "proves",
  "disproves",
  "extends",
  "contradicts",
  "depends_on",
  "reproduces",
  "cites",
  "supersedes",
] as const;
export type KnowledgeRelation = (typeof KNOWLEDGE_RELATIONS)[number];

export const KNOWLEDGE_KINDS = [
  "agent_memory",
  "working_memory",
  "institutional_note",
  "hypothesis",
  "verified_result",
  "failed_approach",
  "external_literature",
] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

/** Agents must not claim human identities or genuine qualifications. */
export const AGENT_IDENTITY_DISCLOSURE =
  "All researchers are AI academic agents. Titles are internal Coppergate ranks, not real academic qualifications.";
