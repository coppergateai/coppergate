import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { notebookFromScript } from "@coppergate/university";
import { LocalInstrumentExecutor, loadNotebook, NOTEBOOK_PACKAGES, NotebookInstrument, scanNotebookCells, scanPythonSource } from "./index.js";

function hasModules(...mods: string[]): boolean {
  try {
    execFileSync("python3", ["-c", mods.map((m) => `import ${m}`).join("; ")], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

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
    const p = scanNotebookCells(["!pip install numpy", "%timeit sum(range(9))", "from google.colab import drive\ndrive.mount('/content')"]);
    assert.ok(p.some((x) => /code cell 1: shell command/.test(x)));
    assert.ok(p.some((x) => /code cell 2: IPython magic/.test(x)));
    assert.ok(p.some((x) => /code cell 3: google.colab/.test(x)));
  });

  it("applies the python import allowlist per cell", () => {
    assert.deepEqual(scanNotebookCells(["import math", "from sympy import isprime"]), []);
    assert.ok(scanNotebookCells(["import math", "import os"]).some((x) => /code cell 2: import os/.test(x)));
  });

  it("allows numpy, pandas and matplotlib in notebooks only, without file doors", () => {
    const ok = "import numpy as np\nimport pandas as pd\nimport matplotlib.pyplot as plt\ndf = pd.DataFrame({'a': [1]})\ndf.to_string(index=False)\ndf.to_csv()";
    assert.deepEqual(scanNotebookCells([ok]), []);
    assert.deepEqual(scanNotebookCells(["%matplotlib inline\nimport matplotlib.pyplot as plt"]), []);
    assert.ok(scanPythonSource("import numpy").some((x) => /import numpy is not allowed/.test(x)), "plain scripts keep the small allowlist");
    for (const bad of [
      "import pandas as pd\npd.read_csv('https://example.com/x.csv')",
      "import numpy as np\nnp.load('x.npy')",
      "import pandas as pd\npd.DataFrame().to_csv('out.csv')",
      "import pandas as pd\npd.DataFrame().to_parquet()",
      "import matplotlib.pyplot as plt\nplt.savefig('x.png')",
      "import numpy.ctypeslib",
    ]) {
      assert.ok(scanNotebookCells([bad]).length > 0, bad);
    }
  });

  it("pins the same packages as requirements.txt", () => {
    const req = readFileSync(new URL("../requirements.txt", import.meta.url), "utf8");
    const pins = Object.fromEntries([...req.matchAll(/^([a-z0-9_-]+)==(\S+)$/gim)].map((m) => [m[1]!.toLowerCase(), m[2]!]));
    assert.deepEqual(pins, { ...NOTEBOOK_PACKAGES });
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

describe("notebook data stack", { skip: !(hasPython() && hasModules("numpy", "pandas", "matplotlib")) && "numpy/pandas/matplotlib not installed" }, () => {
  const nb = new NotebookInstrument(new LocalInstrumentExecutor());

  it("runs a Colab-style data notebook, archives figures and records versions", async () => {
    const src = [
      "# %%",
      "%matplotlib inline",
      "import numpy as np",
      "import pandas as pd",
      "import matplotlib.pyplot as plt",
      "# %%",
      "n = np.arange(1, 41)",
      "df = pd.DataFrame({'n': n, 'value': n * n + n + 41})",
      "df.head(3)",
      "# %%",
      "fig, ax = plt.subplots()",
      "ax.plot(df['n'], df['value'])",
      "plt.show()",
      "# %%",
      "assert int(df['value'].sum()) == int(sum(k * k + k + 41 for k in range(1, 41)))",
      "x = np.random.rand(3)",
      'import json\nprint(json.dumps({"verdict": "pass"}))',
    ].join("\n");
    const r = await nb.run({ source: src, name: "data" });
    assert.equal(r.status, "passed", r.logs + r.failureReasons.join("; "));
    assert.equal(r.method, "numerical");
    const fig = r.outputArtifacts.find((a) => a.name === "figure-cell3-1.png");
    assert.ok(fig && fig.encoding === "base64", "figure archived as a PNG artifact");
    const png = Buffer.from(fig.content!, "base64");
    assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
    assert.equal(png.byteLength, fig.bytes);
    const executed = JSON.parse(r.outputArtifacts[0]!.content!) as { cells: { cell_type: string; outputs?: { output_type: string; data?: Record<string, unknown> }[] }[] };
    const code = executed.cells.filter((c) => c.cell_type === "code");
    assert.ok(code[1]!.outputs!.some((o) => o.output_type === "execute_result" && typeof o.data?.["text/html"] !== "undefined"), "DataFrame shown as HTML");
    assert.ok(code[2]!.outputs!.some((o) => o.output_type === "display_data" && typeof o.data?.["image/png"] === "string"), "figure inline");
    const repro = r.reproducibility as { packages: Record<string, string>; pinnedPackages: Record<string, string>; seed: number; figures: unknown[] };
    assert.equal(typeof repro.packages.numpy, "string");
    assert.deepEqual(repro.pinnedPackages, { ...NOTEBOOK_PACKAGES });
    assert.equal(repro.seed, 0);
    assert.equal(repro.figures.length, 1);
    assert.match(r.toolVersion, /numpy-\S+ pandas-\S+ matplotlib-/);
  });

  it("is reproducible: same notebook, same figure and outputs", async () => {
    const src = "# %%\nimport numpy as np\nimport matplotlib.pyplot as plt\nv = np.random.rand(5)\nprint(v.round(6).tolist())\nplt.plot(v)\n# %%\nimport json\nprint(json.dumps({'verdict': 'pass'}))";
    const a = await nb.run({ source: src });
    const b = await nb.run({ source: src });
    assert.equal(a.status, "passed", a.logs);
    assert.deepEqual(
      a.outputArtifacts.map((x) => x.sha256),
      b.outputArtifacts.map((x) => x.sha256),
    );
  });
});
