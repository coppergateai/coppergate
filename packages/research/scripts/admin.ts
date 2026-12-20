/**
 * Human administrative actions on the live university, run from the manual
 * "University admin" workflow (.github/workflows/university-admin.yml) by a
 * repository maintainer. Each action records an institutional decision.
 *
 *   ADMIN_ACTION=open-department ADMIN_TARGET=computer-science-ai
 *   ADMIN_ACTION=approve-course  ADMIN_TARGET=CSAI.1000
 *   ADMIN_ACTION=open-research-scope ADMIN_TARGET=theory-of-computation,programming-languages
 *   ADMIN_ACTION=confer-degree   ADMIN_TARGET=<thesis id>
 *   ADMIN_ACTION=status
 *
 * UNIVERSITY_SLUG selects the university by name when several exist
 * (default: the only one).
 */
import { and, eq } from "drizzle-orm";
import {
  approveCourse,
  conferMasterDegree,
  listTheses,
  closeDb,
  createDb,
  courses,
  institutionalDecisions,
  listUniversityStructure,
  openDepartment,
  openResearchScope,
  universities,
} from "@coppergate/db";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const action = process.env.ADMIN_ACTION ?? "status";
const target = (process.env.ADMIN_TARGET ?? "").trim();
const actor = `github:${process.env.GITHUB_ACTOR ?? "unknown"}`;

const db = createDb(url, { max: 2 });
try {
  const all = await db.select().from(universities);
  if (all.length !== 1) throw new Error(`expected exactly one university, found ${all.length}`);
  const u = all[0]!;
  if (action === "open-department") {
    if (!target) throw new Error("ADMIN_TARGET (department key) is required");
    const report = await openDepartment(db, { universityId: u.id, departmentKey: target, humanActorId: actor, reason: `Opened by ${actor} via the admin workflow` });
    console.log(JSON.stringify({ action, target, report }));
  } else if (action === "approve-course") {
    if (!target) throw new Error("ADMIN_TARGET (course code) is required");
    const [c] = await db.select().from(courses).where(and(eq(courses.universityId, u.id), eq(courses.code, target)));
    if (!c) throw new Error(`course ${target} not found`);
    // Course approval is recorded against the founding administrator.
    const [founded] = await db
      .select()
      .from(institutionalDecisions)
      .where(and(eq(institutionalDecisions.universityId, u.id), eq(institutionalDecisions.decision, "university_founded")));
    if (!founded) throw new Error("no founding administrator on record");
    const course = await approveCourse(db, { universityId: u.id, courseId: c.id, humanUserId: founded.actorId });
    console.log(JSON.stringify({ action, target, state: course.state }));
  } else if (action === "open-research-scope") {
    const areas = target.split(",").map((a) => a.trim()).filter(Boolean);
    if (!areas.length) throw new Error("ADMIN_TARGET (comma-separated research areas) is required");
    const report = await openResearchScope(db, { universityId: u.id, areas, humanActorId: actor, reason: `Research scope extended by ${actor} via the admin workflow` });
    console.log(JSON.stringify({ action, areas, report }));
  } else if (action === "confer-degree") {
    if (!target) throw new Error("ADMIN_TARGET (thesis id) is required");
    const t = await conferMasterDegree(db, { universityId: u.id, thesisId: target, humanActorId: actor });
    console.log(JSON.stringify({ action, target, title: t.title, conferredAt: t.conferredAt }));
  } else if (action === "status") {
    const s = await listUniversityStructure(db, u.id);
    const cs = await db.select({ code: courses.code, state: courses.state }).from(courses).where(eq(courses.universityId, u.id));
    console.log(
      JSON.stringify(
        {
          state: u.state,
          approvedScope: u.approvedScope,
          schools: s.map((f) => ({ key: f.key, name: f.name, operational: f.operational, departments: f.departments.map((d) => `${d.key}${d.operational ? " (open)" : ""}`) })),
          courses: cs,
          theses: (await listTheses(db, u.id)).map((r) => ({
            id: r.thesis.id,
            student: r.studentName,
            title: r.thesis.title,
            state: r.thesis.state,
            degreeConferred: !!r.thesis.conferredAt,
          })),
        },
        null,
        2,
      ),
    );
  } else {
    throw new Error(`unknown action ${action}`);
  }
} finally {
  await closeDb(db);
}
