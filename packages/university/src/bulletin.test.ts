import test from "node:test";
import assert from "node:assert/strict";
import { isoWeekKey, isoWeekStart, shiftWeek, weekRange } from "./bulletin.js";

test("ISO week keys", () => {
  assert.equal(isoWeekKey(new Date("2026-12-20T15:00:00Z")), "2026-W51"); // Sunday
  assert.equal(isoWeekKey(new Date("2026-12-14T00:00:00Z")), "2026-W51"); // Monday
  assert.equal(isoWeekKey(new Date("2026-12-13T23:59:59Z")), "2026-W50");
  assert.equal(isoWeekKey(new Date("2027-01-01T12:00:00Z")), "2026-W53"); // 2026 has 53 weeks
  assert.equal(isoWeekKey(new Date("2025-12-29T00:00:00Z")), "2026-W01");
  assert.equal(isoWeekStart(new Date("2026-12-20T15:00:00Z")).toISOString(), "2026-12-14T00:00:00.000Z");
});

test("week ranges and shifting", () => {
  const r = weekRange("2026-W51")!;
  assert.equal(r.start.toISOString(), "2026-12-14T00:00:00.000Z");
  assert.equal(r.end.toISOString(), "2026-12-21T00:00:00.000Z");
  assert.equal(weekRange("2025-W53"), null); // 2025 has 52 weeks
  assert.equal(weekRange("2026-W00"), null);
  assert.equal(weekRange("nonsense"), null);
  assert.equal(shiftWeek("2026-W53", 1), "2027-W01");
  assert.equal(shiftWeek("2026-W51", -1), "2026-W50");
});
