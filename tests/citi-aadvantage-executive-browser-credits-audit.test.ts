import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/citi-aadvantage-executive.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["avis-budget-car-rental-credit", "annual"], ["global-entry-tsa-precheck-credit", "every_4_years"], ["lyft-credit", "monthly"], ["american-airlines-vacations-credit", "semi_annual"], ["inflight-admirals-club-credit", "annual"]];
  const expected = [{"credit_key": "inkind-dining-credit", "name": "inKind Dining Credit", "amount": 100, "frequency": "semi_annual", "category": "dining", "description": "Up to $100 January–June and $100 July–December ($200 annually) at inKind network restaurants. Add the eligible card to the inKind app and pay through the app.", "reset_type": "calendar_half", "source": "https://www.citi.com/credit-cards/citi-aadvantage-executive-world-legend-mastercard", "last_verified": "2026-12-31"}];
  for (const [key, frequency] of existing) {
    const credit = card.recurring_credits.find(c => c.credit_key === key)!;
    assert.ok(credit, key);
    assert.equal(credit.frequency, frequency);
    for (const date of [new Date('2026-06-30T12:00:00Z'), new Date('2026-07-01T12:00:00Z'), new Date('2027-01-01T00:00:00Z')])
      assert.equal(computePeriodKey(credit.frequency, date), computePeriodKey(frequency, date));
  }
  assert.equal(card.recurring_credits.find(c => c.credit_key === 'american-airlines-vacations-credit')!.amount, 250);
  for (const snapshot of expected) assert.deepEqual(card.recurring_credits.find(c => c.credit_key === snapshot.credit_key), snapshot);
  for (const credit of expected.filter(c => c.frequency === 'per_stay')) {
    assert.equal(computePeriodKey(credit.frequency, new Date('2026-12-31T12:00:00Z')), null);
    assert.equal(isCheckoffable(credit.frequency), false);
  }
});
