import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCreditUses } from '../lib/credit-use-migration';
import { creditBalance } from '../lib/credit-balance';

const instances = [
  { instance_id: 'biz-copy', card_id: 'chase-sapphire-reserve-biz' },
  { instance_id: 'aa-copy', card_id: 'citi-aadvantage-executive' },
  { instance_id: 'reserve-copy', card_id: 'chase-sapphire-reserve' },
];
const use = (used_amount: number, used_at = '2026-12-01T00:00:00Z') => ({ used_amount, used_at });

test('annual totals with and without timestamps remain history, not guessed into shorter periods', () => {
  for (const timestamp of ['', '2026-12-01T00:00:00Z']) {
    const input = new Map([['biz-copy:lyft-credits:2026', use(120, timestamp)], ['aa-copy:american-airlines-vacations-credit:2026', use(500, timestamp)]]);
    const output = normalizeCreditUses(input, instances);
    assert.deepEqual(output, input);
    assert.equal(output.has('biz-copy:lyft-credits:2026-12'), false);
    assert.equal(output.has('aa-copy:american-airlines-vacations-credit:2026-H2'), false);
  }
});

test('Edit halves map by period even without timestamps, cap and normalize idempotently', () => {
  const input = new Map([['reserve-copy:the-edit-hotel-credit:2026-H1', use(300, '')], ['reserve-copy:the-edit-hotel-credit:2026-H2', use(300)]]);
  const output = normalizeCreditUses(input, instances);
  assert.equal(output.get('reserve-copy:the-edit-hotel-credit:2026')?.used_amount, 500);
  assert.deepEqual(normalizeCreditUses(output, instances), output);
  assert.equal(creditBalance('reserve-copy', [{ credit_key: 'the-edit-hotel-credit', amount: 500, frequency: 'annual' }], output, () => '2026').remainingCents, 0);
});

test('explicit annual partial use and zero undo override old halves; unrelated cards remain unchanged', () => {
  for (const amount of [125, 0, 800]) {
    const input = new Map([['reserve-copy:the-edit-hotel-credit:2026-H1', use(250)], ['reserve-copy:the-edit-hotel-credit:2026', use(amount)], ['other:the-edit-hotel-credit:2026-H1', use(99)]]);
    const output = normalizeCreditUses(input, instances);
    assert.deepEqual(output, input);
    assert.equal(creditBalance('reserve-copy', [{ credit_key: 'the-edit-hotel-credit', amount: 500, frequency: 'annual' }], output, () => '2026').remainingCents, Math.max(0, 500 - amount) * 100);
  }
});

test('Edit partial check-off can be undone, marked fully used, and undone again without reviving history', () => {
  const annual = 'reserve-copy:the-edit-hotel-credit:2026';
  const raw = new Map([['reserve-copy:the-edit-hotel-credit:2026-H1', use(250)]]);
  const balance = (entries: Map<string, ReturnType<typeof use>>) => creditBalance('reserve-copy', [{ credit_key: 'the-edit-hotel-credit', amount: 500, frequency: 'annual' }], normalizeCreditUses(entries, instances), () => '2026').remainingCents;
  assert.equal(balance(raw), 25000);
  raw.set(annual, use(0));
  assert.equal(balance(raw), 50000);
  raw.set(annual, use(500));
  assert.equal(balance(raw), 0);
  raw.set(annual, use(0));
  assert.equal(balance(raw), 50000);
  assert.equal(raw.get('reserve-copy:the-edit-hotel-credit:2026-H1')?.used_amount, 250);
});
