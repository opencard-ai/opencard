import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-gold.json';
import { computePeriodKey } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('Gold dining credit preserves tracked usage and resets monthly', () => {
  const key = 'dining-credit-grubhub-cheesecake-factory-goldbelly-wine-com-five-guys';
  const credit = card.recurring_credits.find(c => c.credit_key === key)!;
  assert.equal(credit.amount, 10);
  assert.equal(credit.frequency, 'monthly');
  const uses = new Map([[`instance:${key}:2026-12`, { used_amount: 10 }]]);
  const balance = (date: string) => creditBalance('instance', [credit], uses, f => computePeriodKey(f, new Date(date)));
  assert.equal(balance('2026-12-31T12:00:00Z').remainingCents, 0);
  assert.equal(balance('2027-01-01T00:00:00Z').remainingCents, 1000);
});
