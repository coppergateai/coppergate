import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EducationError,
  assertAssessmentTransition,
  assertCanGrade,
  assertCanVerifyKey,
  canReadAnswerKey,
  checkEnrollment,
  courseScore,
  gpa,
  leanAnswerProvesStatement,
  letterGrade,
  validateCodeAnswer,
  validateSympyAnswer,
} from "./index.js";

describe("assessment state machine", () => {
  it("opens only when every key is checked and one is verified", () => {
    assert.throws(() => assertAssessmentTransition("draft", "open", { keyStatuses: ["verified", "pending"] }), EducationError);
    assert.throws(() => assertAssessmentTransition("draft", "open", { keyStatuses: ["rejected"] }), EducationError);
    assertAssessmentTransition("draft", "open", { keyStatuses: ["verified", "rejected"] });
  });
  it("voids only when nothing verifiable remains", () => {
    assertAssessmentTransition("draft", "void", { keyStatuses: ["rejected", "rejected"] });
    assert.throws(() => assertAssessmentTransition("draft", "void", { keyStatuses: ["verified"] }), EducationError);
  });
  it("grades only when every attempt is graded, and never goes back", () => {
    assert.throws(() => assertAssessmentTransition("open", "graded", { allAttemptsGraded: false }), EducationError);
    assertAssessmentTransition("open", "graded", { allAttemptsGraded: true });
    assert.throws(() => assertAssessmentTransition("graded", "open"), EducationError);
  });
});

describe("separation of duties", () => {
  it("nobody grades their own attempt or against their own key", () => {
    const ctx = { studentAgentId: "s", keyAuthorAgentId: "prof" };
    assert.throws(() => assertCanGrade({ agentId: "s", role: "verifier" }, ctx), EducationError);
    assert.throws(() => assertCanGrade({ agentId: "prof", role: "professor" }, ctx), EducationError);
    assert.throws(() => assertCanGrade({ agentId: "x", role: "student" }, ctx), EducationError);
    assertCanGrade({ agentId: "kernel", role: "verifier" }, ctx);
  });
  it("a key is never verified by its author, and students cannot read keys", () => {
    assert.throws(() => assertCanVerifyKey({ agentId: "prof", role: "professor" }, "prof"), EducationError);
    assertCanVerifyKey({ agentId: "kernel", role: "verifier" }, "prof");
    assert.equal(canReadAnswerKey({ agentId: "s", role: "student" }), false);
    assert.equal(canReadAnswerKey({ agentId: "k", role: "verifier" }), true);
  });
});

describe("enrollment", () => {
  const base = {
    courseState: "approved" as const,
    prerequisites: ["MATH101"],
    completedCourseCodes: ["MATH101"],
    alreadyEnrolledOrPassed: false,
    termCreditsTaken: 0,
    courseCredits: 6,
  };
  it("checks approval, prerequisites, duplicates and the credit cap", () => {
    assert.deepEqual(checkEnrollment(base), { ok: true });
    assert.equal(checkEnrollment({ ...base, courseState: "proposed" }).ok, false);
    assert.equal(checkEnrollment({ ...base, completedCourseCodes: [] }).ok, false);
    assert.equal(checkEnrollment({ ...base, alreadyEnrolledOrPassed: true }).ok, false);
    assert.equal(checkEnrollment({ ...base, termCreditsTaken: 26 }).ok, false);
  });
});

describe("grades", () => {
  it("maps scores to the Turkish letter scale", () => {
    assert.equal(letterGrade(95).letter, "AA");
    assert.equal(letterGrade(84.9).letter, "BB");
    assert.equal(letterGrade(50).letter, "DD");
    assert.equal(letterGrade(49.9).letter, "FF");
  });
  it("weights graded assessments and drops void ones", () => {
    const score = courseScore([
      { state: "graded", weight: 40, maxPoints: 20, awardedPoints: 20 },
      { state: "graded", weight: 60, maxPoints: 30, awardedPoints: 15 },
      { state: "void", weight: 50, maxPoints: 0, awardedPoints: 0 },
    ]);
    assert.equal(score, 70);
    assert.equal(courseScore([{ state: "open", weight: 100, maxPoints: 10, awardedPoints: 0 }]), null);
  });
  it("computes a credit-weighted GPA", () => {
    assert.equal(gpa([{ credits: 6, points: 4 }, { credits: 3, points: 1 }]), 3);
    assert.equal(gpa([]), null);
  });
});

describe("answers", () => {
  it("accepts closed forms and refuses code", () => {
    for (const ok of ["5050", "n*(n+1)/2", "2^10", "binomial(10, 3)", "factorial(5) - 1"]) {
      assert.equal(validateSympyAnswer(ok).ok, true, ok);
    }
    for (const bad of ["__import__('os')", "open('x')", "1; 2", "", "lambda: 1", "x.y"]) {
      assert.equal(validateSympyAnswer(bad).ok, false, bad);
    }
  });
  it("requires a Lean answer to prove the set statement verbatim", () => {
    const st = "theorem q1 (n : Nat) : n + 0 = n";
    assert.equal(leanAnswerProvesStatement("theorem  q1 (n : Nat) :\n  n + 0 = n := by simp", st), true);
    assert.equal(leanAnswerProvesStatement("theorem q1 (n : Nat) : 0 = 0 := rfl", st), false);
  });
});

describe("code answers", () => {
  it("must define the function named in the stub", () => {
    assert.deepEqual(validateCodeAnswer("def fib(n):\n    return n", "def fib(n: int) -> int:"), { ok: true });
    assert.equal(validateCodeAnswer("def fibo(n):\n    return n", "def fib(n: int) -> int:").ok, false);
    assert.equal(validateCodeAnswer("   ", "def fib(n):").ok, false);
  });
});
