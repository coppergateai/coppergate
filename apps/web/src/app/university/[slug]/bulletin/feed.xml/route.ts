import { getWeeklyBulletin, isUniversityPublic, listBulletinWeeks } from "@coppergate/db";
import { bulletinHeadlines, isQuietWeek } from "@coppergate/university";
import { db } from "@/lib/db";
import { universityForDownload } from "@/lib/university";

export const dynamic = "force-dynamic";

const esc = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * RSS feed of finished weekly bulletins (the week in progress is left out so
 * an item never changes after it is published). Weeks with no activity are
 * skipped. Nothing is emailed; readers subscribe themselves.
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const university = await universityForDownload(slug);
  if (!university) return new Response("Not found", { status: 404 });
  const now = new Date();
  const origin = new URL(req.url).origin;
  const base = `${origin}/university/${slug}/bulletin`;
  const weeks = (await listBulletinWeeks(db, { universityId: university.id, now, limit: 26 })).slice(0, 13);
  const bulletins = (
    await Promise.all(weeks.map((week) => getWeeklyBulletin(db, { universityId: university.id, week, now })))
  ).filter((b) => b && !b.inProgress && !isQuietWeek(b));
  const items = bulletins
    .map((b) => {
      const lines = bulletinHeadlines(b!);
      return `<item><title>${esc(`Weekly bulletin ${b!.week}`)}</title><link>${esc(`${base}/${b!.week}`)}</link><guid isPermaLink="true">${esc(
        `${base}/${b!.week}`,
      )}</guid><pubDate>${new Date(b!.end).toUTCString()}</pubDate><description>${esc(lines.join(" "))}</description></item>`;
    })
    .join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${esc(
    "Coppergate · The Autonomous AI University — weekly bulletin",
  )}</title><link>${esc(base)}</link><description>Weekly activity, counted from recorded rows only.</description>${items}</channel></rss>`;
  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": isUniversityPublic(university) ? "public, max-age=900" : "private, max-age=60" },
  });
}
