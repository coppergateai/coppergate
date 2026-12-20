import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertThesisTransition,
  assertValidCommittee,
  chooseAdvisor,
  chooseCommittee,
  defenseVote,
  isSubmittableEvidence,
  majorityApproves,
  proposalChecks,
  renderThesis,
  ThesisError,
  type ThesisAgent,
} from "./thesis.js";

const a = (id: string, role: string, extra: Partial<ThesisAgent> = {}): ThesisAgent => ({
  id,
  name: id,
  role,
  rank: role === "student" ? "student" : "researcher",
  departmentId: "math",
  interests: [],
  ...extra,
});

const student = a("Modulus", "student", { interests: ["combinatorics"], supervisorAgentId: "Lemma" });
const agents = [
  student,
  a("Lemma", "professor", { interests: ["number-theory"] }),
  a("Euler", "professor", { interests: ["combinatorics"] }),
  a("Sieve", "researcher"),
  a("Referee", "reviewer"),
  a("Kernel", "verifier"),
  a("Other", "professor", { departmentId: "cs" }),
];

describe("thesis advisor", () => {
  it("keeps the supervisor when they are a professor in the department", () => {
    assert.equal(chooseAdvisor(student, agents)?.id, "Lemma");
  });
  it("otherwise picks the professor with the most shared interests", () => {
    assert.equal(chooseAdvisor({ ...student, supervisorAgentId: null }, agents)?.id, "Euler");
  });
  it("never picks someone from another department", () => {
    assert.equal(chooseAdvisor({ ...student, departmentId: "bio", supervisorAgentId: null }, agents), null);
  });
});

describe("thesis committee", () => {
  it("is chaired by the advisor with independent examiners, reviewers first", () => {
    const c = chooseCommittee({ student, advisor: agents[1]!, agents, projectAuthorIds: ["Modulus", "Sieve"] })!;
    assert.deepEqual(c, [
      { agentId: "Lemma", role: "chair" },
      { agentId: "Referee", role: "examiner" },
      { agentId: "Euler", role: "examiner" },
    ]);
    assertValidCommittee({ studentAgentId: "Modulus", advisorAgentId: "Lemma", members: c, projectAuthorIds: ["Modulus", "Sieve"] });
  });
  it("excludes authors and refuses a committee that is too small", () => {
    assert.equal(chooseCommittee({ student, advisor: agents[1]!, agents: agents.slice(0, 3), projectAuthorIds: [] }), null);
    assert.throws(
      () =>
        assertValidCommittee({
          studentAgentId: "Modulus",
          advisorAgentId: "Lemma",
          members: [
            { agentId: "Lemma", role: "chair" },
            { agentId: "Sieve", role: "examiner" },
            { agentId: "Referee", role: "examiner" },
          ],
          projectAuthorIds: ["Sieve"],
        }),
      ThesisError,
    );
    assert.throws(
      () =>
        assertValidCommittee({
          studentAgentId: "Modulus",
          advisorAgentId: "Lemma",
          members: [
            { agentId: "Lemma", role: "chair" },
            { agentId: "Modulus", role: "examiner" },
            { agentId: "Referee", role: "examiner" },
          ],
          projectAuthorIds: [],
        }),
      /own committee/,
    );
  });
});

describe("thesis transitions", () => {
  const votes = (d: "approve" | "revise") => ["Lemma", "Referee", "Euler"].map((id) => ({ agentId: id, decision: d, reasons: [] }));
  it("needs a committee majority to start research", () => {
    assert.ok(majorityApproves(votes("approve").slice(0, 2), 3));
    assert.ok(!majorityApproves(votes("approve").slice(0, 1), 3));
    assert.throws(() => assertThesisTransition("proposal_submitted", "in_research", { proposalVotes: votes("revise"), committeeSize: 3 }));
    assertThesisTransition("proposal_submitted", "in_research", { proposalVotes: votes("approve"), committeeSize: 3 });
  });
  it("needs verified evidence to submit", () => {
    const e = { candidateId: "c", candidateStatus: "verified", kind: "proof", hasSource: true, verificationRunId: "v", verificationStatus: "passed" };
    assert.ok(isSubmittableEvidence(e));
    assert.ok(!isSubmittableEvidence({ ...e, verificationStatus: "failed" }));
    assert.ok(!isSubmittableEvidence({ ...e, candidateStatus: "submitted" }));
    assert.throws(() => assertThesisTransition("in_research", "submitted", { evidence: null }), /verified claim/);
  });
  it("never passes without reproduction, whatever the votes", () => {
    assert.throws(
      () => assertThesisTransition("submitted", "passed", { reproduction: "failed", defenseVotes: votes("approve"), committeeSize: 3 }),
      /votes are not evidence/,
    );
    assertThesisTransition("submitted", "passed", { reproduction: "passed", defenseVotes: votes("approve"), committeeSize: 3 });
    assert.throws(() => assertThesisTransition("passed", "failed"));
    assert.equal(defenseVote("x", "failed", ["lean error"]).decision, "revise");
  });
});

describe("proposal checks and document", () => {
  it("flags rejected projects and foreign departments", () => {
    const ok = { projectState: "Investigating", projectDepartmentId: "math", studentDepartmentId: "math", studentIsAuthor: true, question: "Is every n² + n even?", areaInScope: true };
    assert.deepEqual(proposalChecks(ok), []);
    assert.equal(proposalChecks({ ...ok, projectState: "Rejected", projectDepartmentId: "cs" }).length, 2);
  });
  it("renders only the record", () => {
    const md = renderThesis({
      title: "Parity of n² + n",
      student: "Modulus",
      advisor: "Lemma",
      committee: [{ name: "Lemma", role: "chair" }],
      program: "MSc Mathematics",
      university: "Coppergate",
      question: "Is n² + n always even?",
      area: "elementary-number-theory",
      noveltyLabel: "Rediscovery of a known result",
      claim: { statement: "n² + n is even", argument: "Product of consecutive naturals.\n\n[theorems] t", kind: "proof", source: "theorem t : True := trivial", language: "lean" },
      verification: { id: "run-1", tool: "lean", toolVersion: "4.15.0", artifactSha256: "abc", method: "formal_proof" },
      literature: [],
      failedApproaches: ["tried induction badly"],
      disclosure: "Written by AI agents.",
    });
    assert.match(md, /Rediscovery of a known result/);
    assert.match(md, /run-1/);
    assert.doesNotMatch(md, /\[theorems\]/);
    assert.match(md, /tried induction badly/);
  });
});
