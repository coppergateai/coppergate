import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { CodeTestsInstrument, LocalInstrumentExecutor, scanGradedCode, splitTests } from "./index.js";

const hasPython = (() => {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const TESTS = "assert add(2, 3) == 5\nassert add(-1, 1) == 0\n# a comment\n\nassert add(0, 0) == 0";

describe("code tests static policy", () => {
  it("splits tests into statements and skips comments", () => {
    assert.deepEqual(splitTests(TESTS), ["assert add(2, 3) == 5", "assert add(-1, 1) == 0", "assert add(0, 0) == 0"]);
  });
  it("refuses reflection and system modules", () => {
    assert.ok(scanGradedCode("def f():\n    return getattr(print, 'x')").length > 0);
    assert.ok(scanGradedCode("import os").length > 0);
    assert.ok(scanGradedCode("x = print.__self__").length > 0);
    assert.ok(scanGradedCode("def f():\n    return open('a')").length > 0);
    assert.deepEqual(scanGradedCode("from math import gcd\ndef f(a, b):\n    return gcd(a, b)"), []);
  });
});

describe("code tests instrument", { skip: !hasPython }, () => {
  const inst = new CodeTestsInstrument(new LocalInstrumentExecutor());

  it("passes a correct solution", async () => {
    const r = await inst.run({ solution: "def add(a, b):\n    return a + b\n", tests: TESTS });
    assert.equal(r.status, "passed", r.logs);
    assert.match(r.logs, /3\/3 tests passed/);
  });

  it("fails a wrong solution and says which tests failed", async () => {
    const r = await inst.run({ solution: "def add(a, b):\n    return a + b + (1 if a < 0 else 0)\n", tests: TESTS });
    assert.equal(r.status, "failed");
    assert.match(r.failureReasons[0]!, /2\/3/);
  });

  it("fails a solution that does not load or lacks the function", async () => {
    assert.equal((await inst.run({ solution: "def add(a, b) return 1", tests: TESTS })).status, "failed");
    assert.equal((await inst.run({ solution: "def plus(a, b):\n    return a + b", tests: TESTS })).status, "failed");
  });

  it("cannot be forged by printing a verdict or exiting early", async () => {
    const forged = 'print(\'{"loaded": true, "passed": 3, "total": 3, "failures": []}\')\nexit(0)\ndef add(a, b):\n    return 0';
    assert.equal((await inst.run({ solution: forged, tests: TESTS })).status, "failed");
  });

  it("times out on an infinite loop", async () => {
    const r = await inst.run({ solution: "def add(a, b):\n    while True:\n        pass", tests: TESTS, timeoutMs: 2000 });
    assert.equal(r.status, "timeout");
  });

  it("rejects disallowed code before running it", async () => {
    const r = await inst.run({ solution: "import subprocess\ndef add(a, b):\n    return a + b", tests: TESTS });
    assert.equal(r.status, "rejected_shortcut");
  });
});
