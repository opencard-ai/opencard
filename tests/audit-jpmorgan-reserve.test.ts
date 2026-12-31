import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/jpmorgan-reserve.json';
import { computePeriodKey } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';
import { bucketCredit } from '../lib/reminder-logic';

test('The Edit retains its key and uses a calendar-year balance and reminder cadence', () => {
  const credit = card.recurring_credits.find(c => c.credit_key === 'the-edit-hotel-credit')!;
  assert.ok(credit);
  assert.equal(credit.amount, 500);
  assert.equal(credit.frequency, 'annual');
  assert.equal(credit.reset_type, 'calendar_year');
  const now = new Date(2026, 11, 20, 12);
  const period = computePeriodKey(credit.frequency, now)!;
  assert.equal(period, '2026');
  const uses = new Map([[`instance:${credit.credit_key}:${period}`, { used_amount: 250 }]]);
  assert.equal(creditBalance('instance', [credit], uses, x => computePeriodKey(x, now), now).remainingCents, 25000);
  assert.equal(bucketCredit(credit, now), 'expiringSoon');
  assert.equal(bucketCredit(credit, new Date(2026, 5, 20, 12)), null);
  assert.equal(bucketCredit(credit, new Date(2027, 0, 1, 12)), 'thisMonth');
});
