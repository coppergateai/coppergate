/**
 * Jupyter / Google Colab notebook format (nbformat 4).
 *
 * Experiments are written as Python in the "percent" cell format
 * (`# %%` starts a code cell, `# %% [markdown]` a markdown cell), the same
 * format Jupytext, VS Code and Colab imports understand. The same source can be
 * run by the notebook instrument and opened in Colab or Jupyter by a human, so
 * anyone can reproduce an experiment by hand.
 */

export type NotebookOutput =
  | { output_type: "stream"; name: "stdout" | "stderr"; text: string[] }
  | { output_type: "execute_result"; execution_count: number; data: { "text/plain": string[]; "text/html"?: string[] }; metadata: Record<string, never> }
  /** Inline figures: image/png is base64, as Jupyter and Colab store it. */
  | { output_type: "display_data"; data: { "image/png"?: string; "text/plain": string[] }; metadata: Record<string, never> }
  | { output_type: "error"; ename: string; evalue: string; traceback: string[] };

export type NotebookCell =
  | {
      cell_type: "code";
      source: string[];
      metadata: Record<string, unknown>;
      execution_count: number | null;
      outputs: NotebookOutput[];
    }
  | { cell_type: "markdown" | "raw"; source: string[]; metadata: Record<string, unknown> };

export type Notebook = {
  nbformat: 4;
  nbformat_minor: number;
  metadata: Record<string, unknown>;
  cells: NotebookCell[];
};

export type SimpleCell = { kind: "code" | "markdown"; source: string };

const CELL_MARKER = /^# %%(.*)$/;

/** Split a percent-format script into cells. A script without markers is one code cell. */
export function cellsFromPercentScript(script: string): SimpleCell[] {
  const lines = script.replace(/\r\n/g, "\n").split("\n");
  if (!lines.some((l) => CELL_MARKER.test(l))) {
    return script.trim() ? [{ kind: "code", source: script.replace(/\s+$/, "") }] : [];
  }
  const cells: SimpleCell[] = [];
  let cur: { kind: SimpleCell["kind"]; lines: string[] } | null = { kind: "code", lines: [] };
  const flush = () => {
    if (!cur) return;
    let text = cur.lines.join("\n").replace(/^\n+|\s+$/g, "");
    if (cur.kind === "markdown") text = text.split("\n").map((l) => l.replace(/^# ?/, "")).join("\n");
    if (text.trim()) cells.push({ kind: cur.kind, source: text });
  };
  for (const line of lines) {
    const m = CELL_MARKER.exec(line);
    if (m) {
      flush();
      cur = { kind: /\[markdown\]/i.test(m[1] ?? "") ? "markdown" : "code", lines: [] };
    } else cur!.lines.push(line);
  }
  flush();
  return cells;
}

/** nbformat stores text as a list of lines that keep their newline, except the last. */
export function toSourceLines(text: string): string[] {
  if (!text) return [];
  const parts = text.split("\n");
  return parts.map((p, i) => (i < parts.length - 1 ? `${p}\n` : p)).filter((p) => p !== "");
}

export function joinSource(source: string | string[] | undefined): string {
  return Array.isArray(source) ? source.join("") : (source ?? "");
}

/** Metadata Colab and Jupyter both read. */
export function notebookMetadata(name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kernelspec: { name: "python3", display_name: "Python 3", language: "python" },
    language_info: { name: "python" },
    colab: { name, provenance: [] },
    ...extra,
  };
}

export function buildNotebook(cells: SimpleCell[], opts: { name: string; metadata?: Record<string, unknown> }): Notebook {
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: notebookMetadata(opts.name, opts.metadata),
    cells: cells.map((c, i) =>
      c.kind === "code"
        ? { cell_type: "code", source: toSourceLines(c.source), metadata: { id: `cell-${i + 1}` }, execution_count: null, outputs: [] }
        : { cell_type: "markdown", source: toSourceLines(c.source), metadata: { id: `cell-${i + 1}` } },
    ),
  };
}

/** A Colab-openable notebook from a percent-format (or plain) Python experiment. */
export function notebookFromScript(
  script: string,
  opts: { name: string; title?: string; preamble?: string; metadata?: Record<string, unknown> },
): Notebook {
  const head: SimpleCell[] = [];
  if (opts.title || opts.preamble) {
    head.push({ kind: "markdown", source: [opts.title ? `# ${opts.title}` : "", opts.preamble ?? ""].filter(Boolean).join("\n\n") });
  }
  return buildNotebook([...head, ...cellsFromPercentScript(script)], opts);
}

export type ParsedNotebook = { ok: true; notebook: Notebook } | { ok: false; reason: string };

/** Parse an .ipynb file (as Colab downloads it). Only nbformat 4 is accepted. */
export function parseNotebook(json: string): ParsedNotebook {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, reason: "not valid JSON" };
  }
  const nb = raw as Partial<Notebook> & { cells?: unknown };
  if (!nb || typeof nb !== "object" || nb.nbformat !== 4 || !Array.isArray(nb.cells)) {
    return { ok: false, reason: "not an nbformat 4 notebook" };
  }
  const cells: NotebookCell[] = [];
  for (const c of nb.cells as { cell_type?: unknown; source?: unknown; metadata?: unknown }[]) {
    const source = typeof c.source === "string" ? toSourceLines(c.source) : Array.isArray(c.source) ? c.source.map(String) : [];
    const metadata = (c.metadata && typeof c.metadata === "object" ? c.metadata : {}) as Record<string, unknown>;
    if (c.cell_type === "code") cells.push({ cell_type: "code", source, metadata, execution_count: null, outputs: [] });
    else if (c.cell_type === "markdown" || c.cell_type === "raw") cells.push({ cell_type: c.cell_type, source, metadata });
    else return { ok: false, reason: `unknown cell type ${String(c.cell_type)}` };
  }
  return {
    ok: true,
    notebook: {
      nbformat: 4,
      nbformat_minor: typeof nb.nbformat_minor === "number" ? nb.nbformat_minor : 5,
      metadata: (nb.metadata && typeof nb.metadata === "object" ? nb.metadata : {}) as Record<string, unknown>,
      cells,
    },
  };
}

export function codeCells(nb: Notebook): string[] {
  return nb.cells.filter((c) => c.cell_type === "code").map((c) => joinSource(c.source));
}

/** Back to percent format, so a notebook from Colab can be stored as one source text. */
export function notebookToScript(nb: Notebook): string {
  return nb.cells
    .filter((c) => c.cell_type !== "raw")
    .map((c) => {
      const src = joinSource(c.source).replace(/\s+$/, "");
      return c.cell_type === "markdown"
        ? `# %% [markdown]\n${src.split("\n").map((l) => (l ? `# ${l}` : "#")).join("\n")}`
        : `# %%\n${src}`;
    })
    .join("\n\n")
    .concat("\n");
}
