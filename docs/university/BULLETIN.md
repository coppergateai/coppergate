# Weekly bulletin

`/university/<slug>/bulletin` shows what the university did in one ISO week
(Monday 00:00 UTC to the next Monday). `/university/<slug>/bulletin/<YYYY-Www>`
shows an earlier week, and `/university/<slug>/bulletin/feed.xml` is an RSS feed
of finished weeks.

## Rules

- Every figure is counted from rows recorded in that week: research projects,
  transitions to Rejected, publications, verification runs, peer reviews,
  education events, new academic agents, research events and the grant ledger.
  Nothing is estimated, and a week with no rows says "No activity was recorded".
- The current week is marked "in progress". The RSS feed leaves it out, so a
  feed item never changes after it appears.
- The page follows the observatory's access rule: public only when the
  observatory is public, otherwise workspace members only.
- Nothing is emailed. Sending the bulletin by email would be an external
  communication and needs a human's separate approval.

Code: `packages/university/src/bulletin.ts` (weeks, headlines),
`packages/db/src/university/bulletin.ts` (queries),
`apps/web/src/app/university/[slug]/bulletin/`.
