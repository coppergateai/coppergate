/**
 * Master's thesis engine — one small, persisted action at a time
 * (docs/university/THESIS.md).
 *
 *   student chooses an advisor → proposal (on the student's own research
 *   project) → committee votes → research until the project holds a verified
 *   claim → thesis submitted → independent verifier reproduces the claim →
 *   committee votes → passed / revisions → (a human confers the degree).
 *
 * Every step is derived from database state, so a restart resumes. Nothing
 * here calls a model: the proposal and the thesis are assembled from the
 * persisted record, and the outcome is decided by the instrument re-run.
 */
import {
  academicAgents,
  academicPrograms,
  admitToProgram,
  departments,
  ensureProgram,
  getUniversity,
  knowledgeRecords,
  listCandidates,
  listProjectMembers,
  listThesisCommittee,
  listThesisVotes,
  listVerificationRuns,
  recordEducationEvent,
  recordThesisVote,
  recordVerificationRun,
  researchEvents,
  researchProjectMembers,
  researchProjects,
  startThesis,
  submitThesisProposal,
  theses,
  transitionThesis,
  type AcademicAgentRow,
  type Database,
  type ResearchCandidateRow,
  type Thesis,
  type VerificationRunRow,
} from "@coppergate/db";
import type { InstrumentResult, LeanInput, NotebookInput, PythonInput, ScientificInstrument } from "@coppergate/instruments";
import {
  AGENT_IDENTITY_DISCLOSURE,
  chooseAdvisor,
  isThesisCandidate,
  chooseCommittee,
  defenseVote,
  isSubmittableEvidence,
  majorityApproves,
  MAX_DEFENSE_ATTEMPTS,
  noveltyLabel,
  proposalChecks,
  renderThesis,
  THESIS_READY_PROJECT_STATES,
  type CommitteeRole,
  type NoveltyAssessment,
  type ThesisAgent,
  type ThesisEvidence,
} from "@coppergate/university";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { theoremsOf, WaitError } from "./engine.js";

export type ThesisDeps = {
  db: Database;
  lean: ScientificInstrument<LeanInput>;
  python: ScientificInstrument<PythonInput>;
  notebook?: ScientificInstrument<NotebookInput>;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
};

export type ThesisReport = { actions: string[]; waiting?: string };

/** The master's programme of each department. */
export const MASTER_PROGRAMS: Record<string, { code: string; name: string; level: "master"; requiredCredits: number }> = {
  mathematics: { code: "MSC-MATH", name: "MSc Mathematics", level: "master", requiredCredits: 120 },
  "computer-science-ai": {
    code: "CSAI-MENG",
    name: "Master of Engineering in Computer Science and AI",
    level: "master",
    requiredCredits: 90,
  },
};

/** Purpose tag on the verification run made at a defence. */
export const DEFENSE_PURPOSE = "thesis_defense";

const toThesisAgent = (a: AcademicAgentRow): ThesisAgent => ({
  id: a.id,
  name: a.name,
  role: a.role,
  rank: a.rank,
  departmentId: a.departmentId,
  interests: a.researchInterests,
  supervisorAgentId: a.supervisorAgentId,
});

const isDefenseRun = (r: VerificationRunRow) => (r.reproducibility as Record<string, unknown>)?.purpose === DEFENSE_PURPOSE;

export async function thesisTick(deps: ThesisDeps, universityId: string, opts: { maxActions?: number } = {}): Promise<ThesisReport> {
  const report: ThesisReport = { actions: [] };
  const university = await getUniversity(deps.db, universityId);
  if (!university || university.state !== "running") return report;
  for (let i = 0; i < (opts.maxActions ?? 8); i++) {
    try {
      const a = await nextAction(deps, universityId, university.name, university.approvedScope);
      if (!a) break;
      report.actions.push(a);
    } catch (e) {
      if (e instanceof WaitError) {
        report.waiting = e.message;
        break;
      }
      throw e;
    }
  }
  return report;
}

async function projectAuthors(db: Database, projectId: string): Promise<string[]> {
  const members = await listProjectMembers(db, projectId);
  const cands = await listCandidates(db, projectId);
  return [
    ...new Set([
      ...members.filter((m) => m.role === "author" || m.role === "lead").map((m) => m.agentId),
      ...cands.map((c) => c.authorAgentId).filter((x): x is string => !!x),
    ]),
  ];
}

/** The student's best project: authored by them, in their department, not rejected. */
async function chooseProject(db: Database, student: AcademicAgentRow) {
  if (!student.departmentId) return null;
  const rows = await db
    .select({ p: researchProjects })
    .from(researchProjects)
    .innerJoin(researchProjectMembers, eq(researchProjectMembers.projectId, researchProjects.id))
    .where(
      and(
        eq(researchProjectMembers.agentId, student.id),
        eq(researchProjectMembers.role, "author"),
        eq(researchProjects.departmentId, student.departmentId),
      ),
    )
    .orderBy(desc(researchProjects.createdAt));
  const rank = (s: string) => (s === "Published" ? 0 : s === "Verified" ? 1 : 2);
  return rows.map((r) => r.p).filter((p) => p.state !== "Rejected").sort((a, b) => rank(a.state) - rank(b.state))[0] ?? null;
}

/** A verified claim of the project with a passing (non-defence) run, not yet tried at a defence. */
async function findEvidence(db: Database, projectId: string, tried: readonly string[]) {
  const cands = (await listCandidates(db, projectId)).filter((c) => c.status === "verified" && c.kind !== "hypothesis" && !tried.includes(c.id));
  const runs = await listVerificationRuns(db, projectId);
  for (const c of cands) {
    const run = runs.find((r) => r.candidateId === c.id && r.status === "passed" && !isDefenseRun(r));
    if (!run) continue;
    const evidence: ThesisEvidence = {
      candidateId: c.id,
      candidateStatus: c.status,
      kind: c.kind,
      hasSource: !!(c.leanSource?.trim() || c.pythonSource?.trim()),
      verificationRunId: run.id,
      verificationStatus: run.status,
    };
    if (isSubmittableEvidence(evidence)) return { candidate: c, run, evidence };
  }
  return null;
}

async function reproduce(deps: ThesisDeps, c: ResearchCandidateRow, original: VerificationRunRow): Promise<InstrumentResult> {
  if (c.leanSource?.trim()) return deps.lean.run({ source: c.leanSource, theorems: theoremsOf(c) });
  if (original.tool === "python3-notebook" && deps.notebook) return deps.notebook.run({ source: c.pythonSource ?? "", name: "thesis-defense" });
  return deps.python.run({ source: c.pythonSource ?? "" });
}

async function nextAction(deps: ThesisDeps, universityId: string, universityName: string, approvedScope: readonly string[]): Promise<string | null> {
  const db = deps.db;
  const agents = await db
    .select()
    .from(academicAgents)
    .where(and(eq(academicAgents.universityId, universityId), eq(academicAgents.status, "active")))
    .orderBy(asc(academicAgents.name));
  const byId = new Map(agents.map((a) => [a.id, a]));
  const depts = await db.select().from(departments).where(eq(departments.universityId, universityId));
  const event = (actor: string | null, kind: string, summary: string, payload: Record<string, unknown> = {}) =>
    recordEducationEvent(db, { universityId, actorAgentId: actor, kind, summary, payload });

  for (const student of agents.filter((a) => isThesisCandidate(toThesisAgent(a)))) {
    const dept = depts.find((d) => d.id === student.departmentId);
    const programSpec = dept ? MASTER_PROGRAMS[dept.key] : undefined;
    if (!dept?.operational || !programSpec) continue;

    const all = await db.select().from(theses).where(eq(theses.studentAgentId, student.id)).orderBy(desc(theses.createdAt));
    // One attempt at a master's thesis: a failed or withdrawn thesis is final.
    const t = all[0];

    // 1. Choose an advisor and enrol in the master's programme.
    if (!t) {
      const advisor = chooseAdvisor(toThesisAgent(student), agents.map(toThesisAgent));
      if (!advisor) continue;
      const program = await ensureProgram(db, { universityId, departmentId: dept.id, ...programSpec });
      await admitToProgram(db, { universityId, programId: program.id, studentAgentId: student.id });
      const row = await startThesis(db, { universityId, programId: program.id, studentAgentId: student.id, advisorAgentId: advisor.id });
      if (!row) continue;
      await event(student.id, "thesis_advisor_selected", `${student.name} chose ${advisor.name} as thesis advisor (${program.name})`, { thesisId: row.id });
      return `advisor ${student.name} → ${advisor.name}`;
    }
    if (["passed", "failed", "withdrawn"].includes(t.state)) continue;
    const advisor = byId.get(t.advisorAgentId);
    if (!advisor) continue;

    // 2. Proposal on the student's own project, with a committee.
    if (t.state === "advisor_selected") {
      const project = await chooseProject(db, student);
      if (!project) continue; // waits until the student has a research project
      const authors = await projectAuthors(db, project.id);
      const committee = chooseCommittee({ student: toThesisAgent(student), advisor: toThesisAgent(advisor), agents: agents.map(toThesisAgent), projectAuthorIds: authors.filter((id) => id !== advisor.id) });
      if (!committee) continue;
      const proposal = [
        `# Thesis proposal: ${project.title}`,
        "",
        `Student: ${student.name}. Advisor: ${advisor.name}.`,
        "",
        "## Question",
        "",
        project.question,
        "",
        "## Method",
        "",
        `The work follows research project "${project.title}" (${project.area}). A claim counts only once Lean, SymPy/Python or hidden tests verify it; the defence re-runs that verification.`,
      ].join("\n");
      const row = await submitThesisProposal(db, {
        thesis: t,
        projectId: project.id,
        title: project.title,
        proposal,
        committee,
        projectAuthorIds: authors.filter((id) => id !== advisor.id),
      });
      const names = committee.map((m) => byId.get(m.agentId)?.name ?? "?").join(", ");
      await event(student.id, "thesis_proposal_submitted", `${student.name} submitted a thesis proposal: ${project.title} (committee: ${names})`, { thesisId: row.id, projectId: project.id });
      return `propose ${student.name}: ${project.title}`;
    }

    const committee = await listThesisCommittee(db, t.id);

    // 3. Committee votes on the proposal; each vote is a check against the record.
    if (t.state === "proposal_submitted") {
      const [project] = t.projectId ? await db.select().from(researchProjects).where(eq(researchProjects.id, t.projectId)) : [];
      const authors = project ? await projectAuthors(db, project.id) : [];
      const problems = project
        ? proposalChecks({
            projectState: project.state,
            projectDepartmentId: project.departmentId,
            studentDepartmentId: student.departmentId,
            studentIsAuthor: authors.includes(student.id),
            question: project.question,
            areaInScope: approvedScope.includes(project.area),
          })
        : ["the research project no longer exists"];
      const votes = await listThesisVotes(db, { thesisId: t.id, stage: "proposal", attempt: t.proposalAttempts });
      const next = committee.find((m) => !votes.some((v) => v.agentId === m.agentId));
      if (next) {
        const decision = problems.length === 0 ? "approve" : "revise";
        await recordThesisVote(db, { thesisId: t.id, agentId: next.agentId, stage: "proposal", attempt: t.proposalAttempts, decision, reasons: problems });
        await event(next.agentId, "thesis_proposal_vote", `${next.name} voted ${decision} on ${student.name}'s proposal`, { thesisId: t.id, reasons: problems });
        return `proposal vote ${next.name} (${decision})`;
      }
      const mapped = votes.map((v) => ({ agentId: v.agentId, decision: v.decision as "approve" | "revise", reasons: v.reasons }));
      if (majorityApproves(mapped, committee.length)) {
        await transitionThesis(db, { thesisId: t.id, from: t.state, to: "in_research", ctx: { proposalVotes: mapped, committeeSize: committee.length } });
        await event(student.id, "thesis_proposal_approved", `Committee approved ${student.name}'s thesis proposal`, { thesisId: t.id });
        return `proposal approved ${student.name}`;
      }
      await transitionThesis(db, { thesisId: t.id, from: t.state, to: "advisor_selected", patch: { outcomeReasons: problems } });
      await event(student.id, "thesis_proposal_returned", `Committee returned ${student.name}'s proposal: ${problems.join("; ")}`, { thesisId: t.id });
      return `proposal returned ${student.name}`;
    }

    // 4. Research until the project holds a verified claim, then submit.
    if (t.state === "in_research") {
      const [project] = t.projectId ? await db.select().from(researchProjects).where(eq(researchProjects.id, t.projectId)) : [];
      if (!project || project.state === "Rejected") {
        const reason = project ? "the research project was rejected" : "the research project no longer exists";
        await transitionThesis(db, { thesisId: t.id, from: t.state, to: "advisor_selected", patch: { outcomeReasons: [reason], projectId: null } });
        await event(student.id, "thesis_project_lost", `${student.name}'s thesis needs a new project: ${reason}`, { thesisId: t.id });
        return `thesis back to proposal ${student.name}`;
      }
      if (!THESIS_READY_PROJECT_STATES.includes(project.state)) continue;
      const found = await findEvidence(db, project.id, t.triedCandidateIds);
      if (!found) continue;
      const body = await composeThesis(db, { t, student, advisor, committee, project, candidate: found.candidate, run: found.run, universityName });
      await transitionThesis(db, {
        thesisId: t.id,
        from: t.state,
        to: "submitted",
        ctx: { evidence: found.evidence },
        patch: {
          body,
          candidateId: found.candidate.id,
          verificationRunId: found.run.id,
          reproductionRunId: null,
          defenseAttempts: t.defenseAttempts + 1,
          submittedAt: new Date(),
        },
      });
      await event(student.id, "thesis_submitted", `${student.name} submitted the thesis "${t.title}"`, { thesisId: t.id, candidateId: found.candidate.id });
      return `submit thesis ${student.name}`;
    }

    // 5. Defence: an independent verifier reproduces the claim, then the committee votes.
    if (t.state === "submitted") {
      const [candidate] = t.candidateId ? (await listCandidates(db, t.projectId ?? "")).filter((c) => c.id === t.candidateId) : [];
      const original = t.verificationRunId ? (await listVerificationRuns(db, t.projectId ?? "")).find((r) => r.id === t.verificationRunId) : undefined;
      if (!candidate || !original) throw new WaitError(`thesis ${t.id} lost its evidence`, 60 * 60_000);
      if (!t.reproductionRunId) {
        const verifier = agents.find((a) => a.role === "verifier" && a.id !== candidate.authorAgentId && !committee.some((m) => m.agentId === a.id));
        if (!verifier) throw new WaitError("no independent verifier for the defence", 30 * 60_000);
        const result = await reproduce(deps, candidate, original);
        if (result.status === "error") throw new WaitError(`instrument error at the defence: ${result.failureReasons.join("; ").slice(0, 200)}`, 15 * 60_000);
        const run = await recordVerificationRun(db, {
          universityId,
          projectId: t.projectId!,
          candidateId: candidate.id,
          verifierAgentId: verifier.id,
          ...result,
          reproducibility: { ...result.reproducibility, purpose: DEFENSE_PURPOSE, thesisId: t.id, attempt: t.defenseAttempts, reproduces: original.id },
        });
        await db.update(theses).set({ reproductionRunId: run.id, updatedAt: new Date() }).where(and(eq(theses.id, t.id), eq(theses.state, "submitted")));
        await event(verifier.id, "thesis_reproduction", `${verifier.name} re-ran ${result.tool} on ${student.name}'s result: ${result.status}`, {
          thesisId: t.id,
          verificationRunId: run.id,
        });
        return `reproduce ${student.name} (${result.status})`;
      }
      const runs = await listVerificationRuns(db, t.projectId!);
      const repro = runs.find((r) => r.id === t.reproductionRunId);
      const reproduction = repro?.status === "passed" ? "passed" : "failed";
      const reasons = repro?.failureReasons ?? ["reproduction run missing"];
      const votes = await listThesisVotes(db, { thesisId: t.id, stage: "defense", attempt: t.defenseAttempts });
      const next = committee.find((m) => !votes.some((v) => v.agentId === m.agentId));
      if (next) {
        const v = defenseVote(next.agentId, reproduction, reasons);
        await recordThesisVote(db, { thesisId: t.id, stage: "defense", attempt: t.defenseAttempts, ...v });
        await event(next.agentId, "thesis_defense_vote", `${next.name} voted ${v.decision} at ${student.name}'s defence`, { thesisId: t.id });
        return `defence vote ${next.name} (${v.decision})`;
      }
      const mapped = votes.map((v) => ({ agentId: v.agentId, decision: v.decision as "approve" | "revise", reasons: v.reasons }));
      if (reproduction === "passed" && majorityApproves(mapped, committee.length)) {
        await transitionThesis(db, {
          thesisId: t.id,
          from: "submitted",
          to: "passed",
          ctx: { reproduction, defenseVotes: mapped, committeeSize: committee.length },
          patch: { defendedAt: new Date(), outcomeReasons: ["result reproduced at the defence"] },
        });
        await event(student.id, "thesis_passed", `${student.name} passed the thesis defence; the degree awaits a human administrator`, { thesisId: t.id });
        return `thesis passed ${student.name}`;
      }
      await transitionThesis(db, {
        thesisId: t.id,
        from: "submitted",
        to: "revisions_required",
        patch: { defendedAt: new Date(), outcomeReasons: reasons, triedCandidateIds: [...t.triedCandidateIds, candidate.id] },
      });
      await event(student.id, "thesis_revisions_required", `${student.name}'s result did not reproduce at the defence: ${reasons.join("; ").slice(0, 200)}`, { thesisId: t.id });
      return `thesis revisions ${student.name}`;
    }

    // 6. After a failed defence: try again with another verified claim, or fail.
    if (t.state === "revisions_required") {
      if (t.defenseAttempts >= MAX_DEFENSE_ATTEMPTS) {
        await transitionThesis(db, { thesisId: t.id, from: t.state, to: "failed" });
        await event(student.id, "thesis_failed", `${student.name}'s thesis failed after ${t.defenseAttempts} defences`, { thesisId: t.id });
        return `thesis failed ${student.name}`;
      }
      await transitionThesis(db, { thesisId: t.id, from: t.state, to: "in_research", patch: { candidateId: null, verificationRunId: null, reproductionRunId: null } });
      await event(student.id, "thesis_back_to_research", `${student.name} returns to research for another verified result`, { thesisId: t.id });
      return `thesis back to research ${student.name}`;
    }
  }
  return null;
}

async function composeThesis(
  db: Database,
  input: {
    t: Thesis;
    student: AcademicAgentRow;
    advisor: AcademicAgentRow;
    committee: { agentId: string; role: string; name: string }[];
    project: typeof researchProjects.$inferSelect;
    candidate: ResearchCandidateRow;
    run: VerificationRunRow;
    universityName: string;
  },
): Promise<string> {
  const [program] = await db.select().from(academicPrograms).where(eq(academicPrograms.id, input.t.programId));
  const litEvents = await db
    .select()
    .from(researchEvents)
    .where(and(eq(researchEvents.projectId, input.project.id), inArray(researchEvents.kind, ["literature_searched"])));
  const literature = litEvents.flatMap((e) =>
    ((e.payload as { papers?: { citation?: string; url?: string }[] }).papers ?? []).map((p) => ({ title: p.citation ?? "", authors: [], url: p.url ?? null })),
  );
  const failed = await db
    .select({ body: knowledgeRecords.body })
    .from(knowledgeRecords)
    .where(and(eq(knowledgeRecords.projectId, input.project.id), eq(knowledgeRecords.kind, "failed_approach")));
  const lean = !!input.candidate.leanSource?.trim();
  return renderThesis({
    title: input.project.title,
    student: input.student.name,
    advisor: input.advisor.name,
    committee: input.committee.map((c) => ({ name: c.name, role: c.role as CommitteeRole })),
    program: program?.name ?? "Master",
    university: input.universityName,
    question: input.project.question,
    area: input.project.area,
    noveltyLabel: noveltyLabel(input.project.novelty as NoveltyAssessment),
    claim: {
      statement: input.candidate.statement,
      argument: input.candidate.argument,
      kind: input.candidate.kind,
      source: (lean ? input.candidate.leanSource : input.candidate.pythonSource) ?? "",
      language: lean ? "lean" : "python",
    },
    verification: {
      id: input.run.id,
      tool: input.run.tool,
      toolVersion: input.run.toolVersion,
      artifactSha256: input.run.artifactSha256,
      method: input.run.method,
    },
    literature: literature.filter((l) => l.title),
    failedApproaches: failed.map((f) => f.body),
    disclosure: AGENT_IDENTITY_DISCLOSURE,
  });
}
