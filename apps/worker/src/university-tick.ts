/**
 * Research scheduler for the Autonomous AI University. Runs beside the
 * delivery loop in the same worker process. Acts only on universities a human
 * has set to `running`.
 */
import { eq } from "drizzle-orm";
import { createDb, universities, type Database } from "@coppergate/db";
import {
  createInstruments,
  createLiteratureSource,
  createMindResolver,
  createPaidLlmGuard,
  createTeachingMindResolver,
  educationTick,
  thesisTick,
  universityTick,
} from "@coppergate/research";
import type { Logger } from "@coppergate/telemetry";

/** One arXiv client per process, so its request spacing holds across ticks. */
const literature = createLiteratureSource();

export async function runUniversityTicks(input: {
  db: Database;
  workerId: string;
  log: Logger;
  maxStepsPerUniversity?: number;
}): Promise<void> {
  const instruments = createInstruments();
  if (!instruments.ok) {
    input.log.error("university research disabled: instrument policy refused", { message: instruments.message });
    return;
  }
  const running = await input.db
    .select({ id: universities.id })
    .from(universities)
    .where(eq(universities.state, "running"));
  const mindFor = createMindResolver();
  const teachingMindFor = createTeachingMindResolver();
  const paidLlm = createPaidLlmGuard(input.db);
  for (const u of running) {
    try {
      const report = await universityTick(
        {
          db: input.db,
          workerId: input.workerId,
          mindFor,
          paidLlm,
          lean: instruments.lean,
          python: instruments.python,
          notebook: instruments.notebook,
          literature,
          projectGrantMicros: Number(process.env.RESEARCH_PROJECT_GRANT_MICROS ?? 200_000),
          instrumentMicrosPerSecond: Number(process.env.INSTRUMENT_MICROS_PER_SECOND ?? 100),
          log: (msg, meta) => input.log.warn(msg, meta),
        },
        u.id,
        { maxSteps: input.maxStepsPerUniversity ?? 4 },
      );
      if (report.proposed || report.steps.length) {
        input.log.info("university tick", {
          universityId: u.id,
          proposed: report.proposed,
          steps: report.steps.map((s) => s.kind),
        });
      }
      const edu = await educationTick(
        { db: input.db, teachingMindFor, paidLlm, lean: instruments.lean, python: instruments.python, code: instruments.code },
        u.id,
        { maxActions: 8 },
      );
      if (edu.actions.length || edu.waiting) {
        input.log.info("education tick", { universityId: u.id, actions: edu.actions, waiting: edu.waiting });
      }
      const thesis = await thesisTick(
        { db: input.db, lean: instruments.lean, python: instruments.python, notebook: instruments.notebook },
        u.id,
        { maxActions: 8 },
      );
      if (thesis.actions.length || thesis.waiting) {
        input.log.info("thesis tick", { universityId: u.id, actions: thesis.actions, waiting: thesis.waiting });
      }
    } catch (e) {
      input.log.error("university tick failed", { universityId: u.id, error: (e as Error).message });
    }
  }
}

/** Start the periodic research scheduler. Returns a stop function. */
export function startUniversityScheduler(input: {
  databaseUrl: string;
  workerId: string;
  log: Logger;
  intervalMs?: number;
}): () => void {
  if (process.env.UNIVERSITY_SCHEDULER === "off") {
    input.log.info("university scheduler disabled (UNIVERSITY_SCHEDULER=off)");
    return () => {};
  }
  const db = createDb(input.databaseUrl, { max: 2 });
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void runUniversityTicks({ db, workerId: input.workerId, log: input.log }).finally(() => {
      busy = false;
    });
  }, input.intervalMs ?? Number(process.env.UNIVERSITY_TICK_MS ?? 30_000));
  timer.unref();
  return () => clearInterval(timer);
}
