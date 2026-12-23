/**
 * Autonomous research engine — one persisted step per scheduler claim.
 *
 * Restart safety: every step starts from the persisted state, does at most one
 * transition, and only writes while holding the project lease. A crash loses
 * at most the in-flight step, which is retried after the lease expires.
 */
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import {
  academicAgents,
  addKnowledgeRecord,
  addProjectMember,
  aggregateReviewsForCandidate,
  allocateGrant,
  appendResearchEvent,
  canSpend,
  claimNextResearchStep,
  countActiveResearch,
  deriveCandidateStatus,
  getFacultyGrant,
  getProjectGrant,
  getUniversity,
  importExternalPaper,
  listCandidates,
  listPeerReviews,
  listVerificationRuns,
  proposeResearchProject,
  publishResearch,
  recordGrantSpend,
  recordPeerReview,
  recordVerificationRun,
  releaseResearchLease,
  researchEvents,
  grantLedger,
  researchProjects,
  researchTransitions,
  reviewAgentRank,
  searchKnowledge,
  setAgentActivity,
  setCandidateStatus,
  submitCandidate,
  transitionResearchProject,
  departments,
  type AcademicAgentRow,
  type Database,
  type ResearchCandidateRow,
  type ResearchProjectRow,
  type University,
} from "@coppergate/db";
import type { InstrumentResult, LeanInput, NotebookInput, PythonInput, ScientificInstrument } from "@coppergate/instruments";
import {
  DEFAULT_RESEARCH_LIMITS,
  epistemicRank,
  finalDecision,
  formatCitation,
  isDiminishingReturn,
  readPaper,
  isResearchState,
  researchAreaDepartment,
  type NoveltyAssessment,
  type ResearchLimits,
  type ResearchState,
  type VerificationStatus,
} from "@coppergate/university";
import { BilledCallError, type CandidateDraft, type LibraryEntry, type MindAgent, type MindResolver, type MindUsage, type PaidCapable, type ProjectContext } from "./mind.js";
import { LlmBudgetError, type PaidLlmGuard } from "./paid-llm.js";
import { searchForQuestion, type LiteratureSource } from "./literature.js";

export type EngineDeps = {
  db: Database;
  mindFor: MindResolver;
  lean: ScientificInstrument<LeanInput>;
  python: ScientificInstrument<PythonInput>;
  /**
   * When set, Python experiments run as Jupyter/Colab notebooks (cells split on
   * `# %%`) and the executed notebook is archived. Same evidence protocol.
   */
  notebook?: ScientificInstrument<NotebookInput>;
  /** When set, literature review first searches this index for real papers. */
  literature?: LiteratureSource;
  /** Papers imported per literature search (default 5). */
  literatureMax?: number;
  workerId: string;
  leaseMs?: number;
  now?: () => Date;
  /** Charged per second of instrument wall time. */
  instrumentMicrosPerSecond?: number;
  /** Grant allocated to each approved project. */
  projectGrantMicros?: number;
  /** Minimum time between two proposals by the same paid-model agent (default 7 days). */
  paidProposalIntervalMs?: number;
  /** Required for agents on paid providers; without it paid minds never run. */
  paidLlm?: PaidLlmGuard;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
};

export class GrantExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GrantExhaustedError";
  }
}
/** Transient failure: retry the same step later (provider outage, instrument error). */
export class RetryableStepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryableStepError";
  }
}
/** Step cannot proceed until something external changes (e.g. needs an approver). */
export class WaitError extends Error {
  constructor(message: string, readonly delayMs: number) {
    super(message);
    this.name = "WaitError";
  }
}

const SYSTEM = "system:research-engine";

/** A paid-model agent proposes at most one new question per week. */
export const PAID_PROPOSAL_INTERVAL_MS = 7 * 24 * 60 * 60_000;

/** Paid minds need the guard and an open budget; otherwise the step waits. */
export async function checkPaidLlm(deps: { paidLlm?: PaidLlmGuard }, universityId: string, mind: PaidCapable): Promise<void> {
  if (!mind.paid) return;
  if (!deps.paidLlm) throw new WaitError("paid LLM guard is not configured", 6 * 60 * 60_000);
  try {
    await deps.paidLlm.check(universityId, mind.estimateMaxCostMicros?.() ?? 1);
  } catch (e) {
    if (e instanceof LlmBudgetError) throw new WaitError(`Paid LLM blocked: ${e.message}`, 6 * 60 * 60_000);
    throw e;
  }
}

function limitsOf(u: University): ResearchLimits {
  return { ...DEFAULT_RESEARCH_LIMITS, ...(u.limits as Partial<ResearchLimits>) };
}

function toMindAgent(a: AcademicAgentRow): MindAgent {
  return {
    id: a.id,
    name: a.name,
    role: a.role,
    rank: a.rank,
    provider: a.provider,
    model: a.model,
    interests: a.researchInterests,
  };
}

async function activeAgents(db: Database, universityId: string): Promise<AcademicAgentRow[]> {
  return db
    .select()
    .from(academicAgents)
    .where(and(eq(academicAgents.universityId, universityId), eq(academicAgents.status, "active")))
    .orderBy(asc(academicAgents.name));
}

async function library(db: Database, universityId: string): Promise<LibraryEntry[]> {
  const rows = await searchKnowledge(db, {
    universityId,
    kinds: ["verified_result", "failed_approach", "external_literature", "hypothesis"],
    limit: 40,
  });
  return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, epistemicStatus: r.epistemicStatus }));
}

function summariseRun(r: { tool: string; toolVersion: string; status: string; failureReasons: string[] }): string {
  return `${r.tool} ${r.toolVersion}: ${r.status}${r.failureReasons.length ? ` (${r.failureReasons.slice(0, 3).join("; ")})` : ""}`;
}

function draftOf(c: ResearchCandidateRow): CandidateDraft {
  return {
    kind: c.kind as CandidateDraft["kind"],
    statement: c.statement,
    argument: stripTheorems(c.argument),
    leanSource: c.leanSource,
    pythonSource: c.pythonSource,
    theorems: [],
  };
}

/** Theorem names are kept in the candidate's argument trailer to avoid a schema change. */
const THEOREMS_TAG = "\n\n[theorems] ";
function withTheorems(argument: string, theorems: string[] | undefined): string {
  return theorems?.length ? `${argument}${THEOREMS_TAG}${theorems.join(" ")}` : argument;
}
function stripTheorems(argument: string): string {
  const i = argument.lastIndexOf(THEOREMS_TAG);
  return i < 0 ? argument : argument.slice(0, i);
}
export function theoremsOf(c: ResearchCandidateRow): string[] {
  const i = c.argument.lastIndexOf(THEOREMS_TAG);
  return i < 0 ? [] : c.argument.slice(i + THEOREMS_TAG.length).trim().split(/\s+/).filter(Boolean);
}

class Step {
  constructor(
    readonly deps: EngineDeps,
    readonly university: University,
    readonly project: ResearchProjectRow,
    readonly agents: AcademicAgentRow[],
  ) {}

  get db() {
    return this.deps.db;
  }
  get limits() {
    return limitsOf(this.university);
  }

  agent(id: string | null | undefined): AcademicAgentRow | undefined {
    return id ? this.agents.find((a) => a.id === id) : undefined;
  }

  pick(roles: string[], exclude: (string | null | undefined)[] = []): AcademicAgentRow | undefined {
    for (const role of roles) {
      const a = this.agents.find((x) => x.role === role && !exclude.includes(x.id));
      if (a) return a;
    }
    return undefined;
  }

  /**
   * Like pick, but for a question proposed by a paid-model agent it prefers a
   * paid-model judge: a deterministic mind only knows its scripted catalogue
   * and would reject any question outside it as infeasible or unknown.
   */
  pickJudge(roles: string[], exclude: (string | null | undefined)[] = []): AcademicAgentRow | undefined {
    const proposer = this.agent(this.project.proposerAgentId);
    const isPaid = (a: AcademicAgentRow) => this.deps.mindFor(toMindAgent(a)).paid === true;
    if (proposer && isPaid(proposer)) {
      for (const role of roles) {
        const a = this.agents.find((x) => x.role === role && !exclude.includes(x.id) && isPaid(x));
        if (a) return a;
      }
    }
    return this.pick(roles, exclude);
  }

  async event(kind: string, summary: string, agentId?: string | null, payload?: Record<string, unknown>) {
    await appendResearchEvent(this.db, {
      universityId: this.university.id,
      projectId: this.project.id,
      agentId: agentId ?? null,
      kind,
      summary,
      payload,
    });
  }

  async move(to: ResearchState, opts: Parameters<typeof transitionResearchProject>[1]["ctx"] = {}, extra: Partial<Parameters<typeof transitionResearchProject>[1]> = {}) {
    return transitionResearchProject(this.db, {
      projectId: this.project.id,
      to,
      actor: SYSTEM,
      ctx: opts,
      leaseOwner: this.deps.workerId,
      ...extra,
    });
  }

  /** Grant to charge: project grant once approved, else the faculty grant. */
  async chargeGrantId(): Promise<string> {
    const pg = await getProjectGrant(this.db, this.project.id);
    if (pg) return pg.id;
    const [dept] = await this.db.select().from(departments).where(eq(departments.id, this.project.departmentId));
    const fg = dept ? await getFacultyGrant(this.db, this.university.id, dept.facultyId) : null;
    if (!fg) throw new GrantExhaustedError("no faculty grant");
    return fg.id;
  }

  async charge(op: string, usage: MindUsage, agentId: string | null, kind: "llm_tokens" | "tool_execution" = "llm_tokens") {
    if (usage.costMicros <= 0) return;
    const grantId = await this.chargeGrantId();
    const r = await recordGrantSpend(this.db, {
      universityId: this.university.id,
      grantId,
      costMicros: usage.costMicros,
      kind,
      idempotencyKey: `${this.project.id}:${this.project.state}:${this.project.stepAttempts}:${op}`,
      projectId: this.project.id,
      agentId,
      quantity: String(usage.tokens),
      meta: { provider: usage.provider, model: usage.model, op, paid: usage.paid === true },
    });
    if (!r.ok) throw new GrantExhaustedError(`${r.code} at ${r.scope} grant`);
  }

  /** Pre-check so we do not start work we cannot pay for. */
  async ensureFunds(amount: number) {
    const check = await canSpend(this.db, await this.chargeGrantId(), amount);
    if (!check.ok) throw new GrantExhaustedError(`${check.code} at ${check.scope} grant`);
  }

  async think<T>(agent: AcademicAgentRow, op: string, fn: (mind: ReturnType<MindResolver>) => Promise<{ value: T; usage: MindUsage }>): Promise<T> {
    const mind = this.deps.mindFor(toMindAgent(agent));
    const estimate = mind.paid ? (mind.estimateMaxCostMicros?.() ?? 1) : 1;
    await this.ensureFunds(estimate);
    await checkPaidLlm(this.deps, this.university.id, mind);
    let r: { value: T; usage: MindUsage };
    try {
      r = await fn(mind);
    } catch (e) {
      if (e instanceof BilledCallError) await this.charge(op, e.usage, agent.id);
      throw new RetryableStepError(`${agent.name} (${agent.provider}/${agent.model}) ${op} failed: ${(e as Error).message}`);
    }
    await this.charge(op, r.usage, agent.id);
    return r.value;
  }

  async ctx(agent: AcademicAgentRow, extra: Partial<ProjectContext> = {}): Promise<ProjectContext> {
    const cands = await listCandidates(this.db, this.project.id);
    const hyp = cands.find((c) => c.kind === "hypothesis");
    return {
      agent: toMindAgent(agent),
      title: this.project.title,
      question: this.project.question,
      area: this.project.area,
      library: await library(this.db, this.university.id),
      hypothesis: hyp?.statement ?? null,
      revision: this.project.revisionCycles,
      ...extra,
    };
  }

  async currentCandidate(): Promise<ResearchCandidateRow | undefined> {
    const cands = await listCandidates(this.db, this.project.id);
    return cands.find((c) => c.kind !== "hypothesis" && c.status === "submitted");
  }

  async runInstrument(
    candidate: ResearchCandidateRow,
    which: "lean" | "python",
  ): Promise<{ id: string; result: InstrumentResult }> {
    const verifier = this.pick(["verifier"], [candidate.authorAgentId]);
    if (!verifier) throw new WaitError("no independent verifier available", 10 * 60_000);
    await this.ensureFunds(1);
    const result =
      which === "lean"
        ? await this.deps.lean.run({ source: candidate.leanSource ?? "", theorems: theoremsOf(candidate) })
        : this.deps.notebook
          ? await this.deps.notebook.run({ source: candidate.pythonSource ?? "", name: `experiment-rev${candidate.revision}` })
          : await this.deps.python.run({ source: candidate.pythonSource ?? "" });
    const row = await recordVerificationRun(this.db, {
      universityId: this.university.id,
      projectId: this.project.id,
      candidateId: candidate.id,
      verifierAgentId: verifier.id,
      ...result,
    });
    const micros = Math.ceil((result.durationMs / 1000) * (this.deps.instrumentMicrosPerSecond ?? 100));
    await this.charge(`instrument:${which}:${row.id}`, { tokens: 0, costMicros: micros, provider: "instrument", model: result.tool }, verifier.id, "tool_execution");
    return { id: row.id, result };
  }

  async archiveFailure(candidate: ResearchCandidateRow, reasons: string[], runId?: string) {
    await setCandidateStatus(this.db, candidate.id, "refuted");
    await addKnowledgeRecord(this.db, {
      universityId: this.university.id,
      kind: "failed_approach",
      title: `Failed attempt (rev ${candidate.revision}): ${this.project.title}`,
      body: `${candidate.statement}\n\nWhy it failed: ${reasons.join("; ")}`,
      area: this.project.area,
      epistemicStatus: "conjecture",
      projectId: this.project.id,
      provenance: { createdBy: SYSTEM, method: "instrument", source: runId ?? "review" },
      evidence: runId ? [{ verificationId: runId }] : [],
    });
  }

  async evidenceFor(candidateId: string): Promise<string[]> {
    const runs = await listVerificationRuns(this.db, this.project.id);
    return runs.filter((r) => r.candidateId === candidateId).map(summariseRun);
  }

  // ── state handlers ────────────────────────────────────────────────────────

  /**
   * Once per project: search the external index for the question, import real
   * papers into the library and record reading notes quoted from their
   * abstracts. An unreachable index is recorded and the review goes on with
   * the library as it is; nothing is ever made up in its place.
   */
  async searchLiterature(reviewer: AcademicAgentRow) {
    const src = this.deps.literature;
    if (!src) return;
    const [done] = await this.db
      .select({ id: researchEvents.id })
      .from(researchEvents)
      .where(
        and(
          eq(researchEvents.projectId, this.project.id),
          inArray(researchEvents.kind, ["literature_searched", "literature_search_unavailable"]),
        ),
      )
      .limit(1);
    if (done) return;
    try {
      const { query, papers } = await searchForQuestion(src, this.project.question, {
        area: this.project.area,
        max: this.deps.literatureMax ?? 5,
      });
      const notes: Record<string, unknown>[] = [];
      for (const paper of papers) {
        const { record, created } = await importExternalPaper(this.db, {
          universityId: this.university.id,
          paper,
          importedBy: `system:literature-${src.name}`,
          area: this.project.area,
        });
        const note = readPaper(paper, this.project.question);
        notes.push({ recordId: record.id, created, citation: formatCitation(paper), url: paper.url, ...note });
      }
      notes.sort((a, b) => (b.relevance as number) - (a.relevance as number));
      const summary = notes.length
        ? `Searched ${src.name} for "${query}" and read ${notes.length} paper(s): ${notes
            .slice(0, 3)
            .map((n) => `${n.citation as string} (relevance ${n.relevance as number})`)
            .join("; ")}`
        : `Searched ${src.name} for "${query}"; no papers found.`;
      await this.event("literature_searched", summary, reviewer.id, { source: src.name, query, papers: notes });
    } catch (e) {
      await this.event("literature_search_unavailable", `Could not reach ${src.name}: ${(e as Error).message}`, reviewer.id, { source: src.name });
    }
  }

  async Proposed() {
    await this.move("FeasibilityAssessment");
  }

  async FeasibilityAssessment() {
    const assessor = this.pickJudge(["reviewer", "professor", "researcher"], [this.project.proposerAgentId]);
    if (!assessor) throw new WaitError("no assessor available", 10 * 60_000);
    const f = await this.think(assessor, "feasibility", async (m) => m.assessFeasibility(await this.ctx(assessor)));
    await this.event("feasibility_assessed", f.rationale, assessor.id, { feasible: f.feasible });
    if (f.feasible) await this.move("LiteratureReview");
    else await this.move("Rejected", { reason: `Not feasible: ${f.rationale}` });
  }

  async LiteratureReview() {
    const reviewer = this.pickJudge(["professor", "researcher"], [this.project.proposerAgentId]) ?? this.pick(["professor"]);
    if (!reviewer) throw new WaitError("no literature reviewer", 10 * 60_000);
    await this.searchLiterature(reviewer);
    const ctx = await this.ctx(reviewer);
    const lit = await this.think(reviewer, "literature", async (m) => m.reviewLiterature(ctx));
    const known = new Set(ctx.library.map((l) => l.id));
    const related = lit.relatedRecordIds.filter((id) => known.has(id));
    const dropped = lit.relatedRecordIds.length - related.length;
    // "Possibly novel" needs an external search that actually ran; the
    // university library alone cannot support it.
    const [searched] = await this.db
      .select({ id: researchEvents.id })
      .from(researchEvents)
      .where(and(eq(researchEvents.projectId, this.project.id), eq(researchEvents.kind, "literature_searched")))
      .limit(1);
    if (lit.novelty === "possibly_novel" && !searched) {
      lit.novelty = "unassessed";
      await this.event("novelty_downgraded", "No external literature search succeeded, so novelty stays unassessed", reviewer.id);
    }
    await this.event("literature_reviewed", lit.notes, reviewer.id, { related, novelty: lit.novelty, droppedUnknownIds: dropped });
    if (lit.alreadyEstablished) {
      await this.move("Rejected", { reason: "Already established in the university library" });
      return;
    }
    // Approval: a professor (or dean/rector) who is not the proposer.
    const approver = this.agents.find(
      (a) => ["professor", "dean", "rector"].includes(a.role) && a.id !== this.project.proposerAgentId,
    );
    if (!approver) {
      await this.event("awaiting_approval", "No eligible academic approver; awaiting a human administrator", null);
      throw new WaitError("awaiting approval", 60 * 60_000);
    }
    // Fund the project before approving it.
    let grant = await getProjectGrant(this.db, this.project.id);
    if (!grant) {
      const [dept] = await this.db.select().from(departments).where(eq(departments.id, this.project.departmentId));
      const fg = dept ? await getFacultyGrant(this.db, this.university.id, dept.facultyId) : null;
      if (!fg) throw new GrantExhaustedError("no faculty grant");
      try {
        grant = await allocateGrant(this.db, {
          universityId: this.university.id,
          parentId: fg.id,
          scope: "project",
          capMicros: this.deps.projectGrantMicros ?? 200_000,
          projectId: this.project.id,
          title: `Grant: ${this.project.title}`,
          actor: { kind: "agent", id: `agent:${approver.id}` },
        });
      } catch (e) {
        throw new GrantExhaustedError(`cannot fund project: ${(e as Error).message}`);
      }
    }
    await this.move(
      "Approved",
      { approvedBy: `agent:${approver.id}` },
      {
        evidence: { relatedRecordIds: related, novelty: lit.novelty, grantId: grant.id },
        patch: { novelty: lit.novelty },
      },
    );
  }

  async Approved() {
    const proposer = this.agent(this.project.proposerAgentId);
    let lead = proposer && ["professor", "researcher"].includes(proposer.role) ? proposer : undefined;
    if (!lead && proposer?.supervisorAgentId) lead = this.agent(proposer.supervisorAgentId);
    lead ??= this.pick(["professor", "researcher"]);
    if (!lead) throw new WaitError("no lead available", 10 * 60_000);
    await addProjectMember(this.db, { projectId: this.project.id, agentId: lead.id, role: "lead" });
    if (proposer && proposer.id !== lead.id) {
      await addProjectMember(this.db, { projectId: this.project.id, agentId: lead.id, role: "supervisor" });
    }
    await setAgentActivity(this.db, lead.id, this.project.id);
    if (proposer) await setAgentActivity(this.db, proposer.id, this.project.id);
    await this.move("Investigating", {}, { patch: { leadAgentId: lead.id } });
  }

  lead(): AcademicAgentRow | undefined {
    return this.agent(this.project.leadAgentId) ?? this.pick(["professor", "researcher"]);
  }

  /** The agent who writes candidates: a student proposer does the work under supervision. */
  author(): AcademicAgentRow | undefined {
    const proposer = this.agent(this.project.proposerAgentId);
    if (proposer && ["student", "researcher", "professor"].includes(proposer.role)) return proposer;
    return this.lead();
  }

  async Investigating() {
    const lead = this.lead();
    if (!lead) throw new WaitError("no lead", 10 * 60_000);
    const existing = (await listCandidates(this.db, this.project.id)).find((c) => c.kind === "hypothesis");
    if (!existing) {
      const h = await this.think(lead, "hypothesis", async (m) => m.formulateHypothesis(await this.ctx(lead)));
      await submitCandidate(this.db, {
        universityId: this.university.id,
        projectId: this.project.id,
        authorAgentId: lead.id,
        kind: "hypothesis",
        statement: h.statement,
        argument: h.approach,
      });
      await addKnowledgeRecord(this.db, {
        universityId: this.university.id,
        kind: "hypothesis",
        title: `Hypothesis: ${this.project.title}`,
        body: h.statement,
        area: this.project.area,
        projectId: this.project.id,
        provenance: { createdBy: `agent:${lead.id}`, method: "llm", source: `${lead.provider}/${lead.model}` },
      });
    }
    await this.move("HypothesisFormulated");
  }

  async produceCandidate(feedback: string[] = []): Promise<ResearchCandidateRow> {
    const author = this.author();
    if (!author) throw new WaitError("no author", 10 * 60_000);
    const revision = this.project.revisionCycles;
    const existing = (await listCandidates(this.db, this.project.id)).find(
      (c) => c.kind !== "hypothesis" && c.revision === revision && c.status === "submitted",
    );
    if (existing) return existing; // resumed after a crash
    const d = await this.think(author, `candidate:r${revision}`, async (m) => m.produceCandidate(await this.ctx(author, { feedback })));
    return submitCandidate(this.db, {
      universityId: this.university.id,
      projectId: this.project.id,
      authorAgentId: author.id,
      kind: d.kind,
      statement: d.statement,
      argument: withTheorems(d.argument, d.theorems),
      leanSource: d.leanSource ?? null,
      pythonSource: d.pythonSource ?? null,
      revision,
    });
  }

  async HypothesisFormulated() {
    await this.produceCandidate();
    await this.move("Experimenting");
  }

  async Experimenting() {
    const c = (await this.currentCandidate()) ?? (await this.produceCandidate());
    if (c.pythonSource) {
      const runs = (await listVerificationRuns(this.db, this.project.id)).filter(
        (r) => r.candidateId === c.id && r.method !== "lean4",
      );
      const { id, result } = runs[0]
        ? { id: runs[0].id, result: { status: runs[0].status as VerificationStatus, failureReasons: runs[0].failureReasons } }
        : await this.runInstrument(c, "python");
      if (result.status === "timeout" || result.status === "error") {
        throw new RetryableStepError(`experiment ${result.status}: ${result.failureReasons.join("; ")}`);
      }
      if (result.status === "rejected_shortcut") {
        await this.archiveFailure(c, result.failureReasons, id);
        await this.move("RevisionRequired", {}, { evidence: { verificationId: id } });
        return;
      }
      if (result.status === "failed") {
        await this.archiveFailure(c, result.failureReasons, id);
        await this.event("hypothesis_refuted", `Counterexample or failed check: ${result.failureReasons.join("; ")}`, null, { verificationId: id });
        await this.move("Rejected", { reason: `Refuted by experiment: ${result.failureReasons.join("; ")}` }, { evidence: { verificationId: id } });
        return;
      }
    }
    await this.move("UnderReview");
  }

  async UnderReview() {
    const c = await this.currentCandidate();
    if (!c) {
      await this.move("RevisionRequired", {}, { evidence: { reason: "no candidate" } });
      return;
    }
    const authorId = c.authorAgentId;
    const author = this.agent(authorId);
    const pool = this.agents.filter((a) => (a.role === "reviewer" || a.role === "professor") && a.id !== authorId);
    // Prefer a reviewer whose model differs from the author's (reduces correlated errors).
    pool.sort((a, b) => {
      const corr = (x: AcademicAgentRow) => (author && x.provider === author.provider && x.model === author.model ? 1 : 0);
      return corr(a) - corr(b) || (a.role === "reviewer" ? -1 : 1);
    });
    const already = new Set((await listPeerReviews(this.db, this.project.id, c.id)).map((r) => r.reviewerAgentId));
    const reviewer = pool.find((a) => !already.has(a.id));
    if (reviewer) {
      const evidence = await this.evidenceFor(c.id);
      const r = await this.think(reviewer, `review:${c.id}`, async (m) =>
        m.review({ ...(await this.ctx(reviewer)), candidate: { ...draftOf(c), theorems: theoremsOf(c) }, evidence }),
      );
      await recordPeerReview(this.db, {
        universityId: this.university.id,
        projectId: this.project.id,
        candidateId: c.id,
        reviewerAgentId: reviewer.id,
        outcome: r.outcome,
        criteria: r.criteria,
        summary: r.summary,
      });
    }
    const minAccepts = Number((this.university.policies as Record<string, unknown>).minIndependentAccepts ?? 1);
    const decision = await aggregateReviewsForCandidate(this.db, this.project.id, c.id, minAccepts);
    if (decision === "rejected") {
      await this.archiveFailure(c, ["rejected in peer review"]);
      await this.move("Rejected", { reason: "Rejected in independent peer review" });
    } else if (decision === "revision_required") {
      await this.archiveFailure(c, ["revision requested in peer review"]);
      await this.move("RevisionRequired");
    } else if (decision === "needs_more_reviews") {
      if (!reviewer) throw new WaitError("no further independent reviewers available", 60 * 60_000);
      // Another reviewer next step.
    } else {
      await this.move("UnderVerification");
    }
  }

  async UnderVerification() {
    const c = await this.currentCandidate();
    if (!c) {
      await this.move("RevisionRequired");
      return;
    }
    // Theorem claims always need Lean; empirical claims rest on their experiment.
    const requireFormal = c.kind === "proof";
    const runs = (await listVerificationRuns(this.db, this.project.id)).filter((r) => r.candidateId === c.id);
    let verification: { id: string; status: VerificationStatus; reasons: string[] } | null = null;
    if (c.leanSource) {
      const { id, result } = await this.runInstrument(c, "lean");
      verification = { id, status: result.status, reasons: result.failureReasons };
    } else if (requireFormal) {
      verification = { id: "", status: "failed", reasons: ["theorem claim has no formal proof"] };
    } else {
      const py = runs.find((r) => r.method !== "lean4" && r.status === "passed");
      verification = py ? { id: py.id, status: "passed", reasons: [] } : null;
    }
    const minAccepts = Number((this.university.policies as Record<string, unknown>).minIndependentAccepts ?? 1);
    const review = await aggregateReviewsForCandidate(this.db, this.project.id, c.id, minAccepts);
    const decision = finalDecision({ review, verification: verification?.status ?? null });
    if (decision === "verified" && verification?.id) {
      const status = await deriveCandidateStatus(this.db, c.id);
      await this.move(
        "Verified",
        { passingVerificationId: verification.id },
        { evidence: { verificationId: verification.id, candidateId: c.id }, patch: { epistemicStatus: status } },
      );
    } else if (decision === "revision_required") {
      await this.archiveFailure(c, verification?.reasons ?? ["verification failed"], verification?.id || undefined);
      await this.move("RevisionRequired", {}, { evidence: { verificationId: verification?.id ?? null } });
    } else if (decision === "rejected") {
      await this.archiveFailure(c, ["rejected"]);
      await this.move("Rejected", { reason: "Rejected after review" });
    } else {
      throw new RetryableStepError(`verification pending (${verification?.status ?? "no run"})`);
    }
  }

  async RevisionRequired() {
    const limits = this.limits;
    if (this.project.revisionCycles > limits.maxRevisionCycles) {
      await this.move("Rejected", { reason: `Revision limit (${limits.maxRevisionCycles}) reached` });
      return;
    }
    const cands = (await listCandidates(this.db, this.project.id)).filter((c) => c.kind !== "hypothesis").reverse();
    const runs = await listVerificationRuns(this.db, this.project.id);
    const cycles = await Promise.all(
      cands.map(async (c) => ({
        epistemicRank: c.status === "refuted" ? 0 : epistemicRank(await deriveCandidateStatus(this.db, c.id)),
        newPassingVerifications: runs.filter((r) => r.candidateId === c.id && r.method === "lean4" && r.status === "passed").length,
      })),
    );
    if (isDiminishingReturn(cycles, limits.diminishingReturnWindow)) {
      await this.move("Suspended", { reason: "Diminishing returns: no epistemic progress across recent revisions" });
      return;
    }
    const last = cands[cands.length - 1];
    const feedback: string[] = [];
    if (last) {
      feedback.push(...runs.filter((r) => r.candidateId === last.id).flatMap((r) => r.failureReasons));
      feedback.push(...(await listPeerReviews(this.db, this.project.id, last.id)).map((r) => `${r.outcome}: ${r.summary}`));
    }
    await this.produceCandidate(feedback);
    await this.move("Experimenting");
  }

  async Verified() {
    const c = (await listCandidates(this.db, this.project.id)).find((x) => x.kind !== "hypothesis" && x.status === "submitted");
    const lead = this.lead();
    if (!c || !lead) {
      await this.move("Suspended", { reason: "Verified project has no publishable candidate or lead" });
      return;
    }
    const [approval] = await this.db
      .select()
      .from(researchTransitions)
      .where(and(eq(researchTransitions.projectId, this.project.id), eq(researchTransitions.toState, "Approved")))
      .orderBy(desc(researchTransitions.createdAt))
      .limit(1);
    const relatedIds = ((approval?.evidence as { relatedRecordIds?: string[] })?.relatedRecordIds ?? []).filter(Boolean);
    const evidence = await this.evidenceFor(c.id);
    const paper = await this.think(lead, "paper", async (m) =>
      m.writePaper({ ...(await this.ctx(lead)), candidate: { ...draftOf(c), theorems: theoremsOf(c) }, evidence }),
    );
    const runs = (await listVerificationRuns(this.db, this.project.id)).filter((r) => r.candidateId === c.id && r.status === "passed");
    const reproducibility = runs
      .map((r) => `${r.tool} ${r.toolVersion} on artifact sha256:${r.artifactSha256} — ${JSON.stringify(r.reproducibility.command ?? [])} (${r.reproducibility.executor ?? "?"})`)
      .join("\n");
    try {
      const pub = await publishResearch(this.db, {
        projectId: this.project.id,
        candidateId: c.id,
        sections: {
          title: paper.title,
          abstract: paper.abstract,
          researchQuestion: this.project.question,
          relatedWork: paper.relatedWork,
          methodology: paper.methodology,
          results: paper.results,
          limitations: paper.limitations,
          reproducibility: reproducibility || "See verification runs.",
        },
        referenceIds: relatedIds,
        novelty: this.project.novelty as NoveltyAssessment,
        actor: `agent:${lead.id}`,
      });
      await this.event("published", paper.title, lead.id, { publicationId: pub.publicationId, slug: pub.slug });
    } catch (e) {
      await this.move("Suspended", { reason: `Publication refused: ${(e as Error).message}` });
      return;
    }
    for (const id of new Set([c.authorAgentId, lead.id].filter((x): x is string => Boolean(x)))) {
      await reviewAgentRank(this.db, id);
      await setAgentActivity(this.db, id, null);
    }
  }
}

export type StepOutcome =
  | { kind: "advanced"; from: ResearchState; to: string }
  | { kind: "waiting"; reason: string }
  | { kind: "retry"; reason: string }
  | { kind: "suspended"; reason: string }
  | { kind: "idle" };

/** Run one step for a claimed project. Always releases the lease. */
export async function runResearchStep(deps: EngineDeps, claimed: ResearchProjectRow): Promise<StepOutcome> {
  const now = deps.now?.() ?? new Date();
  const university = await getUniversity(deps.db, claimed.universityId);
  if (!university || university.state !== "running") {
    await releaseResearchLease(deps.db, { projectId: claimed.id, workerId: deps.workerId });
    return { kind: "idle" };
  }
  // A project is staffed from its own department; reviewers and verifiers
  // serve the whole university.
  const agents = (await activeAgents(deps.db, university.id)).filter(
    (a) => a.departmentId === claimed.departmentId || !a.departmentId || a.role === "reviewer" || a.role === "verifier",
  );
  const step = new Step(deps, university, claimed, agents);
  const from = claimed.state;
  if (!isResearchState(from)) return { kind: "idle" };
  try {
    const handler = (step as unknown as Record<string, () => Promise<void>>)[from];
    if (typeof handler !== "function") throw new Error(`no handler for ${from}`);
    await handler.call(step);
    const [after] = await deps.db.select().from(researchProjects).where(eq(researchProjects.id, claimed.id));
    await releaseResearchLease(deps.db, { projectId: claimed.id, workerId: deps.workerId, resetAttempts: after?.state !== from });
    return { kind: "advanced", from, to: after?.state ?? from };
  } catch (e) {
    const err = e as Error;
    const limits = limitsOf(university);
    const suspend = async (reason: string) => {
      try {
        await transitionResearchProject(deps.db, {
          projectId: claimed.id,
          to: "Suspended",
          actor: SYSTEM,
          ctx: { reason },
          leaseOwner: deps.workerId,
        });
      } catch (inner) {
        deps.log?.("suspend failed", { projectId: claimed.id, error: (inner as Error).message });
      }
      await releaseResearchLease(deps.db, { projectId: claimed.id, workerId: deps.workerId });
      return { kind: "suspended" as const, reason };
    };
    if (err instanceof GrantExhaustedError) return suspend(`Funding exhausted: ${err.message}`);
    if (err instanceof WaitError) {
      await releaseResearchLease(deps.db, { projectId: claimed.id, workerId: deps.workerId, nextStepAt: new Date(now.getTime() + err.delayMs) });
      return { kind: "waiting", reason: err.message };
    }
    if (err instanceof RetryableStepError) {
      await appendResearchEvent(deps.db, {
        universityId: university.id,
        projectId: claimed.id,
        kind: "step_failed",
        summary: err.message.slice(0, 500),
        payload: { attempt: claimed.stepAttempts },
      });
      if (claimed.stepAttempts >= limits.maxAttemptsPerStep) {
        return suspend(`Repeated failures at ${from}: ${err.message.slice(0, 300)}`);
      }
      const backoff = Math.min(60 * 60_000, 30_000 * 2 ** Math.max(0, claimed.stepAttempts - 1));
      await releaseResearchLease(deps.db, { projectId: claimed.id, workerId: deps.workerId, nextStepAt: new Date(now.getTime() + backoff) });
      return { kind: "retry", reason: err.message };
    }
    deps.log?.("research step error", { projectId: claimed.id, state: from, error: err.message });
    return suspend(`Unexpected error at ${from}: ${err.message.slice(0, 300)}`);
  }
}

export type TickReport = { proposed: number; steps: StepOutcome[] };

/**
 * One scheduler tick: start new research if capacity and funding allow, then
 * run up to `maxSteps` steps. No human prompt is needed; the human controls
 * whether the university is running and how much it may spend.
 */
export async function universityTick(
  deps: EngineDeps,
  universityId: string,
  opts: { maxSteps?: number } = {},
): Promise<TickReport> {
  const report: TickReport = { proposed: 0, steps: [] };
  const university = await getUniversity(deps.db, universityId);
  if (!university || university.state !== "running") return report;
  const limits = limitsOf(university);
  const now = deps.now?.() ?? new Date();

  const active = await countActiveResearch(deps.db, universityId);
  const [{ proposedToday }] = (await deps.db
    .select({ proposedToday: sql<number>`count(*)::int` })
    .from(researchProjects)
    .where(and(eq(researchProjects.universityId, universityId), gte(researchProjects.createdAt, new Date(now.getTime() - 86_400_000))))) as [
    { proposedToday: number },
  ];
  if (active < limits.maxConcurrentProjects && proposedToday < limits.maxProjectsProposedPerDay) {
    report.proposed += await proposeNext(deps, university);
  }

  const max = opts.maxSteps ?? 4;
  for (let i = 0; i < max; i++) {
    const claimed = await claimNextResearchStep(deps.db, {
      universityId,
      workerId: deps.workerId,
      leaseMs: deps.leaseMs ?? 10 * 60_000,
      now: deps.now?.(),
    });
    if (!claimed) break;
    report.steps.push(await runResearchStep(deps, claimed));
  }
  return report;
}

async function proposeNext(deps: EngineDeps, university: University): Promise<number> {
  const db = deps.db;
  const agents = await activeAgents(db, university.id);
  // Rotate proposers among researchers and students (professors approve).
  // Undergraduates take courses; they do not propose research.
  // Only agents with an interest inside the approved scope propose, so a newly
  // opened department teaches before it researches.
  const scope = new Set(university.approvedScope);
  const proposers = agents.filter(
    (a) =>
      (a.role === "researcher" || a.role === "student") &&
      a.rank !== "undergraduate" &&
      a.researchInterests.some((i) => scope.has(i)),
  );
  if (!proposers.length) return 0;
  const counts = await db
    .select({ id: researchProjects.proposerAgentId, n: sql<number>`count(*)::int` })
    .from(researchProjects)
    .where(and(eq(researchProjects.universityId, university.id), inArray(researchProjects.proposerAgentId, proposers.map((p) => p.id))))
    .groupBy(researchProjects.proposerAgentId);
  const n = (id: string) => counts.find((c) => c.id === id)?.n ?? 0;
  // A proposer who found nothing new in the last day steps aside, so one
  // exhausted mind cannot block the rotation for everyone else.
  const since = new Date((deps.now?.() ?? new Date()).getTime() - 86_400_000);
  const idle = await db
    .select({ id: researchEvents.agentId })
    .from(researchEvents)
    .where(and(eq(researchEvents.universityId, university.id), eq(researchEvents.kind, "no_proposal"), gte(researchEvents.createdAt, since)));
  const idleIds = new Set(idle.map((r) => r.id));
  // Paid proposers make at most one paid proposal call per PAID_PROPOSAL_INTERVAL
  // (a week by default). The cadence counts paid "propose" spend, so projects an
  // agent proposed before it moved to a paid model do not hold it back, and a
  // paid call that yields nothing still uses up the week.
  const paidSince = new Date((deps.now?.() ?? new Date()).getTime() - (deps.paidProposalIntervalMs ?? PAID_PROPOSAL_INTERVAL_MS));
  const recent = await db
    .select({ id: grantLedger.agentId })
    .from(grantLedger)
    .where(
      and(
        eq(grantLedger.universityId, university.id),
        gte(grantLedger.createdAt, paidSince),
        sql`${grantLedger.meta}->>'op' = 'propose'`,
        sql`${grantLedger.meta}->>'paid' = 'true'`,
      ),
    );
  const recentIds = new Set(recent.map((r) => r.id));
  const ready = proposers.filter(
    (p) => !idleIds.has(p.id) && !(deps.mindFor(toMindAgent(p)).paid && recentIds.has(p.id)),
  );
  if (!ready.length) return 0;
  // A paid proposer that is due (at most weekly, filtered above) goes first, so
  // free agents with fewer projects cannot starve the paid research slot.
  const isPaid = (a: AcademicAgentRow) => (deps.mindFor(toMindAgent(a)).paid ? 0 : 1);
  ready.sort((a, b) => isPaid(a) - isPaid(b) || n(a.id) - n(b.id) || a.name.localeCompare(b.name));
  const proposer = ready[0]!;
  if (!proposer.departmentId) return 0;

  const [dept] = await db.select().from(departments).where(eq(departments.id, proposer.departmentId));
  // A proposer researches only the approved areas its own department covers
  // (a mathematician does not open a programming-languages project).
  const proposerScope = university.approvedScope.filter((a) => researchAreaDepartment(a) === dept?.key);
  if (!proposerScope.length) return 0;
  const fg = dept ? await getFacultyGrant(db, university.id, dept.facultyId) : null;
  if (!fg) return 0;
  const funds = await canSpend(db, fg.id, 1);
  if (!funds.ok) return 0;

  const known = await db
    .select({ title: researchProjects.title, question: researchProjects.question, state: researchProjects.state, epistemicStatus: researchProjects.epistemicStatus })
    .from(researchProjects)
    .where(eq(researchProjects.universityId, university.id));
  const [parent] = await db
    .select()
    .from(researchProjects)
    .where(and(eq(researchProjects.universityId, university.id), eq(researchProjects.state, "Published")))
    .orderBy(desc(researchProjects.updatedAt))
    .limit(1);
  const mind = deps.mindFor(toMindAgent(proposer));
  try {
    await checkPaidLlm(deps, university.id, mind);
  } catch (e) {
    await appendResearchEvent(db, { universityId: university.id, agentId: proposer.id, kind: "proposal_deferred", summary: (e as Error).message.slice(0, 300) });
    return 0;
  }
  let r;
  try {
    r = await mind.proposeQuestion({
      agent: toMindAgent(proposer),
      approvedScope: proposerScope,
      library: await library(db, university.id),
      knownProjects: known,
      parent: parent ? { title: parent.title, question: parent.question, result: parent.epistemicStatus } : null,
    });
  } catch (e) {
    if (e instanceof BilledCallError) {
      await recordGrantSpend(db, {
        universityId: university.id,
        grantId: fg.id,
        costMicros: e.usage.costMicros,
        kind: "llm_tokens",
        idempotencyKey: `proposal-failed:${proposer.id}:${now()}`,
        agentId: proposer.id,
        quantity: String(e.usage.tokens),
        meta: { op: "propose", provider: e.usage.provider, model: e.usage.model, paid: true },
      });
    }
    await appendResearchEvent(db, { universityId: university.id, agentId: proposer.id, kind: "proposal_failed", summary: (e as Error).message.slice(0, 300) });
    return 0;
  }
  const spend = await recordGrantSpend(db, {
    universityId: university.id,
    grantId: fg.id,
    costMicros: r.usage.costMicros,
    kind: "llm_tokens",
    idempotencyKey: `proposal:${proposer.id}:${now()}`,
    agentId: proposer.id,
    quantity: String(r.usage.tokens),
    meta: { op: "propose", provider: r.usage.provider, model: r.usage.model, paid: r.usage.paid === true },
  });
  if (!spend.ok || !r.value) {
    if (!r.value) {
      await appendResearchEvent(db, { universityId: university.id, agentId: proposer.id, kind: "no_proposal", summary: `${proposer.name} found no new tractable question in scope` });
    }
    return 0;
  }
  const res = await proposeResearchProject(db, {
    universityId: university.id,
    departmentId: proposer.departmentId,
    proposerAgentId: proposer.id,
    title: r.value.title,
    question: r.value.question,
    area: r.value.area,
    parentProjectId: parent?.id ?? null,
  }).catch(async (e: Error) => {
    await appendResearchEvent(db, { universityId: university.id, agentId: proposer.id, kind: "proposal_refused", summary: e.message.slice(0, 300) });
    return null;
  });
  if (res && !res.created) {
    await appendResearchEvent(db, { universityId: university.id, agentId: proposer.id, kind: "duplicate_proposal", summary: `Duplicate of “${res.duplicateOf.title}”` });
    return 0;
  }
  return res ? 1 : 0;

  function now() {
    return (deps.now?.() ?? new Date()).toISOString();
  }
}
