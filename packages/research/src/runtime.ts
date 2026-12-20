/**
 * Wire minds and instruments from environment. Used by the worker.
 *
 *   INSTRUMENT_MODE=local|docker   (production requires docker)
 *   INSTRUMENT_IMAGE               docker image (Dockerfile.instruments)
 *   LEAN_BIN, PYTHON_BIN           binaries for local mode
 *   LEAN_MATHLIB=1                 the environment provides Mathlib
 *   LLM_PAID_ENABLED=1             allow paid model calls at all (default off)
 *   ANTHROPIC_API_KEY              for agents whose provider is anthropic
 *   LLM_API_KEY / LLM_BASE_URL     for agents whose provider is openai-compatible
 *   LLM_PRICES_JSON                prices for models outside the built-in table
 *   NOTEBOOK_EXPERIMENTS=off       run Python experiments as plain scripts, not notebooks
 *   LITERATURE_SEARCH=off          no arXiv search during literature review
 */
import { createLlmProvider } from "@coppergate/llm";
import {
  DockerInstrumentExecutor,
  evaluateInstrumentMode,
  LeanInstrument,
  LocalInstrumentExecutor,
  NotebookInstrument,
  PythonInstrument,
  CodeTestsInstrument,
  type InstrumentExecutor,
} from "@coppergate/instruments";
import { DeterministicMind } from "./deterministic-mind.js";
import { LlmMind } from "./llm-mind.js";
import { paidLlmEnabled } from "./paid-llm.js";
import { DeterministicTeachingMind, LlmTeachingMind, type TeachingMind, type TeachingMindResolver } from "./teaching-mind.js";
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
    if (!paidLlmEnabled(env)) {
      mind = new MindUnavailable(`paid LLM calls are turned off (agent ${agent.name} uses ${agent.provider})`);
    } else {
      const p = createLlmProvider({ provider: agent.provider, model: agent.model }, env);
      mind = p.ok ? new LlmMind(p.provider) : new MindUnavailable(p.message);
    }
    cache.set(key, mind);
    return mind;
  };
}

class TeachingUnavailable implements TeachingMind {
  constructor(private readonly reason: string) {}
  private fail(): never {
    throw new Error(this.reason);
  }
  designCourse = async () => this.fail();
  writeLecture = async () => this.fail();
  draftAssessment = async () => this.fail();
  answerItem = async () => this.fail();
}

/** Same provider rules as research minds: paid only when switched on and priced. */
export function createTeachingMindResolver(env: NodeJS.ProcessEnv = process.env): TeachingMindResolver {
  const deterministic = new DeterministicTeachingMind();
  const cache = new Map<string, TeachingMind>();
  return (agent: MindAgent) => {
    if (agent.provider === "deterministic") return deterministic;
    const key = `${agent.provider}/${agent.model}`;
    let mind = cache.get(key);
    if (!mind) {
      if (!paidLlmEnabled(env)) mind = new TeachingUnavailable(`paid LLM calls are turned off (agent ${agent.name} uses ${agent.provider})`);
      else {
        const p = createLlmProvider({ provider: agent.provider, model: agent.model }, env);
        mind = p.ok ? new LlmTeachingMind(p.provider) : new TeachingUnavailable(p.message);
      }
      cache.set(key, mind);
    }
    return mind;
  };
}

export function createInstruments(env: NodeJS.ProcessEnv = process.env):
  | {
      ok: true;
      lean: LeanInstrument;
      python: PythonInstrument;
      /** Grades programming exercises against hidden tests. */
      code: CodeTestsInstrument;
      /** Python experiments as Colab/Jupyter notebooks; undefined with NOTEBOOK_EXPERIMENTS=off. */
      notebook: NotebookInstrument | undefined;
      executor: InstrumentExecutor;
      breakGlass: boolean;
    }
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
    code: new CodeTestsInstrument(executor, { pythonBin: inContainer ? "python3" : (env.PYTHON_BIN ?? "python3") }),
    notebook:
      env.NOTEBOOK_EXPERIMENTS === "off" || env.NOTEBOOK_EXPERIMENTS === "0"
        ? undefined
        : new NotebookInstrument(executor, { pythonBin: inContainer ? "python3" : (env.PYTHON_BIN ?? "python3") }),
  };
}
