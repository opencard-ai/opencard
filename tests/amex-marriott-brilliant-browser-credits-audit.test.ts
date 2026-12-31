import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-marriott-brilliant.json';
import { computePeriodKey, isCreditActive, isCheckoffable } from '../lib/credit-periods';

test('browser-verified credit terms and existing tracking identities', () => {
  const existing = [["dining-credit", "monthly"], ["free-night-award-marriott-85k", "annual"], ["global-entry-tsa-precheck", "every_4_years"]];
  const expected = [{"credit_key": "free-night-award-marriott-85k", "name": "Free Night Award (Marriott 85k)", "amount": 0, "frequency": "annual", "category": "hotel", "description": "One Free Night Award each year after card renewal, redeemable for one night at Marriott Bonvoy properties up to 85,000 points. Add up to 25,000 points for a higher-value redemption. Award expires one year after issuance.", "reset_type": "cardmember_year", "is_free_night": true, "source": "https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/marriott-bonvoy-brilliant-card/25330-10-0#offer-terms", "last_verified": "2026-12-31"}];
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
