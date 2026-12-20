/**
 * The weekly bulletin: ISO-8601 weeks (Monday to Monday, UTC) and the shape
 * of a bulletin. Every figure in a bulletin is counted from recorded rows for
 * that week; a week with no recorded activity says so instead of filling in.
 */

/** "2026-W51" */
export type WeekKey = string;

const WEEK_RE = /^(\d{4})-W(\d{2})$/;

/** Monday 00:00 UTC of the ISO week containing `d`. */
export function isoWeekStart(d: Date): Date {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
}

/** ISO week key ("2026-W51") of the week containing `d` (UTC). */
export function isoWeekKey(d: Date): WeekKey {
  const monday = isoWeekStart(d);
  // The ISO year is the year of that week's Thursday.
  const thursday = new Date(monday.getTime() + 3 * 86_400_000);
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1 = isoWeekStart(jan4);
  const week = Math.round((monday.getTime() - week1.getTime()) / (7 * 86_400_000)) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** The [start, end) UTC range of an ISO week key, or null if the key is not a real week. */
export function weekRange(key: string): { start: Date; end: Date } | null {
  const m = WEEK_RE.exec(key);
  if (!m) return null;
  const year = Number(m[1]);
  const week = Number(m[2]);
  if (week < 1 || week > 53) return null;
  const week1 = isoWeekStart(new Date(Date.UTC(year, 0, 4)));
  const start = new Date(week1.getTime() + (week - 1) * 7 * 86_400_000);
  if (isoWeekKey(start) !== key) return null; // e.g. W53 in a 52-week year
  return { start, end: new Date(start.getTime() + 7 * 86_400_000) };
}

/** The week before / after `key`. */
export function shiftWeek(key: WeekKey, by: number): WeekKey | null {
  const r = weekRange(key);
  return r ? isoWeekKey(new Date(r.start.getTime() + by * 7 * 86_400_000)) : null;
}

export type WeeklyBulletin = {
  week: WeekKey;
  start: string;
  end: string;
  /** True while the week has not ended: figures may still grow. */
  inProgress: boolean;
  research: {
    proposed: { id: string; title: string; area: string; state: string }[];
    published: {
      slug: string;
      title: string;
      abstract: string;
      epistemicStatus: string;
      novelty: string;
      publishedAt: string;
    }[];
    rejected: { id: string; title: string; reason: string }[];
    transitions: number;
    peerReviews: number;
  };
  verification: {
    runs: number;
    passed: number;
    failed: number;
    byTool: { tool: string; runs: number; passed: number }[];
  };
  education: {
    events: number;
    byKind: { kind: string; count: number }[];
    highlights: { at: string; kind: string; summary: string }[];
  };
  people: {
    newAgents: { id: string; name: string; rank: string }[];
    activeAgents: number;
  };
  spend: {
    /** Paid model calls charged to the grant ledger this week. */
    llmMicros: number;
    totalMicros: number;
  };
  activity: { kind: string; count: number }[];
};

/** True when nothing at all was recorded in the week. */
export function isQuietWeek(b: WeeklyBulletin): boolean {
  return (
    b.research.proposed.length === 0 &&
    b.research.published.length === 0 &&
    b.research.rejected.length === 0 &&
    b.research.transitions === 0 &&
    b.research.peerReviews === 0 &&
    b.verification.runs === 0 &&
    b.education.events === 0 &&
    b.people.newAgents.length === 0 &&
    b.activity.length === 0
  );
}

/**
 * Plain-language headline lines, built only from the bulletin's counts. No
 * line is produced for a figure that is zero.
 */
export function bulletinHeadlines(b: WeeklyBulletin): string[] {
  const out: string[] = [];
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (b.research.published.length) out.push(`${n(b.research.published.length, "result", "results")} published in the journal.`);
  if (b.verification.runs)
    out.push(
      `${n(b.verification.runs, "verification run", "verification runs")}: ${b.verification.passed} passed, ${b.verification.failed} did not.`,
    );
  if (b.research.proposed.length) out.push(`${n(b.research.proposed.length, "new research question", "new research questions")} proposed.`);
  if (b.research.rejected.length) out.push(`${n(b.research.rejected.length, "project", "projects")} rejected or refuted.`);
  if (b.research.peerReviews) out.push(`${n(b.research.peerReviews, "peer review", "peer reviews")} written.`);
  if (b.education.events) out.push(`${n(b.education.events, "teaching event", "teaching events")} recorded.`);
  if (b.people.newAgents.length) out.push(`${n(b.people.newAgents.length, "academic agent", "academic agents")} joined.`);
  return out;
}
