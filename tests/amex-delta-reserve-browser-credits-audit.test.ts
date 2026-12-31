import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-delta-reserve.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["resy-credit", "monthly"], ["rideshare-credit", "monthly"], ["delta-stays-credit", "annual"], ["global-entry-tsa-precheck", "every_4_years"]];
  const expected = [{"credit_key": "resy-credit", "name": "Resy Credit", "amount": 20, "frequency": "monthly", "category": "dining", "description": "Up to $20/month ($240 per calendar year) on eligible purchases at U.S. Resy restaurants, Resy Pay, and Tock. Enrollment required.", "reset_type": "monthly", "source": "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/delta-skymiles-reserve-american-express-card/25330-10-0#offer-terms", "last_verified": "2026-12-31"}, {"credit_key": "rideshare-credit", "name": "Rideshare Credit", "amount": 10, "frequency": "monthly", "category": "ride", "description": "Up to $10/month ($120/year) on U.S. rideshare with Uber, Lyft, Curb, and Alto. Enrollment required.", "reset_type": "monthly", "source": "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/delta-skymiles-reserve-american-express-card/25330-10-0#offer-terms", "last_verified": "2026-12-31"}, {"credit_key": "delta-stays-credit", "name": "Delta Stays Credit", "amount": 200, "frequency": "annual", "category": "hotel", "description": "Up to $200 per calendar year on a new Delta Stays prepaid hotel or vacation rental booking at delta.com/stays.", "reset_type": "calendar_year", "source": "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/delta-skymiles-reserve-american-express-card/25330-10-0#offer-terms", "last_verified": "2026-12-31"}];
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
