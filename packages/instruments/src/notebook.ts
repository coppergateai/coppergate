/**
 * Notebook instrument: runs a Jupyter / Google Colab notebook (nbformat 4, or
 * a Python script in `# %%` percent cell format) cell by cell in one Python
 * process, like "Run all" in Colab, and returns the executed notebook with
 * its outputs as an artifact.
 *
 * Same evidence protocol as the Python instrument: cells assert the claim and
 * the last stdout line is `{"verdict": "pass" | "fail"}`. An AssertionError
 * in any cell, or verdict fail → failed; any other error → error.
 *
 * Colab-only conveniences are refused before execution, because they are not
 * reproducible: shell escapes (`!pip install …`), IPython magics (`%time`),
 * `google.colab` (Drive mounts, uploads) and network access. Every code cell
 * also passes the Python import allowlist.
 */
import { createHash } from "node:crypto";
import {
  buildNotebook,
  cellsFromPercentScript,
  codeCells,
  parseNotebook,
  toSourceLines,
  type Notebook,
  type NotebookCell,
  type NotebookOutput,
} from "@coppergate/university";
import type { InstrumentExecutor } from "./executor.js";
import { scanPythonSource } from "./python.js";
import type { InstrumentResult, ScientificInstrument } from "./types.js";

export type NotebookInput = {
  /** An .ipynb document (JSON) or a percent-format Python script. */
  source: string;
  /** Name shown in Colab; also the input artifact's base name. */
  name?: string;
  method?: "python" | "sympy" | "numerical";
  timeoutMs?: number;
};

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Driver: trusted code that runs the (scanned) cells in one namespace. */
export const NOTEBOOK_DRIVER = String.raw`import ast, contextlib, io, json, traceback
with open("cells.json", encoding="utf-8") as f:
    cells = json.load(f)
ns = {"__name__": "__main__"}
results = []
count = 0
for i, src in enumerate(cells):
    count += 1
    out, err = io.StringIO(), io.StringIO()
    rec = {"index": i, "execution_count": count, "stdout": "", "stderr": "", "result": None, "error": None}
    try:
        tree = ast.parse(src, filename="<code cell %d>" % (i + 1))
        last = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            exec(compile(tree, "<code cell %d>" % (i + 1), "exec"), ns)
            if last is not None:
                value = eval(compile(last, "<code cell %d>" % (i + 1), "eval"), ns)
                if value is not None:
                    rec["result"] = repr(value)
    except BaseException as e:
        rec["error"] = {"ename": type(e).__name__, "evalue": str(e), "traceback": traceback.format_exception(type(e), e, e.__traceback__.tb_next if e.__traceback__ else None)[-6:]}
    rec["stdout"], rec["stderr"] = out.getvalue()[:65536], err.getvalue()[:65536]
    results.append(rec)
    if rec["error"]:
        break
print("@@COPPERGATE_NOTEBOOK@@" + json.dumps({"cells": results}))
`;

type CellRun = {
  index: number;
  execution_count: number;
  stdout: string;
  stderr: string;
  result: string | null;
  error: { ename: string; evalue: string; traceback: string[] } | null;
};

/** Notebook from either an .ipynb document or a percent-format script. */
export function loadNotebook(source: string, name = "experiment"): { ok: true; notebook: Notebook } | { ok: false; reason: string } {
  if (source.trimStart().startsWith("{")) return parseNotebook(source);
  return { ok: true, notebook: buildNotebook(cellsFromPercentScript(source), { name }) };
}

export function scanNotebookCells(cells: string[]): string[] {
  const problems: string[] = [];
  cells.forEach((cell, i) => {
    const where = `code cell ${i + 1}`;
    for (const line of cell.split("\n")) {
      const t = line.trim();
      if (t.startsWith("!")) problems.push(`${where}: shell command "${t.slice(0, 40)}" is not reproducible here; list the dependency instead`);
      else if (/^%{1,2}\w/.test(t)) problems.push(`${where}: IPython magic "${t.slice(0, 40)}" is not supported`);
    }
    if (/\bgoogle\.colab\b|\bfrom\s+google\b|\bimport\s+google\b/.test(cell)) {
      problems.push(`${where}: google.colab (Drive mounts, uploads) is not available; put the data in the notebook`);
      return;
    }
    // Lines starting with ! or % would not parse as Python; scan the rest.
    const py = cell
      .split("\n")
      .filter((l) => !/^\s*[!%]/.test(l))
      .join("\n");
    for (const p of scanPythonSource(py)) problems.push(`${where}: ${p}`);
  });
  return problems;
}

function executedNotebook(input: Notebook, runs: CellRun[]): Notebook {
  let k = 0;
  const cells: NotebookCell[] = input.cells.map((c) => {
    if (c.cell_type !== "code") return c;
    const r = runs[k++];
    if (!r) return { ...c, execution_count: null, outputs: [] };
    const outputs: NotebookOutput[] = [];
    if (r.stdout) outputs.push({ output_type: "stream", name: "stdout", text: toSourceLines(r.stdout) });
    if (r.stderr) outputs.push({ output_type: "stream", name: "stderr", text: toSourceLines(r.stderr) });
    if (r.result !== null) {
      outputs.push({ output_type: "execute_result", execution_count: r.execution_count, data: { "text/plain": toSourceLines(r.result) }, metadata: {} });
    }
    if (r.error) outputs.push({ output_type: "error", ename: r.error.ename, evalue: r.error.evalue, traceback: r.error.traceback });
    return { ...c, execution_count: r.execution_count, outputs };
  });
  return { ...input, cells };
}

export class NotebookInstrument implements ScientificInstrument<NotebookInput> {
  readonly method = "python" as const;
  readonly tool = "python3-notebook";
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
        "import sys\ntry:\n import sympy; s=sympy.__version__\nexcept Exception:\n s='absent'\nprint(sys.version.split()[0]+' sympy-'+s+' nbformat-4')",
      ],
      limits: { wallClockMs: 30_000 },
    });
    this.cached = r.exitCode === 0 ? r.stdout.trim() : "unknown";
    return this.cached;
  }

  async run(input: NotebookInput): Promise<InstrumentResult> {
    const startedAt = new Date();
    const name = input.name ?? "experiment";
    const toolVersion = await this.version();
    const loaded = loadNotebook(input.source, name);
    const fail = (status: InstrumentResult["status"], reasons: string[], extra: Partial<InstrumentResult> = {}): InstrumentResult => {
      const finishedAt = new Date();
      return {
        method: input.method ?? "python",
        tool: this.tool,
        toolVersion,
        status,
        artifactSha256: sha256(input.source),
        inputArtifacts: [{ name: `${name}.ipynb`, sha256: sha256(input.source), bytes: Buffer.byteLength(input.source), content: input.source }],
        outputArtifacts: [],
        logs: "Rejected before execution by static policy.",
        reproducibility: { ...this.executor.describe(), python: toolVersion },
        failureReasons: reasons,
        axioms: [],
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        startedAt,
        finishedAt,
        ...extra,
      };
    };
    if (!loaded.ok) return fail("rejected_shortcut", [`notebook could not be read: ${loaded.reason}`]);
    // Outputs from a previous run are dropped: only this run's outputs count.
    const nb = loaded.notebook;
    const cells = codeCells(nb);
    const nbJson = JSON.stringify(nb, null, 1);
    const artifactSha256 = sha256(nbJson);
    const method = input.method ?? (cells.some((c) => /\bsympy\b/.test(c)) ? "sympy" : "python");
    const base = {
      method,
      tool: this.tool,
      toolVersion,
      artifactSha256,
      inputArtifacts: [{ name: `${name}.ipynb`, sha256: artifactSha256, bytes: Buffer.byteLength(nbJson), content: nbJson }],
    };
    const reproducibility = {
      ...this.executor.describe(),
      python: toolVersion,
      command: [this.bin, "-I", "notebook_driver.py"],
      env: { PYTHONHASHSEED: "0" },
      format: "nbformat-4",
      cells: cells.map((c) => sha256(c)),
    };
    if (cells.length === 0) return { ...fail("rejected_shortcut", ["notebook has no code cells"]), ...base, reproducibility };
    const problems = scanNotebookCells(cells);
    if (problems.length) return { ...fail("rejected_shortcut", problems), ...base, reproducibility };

    const r = await this.executor.exec({
      files: { "cells.json": JSON.stringify(cells), "notebook_driver.py": NOTEBOOK_DRIVER },
      command: [this.bin, "-I", "notebook_driver.py"],
      limits: { wallClockMs: input.timeoutMs ?? 60_000 },
    });
    const finishedAt = new Date();
    const marker = r.stdout.lastIndexOf("@@COPPERGATE_NOTEBOOK@@");
    let runs: CellRun[] = [];
    if (marker >= 0) {
      try {
        runs = (JSON.parse(r.stdout.slice(marker + "@@COPPERGATE_NOTEBOOK@@".length)) as { cells: CellRun[] }).cells;
      } catch {
        runs = [];
      }
    }
    const executed = executedNotebook(nb, runs);
    const executedJson = JSON.stringify(executed, null, 1);
    const cellStdout = runs.map((c) => c.stdout).join("");
    const errored = runs.find((c) => c.error);
    const logs = runs
      .map((c) => `[code cell ${c.index + 1}]\n${c.stdout}${c.stderr}${c.error ? c.error.traceback.join("") : ""}`)
      .join("\n")
      .concat(r.stderr ? `\n[driver]\n${r.stderr}` : "")
      .trim()
      .slice(0, 64 * 1024);
    const common = {
      ...base,
      outputArtifacts: [
        { name: `${name}.executed.ipynb`, sha256: sha256(executedJson), bytes: Buffer.byteLength(executedJson), content: executedJson.slice(0, 256 * 1024) },
        { name: "stdout.txt", sha256: sha256(cellStdout), bytes: Buffer.byteLength(cellStdout), content: cellStdout.slice(0, 16 * 1024) },
      ],
      logs,
      reproducibility: { ...reproducibility, exitCode: r.exitCode, truncated: r.truncated, cellsRun: runs.length },
      axioms: [],
      durationMs: r.durationMs,
      startedAt,
      finishedAt,
    };
    if (r.timedOut) return { ...common, status: "timeout", failureReasons: ["notebook exceeded its time limit"] };
    if (r.exitCode === null) return { ...common, status: "error", failureReasons: ["python could not be started"] };
    if (marker < 0 || r.exitCode !== 0) {
      const tail = r.stderr.trim().split("\n").slice(-3).join(" | ");
      return { ...common, status: "error", failureReasons: [tail || `notebook driver exited with ${r.exitCode}`] };
    }
    if (errored?.error) {
      const where = `code cell ${errored.index + 1}`;
      const why = `${where}: ${errored.error.ename}${errored.error.evalue ? `: ${errored.error.evalue}` : ""}`;
      return { ...common, status: errored.error.ename === "AssertionError" ? "failed" : "error", failureReasons: [why] };
    }
    const lastLine = cellStdout.trim().split("\n").pop() ?? "";
    let verdict: string | null = null;
    try {
      const parsed = JSON.parse(lastLine) as { verdict?: unknown };
      verdict = typeof parsed.verdict === "string" ? parsed.verdict : null;
    } catch {
      verdict = null;
    }
    if (verdict === "fail") return { ...common, status: "failed", failureReasons: ["notebook reported fail"] };
    if (verdict !== "pass") return { ...common, status: "error", failureReasons: ["no JSON verdict on the last stdout line"] };
    return { ...common, status: "passed", failureReasons: [] };
  }
}
