import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/chase-sapphire-reserve-biz.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

const fixtures = [{"key": "the-edit-credit", "frequency": "annual", "amount": 500, "expires": null}, {"key": "lyft-credits", "frequency": "annual", "amount": 120, "expires": "2027-09-30"}, {"key": "google-workspace-credit", "frequency": "annual", "amount": 200, "expires": "2029-12-31"}, {"key": "doordash-promos", "frequency": "monthly", "amount": 25, "expires": "2027-12-31"}, {"key": "ziprecruiter-credit", "frequency": "semi_annual", "amount": 200, "expires": "2027-12-31"}, {"key": "gift-card-credit", "frequency": "semi_annual", "amount": 50, "expires": "2028-10-31"}];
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

test('reset metadata reflects the verified issuer terms without changing tracking frequency', () => {
  for (const [key, reset] of [["doordash-promos", "monthly"], ["lyft-credits", "monthly"], ["the-edit-credit", "calendar_year"], ["google-workspace-credit", "calendar_year"], ["ziprecruiter-credit", "calendar_half"], ["gift-card-credit", "calendar_half"]]) {
    const credit = card.recurring_credits.find(c => c.credit_key === key)!;
    assert.equal(credit.reset_type, reset);
  }
});

test('announced The Edit increase is described', () => {
  assert.match(card.recurring_credits.find(c => c.credit_key === 'the-edit-credit')!.description, /Starting January 1, 2027.*additional \$500/);
});
