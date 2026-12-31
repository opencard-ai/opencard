import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/chase-sapphire-preferred.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["chase-travel-hotel-credit", "annual"]];
  const expected = [{"credit_key": "global-entry-tsa-precheck-nexus", "name": "Global Entry / TSA PreCheck / NEXUS Credit", "amount": 120, "frequency": "every_4_years", "category": "travel", "description": "One statement credit up to $120 every four years for the first Global Entry, TSA PreCheck, or NEXUS application fee charged to the card by you or an authorized user.", "reset_type": "every_4_years", "source": "https://www.chase.com/SapphirePreferred", "last_verified": "2026-12-31"}];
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
