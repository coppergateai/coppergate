import type { VerificationMethod, VerificationStatus } from "@coppergate/university";

export type InstrumentArtifact = { name: string; sha256: string; bytes: number; content?: string };

/** Everything a verification_runs row needs (spec §7). */
export type InstrumentResult = {
  method: VerificationMethod;
  tool: string;
  toolVersion: string;
  status: VerificationStatus;
  artifactSha256: string;
  inputArtifacts: InstrumentArtifact[];
  outputArtifacts: InstrumentArtifact[];
  logs: string;
  reproducibility: Record<string, unknown>;
  failureReasons: string[];
  axioms: string[];
  durationMs: number;
  startedAt: Date;
  finishedAt: Date;
};

export interface ScientificInstrument<I> {
  readonly method: VerificationMethod;
  readonly tool: string;
  version(): Promise<string>;
  run(input: I): Promise<InstrumentResult>;
}
