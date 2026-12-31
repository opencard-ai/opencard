import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-morgan-stanley-platinum.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["uber-cash", "monthly"], ["uber-one-membership", "annual"], ["walmart-credit", "monthly"], ["clear-plus-credit", "annual"], ["airline-fee-credit", "annual"], ["equinox-credit", "annual"], ["digital-entertainment-credit", "monthly"], ["resy-dining-credit", "quarterly"], ["lululemon-credit", "quarterly"], ["oura-ring-credit", "annual"]];
  const expected = [{"credit_key": "oura-ring-credit", "name": "Oura Ring Credit", "amount": 200, "frequency": "annual", "category": "shopping", "description": "Up to $200 per calendar year on eligible Oura Ring purchases at ouraring.com. Enrollment required.", "reset_type": "calendar_year", "source": "https://www.americanexpress.com/us/credit-cards/card-application/apply/partner/print/personal-card/msb/morgan-stanley-platinum-card/ep-msb-mcs-58?print=false#benefit-terms", "last_verified": "2026-12-31"}, {"credit_key": "hotel-credit-fhr-hotel-collection", "name": "Hotel Credit (FHR + Hotel Collection)", "amount": 300, "frequency": "semi_annual", "category": "hotel", "description": "Up to $300 in statement credits semi-annually ($600 per calendar year) on prepaid Fine Hotels + Resorts or The Hotel Collection bookings through American Express Travel. The Hotel Collection requires a minimum two-night stay. Effective January 1, 2027, Fine Hotels + Resorts bookings also require a minimum two-night stay to be eligible.", "reset_type": "calendar_year", "source": "https://apply.americanexpress.com/amex-morgan-stanley-credit-cards/?page_url=38", "last_verified": "2026-12-31"}];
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
