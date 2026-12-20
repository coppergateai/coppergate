import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { notebookFromScript } from "@coppergate/university";
import { LocalInstrumentExecutor, loadNotebook, NotebookInstrument, scanNotebookCells } from "./index.js";

function hasPython(): boolean {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("notebook static policy", () => {
  it("refuses Colab-only conveniences", () => {
    const p = scanNotebookCells(["!pip install numpy", "%matplotlib inline", "from google.colab import drive\ndrive.mount('/content')"]);
    assert.ok(p.some((x) => /code cell 1: shell command/.test(x)));
    assert.ok(p.some((x) => /code cell 2: IPython magic/.test(x)));
    assert.ok(p.some((x) => /code cell 3: google.colab/.test(x)));
  });

  it("applies the python import allowlist per cell", () => {
    assert.deepEqual(scanNotebookCells(["import math", "from sympy import isprime"]), []);
    assert.ok(scanNotebookCells(["import math", "import os"]).some((x) => /code cell 2: import os/.test(x)));
  });

  it("loads .ipynb and percent scripts", () => {
    const nb = notebookFromScript("# %%\nx = 1\n# %% [markdown]\n# Notes\n# %%\nprint(x)\n", { name: "t" });
    const fromJson = loadNotebook(JSON.stringify(nb));
    assert.ok(fromJson.ok);
    const fromScript = loadNotebook("# %%\nx = 1\n# %%\nprint(x)\n");
    assert.ok(fromScript.ok && fromScript.notebook.cells.length === 2);
    assert.equal(loadNotebook("{ not json").ok, false);
  });
});

describe("notebook instrument", { skip: !hasPython() && "python3 not installed" }, () => {
  const nb = new NotebookInstrument(new LocalInstrumentExecutor());

  it("runs cells in one namespace and passes on a pass verdict", async () => {
    const src = [
      "# %% [markdown]",
      "# Euler's polynomial for small n",
      "# %%",
      "from sympy import isprime",
      "vals = [n * n + n + 41 for n in range(40)]",
      "len(vals)",
      "# %%",
      "assert all(isprime(v) for v in vals)",
      'import json\nprint(json.dumps({"verdict": "pass"}))',
    ].join("\n");
    const r = await nb.run({ source: src, name: "euler" });
    assert.equal(r.status, "passed", r.logs);
    assert.equal(r.method, "sympy");
    const executed = JSON.parse(r.outputArtifacts[0]!.content!) as { cells: { cell_type: string; outputs?: { output_type: string }[] }[] };
    const code = executed.cells.filter((c) => c.cell_type === "code");
    assert.equal(code[0]!.outputs![0]!.output_type, "execute_result");
    assert.equal(r.inputArtifacts[0]!.name, "euler.ipynb");
  });

  it("fails on an AssertionError and names the cell", async () => {
    const r = await nb.run({ source: "# %%\nn = 40\n# %%\nfrom sympy import isprime\nassert isprime(n*n+n+41), 'composite at 40'\n" });
    assert.equal(r.status, "failed");
    assert.match(r.failureReasons[0]!, /code cell 2: AssertionError: composite at 40/);
    assert.ok(!r.outputArtifacts[0]!.content!.includes("notebook_driver.py"), "driver frames are hidden");
  });

  it("is an error without a verdict and rejected for shell escapes", async () => {
    assert.equal((await nb.run({ source: "x = 1" })).status, "error");
    assert.equal((await nb.run({ source: "!pip install numpy\nprint(1)" })).status, "rejected_shortcut");
  });

  it("drops outputs stored in an uploaded notebook", async () => {
    const doc = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {},
      cells: [
        { cell_type: "code", source: ['import json\n', 'print(json.dumps({"verdict": "fail"}))'], metadata: {}, outputs: [{ output_type: "stream", name: "stdout", text: ['{"verdict": "pass"}'] }], execution_count: 1 },
      ],
    };
    const r = await nb.run({ source: JSON.stringify(doc) });
    assert.equal(r.status, "failed");
  });
});
