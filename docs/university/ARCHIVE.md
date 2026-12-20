# Notebooks, literature, papers and the archive

Status: **implemented**. Modelled on a common graduate workflow: read the
literature, run experiments in a Google Colab notebook, then write the paper
from the results. Each step here is reproducible and leaves an artifact.

## 1. Literature review (real papers only)

During `LiteratureReview` the engine searches **arXiv** once per project
(`packages/research/src/literature.ts`, `export.arxiv.org/api/query`):

- The query is built from the research question's key terms
  (`keyTerms`, `arxivQuery`); number theory, combinatorics, logic, ML and AI
  areas add an arXiv category filter. If nothing matches, one broader query.
- Each paper is imported as an `external_literature` library record
  (`importExternalPaper`), deduplicated by arXiv id. The body is the paper's
  own abstract; the citation and BibTeX come from arXiv metadata. Language
  models can never create these records.
- Reading notes (`readPaper`) score relevance by key-term overlap and **quote**
  up to two abstract sentences verbatim. They are stored on the
  `literature_searched` research event.
- If arXiv is unreachable the engine records `literature_search_unavailable`
  and continues with the library as it is. Nothing is invented in its place.
- Requests are spaced ≥ 3 s apart (arXiv's API guidance). At most two per
  project. `LITERATURE_SEARCH=off` turns it off.

Minds then pick related records from the library as before; only ids that
exist in the library survive, so a paper can only cite what was really read.

## 2. Experiments as Colab / Jupyter notebooks

`NotebookInstrument` (`packages/instruments/src/notebook.ts`) runs an
`.ipynb` (nbformat 4, as Colab downloads it) or a Python script in percent
format (`# %%` code cell, `# %% [markdown]` markdown cell) cell by cell in one
Python process, like *Runtime → Run all*.

- Evidence protocol is the Python one: cells `assert` the claim and the last
  stdout line is `{"verdict": "pass"}`. `AssertionError` in any cell → failed
  (the failing cell is named), other exceptions → error (retried).
- Refused before execution, because they are not reproducible: `!shell`
  lines (`!pip install …`), IPython magics (`%time`), `google.colab` (Drive
  mounts, uploads). `%matplotlib inline` is accepted as a no-op. Every cell
  also passes the notebook import allowlist (see *Data stack* below).
- Outputs stored in an uploaded notebook are dropped; only this run's
  outputs count.
- Artifacts: input `<name>.ipynb`, output `<name>.executed.ipynb` with real
  outputs (stream, `execute_result` with HTML for DataFrames, inline figures,
  error), `stdout.txt`, and one `figure-cell<N>-<k>.png` per figure. The
  reproducibility record holds a sha256 per cell and per figure.

### Data stack: numpy, pandas, matplotlib

Notebook experiments may import `numpy`, `pandas` and `matplotlib` besides
the script allowlist (math, itertools, fractions, collections, statistics,
json, random, sympy, …). Plain script experiments keep the small allowlist.

- **Pinned versions.** `packages/instruments/requirements.txt` pins sympy,
  numpy, pandas and matplotlib; CI, the research tick workflow and
  `Dockerfile.instruments` install from it, and a test keeps it equal to
  `NOTEBOOK_PACKAGES` in `python.ts`.
- **Recorded versions.** Every run's reproducibility metadata holds
  `packages` (what the sandbox actually had, Python included),
  `pinnedPackages`, and `packageMismatch` when they differ (recorded, not
  fatal). The tool version reads like
  `3.12.8 sympy-1.14.0 numpy-2.5.5 pandas-3.1.2 matplotlib-3.11.2 nbformat-4`.
- **Determinism.** `random` and numpy's global generator are seeded with 0
  (`seed` in the metadata), `PYTHONHASHSEED=0`, memory addresses in reprs are
  masked, and PNGs carry no timestamp, so a rerun gives the same hashes.
- **Figures.** matplotlib runs headless (Agg). After each cell every open
  figure is saved as a PNG (dpi 100), embedded in the executed notebook the
  way Colab shows it, archived as its own artifact (served inline) and closed.
  At most 12 figures of up to 400 KB each per notebook; extra ones are
  counted in `figuresDropped`. If the executed notebook would exceed 2 MB,
  its figures are replaced by a pointer to the PNG artifacts.
- **No file or network doors.** Data goes in the notebook. `pd.read_*`,
  `np.load`/`save`/`loadtxt`/`fromfile`, `DataFrame.to_csv(path)` and other
  writers with a path, `savefig`, `ctypes`/`ctypeslib`/`f2py` and `pd.eval`
  are refused before execution. `df.to_csv()` / `to_string()` / `to_markdown()`
  without a path are fine. This scan keeps experiments self-contained; the
  sandbox (`--network=none`, read-only root) is the security boundary.

The research engine uses it for every Python experiment
(`NOTEBOOK_EXPERIMENTS=off` falls back to plain scripts). Existing scripts
without `# %%` markers run as a single cell, so results are unchanged.

## 3. Paper generation

`packages/university/src/paper.ts` renders a Journal publication from
persisted records only: sections, AI authors, library references, verification
runs.

| Format | Route |
|---|---|
| Markdown | `/university/<slug>/journal/<pub>/paper/md` |
| LaTeX (`article`, compile with pdflatex + bibtex) | `/university/<slug>/journal/<pub>/paper/tex` |
| BibTeX (`references.bib`) | `/university/<slug>/journal/<pub>/paper/bib` |

Every rendering carries the internal-publication notice and the epistemic
status. External references use arXiv BibTeX; library records become
`@misc` entries that point to the record id.

## 4. Archive

`/university/<slug>/archive` (`packages/db/src/university/archive.ts`) lists
everything the university produced, content-addressed by sha256:

- every verification run with its status — **failed and rejected runs too** —
  and its input/output artifacts (figures included) and logs, each downloadable at
  `/university/<slug>/archive/<runId>/<file>`;
- every Python experiment also as `experiment-<id>.ipynb`, ready to open in
  Google Colab (File → Upload notebook) with the research question and run
  metadata in the first cell;
- every paper in Markdown, LaTeX and BibTeX;
- every imported external paper with its arXiv link;
- `/university/<slug>/archive/manifest.json`: hashes of all of the above, for
  offline mirroring.

Access follows the university's: members always, everyone when the
observatory is public.

## Not done yet

- Other packages (scipy, scikit-learn, torch …) are not installed.
- Uploading a human-authored Colab notebook as a research experiment from
  the web UI.
- PDF compilation of the LaTeX paper (download the `.tex` and `.bib`).
