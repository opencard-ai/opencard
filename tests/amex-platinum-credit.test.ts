import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-platinum.json';
import { computePeriodKey } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('Platinum digital credit preserves tracked usage and resets monthly', () => {
  const credit = card.recurring_credits.find(c => c.credit_key === 'digital-entertainment-credit')!;
  assert.equal(credit.amount, 25);
  assert.equal(credit.frequency, 'monthly');
  const uses = new Map([['instance:digital-entertainment-credit:2026-12', { used_amount: 20 }]]);
  const balance = (date: string) => creditBalance('instance', [credit], uses, f => computePeriodKey(f, new Date(date)));
  assert.equal(balance('2026-12-31T12:00:00Z').remainingCents, 500);
  assert.equal(balance('2027-01-01T00:00:00Z').remainingCents, 2500);
});
