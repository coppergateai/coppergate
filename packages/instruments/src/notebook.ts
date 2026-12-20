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
 * also passes the notebook import allowlist: the script modules plus numpy,
 * pandas and matplotlib at the versions pinned in requirements.txt, without
 * their file and network doors. `%matplotlib inline` is accepted (a no-op).
 *
 * Figures: matplotlib runs headless (Agg); every figure open at the end of a
 * cell is embedded in the executed notebook and archived as its own PNG
 * artifact. The versions found in the sandbox, the pinned versions and the
 * random seed go into the run's reproducibility metadata.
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
import { NOTEBOOK_PACKAGES, scanPythonSource } from "./python.js";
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

/** Most figures one notebook may archive, and the largest PNG kept. */
export const MAX_NOTEBOOK_FIGURES = 12;
export const MAX_FIGURE_BYTES = 400 * 1024;
/** Seed for random and numpy's global generator, recorded with every run. */
export const NOTEBOOK_SEED = 0;

/**
 * Driver: trusted code that runs the (scanned) cells in one namespace, like
 * Colab's "Run all". matplotlib uses the headless Agg backend; after each cell
 * every open figure is captured as a PNG (dpi 100, no timestamp metadata) and
 * closed, the way Colab shows figures inline. A value on a cell's last line
 * is recorded as text (memory addresses masked, so reruns match) and as HTML
 * for pandas objects.
 */
export const NOTEBOOK_DRIVER = String.raw`import ast, base64, contextlib, io, json, os, random, re, sys, tempfile, traceback, warnings
os.environ["MPLBACKEND"] = "Agg"
os.environ.setdefault("MPLCONFIGDIR", tempfile.mkdtemp(prefix="mpl-"))
warnings.filterwarnings("ignore", message=".*non-interactive.*")
SEED = ${NOTEBOOK_SEED}
MAX_FIGURES = ${MAX_NOTEBOOK_FIGURES}
MAX_FIGURE_BYTES = ${MAX_FIGURE_BYTES}
random.seed(SEED)
try:
    import numpy
    numpy.random.seed(SEED)
except Exception:
    pass
with open("cells.json", encoding="utf-8") as f:
    cells = json.load(f)
ns = {"__name__": "__main__"}
results = []
count = 0
figures = 0

def capture_figures(rec):
    global figures
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    for num in plt.get_fignums():
        fig = plt.figure(num)
        if figures >= MAX_FIGURES:
            rec["figures_dropped"] = rec.get("figures_dropped", 0) + 1
            continue
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=100, metadata={"Software": None})
        data = buf.getvalue()
        if len(data) > MAX_FIGURE_BYTES:
            rec["figures_dropped"] = rec.get("figures_dropped", 0) + 1
            continue
        figures += 1
        w, h = fig.get_size_inches()
        rec["images"].append({"png": base64.b64encode(data).decode("ascii"), "text": "<Figure size %dx%d with %d Axes>" % (round(w * 100), round(h * 100), len(fig.axes))})
    plt.close("all")

for i, src in enumerate(cells):
    count += 1
    out, err = io.StringIO(), io.StringIO()
    rec = {"index": i, "execution_count": count, "stdout": "", "stderr": "", "result": None, "html": None, "images": [], "error": None}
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
                    # Memory addresses differ between runs; hide them so reruns match.
                    rec["result"] = re.sub(r" at 0x[0-9a-fA-F]+", " at 0x…", repr(value))
                    html = getattr(value, "_repr_html_", None)
                    if callable(html) and type(value).__module__.startswith("pandas"):
                        h = html()
                        if isinstance(h, str):
                            rec["html"] = h[:65536]
    except BaseException as e:
        rec["error"] = {"ename": type(e).__name__, "evalue": str(e), "traceback": traceback.format_exception(type(e), e, e.__traceback__.tb_next if e.__traceback__ else None)[-6:]}
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            capture_figures(rec)
    except BaseException as e:
        rec["stderr"] += "figure capture failed: %s\n" % e
    rec["stdout"], rec["stderr"] = out.getvalue()[:65536], (err.getvalue() + rec["stderr"])[:65536]
    results.append(rec)
    if rec["error"]:
        break
print("@@COPPERGATE_NOTEBOOK@@" + json.dumps({"cells": results}))
`;

/** Prints the versions of Python and the pinned packages as one JSON line. */
const VERSION_PROBE = [
  "import sys, json, importlib.metadata as m",
  "v = {'python': sys.version.split()[0]}",
  `for p in ${JSON.stringify(Object.keys(NOTEBOOK_PACKAGES))}:`,
  "    try:",
  "        v[p] = m.version(p)",
  "    except Exception:",
  "        v[p] = 'absent'",
  "print(json.dumps(v))",
].join("\n");

type CellRun = {
  index: number;
  execution_count: number;
  stdout: string;
  stderr: string;
  result: string | null;
  html?: string | null;
  images?: { png: string; text: string }[];
  figures_dropped?: number;
  error: { ename: string; evalue: string; traceback: string[] } | null;
};

/** Notebook from either an .ipynb document or a percent-format script. */
export function loadNotebook(source: string, name = "experiment"): { ok: true; notebook: Notebook } | { ok: false; reason: string } {
  if (source.trimStart().startsWith("{")) return parseNotebook(source);
  return { ok: true, notebook: buildNotebook(cellsFromPercentScript(source), { name }) };
}

/** `%matplotlib inline` is what Colab does anyway: figures are captured after each cell. */
const INLINE_MAGIC = /^\s*%matplotlib\s+inline\s*$/;

/** The cell as executed: `%matplotlib inline` lines become comments. */
export function executableCell(cell: string): string {
  return cell
    .split("\n")
    .map((l) => (INLINE_MAGIC.test(l) ? `# ${l.trim()} (figures are captured after each cell)` : l))
    .join("\n");
}

export function scanNotebookCells(cells: string[]): string[] {
  const problems: string[] = [];
  cells.forEach((cell, i) => {
    const where = `code cell ${i + 1}`;
    for (const line of cell.split("\n")) {
      const t = line.trim();
      if (INLINE_MAGIC.test(t)) continue;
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
    for (const p of scanPythonSource(py, "notebook")) problems.push(`${where}: ${p}`);
  });
  return problems;
}

function executedNotebook(input: Notebook, runs: CellRun[], withImages = true): Notebook {
  let k = 0;
  const cells: NotebookCell[] = input.cells.map((c) => {
    if (c.cell_type !== "code") return c;
    const r = runs[k++];
    if (!r) return { ...c, execution_count: null, outputs: [] };
    const outputs: NotebookOutput[] = [];
    if (r.stdout) outputs.push({ output_type: "stream", name: "stdout", text: toSourceLines(r.stdout) });
    if (r.stderr) outputs.push({ output_type: "stream", name: "stderr", text: toSourceLines(r.stderr) });
    if (r.result !== null) {
      const data: { "text/plain": string[]; "text/html"?: string[] } = { "text/plain": toSourceLines(r.result) };
      if (withImages && r.html) data["text/html"] = toSourceLines(r.html);
      outputs.push({ output_type: "execute_result", execution_count: r.execution_count, data, metadata: {} });
    }
    for (const img of r.images ?? []) {
      outputs.push(
        withImages
          ? { output_type: "display_data", data: { "image/png": img.png, "text/plain": [img.text] }, metadata: {} }
          : { output_type: "display_data", data: { "text/plain": [`${img.text} (PNG archived separately)`] }, metadata: {} },
      );
    }
    if (r.error) outputs.push({ output_type: "error", ename: r.error.ename, evalue: r.error.evalue, traceback: r.error.traceback });
    return { ...c, execution_count: r.execution_count, outputs };
  });
  return { ...input, cells };
}

export type NotebookPackages = Record<string, string>;

/** Size cap for the executed notebook kept in the archive. */
const MAX_EXECUTED_BYTES = 2 * 1024 * 1024;

export class NotebookInstrument implements ScientificInstrument<NotebookInput> {
  readonly method = "python" as const;
  readonly tool = "python3-notebook";
  private cached: { label: string; packages: NotebookPackages } | null = null;

  constructor(
    private readonly executor: InstrumentExecutor,
    private readonly opts: { pythonBin?: string } = {},
  ) {}

  private get bin() {
    return this.opts.pythonBin ?? "python3";
  }

  /** Python and package versions found in the sandbox, e.g. `3.12.8 sympy-1.14.0 numpy-2.5.5 …`. */
  async packages(): Promise<{ label: string; packages: NotebookPackages }> {
    if (this.cached) return this.cached;
    const r = await this.executor.exec({ files: {}, command: [this.bin, "-I", "-c", VERSION_PROBE], limits: { wallClockMs: 30_000 } });
    let packages: NotebookPackages = {};
    try {
      packages = r.exitCode === 0 ? (JSON.parse(r.stdout.trim().split("\n").pop() ?? "{}") as NotebookPackages) : {};
    } catch {
      packages = {};
    }
    const { python, ...rest } = packages;
    const label = python
      ? [python, ...Object.entries(rest).map(([k, v]) => `${k}-${v}`), "nbformat-4"].join(" ")
      : "unknown";
    this.cached = { label, packages };
    return this.cached;
  }

  async version(): Promise<string> {
    return (await this.packages()).label;
  }

  async run(input: NotebookInput): Promise<InstrumentResult> {
    const startedAt = new Date();
    const name = input.name ?? "experiment";
    const { label: toolVersion, packages } = await this.packages();
    // Pinned versions vs what the sandbox has: a mismatch is recorded, not fatal.
    const pinned: Record<string, string> = { ...NOTEBOOK_PACKAGES };
    const mismatched = Object.entries(pinned)
      .filter(([k, v]) => packages[k] !== undefined && packages[k] !== "absent" && packages[k] !== v)
      .map(([k, v]) => `${k} ${packages[k]} (pinned ${v})`);
    const env = { python: toolVersion, packages, pinnedPackages: pinned, ...(mismatched.length ? { packageMismatch: mismatched } : {}) };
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
        reproducibility: { ...this.executor.describe(), ...env },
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
    const method =
      input.method ??
      (cells.some((c) => /\bsympy\b/.test(c)) ? "sympy" : cells.some((c) => /\b(numpy|pandas)\b/.test(c)) ? "numerical" : "python");
    const base = {
      method,
      tool: this.tool,
      toolVersion,
      artifactSha256,
      inputArtifacts: [{ name: `${name}.ipynb`, sha256: artifactSha256, bytes: Buffer.byteLength(nbJson), content: nbJson }],
    };
    const reproducibility = {
      ...this.executor.describe(),
      ...env,
      command: [this.bin, "-I", "notebook_driver.py"],
      env: { PYTHONHASHSEED: "0", MPLBACKEND: "Agg" },
      seed: NOTEBOOK_SEED,
      format: "nbformat-4",
      cells: cells.map((c) => sha256(c)),
    };
    if (cells.length === 0) return { ...fail("rejected_shortcut", ["notebook has no code cells"]), ...base, reproducibility };
    const problems = scanNotebookCells(cells);
    if (problems.length) return { ...fail("rejected_shortcut", problems), ...base, reproducibility };

    const r = await this.executor.exec({
      files: { "cells.json": JSON.stringify(cells.map(executableCell)), "notebook_driver.py": NOTEBOOK_DRIVER },
      command: [this.bin, "-I", "notebook_driver.py"],
      // Figures travel back base64-encoded on stdout.
      limits: { wallClockMs: input.timeoutMs ?? 90_000, maxOutputBytes: 8 * 1024 * 1024 },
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
    // Over the cap, the archived notebook keeps text outputs and points at the PNGs.
    let executedJson = JSON.stringify(executedNotebook(nb, runs), null, 1);
    if (Buffer.byteLength(executedJson) > MAX_EXECUTED_BYTES) executedJson = JSON.stringify(executedNotebook(nb, runs, false), null, 1);
    const figures = runs.flatMap((c) =>
      (c.images ?? []).map((img, k) => {
        const png = Buffer.from(img.png, "base64");
        return {
          name: `figure-cell${c.index + 1}-${k + 1}.png`,
          sha256: createHash("sha256").update(png).digest("hex"),
          bytes: png.byteLength,
          content: img.png,
          encoding: "base64" as const,
        };
      }),
    );
    const figuresDropped = runs.reduce((n, c) => n + (c.figures_dropped ?? 0), 0);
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
        {
          name: `${name}.executed.ipynb`,
          sha256: sha256(executedJson),
          bytes: Buffer.byteLength(executedJson),
          // A cut notebook is not valid JSON: keep the hash, drop the content.
          ...(Buffer.byteLength(executedJson) <= MAX_EXECUTED_BYTES ? { content: executedJson } : {}),
        },
        { name: "stdout.txt", sha256: sha256(cellStdout), bytes: Buffer.byteLength(cellStdout), content: cellStdout.slice(0, 16 * 1024) },
        ...figures,
      ],
      logs,
      reproducibility: {
        ...reproducibility,
        exitCode: r.exitCode,
        truncated: r.truncated,
        cellsRun: runs.length,
        figures: figures.map((f) => ({ name: f.name, sha256: f.sha256, bytes: f.bytes })),
        ...(figuresDropped ? { figuresDropped } : {}),
      },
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
