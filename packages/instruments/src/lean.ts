/**
 * Lean 4 verification instrument.
 *
 * A proof passes only when ALL hold:
 *  1. the source contains no proof shortcuts or escape hatches (static scan of
 *     comment-stripped source),
 *  2. `lean` exits 0 with no errors,
 *  3. no "declaration uses 'sorry'" warning,
 *  4. `#print axioms` for every target theorem resolves and lists only
 *     approved axioms.
 *
 * Exit code alone is NOT trusted: Lean exits 0 for files that use `sorry`.
 */
import { createHash } from "node:crypto";
import type { InstrumentExecutor } from "./executor.js";
import type { InstrumentResult, ScientificInstrument } from "./types.js";

export const DEFAULT_APPROVED_AXIOMS = ["propext", "Classical.choice", "Quot.sound"] as const;

export type LeanInput = {
  source: string;
  /** Fully-qualified theorem names the claim rests on. */
  theorems: string[];
  /** Extra approved axioms (institutional policy). */
  approvedAxioms?: readonly string[];
  /** Allow `import Mathlib…` (only when the environment provides Mathlib). */
  allowMathlib?: boolean;
  timeoutMs?: number;
};

const FORBIDDEN: readonly { re: RegExp; reason: string }[] = [
  { re: /\bsorry\b/, reason: "uses `sorry`" },
  { re: /\badmit\b/, reason: "uses `admit`" },
  { re: /(^|\s)axiom\s/m, reason: "declares an axiom" },
  { re: /\bunsafe\b/, reason: "uses `unsafe`" },
  { re: /\bimplemented_by\b/, reason: "uses `implemented_by`" },
  { re: /@\[\s*extern\b/, reason: "uses `extern`" },
  { re: /#eval\b|#exit\b|\brun_cmd\b|\brun_tac\b|\brun_elab\b/, reason: "runs code or aborts elaboration" },
  { re: /(^|\s)(macro|macro_rules|elab|elab_rules|syntax)\s/m, reason: "defines syntax/elaborators" },
  { re: /\b(builtin_)?initialize\b/, reason: "uses `initialize`" },
  { re: /set_option\s+debug\./, reason: "sets a debug option" },
  { re: /\bnative_decide\b/, reason: "uses `native_decide` (trusts the compiler)" },
];

/** Remove `-- …` line comments and nested `/- … -/` block comments. */
export function stripLeanComments(src: string): string {
  let out = "";
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const two = src.slice(i, i + 2);
    if (two === "/-") {
      depth++;
      i++;
      continue;
    }
    if (depth > 0) {
      if (two === "-/") {
        depth--;
        i++;
      }
      continue;
    }
    if (two === "--") {
      while (i < src.length && src[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    out += src[i];
  }
  return out;
}

export function scanLeanSource(source: string, opts: { allowMathlib?: boolean } = {}): string[] {
  const code = stripLeanComments(source);
  const problems: string[] = [];
  for (const f of FORBIDDEN) if (f.re.test(code)) problems.push(f.reason);
  for (const m of code.matchAll(/^\s*import\s+([^\n]+)/gm)) {
    for (const mod of m[1]!.trim().split(/\s+/)) {
      const ok = opts.allowMathlib && (mod === "Mathlib" || mod.startsWith("Mathlib."));
      if (!ok) problems.push(`import ${mod} is not allowed`);
    }
  }
  return problems;
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_'.]*$/;

export type AxiomReport = Map<string, string[] | "missing">;

export function parsePrintAxioms(output: string, theorems: readonly string[]): AxiomReport {
  const report: AxiomReport = new Map();
  for (const t of theorems) report.set(t, "missing");
  for (const line of output.split("\n")) {
    const dep = line.match(/^'(.+)' depends on axioms: \[(.*)\]\s*$/);
    if (dep && report.has(dep[1]!)) {
      report.set(
        dep[1]!,
        dep[2]!
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      continue;
    }
    const none = line.match(/^'(.+)' does not depend on any axioms\s*$/);
    if (none && report.has(none[1]!)) report.set(none[1]!, []);
  }
  return report;
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export class LeanInstrument implements ScientificInstrument<LeanInput> {
  readonly method = "lean4" as const;
  readonly tool = "lean4";
  private cachedVersion: string | null = null;

  constructor(
    private readonly executor: InstrumentExecutor,
    private readonly opts: { leanBin?: string; mathlibAvailable?: boolean } = {},
  ) {}

  private get bin() {
    return this.opts.leanBin ?? "lean";
  }

  async version(): Promise<string> {
    if (this.cachedVersion) return this.cachedVersion;
    const r = await this.executor.exec({ files: {}, command: [this.bin, "--version"], limits: { wallClockMs: 30_000 } });
    const m = r.stdout.match(/version\s+([0-9][^\s,]*)/i);
    this.cachedVersion = r.exitCode === 0 && m ? m[1]! : "unknown";
    return this.cachedVersion;
  }

  async run(input: LeanInput): Promise<InstrumentResult> {
    const startedAt = new Date();
    const artifactSha256 = sha256(input.source);
    const toolVersion = await this.version();
    const base = {
      method: this.method,
      tool: this.tool,
      toolVersion,
      artifactSha256,
      inputArtifacts: [{ name: "Proof.lean", sha256: artifactSha256, bytes: Buffer.byteLength(input.source), content: input.source }],
    };
    const approved = new Set<string>([...DEFAULT_APPROVED_AXIOMS, ...(input.approvedAxioms ?? [])]);
    const reproducibility = {
      ...this.executor.describe(),
      leanVersion: toolVersion,
      mathlib: Boolean(input.allowMathlib && this.opts.mathlibAvailable),
      approvedAxioms: [...approved].sort(),
      command: [this.bin, "Check.lean"],
    };

    const failureReasons: string[] = [];
    if (input.theorems.length === 0) failureReasons.push("no target theorem named");
    for (const t of input.theorems) if (!NAME_RE.test(t)) failureReasons.push(`invalid theorem name ${t}`);
    if (input.allowMathlib && !this.opts.mathlibAvailable) {
      failureReasons.push("Mathlib requested but not available in this environment");
    }
    const shortcuts = scanLeanSource(input.source, {
      allowMathlib: Boolean(input.allowMathlib && this.opts.mathlibAvailable),
    });
    if (failureReasons.length || shortcuts.length) {
      const finishedAt = new Date();
      return {
        ...base,
        status: shortcuts.length ? "rejected_shortcut" : "failed",
        outputArtifacts: [],
        logs: "Rejected before execution by static policy.",
        reproducibility,
        failureReasons: [...failureReasons, ...shortcuts],
        axioms: [],
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        startedAt,
        finishedAt,
      };
    }

    const check = `${input.source}\n\n${input.theorems.map((t) => `#print axioms ${t}`).join("\n")}\n`;
    const r = await this.executor.exec({
      files: { "Check.lean": check },
      command: [this.bin, "Check.lean"],
      limits: { wallClockMs: input.timeoutMs ?? 120_000 },
    });
    const finishedAt = new Date();
    const out = `${r.stdout}\n${r.stderr}`;
    const logs = out.trim().slice(0, 64 * 1024);
    const outputArtifacts = [{ name: "lean-output.txt", sha256: sha256(out), bytes: Buffer.byteLength(out) }];
    const common = {
      ...base,
      outputArtifacts,
      logs,
      reproducibility: { ...reproducibility, exitCode: r.exitCode, truncated: r.truncated },
      durationMs: r.durationMs,
      startedAt,
      finishedAt,
    };
    if (r.timedOut) {
      return { ...common, status: "timeout", failureReasons: ["Lean exceeded its time limit"], axioms: [] };
    }
    if (r.exitCode === null) {
      return { ...common, status: "error", failureReasons: ["Lean could not be started"], axioms: [] };
    }
    const reasons: string[] = [];
    if (/declaration uses 'sorry'/.test(out)) {
      return { ...common, status: "rejected_shortcut", failureReasons: ["declaration uses 'sorry'"], axioms: [] };
    }
    const errorLines = out.split("\n").filter((l) => /:\d+:\d+: error\b|^error:/.test(l));
    if (r.exitCode !== 0 || errorLines.length) {
      reasons.push(...(errorLines.length ? errorLines.slice(0, 10) : [`lean exited with ${r.exitCode}`]));
      return { ...common, status: "failed", failureReasons: reasons, axioms: [] };
    }
    const report = parsePrintAxioms(out, input.theorems);
    const used = new Set<string>();
    let shortcut = false;
    for (const [name, axioms] of report) {
      if (axioms === "missing") {
        reasons.push(`no axiom report for ${name} (theorem missing?)`);
        continue;
      }
      for (const a of axioms) {
        used.add(a);
        if (a === "sorryAx") {
          shortcut = true;
          reasons.push(`${name} depends on sorryAx`);
        } else if (!approved.has(a)) {
          shortcut = true;
          reasons.push(`${name} depends on unapproved axiom ${a}`);
        }
      }
    }
    const axioms = [...used].sort();
    if (reasons.length) {
      return { ...common, status: shortcut ? "rejected_shortcut" : "failed", failureReasons: reasons, axioms };
    }
    return { ...common, status: "passed", failureReasons: [], axioms };
  }
}
