import { renderPublicationPaper, type PaperFormat } from "@coppergate/db";
import { db } from "@/lib/db";
import { downloadResponse, universityForDownload } from "@/lib/university";

export const dynamic = "force-dynamic";

const FORMATS = new Set<PaperFormat>(["md", "tex", "bib"]);

/** A Journal paper rendered from persisted records: Markdown, LaTeX or BibTeX. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; pub: string; format: string }> }) {
  const { slug, pub, format } = await params;
  if (!FORMATS.has(format as PaperFormat)) return new Response("Not found", { status: 404 });
  const university = await universityForDownload(slug);
  if (!university) return new Response("Not found", { status: 404 });
  const url = new URL(`/university/${slug}/journal/${pub}`, req.url).toString();
  const file = await renderPublicationPaper(db, university.id, pub.slice(0, 120), format as PaperFormat, { url, university: university.name });
  if (!file) return new Response("Not found", { status: 404 });
  return downloadResponse(file, format === "md");
}
