import type { VerificationMethod, VerificationStatus } from "@coppergate/university";

/** content is UTF-8 text, or base64 when encoding is "base64" (PNG figures); sha256 and bytes are of the decoded bytes. */
export type InstrumentArtifact = { name: string; sha256: string; bytes: number; content?: string; encoding?: "base64" };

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
