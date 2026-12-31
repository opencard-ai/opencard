import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-hilton-honors-aspire.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';

test('credit identities, terms and existing tracked usage remain stable', () => {
  assert.deepEqual(card.recurring_credits.map(c => c.credit_key), ["hilton-resort-credit", "flight-credit", "clear-plus-credit", "hilton-annual-free-night-reward"]);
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

test('removed Aspire usage stays hidden and does not affect balances or reminders', async () => {
  const { normalizeCreditUses } = await import('../lib/credit-use-migration');
  const { activeReminderCredits, bucketCredit } = await import('../lib/reminder-logic');
  const date = new Date('2026-12-31T12:00:00Z');
  const instance = 'aspire-instance';
  const staleKey = `${instance}:global-entry-tsa-precheck:CMY-2024`;
  const uses = normalizeCreditUses(new Map([[staleKey, { used_amount: 120, used_at: date.toISOString() }]]), [{ instance_id: instance, card_id: card.card_id }]);
  assert.ok(uses.has(staleKey));
  const credits = card.recurring_credits.map(c => ({ ...c, expires_at: undefined as string | undefined }));
  const visible = credits.filter(c => isCreditActive(c, date));
  assert.equal(visible.some(c => c.credit_key === 'global-entry-tsa-precheck'), false);
  const period = (frequency: string) => computePeriodKey(frequency, date);
  assert.deepEqual(creditBalance(instance, visible, uses, period, date), creditBalance(instance, visible, new Map(), period, date));
  const reminders = activeReminderCredits(credits, date).filter(c => bucketCredit({ frequency: c.frequency, reset_type: c.reset_type, cardOpenDate: '2024-01-01' }, date));
  assert.equal(reminders.some(c => c.credit_key === 'global-entry-tsa-precheck'), false);
});
