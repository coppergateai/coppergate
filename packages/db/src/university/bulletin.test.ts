import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { isoWeekKey, isQuietWeek, shiftWeek } from "@coppergate/university";
import { closeDb, createDb, type Database } from "../client.js";
import { createWorkspaceWithOwner, insertTestUser } from "../workspaces.js";
import { academicAgents, departments } from "./schema.js";
import { foundUniversity } from "./institution.js";
import { proposeResearchProject } from "./research.js";
import { getWeeklyBulletin, listBulletinWeeks } from "./bulletin.js";

const url = process.env.DATABASE_URL;

describe("weekly bulletin", { skip: !url }, () => {
  let db: Database;
  let universityId: string;

  before(async () => {
    db = createDb(url!);
    const user = await insertTestUser(db);
    const workspaceId = (await createWorkspaceWithOwner(db, { name: "Bulletin WS", ownerUserId: user.id })).workspace.id;
    universityId = (await foundUniversity(db, { workspaceId, founderUserId: user.id, budgetMicros: 1_000_000 })).university.id;
    const [dept] = await db
      .select()
      .from(departments)
      .where(and(eq(departments.universityId, universityId), eq(departments.key, "mathematics")));
    const agents = await db.select().from(academicAgents).where(eq(academicAgents.universityId, universityId));
    await proposeResearchProject(db, {
      universityId,
      departmentId: dept!.id,
      proposerAgentId: agents.find((a) => a.name === "Sieve")!.id,
      title: "Parity of n(n+1)",
      question: "Is n(n+1) even for every natural number n? (bulletin)",
      area: "elementary-number-theory",
    });
  });

  after(async () => {
    await closeDb(db);
  });

  it("counts this week's recorded rows and nothing from other weeks", async () => {
    const week = isoWeekKey(new Date());
    const b = (await getWeeklyBulletin(db, { universityId, week }))!;
    assert.equal(b.inProgress, true);
    assert.deepEqual(b.research.proposed.map((p) => p.title), ["Parity of n(n+1)"]);
    assert.equal(b.people.newAgents.length, 6, "the founding cohort joined this week");
    assert.equal(b.verification.runs, 0);
    assert.equal(b.research.published.length, 0);
    assert.equal(isQuietWeek(b), false);

    const before = (await getWeeklyBulletin(db, { universityId, week: shiftWeek(week, -1)! }))!;
    assert.equal(isQuietWeek(before), true);
    assert.equal(before.inProgress, false);
    assert.equal(await getWeeklyBulletin(db, { universityId, week: "not-a-week" }), null);
  });

  it("lists weeks with activity, current week first", async () => {
    const weeks = await listBulletinWeeks(db, { universityId });
    assert.equal(weeks[0], isoWeekKey(new Date()));
    assert.equal(new Set(weeks).size, weeks.length);
  });
});
