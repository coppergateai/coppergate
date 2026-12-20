/**
 * Code-tests instrument: run a Python submission against hidden tests.
 *
 * Used to grade programming exercises (catalogue instrument `code_tests`).
 * The submission and every test pass the same static policy as Python
 * experiments (allowed modules only; no eval/exec/open/__import__/internals),
 * then run in the instrument executor. Each test is one Python statement,
 * usually an `assert`, run in a fresh copy of the submission's namespace.
 *
 * Verdict: passed only if every test passes. The runner reports through a
 * per-run random marker, so a submission cannot forge the result by printing.
 */
import { createHash, randomBytes } from "node:crypto";
import type { InstrumentExecutor } from "./executor.js";
import { scanPythonSource } from "./python.js";
import type { InstrumentResult, ScientificInstrument } from "./types.js";

export type CodeTestsInput = {
  /** The submission: Python source defining the requested functions. */
  solution: string;
  /** Hidden tests: one Python statement per non-empty, non-comment line. */
  tests: string;
  timeoutMs?: number;
};

export type CodeTestsReport = { passed: number; total: number; failures: { test: string; error: string }[] };

const MAX_TESTS = 100;

/**
 * Stricter than experiments: graded code must not reach the runner (which
 * holds the result marker) through reflection.
 */
const REFLECTION: readonly { re: RegExp; reason: string }[] = [
  { re: /__\w+__/, reason: "uses dunder attributes" },
  { re: /\b(getattr|setattr|delattr|globals|locals|vars|breakpoint|input|help)\s*\(/, reason: "uses reflection or interactive builtins" },
  { re: /\b(sys|os|builtins|inspect|gc|ctypes)\b/, reason: "names a system module" },
];

export function scanGradedCode(source: string): string[] {
  const code = source.replace(/#[^\n]*/g, "");
  return [...scanPythonSource(source), ...REFLECTION.filter((r) => r.re.test(code)).map((r) => r.reason)];
}
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Split a test block into single statements. */
export function splitTests(tests: string): string[] {
  return tests
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !l.trim().startsWith("#"))
    .map((l) => l.trim());
}

export function codeTestsRunner(input: { solution: string; tests: string[]; marker: string }): string {
  return [
    "import json, sys",
    `MARKER = ${JSON.stringify(input.marker)}`,
    `SOLUTION = ${JSON.stringify(input.solution)}`,
    `TESTS = ${JSON.stringify(input.tests)}`,
    "def report(r):",
    "    sys.stdout.write('\\n' + MARKER + json.dumps(r) + '\\n')",
    "    sys.stdout.flush()",
    "ns = {'__name__': 'solution'}",
    "try:",
    "    exec(compile(SOLUTION, 'solution.py', 'exec'), ns)",
    "except BaseException as e:",
    "    report({'loaded': False, 'error': type(e).__name__ + ': ' + str(e)[:300]})",
    "    raise SystemExit(0)",
    "passed = 0",
    "failures = []",
    "for t in TESTS:",
    "    try:",
    "        exec(compile(t, 'test', 'exec'), dict(ns))",
    "        passed += 1",
    "    except BaseException as e:",
    "        failures.append({'test': t[:300], 'error': (type(e).__name__ + ': ' + str(e))[:300]})",
    "report({'loaded': True, 'passed': passed, 'total': len(TESTS), 'failures': failures[:20]})",
  ].join("\n");
}

export class CodeTestsInstrument implements ScientificInstrument<CodeTestsInput> {
  readonly method = "python" as const;
  readonly tool = "python3-code-tests";
  private cached: string | null = null;

  constructor(
    private readonly executor: InstrumentExecutor,
    private readonly opts: { pythonBin?: string } = {},
  ) {}

  private get bin() {
    return this.opts.pythonBin ?? "python3";
  }

  async version(): Promise<string> {
    if (this.cached) return this.cached;
    const r = await this.executor.exec({
      files: {},
      command: [this.bin, "-I", "-c", "import sys\nprint(sys.version.split()[0])"],
      limits: { wallClockMs: 30_000 },
    });
    this.cached = r.exitCode === 0 ? r.stdout.trim() : "unknown";
    return this.cached;
  }

  async run(input: CodeTestsInput): Promise<InstrumentResult> {
    const startedAt = new Date();
    const tests = splitTests(input.tests);
    const artifactSha256 = sha256(input.solution);
    const toolVersion = await this.version();
    const base = {
      method: this.method,
      tool: this.tool,
      toolVersion,
      artifactSha256,
      inputArtifacts: [
        { name: "solution.py", sha256: artifactSha256, bytes: Buffer.byteLength(input.solution), content: input.solution },
        // Hidden tests are recorded by hash only.
        { name: "tests.py", sha256: sha256(input.tests), bytes: Buffer.byteLength(input.tests) },
      ],
      axioms: [],
    };
    const reproducibility = { ...this.executor.describe(), python: toolVersion, command: [this.bin, "-I", "runner.py"], tests: tests.length };

    const problems = [
      ...scanGradedCode(input.solution).map((p) => `solution: ${p}`),
      ...scanGradedCode(input.tests).map((p) => `tests: ${p}`),
    ];
    if (tests.length === 0) problems.push("no tests");
    if (tests.length > MAX_TESTS) problems.push(`more than ${MAX_TESTS} tests`);
    if (problems.length) {
      const finishedAt = new Date();
      return {
        ...base,
        status: "rejected_shortcut",
        outputArtifacts: [],
        logs: "Rejected before execution by static policy.",
        reproducibility,
        failureReasons: problems,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        startedAt,
        finishedAt,
      };
    }

    const marker = `@@CG-${randomBytes(12).toString("hex")}@@`;
    const r = await this.executor.exec({
      files: { "runner.py": codeTestsRunner({ solution: input.solution, tests, marker }) },
      command: [this.bin, "-I", "runner.py"],
      limits: { wallClockMs: input.timeoutMs ?? 30_000 },
    });
    const finishedAt = new Date();
    const line = r.stdout.split("\n").reverse().find((l) => l.startsWith(marker));
    const shown = r.stdout.split(marker).join("[result]");
    const common = {
      ...base,
      outputArtifacts: [{ name: "stdout.txt", sha256: sha256(shown), bytes: Buffer.byteLength(shown), content: shown.slice(0, 16 * 1024) }],
      reproducibility: { ...reproducibility, exitCode: r.exitCode, truncated: r.truncated },
      durationMs: r.durationMs,
      startedAt,
      finishedAt,
    };
    const logs = (extra: string) => `${extra}\n${r.stderr}`.trim().slice(0, 64 * 1024);
    if (r.timedOut) return { ...common, logs: logs(""), status: "timeout", failureReasons: ["tests exceeded the time limit"] };
    if (r.exitCode === null) return { ...common, logs: logs(""), status: "error", failureReasons: ["python could not be started"] };
    if (!line) {
      return { ...common, logs: logs(shown), status: "error", failureReasons: [`runner produced no result (exit ${r.exitCode})`] };
    }
    let parsed: { loaded?: boolean; error?: string; passed?: number; total?: number; failures?: { test: string; error: string }[] };
    try {
      parsed = JSON.parse(line.slice(marker.length)) as typeof parsed;
    } catch {
      return { ...common, logs: logs(shown), status: "error", failureReasons: ["unreadable runner result"] };
    }
    if (!parsed.loaded) {
      return { ...common, logs: logs(`solution did not load: ${parsed.error ?? ""}`), status: "failed", failureReasons: [`solution did not load: ${parsed.error ?? "unknown"}`] };
    }
    const passed = parsed.passed ?? 0;
    const total = parsed.total ?? tests.length;
    const failures = parsed.failures ?? [];
    const summary = `${passed}/${total} tests passed`;
    if (passed === total && failures.length === 0) {
      return { ...common, logs: logs(summary), status: "passed", failureReasons: [] };
    }
    return {
      ...common,
      logs: logs(`${summary}\n${failures.map((f) => `${f.test}  →  ${f.error}`).join("\n")}`),
      status: "failed",
      failureReasons: [summary, ...failures.slice(0, 5).map((f) => `${f.test} → ${f.error}`)],
    };
  }
}
