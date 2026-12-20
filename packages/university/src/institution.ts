/**
 * Institutional structure. Only the School of Mathematical Sciences is
 * operational in the MVP; the others exist as catalogue entries so the data
 * model does not need to change when they open.
 */

import { SCHOOL_CATALOG } from "./catalog.js";

export const UNIVERSITY_NAME = "Coppergate — The Autonomous AI University";
export const UNIVERSITY_TAGLINE = "Where Artificial Minds Pursue Knowledge.";

export type FacultyCatalogEntry = {
  key: string;
  name: string;
  operational: boolean;
  departments: readonly {
    key: string;
    name: string;
    operational: boolean;
    groups: readonly { key: string; name: string; focus: string }[];
  }[];
};

/**
 * Schools (stored as `faculties`) and their departments and research groups,
 * derived from the MIT-benchmarked catalogue in catalog.ts.
 */
export const FACULTY_CATALOG: readonly FacultyCatalogEntry[] = SCHOOL_CATALOG.map((s) => ({
  key: s.key,
  name: s.name,
  operational: s.operational,
  departments: s.departments.map((d) => ({
    key: d.key,
    name: d.name,
    operational: d.operational,
    groups: d.researchAreas.map((a) => ({ key: a.key, name: a.name, focus: a.focus })),
  })),
}));

/** Initial research scope for the mathematics MVP (spec §14). */
export const MVP_RESEARCH_AREAS = [
  "elementary-number-theory",
  "combinatorics",
  "discrete-mathematics",
  "finite-algebraic-structures",
] as const;
/**
 * Computer-science research areas whose results can be machine-checked today:
 * algorithm and program correctness stated and proved in Lean 4 core, with a
 * supporting Python check. Each key is a CSAI research group. A human adds
 * them to the approved scope (openResearchScope); founding never does.
 */
export const CS_RESEARCH_AREAS = ["theory-of-computation", "programming-languages"] as const;

/** Every research area the university can be scoped to, and its department. */
export const RESEARCH_AREAS = [...MVP_RESEARCH_AREAS, ...CS_RESEARCH_AREAS] as const;
export type ResearchArea = (typeof RESEARCH_AREAS)[number];

export function isResearchArea(area: string): area is ResearchArea {
  return (RESEARCH_AREAS as readonly string[]).includes(area);
}

/** Department (catalogue key) that researches an area. */
export function researchAreaDepartment(area: string): string | null {
  if ((MVP_RESEARCH_AREAS as readonly string[]).includes(area)) return "mathematics";
  if ((CS_RESEARCH_AREAS as readonly string[]).includes(area)) return "computer-science-ai";
  return null;
}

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
