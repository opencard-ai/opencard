import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOpenDate, periodBoundaries } from "../lib/reminder-logic";

test("date-only opening dates retain their calendar day in the server timezone", () => {
  const date = parseOpenDate("2024-03-01");
  assert.ok(date);
  assert.equal(date.getMonth(), 2);
  assert.equal(date.getDate(), 1);
  assert.equal(parseOpenDate("2024-02-30"), undefined);
});

test("anniversary credits without an opening date do not fall back to calendar year", () => {
  const now = new Date(2026, 0, 1);
  assert.equal(periodBoundaries({ frequency: "annual", reset_type: "anniversary" }, now), null);
  assert.ok(periodBoundaries({ frequency: "annual" }, now));
  assert.equal(periodBoundaries({ frequency: "annual", reset_type: "anniversary", cardOpenDate: "2024-03-01" }, now)?.start.getMonth(), 2);
});

test("UTC-midnight opening dates from the reminders cron keep their calendar day", () => {
  for (const s of ["2024-03-15T00:00:00Z", "2024-03-15T00:00:00.000Z", "2024-03-15T00:00Z"]) {
    const date = parseOpenDate(s);
    assert.ok(date, s);
    assert.equal(date.getMonth(), 2, s);
    assert.equal(date.getDate(), 15, s);
    const p = periodBoundaries({ frequency: "cardmember_year", cardOpenDate: s }, new Date(2026, 2, 20));
    assert.equal(p?.start.getDate(), 15, s);
  }
  // Non-midnight timestamps keep instant semantics.
  const noon = parseOpenDate("2024-03-15T12:00:00Z");
  assert.ok(noon);
  assert.equal(noon.getTime(), Date.UTC(2024, 2, 15, 12));
});
