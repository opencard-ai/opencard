import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/citi-aadvantage-executive.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('credit identities, terms and existing tracked usage remain stable', () => {
  assert.deepEqual(card.recurring_credits.filter(c => c.credit_key !== "inkind-dining-credit").map(c => c.credit_key), ["avis-budget-car-rental-credit", "global-entry-tsa-precheck-credit", "lyft-credit", "american-airlines-vacations-credit", "inflight-admirals-club-credit"]);
  const expected = [{"credit_key": "american-airlines-vacations-credit", "name": "American Airlines Vacations Credit", "amount": 250, "frequency": "semi_annual", "category": "travel", "description": "Up to $250 January–June and $250 July–December in statement credits on eligible American Airlines Vacations packages or experiences, up to $500 per calendar year.", "reset_type": "calendar_half", "source": "https://www.citi.com/credit-cards/citi-aadvantage-executive-world-elite-mastercard", "last_verified": "2026-12-31"}];
  for (const snapshot of expected) {
    const credit = card.recurring_credits.find(c => c.credit_key === snapshot.credit_key)!;
    assert.ok(credit);
    assert.deepEqual(credit, snapshot);
    const date = new Date('2026-12-31T12:00:00Z');
    const period = computePeriodKey(credit.frequency, date)!;
    assert.ok(period);
    const uses = new Map([[`instance:${credit.credit_key}:${period}`, { used_amount: credit.amount }]]);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, date), date).remainingCents, 0);
    assert.equal(isCreditActive({ expires_at: '2026-12-31' }, date), true);
    assert.equal(isCreditActive({ expires_at: '2026-12-31' }, new Date('2027-01-01T00:00:00Z')), false);
    const next = new Date('2027-01-01T00:00:00Z');
    assert.notEqual(computePeriodKey(credit.frequency, next), period);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, next), next).remainingCents, credit.amount * 100);
  }
});
