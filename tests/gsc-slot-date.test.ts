import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotDate, previousDate } from '../scripts/ops-state/slot-date.mjs';

test('scheduled slot dates handle delays, boundaries and DST', () => {
  for (const [created, expected] of [
    ['2026-12-11T08:37:00Z', '2026-12-10'], ['2026-12-12T08:54:00Z', '2026-12-11'],
    ['2026-12-10T07:03:00Z', '2026-12-09'], ['2026-12-10T17:30:00Z', '2026-12-10'],
    ['2026-12-11T17:29:59Z', '2026-12-10'], ['2027-03-14T17:30:00Z', '2027-03-14'],
    ['2027-03-14T09:00:00Z', '2027-03-13'], ['2026-11-01T17:30:00Z', '2026-11-01'],
    ['2026-11-01T09:00:00Z', '2026-10-31'],
  ]) assert.equal(slotDate(created), expected);
  for (const value of ['', '2026-02-30T17:30:00Z', 'bad', '2026-12-10']) assert.throws(() => slotDate(value));
  assert.equal(previousDate('2027-01-01'), '2026-12-31');
});
