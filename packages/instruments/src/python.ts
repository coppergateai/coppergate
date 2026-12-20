/**
 * Python / SymPy experimentation instrument.
 *
 * Protocol: the script asserts what the candidate claims and finally prints
 * one JSON line `{"verdict": "pass" | "fail", ...}`. Exit 0 + verdict pass →
 * passed. AssertionError or verdict fail → failed. Anything else → error.
 * Empirical results never become proofs; they are recorded as
 * empirical_evidence.
 */
import { createHash } from "node:crypto";
import type { InstrumentExecutor } from "./executor.js";
import type { InstrumentResult, ScientificInstrument } from "./types.js";

export const ALLOWED_PYTHON_MODULES = new Set([
  "math",
  "cmath",
  "itertools",
  "functools",
  "fractions",
  "decimal",
  "numbers",
  "collections",
  "statistics",
  "operator",
  "heapq",
  "bisect",
  "json",
  "typing",
  "dataclasses",
  "random",
  "sympy",
]);

const FORBIDDEN_CALLS: readonly { re: RegExp; reason: string }[] = [
  { re: /\b__import__\s*\(/, reason: "uses __import__" },
  { re: /\b(eval|exec|compile)\s*\(/, reason: "uses eval/exec/compile" },
  { re: /\bopen\s*\(/, reason: "opens files" },
  { re: /\bimportlib\b/, reason: "uses importlib" },
  { re: /__builtins__|__subclasses__|__globals__/, reason: "reaches interpreter internals" },
];

export type PythonInput = {
  source: string;
  /** "sympy" when the experiment uses symbolic algebra, else "python". */
  method?: "python" | "sympy" | "numerical";
  timeoutMs?: number;
};

export function scanPythonSource(source: string): string[] {
  const problems: string[] = [];
  const code = source.replace(/#[^\n]*/g, "");
  for (const m of code.matchAll(/^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import|import\s+([^\n]+))/gm)) {
    const mods = m[1] ? [m[1]] : m[2]!.split(",").map((s) => s.trim().split(/\s+/)[0]!);
    for (const mod of mods) {
      const top = mod.split(".")[0]!;
      if (!ALLOWED_PYTHON_MODULES.has(top)) problems.push(`import ${top} is not allowed`);
    }
  }
  for (const f of FORBIDDEN_CALLS) if (f.re.test(code)) problems.push(f.reason);
  return problems;
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export class PythonInstrument implements ScientificInstrument<PythonInput> {
  readonly method = "python" as const;
  readonly tool = "python3";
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
      command: [
        this.bin,
        "-I",
        "-c",
        "import sys\ntry:\n import sympy; s=sympy.__version__\nexcept Exception:\n s='absent'\nprint(sys.version.split()[0]+' sympy-'+s)",
      ],
      limits: { wallClockMs: 30_000 },
    });
    this.cached = r.exitCode === 0 ? r.stdout.trim() : "unknown";
    return this.cached;
  }

  async run(input: PythonInput): Promise<InstrumentResult> {
    const startedAt = new Date();
    const artifactSha256 = sha256(input.source);
    const toolVersion = await this.version();
    const method = input.method ?? (/\bsympy\b/.test(input.source) ? "sympy" : "python");
    const base = {
      method,
      tool: this.tool,
      toolVersion,
      artifactSha256,
      inputArtifacts: [{ name: "experiment.py", sha256: artifactSha256, bytes: Buffer.byteLength(input.source), content: input.source }],
    };
    const reproducibility = {
      ...this.executor.describe(),
      python: toolVersion,
      command: [this.bin, "-I", "experiment.py"],
      env: { PYTHONHASHSEED: "0" },
    };
    const problems = scanPythonSource(input.source);
    if (problems.length) {
      const finishedAt = new Date();
      return {
        ...base,
        status: "rejected_shortcut",
        outputArtifacts: [],
        logs: "Rejected before execution by static policy.",
        reproducibility,
        failureReasons: problems,
        axioms: [],
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        startedAt,
        finishedAt,
      };
    }
    const r = await this.executor.exec({
      files: { "experiment.py": input.source },
      command: [this.bin, "-I", "experiment.py"],
      limits: { wallClockMs: input.timeoutMs ?? 60_000 },
    });
    const finishedAt = new Date();
    const out = `${r.stdout}\n${r.stderr}`;
    const common = {
      ...base,
      outputArtifacts: [{ name: "stdout.txt", sha256: sha256(r.stdout), bytes: Buffer.byteLength(r.stdout), content: r.stdout.slice(0, 16 * 1024) }],
      logs: out.trim().slice(0, 64 * 1024),
      reproducibility: { ...reproducibility, exitCode: r.exitCode, truncated: r.truncated },
      axioms: [],
      durationMs: r.durationMs,
      startedAt,
      finishedAt,
    };
    if (r.timedOut) return { ...common, status: "timeout", failureReasons: ["experiment exceeded its time limit"] };
    if (r.exitCode === null) return { ...common, status: "error", failureReasons: ["python could not be started"] };
    const lastLine = r.stdout.trim().split("\n").pop() ?? "";
    let verdict: string | null = null;
    try {
      const parsed = JSON.parse(lastLine) as { verdict?: unknown };
      verdict = typeof parsed.verdict === "string" ? parsed.verdict : null;
    } catch {
      verdict = null;
    }
    if (/AssertionError/.test(r.stderr) || verdict === "fail") {
      const tail = r.stderr.trim().split("\n").slice(-3).join(" | ");
      return { ...common, status: "failed", failureReasons: [tail || "experiment reported fail"] };
    }
    if (r.exitCode !== 0) {
      const tail = r.stderr.trim().split("\n").slice(-3).join(" | ");
      return { ...common, status: "error", failureReasons: [tail || `python exited with ${r.exitCode}`] };
    }
    if (verdict !== "pass") {
      return { ...common, status: "error", failureReasons: ["no JSON verdict on the last stdout line"] };
    }
    return { ...common, status: "passed", failureReasons: [] };
  }
}
