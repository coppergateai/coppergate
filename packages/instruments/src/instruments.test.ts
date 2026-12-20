import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  DockerInstrumentExecutor,
  evaluateInstrumentMode,
  LeanInstrument,
  LocalInstrumentExecutor,
  parsePrintAxioms,
  PythonInstrument,
  scanLeanSource,
  scanPythonSource,
  stripLeanComments,
} from "./index.js";

function available(bin: string, args: string[]): boolean {
  try {
    execFileSync(bin, args, { stdio: "ignore", timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
}

const LEAN_BIN = process.env.LEAN_BIN ?? "lean";
const hasLean = available(LEAN_BIN, ["--version"]);
const hasPython = available("python3", ["--version"]);

describe("lean static policy", () => {
  it("strips nested comments so prose mentioning sorry is fine", () => {
    const src = "/- we do not use sorry /- nested -/ here -/\ntheorem t : True := trivial -- no admit\n";
    assert.equal(stripLeanComments(src).includes("sorry"), false);
    assert.deepEqual(scanLeanSource(src), []);
  });

  it("rejects shortcuts and escape hatches", () => {
    const cases: [string, RegExp][] = [
      ["theorem t : 1 = 2 := by sorry", /sorry/],
      ["theorem t : 1 = 2 := by admit", /admit/],
      ["axiom cheat : False", /axiom/],
      ["theorem t : 2 + 2 = 4 := by native_decide", /native_decide/],
      ["#eval IO.println 1", /runs code/],
      ["macro \"x\" : tactic => `(tactic| rfl)", /syntax/],
      ["set_option debug.skipKernelTC true", /debug/],
      ["import Lean", /import Lean/],
    ];
    for (const [src, re] of cases) {
      const p = scanLeanSource(src);
      assert.ok(p.some((x) => re.test(x)), `${src} → ${p.join(",")}`);
    }
  });

  it("allows Mathlib imports only when enabled", () => {
    assert.ok(scanLeanSource("import Mathlib.Tactic").length > 0);
    assert.deepEqual(scanLeanSource("import Mathlib.Tactic", { allowMathlib: true }), []);
  });

  it("parses #print axioms output", () => {
    const out = [
      "'a' depends on axioms: [propext, Classical.choice]",
      "'Foo.b' does not depend on any axioms",
    ].join("\n");
    const r = parsePrintAxioms(out, ["a", "Foo.b", "c"]);
    assert.deepEqual(r.get("a"), ["propext", "Classical.choice"]);
    assert.deepEqual(r.get("Foo.b"), []);
    assert.equal(r.get("c"), "missing");
  });
});

describe("lean instrument (real Lean)", { skip: !hasLean && "lean not installed" }, () => {
  const lean = new LeanInstrument(new LocalInstrumentExecutor(), { leanBin: LEAN_BIN });

  it("passes a genuine proof and records reproducibility", async () => {
    const r = await lean.run({
      source: "theorem add_zero' (n : Nat) : n + 0 = n := by simp\n",
      theorems: ["add_zero'"],
    });
    assert.equal(r.status, "passed", r.logs);
    assert.match(r.toolVersion, /^\d/);
    assert.equal(r.reproducibility.executor, "local");
    assert.equal(r.inputArtifacts[0]!.sha256, r.artifactSha256);
  });

  it("rejects sorry", async () => {
    const r = await lean.run({ source: "theorem bad : 1 = 2 := by sorry\n", theorems: ["bad"] });
    assert.equal(r.status, "rejected_shortcut");
  });

  it("fails a wrong proof", async () => {
    const r = await lean.run({ source: "theorem bad : 2 + 2 = 5 := by decide\n", theorems: ["bad"] });
    assert.equal(r.status, "failed");
    assert.ok(r.failureReasons.length > 0);
  });

  it("fails when the named theorem does not exist", async () => {
    const r = await lean.run({ source: "theorem t : True := trivial\n", theorems: ["nope"] });
    assert.equal(r.status, "failed");
  });

  it("accepts the standard classical axioms and reports them", async () => {
    const src = "theorem em' (p : Prop) : p ∨ ¬p := Classical.em p\n";
    const ok = await lean.run({ source: src, theorems: ["em'"] });
    assert.equal(ok.status, "passed", ok.logs);
    assert.ok(ok.axioms.includes("Classical.choice"));
  });

  it("times out", async () => {
    const r = await lean.run({
      source: "def f : Nat → Nat | 0 => 0 | n+1 => f n + 1\ntheorem slow : f 100000 = 100000 := by decide\n",
      theorems: ["slow"],
      timeoutMs: 1,
    });
    assert.ok(r.status === "timeout" || r.status === "failed", r.status);
  });
});

describe("python static policy", () => {
  it("allows math modules and refuses the rest", () => {
    assert.deepEqual(scanPythonSource("import math, itertools\nfrom sympy import isprime\n"), []);
    assert.ok(scanPythonSource("import os").length);
    assert.ok(scanPythonSource("import socket").length);
    assert.ok(scanPythonSource("from subprocess import run").length);
    assert.ok(scanPythonSource("x = eval('1')").length);
    assert.ok(scanPythonSource("open('/etc/passwd')").length);
  });
});

describe("python instrument (real python)", { skip: !hasPython && "python3 not installed" }, () => {
  const py = new PythonInstrument(new LocalInstrumentExecutor());

  it("passes a supporting experiment", async () => {
    const r = await py.run({
      source: "import json\nfor n in range(1000):\n    assert (n*(n+1)) % 2 == 0\nprint(json.dumps({'verdict':'pass','checked':1000}))\n",
    });
    assert.equal(r.status, "passed", r.logs);
  });

  it("fails on a counterexample", async () => {
    const r = await py.run({
      source: "import json\nfor n in range(50):\n    assert n*n + n + 41 in {p for p in range(5000) if all(p%d for d in range(2,p)) and p>1}, n\nprint(json.dumps({'verdict':'pass'}))\n",
    });
    assert.equal(r.status, "failed");
  });

  it("errors without a verdict and never passes silently", async () => {
    const r = await py.run({ source: "x = 1\n" });
    assert.equal(r.status, "error");
  });

  it("times out", async () => {
    const r = await py.run({ source: "while True:\n    pass\n", timeoutMs: 300 });
    assert.equal(r.status, "timeout");
  });
});

describe("instrument mode policy", () => {
  it("fails closed in production", () => {
    assert.equal(evaluateInstrumentMode({ NODE_ENV: "production" }).allowed, false);
    assert.equal(evaluateInstrumentMode({ NODE_ENV: "production", ALLOW_LOCAL_INSTRUMENTS: "1" }).allowed, true);
    assert.equal(evaluateInstrumentMode({ NODE_ENV: "production", INSTRUMENT_MODE: "docker" }).allowed, true);
    assert.equal(evaluateInstrumentMode({}).allowed, true);
  });

  it("docker executor isolates network and filesystem", () => {
    const d = new DockerInstrumentExecutor({ image: "coppergate/instruments:test" });
    const args = d.dockerArgs("/tmp/x", { files: {}, command: ["lean", "Check.lean"] });
    for (const flag of ["--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges"]) {
      assert.ok(args.includes(flag), flag);
    }
    assert.ok(args.some((a) => a.startsWith("--memory=")));
    assert.ok(!args.some((a) => a.includes("docker.sock")));
  });
});

describe("lean axiom gate (fake executor)", () => {
  const fake = (stdout: string, exitCode = 0) => ({
    kind: "local" as const,
    describe: () => ({ executor: "fake" }),
    exec: async (req: { command: string[] }) =>
      req.command.includes("--version")
        ? { exitCode: 0, stdout: "Lean (version 4.15.0, x86_64)", stderr: "", timedOut: false, truncated: false, durationMs: 1 }
        : { exitCode, stdout, stderr: "", timedOut: false, truncated: false, durationMs: 1 },
  });

  it("rejects sorryAx and unapproved axioms even when lean exits 0", async () => {
    const a = await new LeanInstrument(fake("'t' depends on axioms: [propext, sorryAx]")).run({
      source: "theorem t : True := trivial",
      theorems: ["t"],
    });
    assert.equal(a.status, "rejected_shortcut");
    const b = await new LeanInstrument(fake("'t' depends on axioms: [Lean.ofReduceBool]")).run({
      source: "theorem t : True := trivial",
      theorems: ["t"],
    });
    assert.equal(b.status, "rejected_shortcut");
    assert.match(b.failureReasons.join(), /unapproved axiom Lean.ofReduceBool/);
  });

  it("approves extra axioms only by policy", async () => {
    const r = await new LeanInstrument(fake("'t' depends on axioms: [Lean.ofReduceBool]")).run({
      source: "theorem t : True := trivial",
      theorems: ["t"],
      approvedAxioms: ["Lean.ofReduceBool"],
    });
    assert.equal(r.status, "passed");
  });

  it("fails when the axiom report is missing", async () => {
    const r = await new LeanInstrument(fake("")).run({ source: "theorem t : True := trivial", theorems: ["t"] });
    assert.equal(r.status, "failed");
  });
});
