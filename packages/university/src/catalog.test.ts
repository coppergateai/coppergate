import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import {
  CSAI_PROGRAMS,
  CSAI_SUBJECTS,
  CS_RESEARCH_AREAS,
  MVP_RESEARCH_AREAS,
  SCHOOL_CATALOG,
  isResearchArea,
  researchAreaDepartment,
  FACULTY_CATALOG,
  RETIRED_SCHOOL_KEYS,
  csaiSubarea,
  isTeachableNow,
  professorialTitle,
  subjectLevel,
  validateCatalog,
} from "./index.js";

describe("institutional catalogue", () => {
  it("is internally consistent", () => {
    assert.deepEqual(validateCatalog(), []);
  });

  it("keeps the operational mathematics department and its MVP group", () => {
    const math = FACULTY_CATALOG.find((f) => f.key === "mathematical-sciences");
    assert.ok(math?.operational);
    const dept = math.departments.find((d) => d.key === "mathematics");
    assert.ok(dept?.operational);
    assert.ok(dept.groups.some((g) => g.key === "discrete-structures"));
    assert.equal(FACULTY_CATALOG.filter((f) => f.operational).length, 1);
  });

  it("hosts computer science and AI in one computing department, not a separate AI school", () => {
    const computing = FACULTY_CATALOG.find((f) => f.key === "computer-science");
    assert.equal(computing?.name, "College of Computing");
    const dept = computing.departments.find((d) => d.key === "computer-science-ai");
    assert.ok(dept && !dept.operational);
    assert.ok(dept.groups.length >= 6);
    assert.ok(RETIRED_SCHOOL_KEYS.includes("artificial-intelligence"));
    assert.ok(!FACULTY_CATALOG.some((f) => f.key === "artificial-intelligence"));
  });

  it("numbers subjects by level and subarea", () => {
    assert.equal(subjectLevel("CSAI.1210"), "undergraduate");
    assert.equal(subjectLevel("CSAI.5220"), "graduate");
    assert.equal(subjectLevel("CSAI.THM"), "research");
    assert.equal(subjectLevel("CSAI.9000"), null);
    assert.equal(subjectLevel("CSAI.12"), null);
    assert.equal(csaiSubarea("CSAI.1210"), "Theoretical Computer Science");
    assert.equal(csaiSubarea("CSAI.5220"), "Theoretical Computer Science");
    assert.equal(csaiSubarea("CSAI.3900"), "Machine Learning");
  });

  it("offers both bachelor programs and a doctorate with MIT-style milestones", () => {
    const codes = CSAI_PROGRAMS.map((p) => p.code);
    assert.deepEqual(codes, ["CSAI-CS", "CSAI-AID", "CSAI-MENG", "CSAI-PHD"]);
    const phd = CSAI_PROGRAMS.find((p) => p.code === "CSAI-PHD");
    assert.ok(phd?.milestones?.includes("research_qualifying_exam"));
  });

  it("knows which subjects today's instruments can grade", () => {
    const now = CSAI_SUBJECTS.filter((s) => isTeachableNow(s.instruments)).map((s) => s.code);
    assert.ok(now.includes("CSAI.1200"));
    assert.ok(now.includes("CSAI.3700"));
    assert.ok(now.includes("CSAI.1000"), "programming is graded by code tests");
    assert.ok(!now.includes("CSAI.3950"));
  });
});

describe("professorial titles", () => {
  it("follow the verified record only", () => {
    assert.equal(professorialTitle({ formallyVerified: 3, accurateReviews: 2, supervisedCompletions: 0 }), "assistant_professor");
    assert.equal(professorialTitle({ formallyVerified: 6, accurateReviews: 4, supervisedCompletions: 0 }), "assistant_professor");
    assert.equal(professorialTitle({ formallyVerified: 6, accurateReviews: 4, supervisedCompletions: 1 }), "associate_professor");
    assert.equal(professorialTitle({ formallyVerified: 12, accurateReviews: 8, supervisedCompletions: 2 }), "professor");
  });
});

test("CS research areas are CSAI research groups and map to that department", () => {
  const csai = SCHOOL_CATALOG.flatMap((s) => s.departments).find((d) => d.key === "computer-science-ai")!;
  for (const area of CS_RESEARCH_AREAS) {
    assert.ok(csai.researchAreas.some((g) => g.key === area), area);
    assert.equal(researchAreaDepartment(area), "computer-science-ai");
    assert.ok(isResearchArea(area));
  }
  for (const area of MVP_RESEARCH_AREAS) assert.equal(researchAreaDepartment(area), "mathematics");
  assert.equal(researchAreaDepartment("machine-learning"), null);
  assert.equal(isResearchArea("machine-learning"), false);
});
