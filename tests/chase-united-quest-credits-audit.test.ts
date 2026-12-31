import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/chase-united-quest.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('credit identities, terms and existing tracked usage remain stable', () => {
  assert.deepEqual(card.recurring_credits.map(c => c.credit_key), ["united-travelbank-cash", "renowned-hotels-resorts-credit", "avis-budget-travelbank-credit", "jsx-credit", "rideshare-credit", "instacart-credit", "doordash-non-restaurant-credit", "global-entry-tsa-precheck-nexus"]);
  const expected = [{"credit_key": "united-travelbank-cash", "name": "United TravelBank Cash", "amount": 200, "frequency": "annual", "category": "airline", "description": "One $200 United TravelBank cash credit is added automatically each account anniversary year. Chase says TravelBank cash must be used for a booking on a United- or United Express-operated flight or as otherwise permitted by United.", "reset_type": "anniversary", "source": "https://creditcards.chase.com/travel-credit-cards/united/united-quest", "last_verified": "2026-12-31"}, {"credit_key": "avis-budget-travelbank-credit", "name": "Avis/Budget TravelBank Credit", "amount": 80, "frequency": "annual", "category": "travel", "description": "Up to $80 in United TravelBank cash per account anniversary year: $40 on each of the first two eligible Avis or Budget rentals booked directly through MileagePlus Travel.", "reset_type": "cardmember_year", "source": "https://creditcards.chase.com/travel-credit-cards/united/united-quest", "last_verified": "2026-12-31"}, {"credit_key": "rideshare-credit", "name": "Rideshare Credit", "amount": 100, "frequency": "annual", "category": "ride", "description": "Up to $8 per month January–November and $12 in December in statement credits on rideshare purchases, up to $100 per calendar year. Enrollment required.", "reset_type": "calendar_year", "source": "https://creditcards.chase.com/travel-credit-cards/united/united-quest", "last_verified": "2026-12-31"}];
  for (const snapshot of expected) {
    const credit = card.recurring_credits.find(c => c.credit_key === snapshot.credit_key)!;
    assert.ok(credit);
    assert.deepEqual(credit, snapshot);
    const date = new Date('2026-12-31T12:00:00Z');
    const period = computePeriodKey(credit.frequency, date)!;
    assert.ok(period);
    const uses = new Map([[`instance:${credit.credit_key}:${period}`, { used_amount: credit.amount }]]);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, date), date).remainingCents, 0);
    assert.equal(isCreditActive({ expires_at: '2026-12-31' }, date), true);
    assert.equal(isCreditActive({ expires_at: '2026-12-31' }, new Date('2027-01-01T00:00:00Z')), false);
    const next = new Date('2027-01-01T00:00:00Z');
    assert.notEqual(computePeriodKey(credit.frequency, next), period);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, next), next).remainingCents, credit.amount * 100);
  }
});
