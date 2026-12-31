import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-biz-platinum.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

const fixtures = [{"key": "dell-credit-base", "frequency": "annual", "amount": 150, "expires": null}, {"key": "indeed-credit", "frequency": "quarterly", "amount": 90, "expires": null}, {"key": "chatgpt-business-credit", "frequency": "annual", "amount": 300, "expires": null}];
test('changed credits retain keys and stored usage across their existing reset periods', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  for (const f of fixtures) {
    const credit = card.recurring_credits.find(c => c.credit_key === f.key)!;
    assert.ok(credit, f.key);
    assert.equal(credit.frequency, f.frequency);
    assert.equal(credit.amount, f.amount);
    const period = computePeriodKey(credit.frequency, now)!;
    const uses = new Map([[`instance:${f.key}:${period}`, { used_amount: f.amount }]]);
    assert.equal(creditBalance('instance', [credit], uses, x => computePeriodKey(x, now), now).remainingCents, 0, f.key);
    const next = new Date('2027-01-01T00:00:00Z');
    if (computePeriodKey(credit.frequency, next) !== period) assert.equal(creditBalance('instance', [credit], uses, x => computePeriodKey(x, next), next).remainingCents, f.amount * 100, f.key);
    if (f.expires) {
      assert.equal((credit as { expires_at?: string }).expires_at, f.expires);
      assert.equal(isCreditActive(credit as { expires_at?: string }, new Date(`${f.expires}T23:59:59Z`)), true);
      const after = new Date(new Date(`${f.expires}T00:00:00Z`).getTime() + 86400000);
      assert.equal(isCreditActive(credit as { expires_at?: string }, after), false);
    }
  }
});

test('verified wording and quarterly reset are retained', () => {
  assert.match(card.recurring_credits.find(c => c.credit_key === 'chatgpt-business-credit')!.description, /single transaction on the Card/);
  assert.equal(card.recurring_credits.find(c => c.credit_key === 'indeed-credit')!.reset_type, 'calendar_quarter');
});
