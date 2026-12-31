import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/capital-one-venture.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["global-entry-tsa-precheck-application-credit", "every_4_years"], ["capital-one-travel-hotel-experience-credit", "per_stay"]];
  const expected = [{"credit_key": "capital-one-travel-hotel-experience-credit", "name": "Capital One Travel Hotel Experience Credit", "amount": 50, "frequency": "per_stay", "category": "hotel", "description": "$50 experience credit per Lifestyle Collection stay booked through Capital One Travel, to use toward things like dining, spa treatments or other activities unique to each stay.", "reset_type": "anniversary", "source": "https://www.capitalone.com/credit-cards/venture/", "last_verified": "2026-12-31"}];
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
