import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/chase-united-club-biz.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('credit identities, terms and existing tracked usage remain stable', () => {
  assert.deepEqual(card.recurring_credits.map(c => c.credit_key), ["renowned-hotels-credit", "rideshare-credit", "avis-budget-car-rental-credit", "instacart-credit", "jsx-credit", "farelock-credit", "doordash-non-restaurant-credit"]);
  const expected = [{"credit_key": "rideshare-credit", "name": "Rideshare Credit", "amount": 150, "frequency": "annual", "category": "ride", "description": "Up to $12 per month January–November and $18 in December in statement credits on rideshare purchases, up to $150 per calendar year. Enrollment required.", "reset_type": "calendar_year", "source": "https://creditcards.chase.com/business-credit-cards/united/united-club-business", "last_verified": "2026-12-31"}, {"credit_key": "avis-budget-car-rental-credit", "name": "Avis/Budget Car Rental Credit", "amount": 100, "frequency": "annual", "category": "travel", "description": "Up to $100 in United TravelBank cash per account anniversary year: $50 on each of the first two eligible Avis or Budget rentals booked directly through MileagePlus Travel.", "reset_type": "anniversary", "source": "https://creditcards.chase.com/business-credit-cards/united/united-club-business", "last_verified": "2026-12-31"}];
  for (const snapshot of expected) {
    const credit = card.recurring_credits.find(c => c.credit_key === snapshot.credit_key)!;
    assert.ok(credit);
    assert.deepEqual(credit, snapshot);
    const date = new Date('2026-12-31T12:00:00Z');
    const period = computePeriodKey(credit.frequency, date)!;
    assert.ok(period);
    const uses = new Map([[`instance:${credit.credit_key}:${period}`, { used_amount: credit.amount }]]);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, date), date).remainingCents, 0);
    assert.equal('expires_at' in credit, false);
    assert.equal(isCreditActive(credit as { expires_at?: string }, date), true);
    const next = new Date('2027-01-01T00:00:00Z');
    assert.notEqual(computePeriodKey(credit.frequency, next), period);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, next), next).remainingCents, credit.amount * 100);
  }
});
