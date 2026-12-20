import { archiveManifest } from "@coppergate/db";
import { db } from "@/lib/db";
import { universityForDownload } from "@/lib/university";

export const dynamic = "force-dynamic";

/** Hashes of everything in the archive, for offline mirroring and audits. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const university = await universityForDownload(slug);
  if (!university) return new Response("Not found", { status: 404 });
  const manifest = await archiveManifest(db, university.id);
  return new Response(JSON.stringify(manifest, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${slug.replace(/[^\w-]/g, "_")}-archive-manifest.json"`,
      "Cache-Control": "private, max-age=60",
    },
  });
}
