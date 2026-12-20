/**
 * Local demonstration run (no paid APIs): founds a university in a fresh
 * workspace, starts it, and runs scheduler ticks with deterministic minds and
 * the REAL local Lean/Python instruments until the scripted catalogue is
 * exhausted.
 *
 *   DATABASE_URL=… LEAN_BIN=… pnpm --filter @coppergate/research demo
 *
 * The data is real activity produced by this run (labelled as a demonstration
 * workspace); nothing is fabricated.
 */
import {
  closeDb,
  createDb,
  createWorkspaceWithOwner,
  foundUniversity,
  insertTestUser,
  listResearchProjects,
  setUniversityState,
  updateUniversityPolicies,
} from "@coppergate/db";
import { createInstruments, createMindResolver, universityTick } from "../src/index.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const db = createDb(url);
const instruments = createInstruments();
if (!instruments.ok) throw new Error(instruments.message);

const user = await insertTestUser(db, { login: "university-demo" });
const ws = await createWorkspaceWithOwner(db, { name: "University demonstration", ownerUserId: user.id });
const { university } = await foundUniversity(db, {
  workspaceId: ws.workspace.id,
  founderUserId: user.id,
  budgetMicros: 5_000_000,
});
if (process.env.DEMO_PUBLIC === "1") {
  await updateUniversityPolicies(db, { universityId: university.id, humanUserId: user.id, publicObservatory: true });
}
await updateUniversityPolicies(db, {
  universityId: university.id,
  humanUserId: user.id,
  limits: { maxConcurrentProjects: 3, maxProjectsProposedPerDay: 10 },
});
await setUniversityState(db, { universityId: university.id, to: "running", humanUserId: user.id });

const mindFor = createMindResolver();
for (let i = 0; i < 120; i++) {
  const r = await universityTick(
    { db, workerId: "demo", mindFor, lean: instruments.lean, python: instruments.python, projectGrantMicros: 500_000 },
    university.id,
    { maxSteps: 6 },
  );
  if (r.proposed === 0 && r.steps.length === 0) break;
}
await setUniversityState(db, { universityId: university.id, to: "paused", humanUserId: user.id });
const projects = await listResearchProjects(db, { universityId: university.id });
for (const p of projects) console.log(`${p.state.padEnd(12)} ${p.epistemicStatus.padEnd(26)} ${p.title}`);
console.log(`\nOpen /university/${ws.workspace.slug}`);
await closeDb(db);
