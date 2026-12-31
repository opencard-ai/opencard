import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-hilton-honors-aspire.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('credit identities, terms and existing tracked usage remain stable', () => {
  assert.deepEqual(card.recurring_credits.map(c => c.credit_key), ["hilton-resort-credit", "flight-credit", "clear-plus-credit", "hilton-annual-free-night-reward", "global-entry-tsa-precheck"]);
  const expected = [{"credit_key": "clear-plus-credit", "name": "CLEAR Plus Credit", "amount": 219, "frequency": "annual", "category": "travel", "description": "Up to $219 in statement credits per calendar year for an auto-renewing CLEAR+ membership, excluding applicable taxes and fees.", "reset_type": "calendar_year", "source": "https://www.americanexpress.com/us/credit-cards/card/hilton-honors-aspire/"}];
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
