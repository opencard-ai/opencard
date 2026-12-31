import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/chase-united-club-infinite.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["renowned-hotels-resorts-credit", "annual"], ["avis-budget-travelbank-credit", "annual"], ["rideshare-credit", "annual"], ["instacart-credit", "monthly"], ["doordash-non-restaurant-credit", "quarterly"], ["global-entry-tsa-precheck-credit", "every_4_years"]];
  const expected = [{"credit_key": "instacart-credit", "name": "Instacart Credit", "amount": 20, "frequency": "monthly", "category": "groceries", "description": "Two $10 Instacart credits monthly, up to $240 per calendar year. Activation and active Instacart+ membership required; no rollover and $10 minimum. Benefits end December 31, 2027.", "reset_type": "monthly", "source": "https://creditcards.chase.com/travel-credit-cards/united/club-infinite", "expires_at": "2027-12-31", "last_verified": "2026-12-31"}, {"credit_key": "jsx-credit", "name": "JSX Credit", "amount": 200, "frequency": "annual", "category": "airline", "description": "Up to $200 in automatic statement credits each anniversary year on flights purchased directly with JSX.", "reset_type": "anniversary", "source": "https://creditcards.chase.com/travel-credit-cards/united/club-infinite", "last_verified": "2026-12-31"}];
  for (const [key, frequency] of existing) {
    const credit = card.recurring_credits.find(c => c.credit_key === key)!;
    assert.ok(credit, key);
    assert.equal(credit.frequency, frequency);
    for (const date of [new Date('2026-06-30T12:00:00Z'), new Date('2026-07-01T12:00:00Z'), new Date('2027-01-01T00:00:00Z')])
      assert.equal(computePeriodKey(credit.frequency, date), computePeriodKey(frequency, date));
  }
  for (const snapshot of expected) assert.deepEqual(card.recurring_credits.find(c => c.credit_key === snapshot.credit_key), snapshot);
  for (const credit of expected.filter(c => c.frequency === 'per_stay')) {
    assert.equal(computePeriodKey(credit.frequency, new Date('2026-12-31T12:00:00Z')), null);
    assert.equal(isCheckoffable(credit.frequency), false);
  }
  const expiring = card.recurring_credits.find(c => c.credit_key === 'instacart-credit')!;
  assert.equal(isCreditActive(expiring, new Date('2027-12-31T23:59:59Z')), true);
  assert.equal(isCreditActive(expiring, new Date('2028-01-01T00:00:00Z')), false);
});
