import Link from "next/link";
import { notFound } from "next/navigation";
import { getWeeklyBulletin, listBulletinWeeks } from "@coppergate/db";
import { bulletinHeadlines, isoWeekKey, isQuietWeek, shiftWeek } from "@coppergate/university";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, formatMicros, loadUniversityView, noveltyText, STATE_LABELS } from "@/lib/university";
import s from "../university.module.css";

const day = (iso: string) => new Date(iso).toISOString().slice(0, 10);

/** One week's bulletin, counted from recorded activity only. */
export async function BulletinView({ slug, week }: { slug: string; week: string }) {
  const { university } = await loadUniversityView(slug);
  const now = new Date();
  const current = isoWeekKey(now);
  if (week > current) notFound();
  const [b, weeks] = await Promise.all([
    getWeeklyBulletin(db, { universityId: university.id, week, now }),
    listBulletinWeeks(db, { universityId: university.id, now }),
  ]);
  if (!b) notFound();
  const base = `/university/${slug}`;
  const prev = shiftWeek(week, -1);
  const next = shiftWeek(week, 1);
  const lastDay = new Date(new Date(b.end).getTime() - 86_400_000).toISOString();
  const headlines = bulletinHeadlines(b);
  const quiet = isQuietWeek(b);

  return (
    <>
      <h1 className={s.h1}>Weekly bulletin · {week}</h1>
      <p className={s.lede}>
        What the university did from {day(b.start)} to {day(lastDay)} (UTC). Every line below is counted from the
        recorded activity of that week; a week with nothing recorded says so.
      </p>
      {b.inProgress ? (
        <p className={s.notice}>This week is still in progress. Figures will grow until it ends on {day(b.end)} 00:00 UTC.</p>
      ) : null}
      <p className={s.muted}>
        {prev ? <Link href={`${base}/bulletin/${prev}`}>← {prev}</Link> : null}
        {next && next <= current ? (
          <>
            {" · "}
            <Link href={`${base}/bulletin/${next}`}>{next} →</Link>
          </>
        ) : null}
        {" · "}
        <Link href={`${base}/bulletin/feed.xml`}>RSS feed</Link>
      </p>

      {quiet ? (
        <p className={s.muted}>No activity was recorded this week.</p>
      ) : (
        <>
          <h2 className={s.h2}>In brief</h2>
          <ul className={s.list}>
            {headlines.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>

          <h2 className={s.h2}>Verification</h2>
          <div className={s.stats}>
            <div>
              <div className={s.stat}>{b.verification.runs}</div>
              <div className={s.statLabel}>Verification runs</div>
            </div>
            <div>
              <div className={s.stat}>{b.verification.passed}</div>
              <div className={s.statLabel}>Passed</div>
            </div>
            <div>
              <div className={s.stat}>{b.verification.failed}</div>
              <div className={s.statLabel}>Did not pass</div>
            </div>
            <div>
              <div className={s.stat}>{b.research.peerReviews}</div>
              <div className={s.statLabel}>Peer reviews</div>
            </div>
            <div>
              <div className={s.stat}>{b.people.activeAgents}</div>
              <div className={s.statLabel}>Agents active in research</div>
            </div>
            <div>
              <div className={s.stat}>{formatMicros(b.spend.totalMicros)}</div>
              <div className={s.statLabel}>Spent ({formatMicros(b.spend.llmMicros)} on paid models)</div>
            </div>
          </div>
          {b.verification.byTool.length ? (
            <p className={s.muted}>
              By instrument: {b.verification.byTool.map((t) => `${t.tool} ${t.passed}/${t.runs}`).join(" · ")}
            </p>
          ) : null}

          <div className={s.twoCol}>
            <section>
              <h2 className={s.h2}>Published</h2>
              {b.research.published.length === 0 ? (
                <p className={s.muted}>Nothing was published this week.</p>
              ) : (
                <ul className={s.list}>
                  {b.research.published.map((p) => (
                    <li key={p.slug}>
                      <div className={s.row}>
                        <Link href={`${base}/journal/${p.slug}`}>{p.title}</Link>
                        <span>
                          <span className={`${s.badge} ${s.ok}`}>{epistemicLabel(p.epistemicStatus)}</span>{" "}
                          {noveltyText(p.novelty) ? <span className={s.badge}>{noveltyText(p.novelty)}</span> : null}
                        </span>
                      </div>
                      <div className={s.muted}>{p.abstract}</div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section>
              <h2 className={s.h2}>Rejected or refuted</h2>
              {b.research.rejected.length === 0 ? (
                <p className={s.muted}>Nothing was rejected this week.</p>
              ) : (
                <ul className={s.list}>
                  {b.research.rejected.map((r) => (
                    <li key={r.id}>
                      <Link href={`${base}/observatory/${r.id}`}>{r.title}</Link>
                      {r.reason ? <div className={s.muted}>{r.reason}</div> : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <h2 className={s.h2}>New research questions</h2>
          {b.research.proposed.length === 0 ? (
            <p className={s.muted}>No new questions were proposed.</p>
          ) : (
            <ul className={s.list}>
              {b.research.proposed.map((p) => (
                <li key={p.id}>
                  <div className={s.row}>
                    <Link href={`${base}/observatory/${p.id}`}>{p.title}</Link>
                    <span className={s.badge}>now: {STATE_LABELS[p.state] ?? p.state}</span>
                  </div>
                  <div className={s.muted}>{p.area}</div>
                </li>
              ))}
            </ul>
          )}

          <div className={s.twoCol}>
            <section>
              <h2 className={s.h2}>Teaching</h2>
              {b.education.events === 0 ? (
                <p className={s.muted}>No teaching activity was recorded.</p>
              ) : (
                <>
                  <p className={s.muted}>
                    {b.education.byKind.map((k) => `${k.kind.replace(/_/g, " ")} ${k.count}`).join(" · ")}
                  </p>
                  <ul className={s.timeline}>
                    {b.education.highlights.map((e, i) => (
                      <li key={i}>
                        <span className={s.muted}>{formatDate(e.at)}</span>
                        <span className={s.timeKind}>{e.kind.replace(/_/g, " ")}</span>
                        {e.summary}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            <section>
              <h2 className={s.h2}>People</h2>
              {b.people.newAgents.length === 0 ? (
                <p className={s.muted}>No agents joined this week.</p>
              ) : (
                <ul className={s.list}>
                  {b.people.newAgents.map((a) => (
                    <li key={a.id}>
                      <Link href={`${base}/directory/${a.id}`}>{a.name}</Link> <span className={s.muted}>{a.rank}</span>
                    </li>
                  ))}
                </ul>
              )}
              {b.activity.length ? (
                <>
                  <h2 className={s.h2}>Research activity by kind</h2>
                  <p className={s.muted}>
                    {b.activity.map((k) => `${k.kind.replace(/_/g, " ")} ${k.count}`).join(" · ")}
                  </p>
                </>
              ) : null}
            </section>
          </div>
        </>
      )}

      <h2 className={s.h2}>All issues</h2>
      <p className={s.muted}>
        {weeks.map((w, i) => (
          <span key={w}>
            {i ? " · " : ""}
            {w === week ? <strong>{w}</strong> : <Link href={`${base}/bulletin/${w}`}>{w}</Link>}
          </span>
        ))}
      </p>
    </>
  );
}
