import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCreditUses, creditToggleAction } from '../lib/credit-use-migration';
import { creditBalance } from '../lib/credit-balance';

const instances = [
  { instance_id: 'biz-copy', card_id: 'chase-sapphire-reserve-biz' },
  { instance_id: 'aa-copy', card_id: 'citi-aadvantage-executive' },
  { instance_id: 'reserve-copy', card_id: 'chase-sapphire-reserve' },
  { instance_id: 'jpm-copy', card_id: 'jpmorgan-reserve' },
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


test('Reserve instances are projected independently and late instances are included', () => {
  const two = [...instances, { instance_id: 'reserve-second', card_id: 'chase-sapphire-reserve' }];
  const raw = new Map([['reserve-copy:the-edit-hotel-credit:2026-H1', use(100)], ['reserve-second:the-edit-hotel-credit:2026-H2', use(250)]]);
  assert.equal(normalizeCreditUses(raw, []).has('reserve-copy:the-edit-hotel-credit:2026'), false);
  const projected = normalizeCreditUses(raw, two);
  assert.equal(projected.get('reserve-copy:the-edit-hotel-credit:2026')?.used_amount, 100);
  assert.equal(projected.get('reserve-second:the-edit-hotel-credit:2026')?.used_amount, 250);
  assert.deepEqual(normalizeCreditUses(projected, two), projected);
});

test('invalid legacy amounts cannot produce negative or NaN projected usage', () => {
  const raw = new Map([['reserve-copy:the-edit-hotel-credit:2026-H1', use(-250)], ['reserve-copy:the-edit-hotel-credit:2026-H2', use(Number.NaN)], ['reserve-copy:the-edit-hotel-credit:2027-H1', use('invalid' as unknown as number)]]);
  const output = normalizeCreditUses(raw, instances);
  assert.equal(output.get('reserve-copy:the-edit-hotel-credit:2026')?.used_amount, 0);
  assert.equal(output.get('reserve-copy:the-edit-hotel-credit:2027')?.used_amount, 0);
});

test('toggle actions use zero POST for migrated Edit undo and DELETE for other credits', () => {
  assert.deepEqual(creditToggleAction('chase-sapphire-reserve', 'the-edit-hotel-credit', true, 500), { method: 'POST', usedAmount: 0 });
  assert.deepEqual(creditToggleAction('chase-sapphire-reserve', 'the-edit-hotel-credit', false, 500), { method: 'POST', usedAmount: 500 });
  assert.deepEqual(creditToggleAction('jpmorgan-reserve', 'the-edit-hotel-credit', true, 500), { method: 'POST', usedAmount: 0 });
  assert.deepEqual(creditToggleAction('jpmorgan-reserve', 'other-credit', true, 500), { method: 'DELETE', usedAmount: 0 });
});


test('J.P. Morgan Reserve projects both legacy halves independently, preserving history and annual overrides', () => {
  const prefix = 'jpm-copy:the-edit-hotel-credit:';
  const raw = new Map([[prefix + '2026-H1', use(250, '')], [prefix + '2026-H2', use(100)], [prefix + '2025-H2', use(250)]]);
  const credit = [{ credit_key: 'the-edit-hotel-credit', amount: 500, frequency: 'annual' }];
  const balance = () => creditBalance('jpm-copy', credit, normalizeCreditUses(raw, instances), () => '2026').remainingCents;
  const projected = normalizeCreditUses(raw, instances);
  assert.equal(projected.get(prefix + '2026')?.used_amount, 350);
  assert.equal(projected.get(prefix + '2025')?.used_amount, 250);
  assert.equal(balance(), 15000);
  assert.deepEqual(normalizeCreditUses(projected, instances), projected);
  assert.equal(raw.size, 3);
  for (const [amount, remaining] of [[125, 37500], [0, 50000], [500, 0], [0, 50000]]) {
    raw.set(prefix + '2026', use(amount));
    assert.equal(balance(), remaining);
  }
  assert.equal(raw.get(prefix + '2026-H1')?.used_amount, 250);
  assert.equal(raw.get(prefix + '2026-H2')?.used_amount, 100);
});

test('J.P. Morgan Reserve legacy halves cap at the annual limit per instance', () => {
  const raw = new Map([['jpm-copy:the-edit-hotel-credit:2026-H1', use(300)], ['jpm-copy:the-edit-hotel-credit:2026-H2', use(300)], ['reserve-copy:the-edit-hotel-credit:2026-H1', use(100)]]);
  const result = normalizeCreditUses(raw, instances);
  assert.equal(result.get('jpm-copy:the-edit-hotel-credit:2026')?.used_amount, 500);
  assert.equal(result.get('reserve-copy:the-edit-hotel-credit:2026')?.used_amount, 100);
});
