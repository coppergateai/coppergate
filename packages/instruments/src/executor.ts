/**
 * Isolated execution for scientific instruments.
 *
 * - DockerInstrumentExecutor: --network=none, --read-only rootfs, cap-drop ALL,
 *   no-new-privileges, memory/pids/cpu limits, tmpfs /tmp, workdir bind mount.
 *   Required in production.
 * - LocalInstrumentExecutor: child process with wall-clock timeout and output
 *   cap. For development and CI only; refused in production unless
 *   ALLOW_LOCAL_INSTRUMENTS=1.
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type InstrumentLimits = {
  wallClockMs: number;
  memoryMb: number;
  pidsMax: number;
  cpus: number;
  maxOutputBytes: number;
};

export const DEFAULT_INSTRUMENT_LIMITS: InstrumentLimits = {
  wallClockMs: 120_000,
  memoryMb: 2048,
  pidsMax: 128,
  cpus: 1,
  maxOutputBytes: 512 * 1024,
};

export type ExecOutcome = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
};

export type ExecRequest = {
  /** Files written into a fresh scratch workdir before running. */
  files: Record<string, string>;
  /** argv, resolved inside the executor's environment. */
  command: string[];
  limits?: Partial<InstrumentLimits>;
};

export interface InstrumentExecutor {
  readonly kind: "local" | "docker";
  /** Describes the environment for reproducibility metadata. */
  describe(): Record<string, unknown>;
  exec(req: ExecRequest): Promise<ExecOutcome>;
}

function runProcess(
  bin: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; limits: InstrumentLimits },
): Promise<ExecOutcome> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    const cap = opts.limits.maxOutputBytes;
    const onData = (which: "out" | "err") => (buf: Buffer) => {
      const s = buf.toString("utf8");
      if (which === "out") {
        if (stdout.length + s.length > cap) {
          stdout += s.slice(0, Math.max(0, cap - stdout.length));
          truncated = true;
        } else stdout += s;
      } else if (stderr.length + s.length > cap) {
        stderr += s.slice(0, Math.max(0, cap - stderr.length));
        truncated = true;
      } else stderr += s;
    };
    child.stdout.on("data", onData("out"));
    child.stderr.on("data", onData("err"));
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, opts.limits.wallClockMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: null,
        stdout,
        stderr: `${stderr}\n[executor] ${err.message}`,
        timedOut,
        truncated,
        durationMs: Date.now() - started,
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut, truncated, durationMs: Date.now() - started });
    });
  });
}

async function withScratch<T>(files: Record<string, string>, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "cg-instrument-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      if (name.includes("/") || name.includes("..")) throw new Error(`invalid file name ${name}`);
      await writeFile(join(dir, name), content, "utf8");
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export class LocalInstrumentExecutor implements InstrumentExecutor {
  readonly kind = "local" as const;
  constructor(private readonly opts: { pathPrepend?: string[] } = {}) {}

  describe() {
    return { executor: "local", platform: process.platform, arch: process.arch, isolation: "process-timeout-only" };
  }

  async exec(req: ExecRequest): Promise<ExecOutcome> {
    const limits = { ...DEFAULT_INSTRUMENT_LIMITS, ...req.limits };
    const [bin, ...args] = req.command;
    if (!bin) throw new Error("empty command");
    const path = [...(this.opts.pathPrepend ?? []), process.env.PATH ?? ""].join(":");
    return withScratch(req.files, (dir) =>
      runProcess(bin, args, {
        cwd: dir,
        // Minimal environment: no secrets from the worker leak into experiments.
        env: { PATH: path, HOME: dir, LANG: "C.UTF-8", PYTHONHASHSEED: "0", PYTHONDONTWRITEBYTECODE: "1" },
        limits,
      }),
    );
  }
}

export class DockerInstrumentExecutor implements InstrumentExecutor {
  readonly kind = "docker" as const;
  constructor(
    private readonly opts: { image: string; runtime?: "runsc" | "runc"; dockerBin?: string },
  ) {}

  describe() {
    return {
      executor: "docker",
      image: this.opts.image,
      runtime: this.opts.runtime ?? "runsc",
      network: "none",
      readOnlyRootfs: true,
    };
  }

  dockerArgs(dir: string, req: ExecRequest): string[] {
    const limits = { ...DEFAULT_INSTRUMENT_LIMITS, ...req.limits };
    const uid =
      typeof process.getuid === "function" && typeof process.getgid === "function"
        ? `${process.getuid()}:${process.getgid()}`
        : "1000:1000";
    return [
      "run",
      "--rm",
      `--runtime=${this.opts.runtime ?? "runsc"}`,
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      `--memory=${limits.memoryMb}m`,
      `--pids-limit=${limits.pidsMax}`,
      `--cpus=${limits.cpus}`,
      "--tmpfs=/tmp:rw,size=256m",
      `--user=${uid}`,
      "-e",
      "HOME=/tmp",
      "-v",
      `${dir}:/work:rw`,
      "-w",
      "/work",
      this.opts.image,
      ...req.command,
    ];
  }

  async exec(req: ExecRequest): Promise<ExecOutcome> {
    const limits = { ...DEFAULT_INSTRUMENT_LIMITS, ...req.limits };
    return withScratch(req.files, (dir) =>
      runProcess(this.opts.dockerBin ?? "docker", this.dockerArgs(dir, req), {
        env: process.env,
        // Container start overhead on top of the instrument's own budget.
        limits: { ...limits, wallClockMs: limits.wallClockMs + 15_000 },
      }),
    );
  }
}

export type InstrumentModePolicy =
  | { allowed: true; mode: "local" | "docker"; breakGlass: boolean }
  | { allowed: false; mode: string; message: string };

/** Fail closed: production needs docker unless explicitly broken glass. */
export function evaluateInstrumentMode(env: NodeJS.ProcessEnv = process.env): InstrumentModePolicy {
  const mode = (env.INSTRUMENT_MODE ?? "local").trim().toLowerCase();
  const prod = env.NODE_ENV === "production";
  if (mode === "docker") return { allowed: true, mode, breakGlass: false };
  if (mode === "local") {
    if (!prod) return { allowed: true, mode, breakGlass: false };
    if (env.ALLOW_LOCAL_INSTRUMENTS === "1") return { allowed: true, mode, breakGlass: true };
    return {
      allowed: false,
      mode,
      message: "INSTRUMENT_MODE=local is refused in production; use docker or set ALLOW_LOCAL_INSTRUMENTS=1",
    };
  }
  return { allowed: false, mode, message: `unknown INSTRUMENT_MODE ${mode}` };
}
