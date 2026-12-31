import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-hilton-honors-aspire.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["hilton-resort-credit", "semi_annual"], ["flight-credit", "quarterly"], ["clear-plus-credit", "annual"], ["hilton-annual-free-night-reward", "cardmember_year"]];
  const expected = [{"credit_key": "hilton-resort-credit", "name": "Hilton Resort Credit", "amount": 200, "frequency": "semi_annual", "category": "hotel", "description": "Up to $200 semi-annually (January–June and July–December), $400 annually, on eligible purchases (room + incidentals) directly with participating Hilton Resorts. Excludes SLH and advance-purchase/non-refundable rates.", "reset_type": "calendar_year", "source": "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/hilton-honors-aspire-credit-card/25330-10-0#offer-terms", "last_verified": "2026-12-31"}];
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
