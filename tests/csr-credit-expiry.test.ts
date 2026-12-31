import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/chase-sapphire-reserve.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { activeReminderCredits } from '../lib/reminder-logic';
import { creditBalance } from '../lib/credit-balance';

test('Reserve credits preserve keys, monthly tracking, and inclusive expiry', () => {
  for (const [key, expiry, amount] of [
    ['doordash-credit', '2029-12-31', 35],
    ['lyft-credit', '2027-09-30', 10],
    ['peloton-credit', '2027-12-31', 10],
  ] as const) {
    const credit = card.recurring_credits.find(c => c.credit_key === key)!;
    assert.equal(credit.expires_at, expiry);
    assert.equal(credit.amount, amount);
    assert.equal(credit.frequency, 'monthly');
    const on = new Date(`${expiry}T23:59:59Z`);
    const after = new Date(on.getTime() + 1000);
    assert.equal(isCreditActive(credit, on), true);
    assert.equal(isCreditActive(credit, after), false);
    const period = computePeriodKey('monthly', on)!;
    const uses = new Map([[`instance:${key}:${period}`, { used_amount: amount }]]);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, on), on).remainingCents, 0);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, after), after).totalCents, 0);
    const next = new Date('2027-02-01T00:00:00Z');
    const priorUses = new Map([[`instance:${key}:2027-01`, { used_amount: amount }]]);
    assert.equal(creditBalance('instance', [credit], priorUses, f => computePeriodKey(f, next), next).remainingCents, amount * 100);
  }
});


test('reminder filtering excludes expired credits after the inclusive UTC date', () => {
  const credit = card.recurring_credits.find(c => c.credit_key === 'lyft-credit')!;
  assert.equal(activeReminderCredits([credit], new Date('2027-09-30T23:59:59Z')).length, 1);
  assert.equal(activeReminderCredits([credit], new Date('2027-10-01T00:00:00Z')).length, 0);
});

test('validate rejects malformed expiry dates and accepts valid dates', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, resolve } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'credit-expiry-'));
  try {
    mkdirSync(join(dir, 'data/cards'), { recursive: true });
    const file = join(dir, 'data/cards/card.json');
    const run = (expiry: unknown) => {
      writeFileSync(file, JSON.stringify({ card_id: 'fixture', name: 'Fixture', recurring_credits: [{ name: 'Credit', expires_at: expiry }] }));
      return spawnSync(process.execPath, ['--import', resolve('node_modules/tsx/dist/loader.mjs'), resolve('scripts/validate-all.ts')], { cwd: dir, encoding: 'utf8' });
    };
    assert.equal(run('2028-02-29').status, 0);
    for (const expiry of ['2027-02-29', '2027-13-01', '2027-1-01', '', null, 123]) {
      const result = run(expiry);
      assert.equal(result.status, 1, String(expiry));
      assert.match(result.stdout, /expires_at must be a valid YYYY-MM-DD calendar date/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
