import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-biz-gold.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('credit identities, terms and existing tracked usage remain stable', () => {
  assert.deepEqual(card.recurring_credits.map(c => c.credit_key), ["flexible-business-credit-fedex-grubhub-office-supply", "walmart-credit", "squarespace-credit", "chatgpt-business-credit"]);
  const expected = [{"credit_key": "chatgpt-business-credit", "name": "ChatGPT Business Credit", "amount": 300, "frequency": "annual", "category": "digital", "description": "Up to $300 in statement credits per calendar year on U.S. purchases of two or more ChatGPT Business seats made in a single transaction on the Card. Enrollment required. Subject to auto-renewal.", "reset_type": "calendar_year", "source": "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/american-express-business-gold-card-amex/", "last_verified": "2026-12-31"}];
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
