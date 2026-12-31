import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/capital-one-venture-x-biz.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["annual-travel-credit", "annual"], ["global-entry-tsa-precheck", "every_4_years"]];
  const expected = [{"credit_key": "annual-travel-credit", "name": "Annual Travel Credit", "amount": 300, "frequency": "annual", "category": "travel", "description": "$300 per account anniversary year for bookings through Capital One Business Travel.", "reset_type": "anniversary", "source": "https://www.capitalone.com/small-business/credit-cards/venture-x-business/", "last_verified": "2026-12-31"}];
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
});
