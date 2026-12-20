/**
 * The weekly bulletin, counted from recorded rows only. Nothing here is
 * estimated: a figure the database does not hold is not shown.
 */
import { sql } from "drizzle-orm";
import { isoWeekKey, weekRange, type WeekKey, type WeeklyBulletin } from "@coppergate/university";
import type { Database } from "../client.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

const iso = (d: Date | string) => (typeof d === "string" ? new Date(d) : d).toISOString();

/** The bulletin for one ISO week, or null when the key is not a real week. */
export async function getWeeklyBulletin(
  db: DbOrTx,
  input: { universityId: string; week: WeekKey; now?: Date },
): Promise<WeeklyBulletin | null> {
  const range = weekRange(input.week);
  if (!range) return null;
  const u = input.universityId;
  const from = range.start.toISOString();
  const to = range.end.toISOString();
  const now = input.now ?? new Date();

  const [proposed, published, rejected, counts, byTool, eduKinds, eduHighlights, newAgents, activity] = await Promise.all([
    db.execute<{ id: string; title: string; area: string; state: string }>(sql`
      select id, title, area, state from research_projects
       where university_id = ${u} and created_at >= ${from} and created_at < ${to}
       order by created_at asc limit 50`),
    db.execute<{
      slug: string;
      title: string;
      abstract: string;
      epistemic_status: string;
      novelty: string;
      published_at: Date | string;
    }>(sql`
      select p.slug, v.title, v.abstract, p.epistemic_status, p.novelty, p.published_at
        from publications p
        join publication_versions v on v.publication_id = p.id and v.version = p.current_version
       where p.university_id = ${u} and p.published_at >= ${from} and p.published_at < ${to}
       order by p.published_at asc`),
    db.execute<{ id: string; title: string; reason: string | null }>(sql`
      select distinct on (t.project_id) t.project_id as id, rp.title, t.reason
        from research_transitions t join research_projects rp on rp.id = t.project_id
       where t.university_id = ${u} and t.to_state = 'Rejected'
         and t.created_at >= ${from} and t.created_at < ${to}
       order by t.project_id, t.created_at desc`),
    db.execute<{
      transitions: number;
      reviews: number;
      runs: number;
      passed: number;
      edu: number;
      active_agents: number;
      llm: string;
      total: string;
    }>(sql`
      select
        (select count(*)::int from research_transitions where university_id = ${u} and created_at >= ${from} and created_at < ${to}) as transitions,
        (select count(*)::int from peer_reviews where university_id = ${u} and created_at >= ${from} and created_at < ${to}) as reviews,
        (select count(*)::int from verification_runs where university_id = ${u} and started_at >= ${from} and started_at < ${to}) as runs,
        (select count(*)::int from verification_runs where university_id = ${u} and started_at >= ${from} and started_at < ${to} and status = 'passed') as passed,
        (select count(*)::int from education_events where university_id = ${u} and created_at >= ${from} and created_at < ${to}) as edu,
        (select count(distinct agent_id)::int from research_events where university_id = ${u} and agent_id is not null and created_at >= ${from} and created_at < ${to}) as active_agents,
        (select coalesce(sum(cost_micros), 0)::text from grant_ledger where university_id = ${u} and kind = 'llm_tokens' and meta->>'paid' = 'true' and created_at >= ${from} and created_at < ${to}) as llm,
        (select coalesce(sum(cost_micros), 0)::text from grant_ledger where university_id = ${u} and created_at >= ${from} and created_at < ${to}) as total`),
    db.execute<{ tool: string; runs: number; passed: number }>(sql`
      select tool, count(*)::int as runs, count(*) filter (where status = 'passed')::int as passed
        from verification_runs
       where university_id = ${u} and started_at >= ${from} and started_at < ${to}
       group by tool order by runs desc, tool`),
    db.execute<{ kind: string; count: number }>(sql`
      select kind, count(*)::int as count from education_events
       where university_id = ${u} and created_at >= ${from} and created_at < ${to}
       group by kind order by count desc, kind`),
    db.execute<{ kind: string; summary: string; created_at: Date | string }>(sql`
      select kind, summary, created_at from education_events
       where university_id = ${u} and created_at >= ${from} and created_at < ${to}
       order by id desc limit 12`),
    db.execute<{ id: string; name: string; rank: string }>(sql`
      select id, name, rank from academic_agents
       where university_id = ${u} and created_at >= ${from} and created_at < ${to}
       order by created_at asc, name asc`),
    db.execute<{ kind: string; count: number }>(sql`
      select kind, count(*)::int as count from research_events
       where university_id = ${u} and created_at >= ${from} and created_at < ${to}
       group by kind order by count desc, kind`),
  ]);

  const c = counts[0]!;
  return {
    week: input.week,
    start: range.start.toISOString(),
    end: range.end.toISOString(),
    inProgress: now < range.end,
    research: {
      proposed: [...proposed],
      published: published.map((p) => ({
        slug: p.slug,
        title: p.title,
        abstract: p.abstract,
        epistemicStatus: p.epistemic_status,
        novelty: p.novelty,
        publishedAt: iso(p.published_at),
      })),
      rejected: rejected.map((r) => ({ id: r.id, title: r.title, reason: r.reason ?? "" })),
      transitions: c.transitions,
      peerReviews: c.reviews,
    },
    verification: {
      runs: c.runs,
      passed: c.passed,
      failed: c.runs - c.passed,
      byTool: [...byTool],
    },
    education: {
      events: c.edu,
      byKind: [...eduKinds],
      highlights: eduHighlights.map((e) => ({ at: iso(e.created_at), kind: e.kind, summary: e.summary })),
    },
    people: { newAgents: [...newAgents], activeAgents: c.active_agents },
    spend: { llmMicros: Number(c.llm), totalMicros: Number(c.total) },
    activity: [...activity],
  };
}

/**
 * Weeks with any recorded activity, newest first. The current week is always
 * included so the page has somewhere to start.
 */
export async function listBulletinWeeks(
  db: DbOrTx,
  input: { universityId: string; now?: Date; limit?: number },
): Promise<WeekKey[]> {
  const u = input.universityId;
  const rows = await db.execute<{ week: string }>(sql`
    select distinct to_char(date_trunc('week', at at time zone 'UTC'), 'YYYY-MM-DD') as week from (
      select created_at as at from research_events where university_id = ${u}
      union all select created_at from education_events where university_id = ${u}
      union all select started_at from verification_runs where university_id = ${u}
    ) a
    order by week desc
    limit ${input.limit ?? 104}`);
  const keys = rows.map((r) => isoWeekKey(new Date(`${r.week}T12:00:00Z`)));
  const current = isoWeekKey(input.now ?? new Date());
  return [...new Set([current, ...keys])].sort().reverse();
}
