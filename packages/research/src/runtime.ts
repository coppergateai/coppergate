/**
 * Wire minds and instruments from environment. Used by the worker.
 *
 *   INSTRUMENT_MODE=local|docker   (production requires docker)
 *   INSTRUMENT_IMAGE               docker image (Dockerfile.instruments)
 *   LEAN_BIN, PYTHON_BIN           binaries for local mode
 *   LEAN_MATHLIB=1                 the environment provides Mathlib
 *   LLM_API_KEY / LLM_BASE_URL     for agents whose provider is openai-compatible
 */
import { resolveLlmChatConfig } from "@coppergate/llm";
import {
  DockerInstrumentExecutor,
  evaluateInstrumentMode,
  LeanInstrument,
  LocalInstrumentExecutor,
  PythonInstrument,
  type InstrumentExecutor,
} from "@coppergate/instruments";
import { DeterministicMind } from "./deterministic-mind.js";
import { LlmMind } from "./llm-mind.js";
import type { AcademicMind, MindAgent, MindResolver } from "./mind.js";

export class MindUnavailable implements AcademicMind {
  constructor(private readonly reason: string) {}
  private fail(): never {
    throw new Error(this.reason);
  }
  proposeQuestion = async () => this.fail();
  assessFeasibility = async () => this.fail();
  reviewLiterature = async () => this.fail();
  formulateHypothesis = async () => this.fail();
  produceCandidate = async () => this.fail();
  review = async () => this.fail();
  writePaper = async () => this.fail();
}

export function createMindResolver(env: NodeJS.ProcessEnv = process.env): MindResolver {
  const deterministic = new DeterministicMind();
  const cache = new Map<string, AcademicMind>();
  return (agent: MindAgent) => {
    if (agent.provider === "deterministic") return deterministic;
    const key = `${agent.provider}/${agent.model}`;
    const hit = cache.get(key);
    if (hit) return hit;
    let mind: AcademicMind;
    if (agent.provider === "openai-compatible" || agent.provider === "openai") {
      const cfg = resolveLlmChatConfig({ model: agent.model, timeoutMs: 120_000 });
      mind = cfg
        ? new LlmMind(cfg, Number(env.LLM_MICROS_PER_1K_TOKENS ?? 2_000))
        : new MindUnavailable("no LLM_API_KEY configured for openai-compatible agents");
    } else {
      mind = new MindUnavailable(`unsupported provider ${agent.provider}`);
    }
    cache.set(key, mind);
    return mind;
  };
}

export function createInstruments(env: NodeJS.ProcessEnv = process.env):
  | { ok: true; lean: LeanInstrument; python: PythonInstrument; executor: InstrumentExecutor; breakGlass: boolean }
  | { ok: false; message: string } {
  const policy = evaluateInstrumentMode(env);
  if (!policy.allowed) return { ok: false, message: policy.message };
  const executor: InstrumentExecutor =
    policy.mode === "docker"
      ? new DockerInstrumentExecutor({
          image: env.INSTRUMENT_IMAGE ?? "coppergate/instruments:latest",
          runtime: env.INSTRUMENT_RUNTIME === "runc" ? "runc" : "runsc",
        })
      : new LocalInstrumentExecutor();
  const inContainer = policy.mode === "docker";
  return {
    ok: true,
    executor,
    breakGlass: policy.breakGlass,
    lean: new LeanInstrument(executor, {
      leanBin: inContainer ? "lean" : (env.LEAN_BIN ?? "lean"),
      mathlibAvailable: env.LEAN_MATHLIB === "1",
    }),
    python: new PythonInstrument(executor, { pythonBin: inContainer ? "python3" : (env.PYTHON_BIN ?? "python3") }),
  };
}
