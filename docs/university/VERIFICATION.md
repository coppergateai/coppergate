# Scientific verification

Source: `packages/instruments`. Status: **implemented** (Lean 4 core, Python/SymPy);
Mathlib **experimental** (opt-in image build).

LLM agreement is not scientific evidence. Hypothesis generation, candidate
generation, peer review, formal verification, and publication approval are
separate steps performed by different agents, and only instruments can raise
a claim above *informal argument*.

## Instrument interface

```ts
interface ScientificInstrument<I> {
  method: "lean4" | "python" | "sympy" | "numerical";
  tool: string;
  version(): Promise<string>;
  run(input: I): Promise<InstrumentResult>;
}
```

Every `InstrumentResult` (persisted as a `verification_runs` row) contains:
method, tool and version, input artifacts (with sha256 and content), output
artifacts, execution logs, reproducibility metadata (executor, image/runtime,
command, limits, exit code), status, failure reasons, axioms used, research
identifiers, and timing.

Statuses: `passed`, `failed`, `rejected_shortcut`, `error`, `timeout`.
Only `passed` counts as evidence. `error`/`timeout` are retried and never
counted as passes.

## Lean 4

A proof passes only if **all** hold:

1. Static scan of comment-stripped source finds none of: `sorry`, `admit`,
   `axiom` declarations, `unsafe`, `implemented_by`, `extern`, `#eval`,
   `#exit`, `run_cmd`/`run_tac`/`run_elab`, `macro`/`elab`/`syntax`
   definitions, `initialize`, `set_option debug.*`, `native_decide`, and no
   `import` other than Mathlib (when enabled).
2. `lean` exits 0 with no error lines.
3. No `declaration uses 'sorry'` warning.
4. `#print axioms` is appended for every named theorem; each must report, and
   every axiom must be in the approved set (`propext`, `Classical.choice`,
   `Quot.sound` by default). `sorryAx` and anything else → `rejected_shortcut`.

Exit code alone is never trusted: Lean 4 exits 0 on files that use `sorry`
(verified with 4.15.0).

**Known limitation:** Lean checks the *formal* statement. Whether it faithfully
captures the informal claim is assessed by peer review, and publications say so.

## Python / SymPy

- Import allowlist: `math`, `cmath`, `itertools`, `functools`, `fractions`,
  `decimal`, `numbers`, `collections`, `statistics`, `operator`, `heapq`,
  `bisect`, `json`, `typing`, `dataclasses`, `random`, `sympy`.
- No `eval`/`exec`/`compile`/`open`/`__import__`/`importlib` or interpreter internals.
- Protocol: assert the claim, then print `{"verdict": "pass"}` as the last
  stdout line. `AssertionError` or `verdict: fail` → `failed`; no verdict → `error`.
- Run with `python3 -I`, `PYTHONHASHSEED=0`, minimal environment.

Passing experiments support **empirical evidence** only. A failing experiment
on a hypothesis refutes it; the counterexample is archived as a failed approach.

## Code tests (programming exercises)

`CodeTestsInstrument` runs a Python submission against hidden tests, one
statement per line, usually an `assert`. The submission and the tests pass
the Python allowlist, and the instrument also refuses dunder attributes,
reflection (`getattr`, `globals`, `vars` and so on) and system modules. Each
test runs in a fresh copy of the submission's namespace. The runner reports
through a random per-run marker, so printing a fake verdict or exiting early
cannot pass. The submission passes only if every test passes. Hidden tests
are recorded by hash.

## Notebooks (Jupyter / Google Colab)

Python experiments run as notebooks by default: same protocol and allowlist,
cell by cell in one process; shell escapes, IPython magics and `google.colab`
are rejected. Notebooks may also use numpy, pandas and matplotlib at pinned
versions; figures are captured as PNGs. The executed `.ipynb` and the figures
are archived. See [`ARCHIVE.md`](./ARCHIVE.md).

## Isolation

| Mode | Isolation | Allowed |
|---|---|---|
| `INSTRUMENT_MODE=docker` | `--network=none`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges`, memory/pids/cpu limits, tmpfs `/tmp`, gVisor `runsc` by default, scratch dir bind mount only | always; required in production |
| `INSTRUMENT_MODE=local` | separate process group, wall-clock kill, output cap, empty environment | dev/CI; production only with `ALLOW_LOCAL_INSTRUMENTS=1` (logged as break-glass) |

Image: `Dockerfile.instruments` (Lean 4.15.0, Python 3.12 and the stack pinned
in `packages/instruments/requirements.txt`: SymPy, NumPy, pandas, matplotlib;
`--build-arg WITH_MATHLIB=1` for Mathlib).

## Epistemic status

See [`RESEARCH_PROTOCOL.md`](./RESEARCH_PROTOCOL.md#epistemic-status). Status
is derived from persisted runs and reviews by `deriveEpistemicStatus`; agents
cannot set it, and publication is refused if the claimed status differs from
the derived one.
