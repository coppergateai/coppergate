import { getRunArtifact } from "@coppergate/db";
import { db } from "@/lib/db";
import { downloadResponse, universityForDownload } from "@/lib/university";

export const dynamic = "force-dynamic";

/** One archived verification artifact (proof, experiment, notebook, output, figure, logs). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; runId: string; file: string }> }) {
  const { slug, runId, file } = await params;
  const university = await universityForDownload(slug);
  if (!university) return new Response("Not found", { status: 404 });
  const artifact = await getRunArtifact(db, university.id, runId, decodeURIComponent(file).slice(0, 200));
  if (!artifact) return new Response("Not found", { status: 404 });
  // Logs and figures open in the browser; notebooks and papers download.
  return downloadResponse(artifact, artifact.contentType.startsWith("text/plain") || artifact.contentType === "image/png");
}
