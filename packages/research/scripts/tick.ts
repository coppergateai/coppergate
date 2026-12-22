/**
 * One bounded research session for every university a human has set to
 * `running`, then exit. Meant for a scheduled job (see
 * .github/workflows/university-tick.yml) where no long-running worker exists.
 *
 *   DATABASE_URL=… LEAN_BIN=… pnpm --filter @coppergate/research tick
 *
 *   TICK_DURATION_SEC   how long to keep ticking (default 600)
 *   TICK_INTERVAL_SEC   pause between ticks (default 10)
 *   TICK_MAX_STEPS      research steps per university per tick (default 6)
 *
 * Paused or stopped universities are never touched. Agent minds come from each
 * agent's own model config; deterministic agents cost nothing. Paid models run
 * only with LLM_PAID_ENABLED=1 and a human-set monthly cap (see docs/university/LLM.md).
 * Each tick also runs the education engine (courses, exams, grading) and the
 * master's thesis engine (advisor, proposal, committee, defence).
 * Before the first tick, each running university's structure is synced
 * (additively) with the institutional catalogue.
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import {
  academicAgents,
  closeDb,
  createDb,
  grantLedger,
  llmSpendThisMonth,
  researchEvents,
  researchProjects,
  syncInstitutionCatalog,
  universities,
} from "@coppergate/db";
import { monthlyCapFromLimits } from "@coppergate/university";
import {
  createInstruments,
  createLiteratureSource,
  createMindResolver,
  createPaidLlmGuard,
  createTeachingMindResolver,
  educationTick,
  thesisTick,
  universityTick,
} from "../src/index.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

const durationMs = Number(process.env.TICK_DURATION_SEC ?? 600) * 1000;
const intervalMs = Number(process.env.TICK_INTERVAL_SEC ?? 10) * 1000;
const maxSteps = Number(process.env.TICK_MAX_STEPS ?? 6);
const workerId = `scheduled-${process.env.GITHUB_RUN_ID ?? process.pid}`;

const instruments = createInstruments();
// arXiv search during literature review (LITERATURE_SEARCH=off disables it).
const literature = createLiteratureSource();
if (!instruments.ok) throw new Error(instruments.message);

const db = createDb(url, { max: 2 });
const mindFor = createMindResolver();
const teachingMindFor = createTeachingMindResolver();
const paidLlm = createPaidLlmGuard(db);
const deadline = Date.now() + durationMs;
let totalSteps = 0;
let totalProposed = 0;

try {
  // Catalogue sync: adds missing schools/departments/research groups, renames,
  // and removes only empty retired schools. Never opens anything; a no-op once in line.
  for (const u of await db.select({ id: universities.id, name: universities.name }).from(universities).where(eq(universities.state, "running"))) {
    try {
      const r = await syncInstitutionCatalog(db, { universityId: u.id });
      const n = r.schoolsAdded.length + r.schoolsRenamed.length + r.departmentsAdded.length + r.departmentsRenamed.length + r.groupsAdded.length + r.schoolsRemoved.length;
      if (n) console.log(`[${u.name}] catalogue synced: ${JSON.stringify(r)}`);
      if (r.unlisted.length) console.log(`[${u.name}] schools not in the catalogue (kept): ${r.unlisted.join(", ")}`);
    } catch (e) {
      console.error(`[${u.name}] catalogue sync failed: ${(e as Error).message}`);
    }
  }
  while (Date.now() < deadline) {
    const running = await db
      .select({ id: universities.id, name: universities.name })
      .from(universities)
      .where(eq(universities.state, "running"));
    if (running.length === 0) {
      console.log("no running university; nothing to do");
      break;
    }
    let didWork = false;
    for (const u of running) {
      try {
        const report = await universityTick(
          {
            db,
            workerId,
            mindFor,
            paidLlm,
            lean: instruments.lean,
            python: instruments.python,
            notebook: instruments.notebook,
            literature,
            projectGrantMicros: Number(process.env.RESEARCH_PROJECT_GRANT_MICROS ?? 200_000),
            instrumentMicrosPerSecond: Number(process.env.INSTRUMENT_MICROS_PER_SECOND ?? 100),
            log: (msg, meta) => console.warn(msg, meta ?? ""),
          },
          u.id,
          { maxSteps },
        );
        if (report.proposed || report.steps.length) {
          didWork = true;
          totalProposed += report.proposed;
          totalSteps += report.steps.length;
          console.log(`[${u.name}] proposed=${report.proposed} steps=${report.steps.map((s) => s.kind).join(",")}`);
        }
        const edu = await educationTick(
          { db, teachingMindFor, paidLlm, lean: instruments.lean, python: instruments.python, code: instruments.code, log: (msg, meta) => console.warn(msg, meta ?? "") },
          u.id,
          { maxActions: maxSteps * 2 },
        );
        if (edu.actions.length) {
          didWork = true;
          totalSteps += edu.actions.length;
          console.log(`[${u.name}] education: ${edu.actions.join("; ")}`);
        }
        if (edu.waiting) console.log(`[${u.name}] education waiting: ${edu.waiting}`);
        const thesis = await thesisTick(
          { db, lean: instruments.lean, python: instruments.python, notebook: instruments.notebook, log: (msg, meta) => console.warn(msg, meta ?? "") },
          u.id,
          { maxActions: maxSteps * 2 },
        );
        if (thesis.actions.length) {
          didWork = true;
          totalSteps += thesis.actions.length;
          console.log(`[${u.name}] thesis: ${thesis.actions.join("; ")}`);
        }
        if (thesis.waiting) console.log(`[${u.name}] thesis waiting: ${thesis.waiting}`);
      } catch (e) {
        console.error(`[${u.name}] tick failed: ${(e as Error).message}`);
      }
    }
    // Nothing claimable right now (waiting on leases, limits or budget): stop early.
    if (!didWork) break;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  console.log(`session done: proposed=${totalProposed} steps=${totalSteps}`);
  // Audit lines: who proposed in the last day (with model) and paid spend this month.
  for (const u of await db.select().from(universities).where(eq(universities.state, "running"))) {
    const recent = await db
      .select({ title: researchProjects.title, novelty: researchProjects.novelty, state: researchProjects.state, name: academicAgents.name, provider: academicAgents.provider, model: academicAgents.model })
      .from(researchProjects)
      .innerJoin(academicAgents, eq(academicAgents.id, researchProjects.proposerAgentId))
      .where(and(eq(researchProjects.universityId, u.id), gte(researchProjects.createdAt, new Date(Date.now() - 86_400_000))));
    for (const r of recent) console.log(`[${u.name}] proposal (24h): "${r.title}" by ${r.name} (${r.provider}/${r.model}) state=${r.state} novelty=${r.novelty}`);
    const spent = await llmSpendThisMonth(db, { universityId: u.id });
    const cap = monthlyCapFromLimits(u.limits);
    console.log(`[${u.name}] paid LLM spend this month: $${(spent / 1e6).toFixed(4)} of $${(cap / 1e6).toFixed(2)}`);
    // Where the paid spend went (agent and operation) and what paid agents did
    // in the last day, so a paid call that yields no proposal is visible.
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const paidRows = await db
      .select({ agentId: grantLedger.agentId, op: sql<string>`${grantLedger.meta}->>'op'`, n: sql<number>`count(*)::int`, micros: sql<number>`sum(${grantLedger.costMicros})::bigint` })
      .from(grantLedger)
      .where(and(eq(grantLedger.universityId, u.id), gte(grantLedger.createdAt, monthStart), sql`${grantLedger.meta}->>'paid' = 'true'`))
      .groupBy(grantLedger.agentId, sql`${grantLedger.meta}->>'op'`);
    const agentRows = await db.select({ id: academicAgents.id, name: academicAgents.name, provider: academicAgents.provider }).from(academicAgents).where(eq(academicAgents.universityId, u.id));
    const nameOf = (id: string | null) => agentRows.find((a) => a.id === id)?.name ?? "unknown";
    for (const r of paidRows) console.log(`[${u.name}] paid spend: ${nameOf(r.agentId)} ${r.op ?? "?"} x${r.n} $${(Number(r.micros) / 1e6).toFixed(4)}`);
    const paidAgentIds = agentRows.filter((a) => a.provider !== "deterministic").map((a) => a.id);
    if (paidAgentIds.length) {
      const evs = await db
        .select({ agentId: researchEvents.agentId, kind: researchEvents.kind, summary: researchEvents.summary, at: researchEvents.createdAt })
        .from(researchEvents)
        .where(and(eq(researchEvents.universityId, u.id), inArray(researchEvents.agentId, paidAgentIds), gte(researchEvents.createdAt, new Date(Date.now() - 86_400_000))))
        .orderBy(desc(researchEvents.id))
        .limit(10);
      for (const e of evs) console.log(`[${u.name}] paid agent event (24h): ${nameOf(e.agentId)} ${e.kind} @${e.at.toISOString()}: ${e.summary.slice(0, 200)}`);
    }
  }
} finally {
  await closeDb(db);
}
