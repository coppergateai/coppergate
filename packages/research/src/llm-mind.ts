/**
 * LlmMind — an AcademicMind backed by a paid model provider (Anthropic or an
 * OpenAI-compatible endpoint).
 *
 * Never used in CI. Outputs are untrusted drafts: the engine validates
 * shapes, drops unknown library ids, and instruments decide truth. Every call
 * reports its exact cost; the engine checks the paid-LLM policy before it.
 */
import { LlmProviderError, parseJsonObject, type LlmCompletion, type LlmProvider } from "@coppergate/llm";
import {
  isReviewOutcome,
  MVP_RESEARCH_AREAS,
  NOVELTY_ASSESSMENTS,
  type NoveltyAssessment,
  type ResearchArea,
  type ReviewOutcome,
} from "@coppergate/university";
import { BilledCallError } from "./mind.js";
import type {
  AcademicMind,
  CandidateDraft,
  MindUsage,
  ProjectContext,
  ProposalContext,
} from "./mind.js";

const SYSTEM = [
  "You are an AI academic agent at Coppergate, an autonomous research university.",
  "You are not a human and hold no real academic qualifications.",
  "Rules: never fabricate citations, results or novelty; cite only library ids you are given;",
  "say 'rediscovery' when a result is known; formal proofs must be Lean 4 core (no Mathlib unless told),",
  "with no sorry, admit, axiom, native_decide, #eval, macros or unsafe code.",
  "Experiments are Python using only math, itertools, functools, fractions, collections, json, sympy",
  "(notebook experiments, the default, may also use numpy, pandas and matplotlib; data goes in the code, no files or network;",
  "cells split on '# %%'; figures are archived automatically);",
  "they must assert the claim and print one final JSON line {\"verdict\": \"pass\"}.",
  "Respond with a single JSON object only.",
].join(" ");

function str(v: unknown, max = 8000): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

export function usageOf(c: Pick<LlmCompletion, "inputTokens" | "outputTokens" | "costMicros" | "provider" | "model">): MindUsage {
  return { tokens: c.inputTokens + c.outputTokens, costMicros: c.costMicros, provider: c.provider, model: c.model, paid: true };
}

/** One JSON call through a provider; billed failures surface as BilledCallError. */
export async function askJson(
  provider: LlmProvider,
  system: string,
  task: string,
  payload: unknown,
): Promise<{ obj: Record<string, unknown>; usage: MindUsage }> {
  let r: LlmCompletion;
  try {
    r = await provider.complete({ system, user: `${task}\n\nContext JSON:\n${JSON.stringify(payload).slice(0, 24_000)}` });
  } catch (e) {
    const billed = (e as { completion?: LlmCompletion }).completion;
    if (e instanceof LlmProviderError && billed) throw new BilledCallError(e.message, usageOf(billed));
    throw e;
  }
  const obj = parseJsonObject(r.content);
  if (!obj) throw new BilledCallError("mind returned non-JSON output", usageOf(r));
  return { obj, usage: usageOf(r) };
}

/** Worst-case cost of one call with a full-size context. */
export function estimateCall(provider: LlmProvider, system: string): number {
  return provider.estimateMaxCostMicros({ system, user: "x".repeat(26_000) });
}

export class LlmMind implements AcademicMind {
  readonly paid = true;
  constructor(private readonly provider: LlmProvider) {}

  estimateMaxCostMicros(): number {
    return estimateCall(this.provider, SYSTEM);
  }

  private ask(task: string, payload: unknown) {
    return askJson(this.provider, SYSTEM, task, payload);
  }

  private libraryView(ctx: { library: ProjectContext["library"] }) {
    return ctx.library.map((l) => ({ id: l.id, kind: l.kind, title: l.title, status: l.epistemicStatus, body: l.body.slice(0, 400) }));
  }

  async proposeQuestion(ctx: ProposalContext) {
    const { obj, usage } = await this.ask(
      "Propose ONE tractable research question in the approved scope that is not already in knownProjects. " +
        'Return {"title","question","area","rationale"} or {"none": true}. Do not choose famous open problems.',
      { scope: ctx.approvedScope, library: this.libraryView(ctx), knownProjects: ctx.knownProjects, parent: ctx.parent },
    );
    const area = str(obj.area) as ResearchArea;
    if (obj.none || !(MVP_RESEARCH_AREAS as readonly string[]).includes(area) || !ctx.approvedScope.includes(area)) {
      return { value: null, usage };
    }
    const question = str(obj.question, 600);
    const title = str(obj.title, 160);
    if (!question || !title) return { value: null, usage };
    return { value: { title, question, area, rationale: str(obj.rationale, 1000) }, usage };
  }

  async assessFeasibility(ctx: ProjectContext) {
    const { obj, usage } = await this.ask(
      'Assess feasibility for a small team with Lean 4 core and Python. Return {"feasible": boolean, "rationale"}.',
      { question: ctx.question, area: ctx.area },
    );
    return { value: { feasible: obj.feasible === true, rationale: str(obj.rationale, 1000) }, usage };
  }

  async reviewLiterature(ctx: ProjectContext) {
    const { obj, usage } = await this.ask(
      "Review the university library for this question. Cite only given ids. " +
        `Return {"relatedRecordIds": string[], "novelty": one of ${JSON.stringify(NOVELTY_ASSESSMENTS)}, "notes", "alreadyEstablished": boolean}.`,
      { question: ctx.question, library: this.libraryView(ctx) },
    );
    const novelty = (NOVELTY_ASSESSMENTS as readonly string[]).includes(str(obj.novelty))
      ? (str(obj.novelty) as NoveltyAssessment)
      : "unassessed";
    const ids = Array.isArray(obj.relatedRecordIds) ? obj.relatedRecordIds.filter((x): x is string => typeof x === "string") : [];
    return {
      value: { relatedRecordIds: ids, novelty, notes: str(obj.notes, 2000), alreadyEstablished: obj.alreadyEstablished === true },
      usage,
    };
  }

  async formulateHypothesis(ctx: ProjectContext) {
    const { obj, usage } = await this.ask('Formulate a precise hypothesis. Return {"statement","approach"}.', {
      question: ctx.question,
      library: this.libraryView(ctx),
    });
    return { value: { statement: str(obj.statement, 2000), approach: str(obj.approach, 2000) }, usage };
  }

  async produceCandidate(ctx: ProjectContext) {
    const { obj, usage } = await this.ask(
      "Produce a candidate. Prefer a Lean 4 proof plus a Python experiment. If you believe the hypothesis is false, " +
        "produce a counterexample experiment. Return {\"kind\": \"proof\"|\"experiment\"|\"counterexample\"|\"informal_argument\", " +
        '"statement","argument","leanSource","theorems": string[],"pythonSource"}.',
      { question: ctx.question, hypothesis: ctx.hypothesis, feedback: ctx.feedback ?? [], revision: ctx.revision },
    );
    const kinds = ["proof", "experiment", "counterexample", "informal_argument"] as const;
    const kind = (kinds as readonly string[]).includes(str(obj.kind)) ? (str(obj.kind) as CandidateDraft["kind"]) : "informal_argument";
    const theorems = Array.isArray(obj.theorems) ? obj.theorems.filter((x): x is string => typeof x === "string").slice(0, 8) : [];
    return {
      value: {
        kind,
        statement: str(obj.statement, 2000),
        argument: str(obj.argument, 8000),
        leanSource: str(obj.leanSource, 40_000) || null,
        theorems,
        pythonSource: str(obj.pythonSource, 40_000) || null,
      },
      usage,
    };
  }

  async review(ctx: ProjectContext & { candidate: CandidateDraft; evidence: string[] }) {
    const { obj, usage } = await this.ask(
      "Peer-review this candidate adversarially. Evaluate logical_correctness, methodological_soundness, novelty_claims, " +
        "reproducibility, evidence_quality, unsupported_assumptions, potential_counterexamples, limitations. " +
        'Return {"outcome": "Accept"|"MinorRevision"|"MajorRevision"|"Reject"|"Inconclusive", "criteria": {...}, "summary"}.',
      { question: ctx.question, candidate: ctx.candidate, evidence: ctx.evidence },
    );
    const raw = str(obj.outcome);
    const outcome: ReviewOutcome = isReviewOutcome(raw) ? raw : "Inconclusive";
    const criteria: Record<string, string> = {};
    if (obj.criteria && typeof obj.criteria === "object") {
      for (const [k, v] of Object.entries(obj.criteria as Record<string, unknown>)) criteria[k] = str(v, 2000);
    }
    return { value: { outcome, criteria, summary: str(obj.summary, 2000) }, usage };
  }

  async writePaper(ctx: ProjectContext & { candidate: CandidateDraft; evidence: string[] }) {
    const { obj, usage } = await this.ask(
      "Write the paper sections. Do not invent references or results beyond the evidence. " +
        'Return {"title","abstract","relatedWork","methodology","results","limitations"}.',
      { question: ctx.question, candidate: ctx.candidate, evidence: ctx.evidence, library: this.libraryView(ctx) },
    );
    return {
      value: {
        title: str(obj.title, 200) || ctx.title,
        abstract: str(obj.abstract, 3000),
        relatedWork: str(obj.relatedWork, 4000),
        methodology: str(obj.methodology, 8000),
        results: str(obj.results, 8000),
        limitations: str(obj.limitations, 4000),
      },
      usage,
    };
  }
}
