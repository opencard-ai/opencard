import { preserveCreditMetadata } from '../scripts/card-adaptor/credit-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditCredits, officialCreditSource, validHttpUrl } from '../scripts/audit/credit-audit';
import { isValidCreditExpiry } from '../lib/credit-periods';
import { applyPlanToCard } from '../scripts/offer-watch/apply-core';

test('credit date and source validation rejects malformed input', () => {
  for (const d of ['2026-02-29', '2026-13-01', '2026-1-01', '2026-01-01T00:00:00Z']) assert.equal(isValidCreditExpiry(d), false);
  assert.equal(isValidCreditExpiry('2024-02-29'), true);
  for (const u of ['ftp://chase.com', 'https://chase.com.evil.test', 'https://chase.com@evil.test', 'https://user@chase.com']) assert.equal(officialCreditSource(u), false);
  assert.equal(officialCreditSource('https://cards.chase.com/a'), true);
  assert.equal(validHttpUrl('https://example.com/a'), true);
});

test('credit audit uses thresholds, expiry, source and closed-card rules', () => {
  const credit = (last_verified: string, source: string, expires_at?: string) => ({ credit_key: last_verified, last_verified, source, expires_at });
  const result = auditCredits([
    { card_id: 'a', issuer: 'Chase', annual_fee: 95, recurring_credits: [credit('2026-10-02', 'https://chase.com', '2026-12-31'), credit('2026-10-01', 'https://evil.test', '2026-12-30'), {}] },
    { card_id: 'b', issuer: 'Other', annual_fee: 0, recurring_credits: [credit('2026-07-04', 'https://chase.com'), credit('2026-07-03', 'https://chase.com')] },
    { card_id: 'c', status: 'discontinued', recurring_credits: [{}] },
  ], '2026-12-31');
  assert.deepEqual(result.by_type, { expiry: 2, verification_stale: 2, source_unofficial: 1, verification_unknown: 1, source_missing: 1 });
  assert.deepEqual(result.by_severity, { high: 1, medium: 4, low: 2 });
  assert.equal(result.unique_credits, 4);
});

test('offer and fee updates preserve credit metadata and only date an updated offer', () => {
  const card = { card_id: 'x', annual_fee: 95, welcome_offer: { last_verified: '2026-01-01' }, recurring_credits: [{credit_key: 'stable', last_verified: '2025-01-01', source: 'https://chase.com', expires_at: '2027-01-01'}] };
  const plan = { card_id: 'x', kinds: [], changes: [{ field: 'annual_fee', old_value: 95, new_value: 100, fingerprint: 'x' }], sources: [], notes: [] };
  const fee = applyPlanToCard(card, plan, '2026-12-31');
  assert.equal(fee.welcome_offer.last_verified, '2026-01-01');
  assert.deepEqual(fee.recurring_credits, card.recurring_credits);
  const offer = applyPlanToCard(card, { ...plan, changes: [{field: 'welcome_offer.bonus_points', old_value: 0, new_value: 1000, fingerprint: 'x'}] }, '2026-12-31');
  assert.equal(offer.welcome_offer.last_verified, '2026-12-31');
  assert.deepEqual(offer.recurring_credits, card.recurring_credits);
});

test('adaptor retains metadata for unchanged keyed credits only', () => {
  const old = [{credit_key: 'x', amount: 10, source: 'https://chase.com', last_verified: '2026-01-01'}];
  assert.deepEqual(preserveCreditMetadata(old, [{credit_key: 'x', amount: 10}]), old);
  assert.deepEqual(preserveCreditMetadata(old, [{credit_key: 'x', amount: 20}]), [{credit_key: 'x', amount: 20, source: 'https://chase.com'}]);
});

import { PRIORITY_CARD_IDS, HELD_CARD_IDS } from '../scripts/audit/credit-audit';
import { validateSchema } from '../scripts/validate-all';
import { mergeCreditMetadata } from '../scripts/merge-recurring-credits-staging';
import { renderWeeklySummary } from '../scripts/audit/weekly-summary';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('validate-all checks optional credit fields and legacy exception', () => {
  const check = (id: string, credit: object) => validateSchema({card_id: id, recurring_credits: [credit]}, 'test.json').filter(i => i.field?.startsWith('recurring_credits[0].') && /last_verified|source/.test(i.field));
  assert.deepEqual(check('x', {}), []);
  assert.deepEqual(check('x', {last_verified: '2024-02-29', source: 'https://chase.com'}), []);
  assert.deepEqual(check('x', {last_verified: '2026-02-29', source: 'ftp://chase.com'}).map(i => i.severity), ['error', 'error']);
  assert.equal(check('amex-green', {source: 'Amex官网'})[0].severity, 'warning');
  assert.equal(check('other', {source: 'Amex官网'})[0].severity, 'error');
});

test('priority lists, issuer boundaries, future dates and inclusive 30-day expiry', () => {
  const cards = [
    ...['Amex', 'American Express', 'Chase', 'Capital One', 'Citi', 'Citibank, N.A.', 'Citizens'].map((issuer, i) => ({card_id: `issuer-${i}`, issuer, annual_fee: 95, recurring_credits: [{}]})),
    ...[PRIORITY_CARD_IDS[0], 'held-test'].map(card_id => ({card_id, recurring_credits: [{}]})),
    {card_id: 'expiry', recurring_credits: ['2026-12-30', '2026-12-31', '2027-01-30', '2027-01-31'].map(expires_at => ({last_verified: '2027-01-01', source: 'https://chase.com', expires_at}))},
  ];
  HELD_CARD_IDS.push('held-test');
  try {
    const result = auditCredits(cards, '2026-12-31');
    assert.deepEqual(result.findings.filter(f => f.type === 'verification_unknown').map(f => f.severity), ['medium','medium','medium','medium','medium','medium','low','medium','medium','low','low','low','low']);
    assert.deepEqual(result.findings.filter(f => f.type === 'expiry').map(f => f.severity), ['high','medium','medium']);
  } finally { HELD_CARD_IDS.pop(); }
});

test('staging overwrite keeps identity and metadata without carrying stale verification', () => {
  const old = [{name: 'Benefit', amount: 10, frequency: 'annual', credit_key: 'stable', expires_at: '2027-12-31', source: 'https://chase.com', last_verified: '2026-01-01'}];
  assert.deepEqual(mergeCreditMetadata(old, [{name: 'Benefit', amount: 10, frequency: 'annual'}]), old);
  assert.deepEqual(mergeCreditMetadata(old, [{name: 'Benefit', amount: 20, frequency: 'annual'}]), [{name: 'Benefit', amount: 20, frequency: 'annual', credit_key: 'stable', expires_at: '2027-12-31', source: 'https://chase.com'}]);
  assert.equal(mergeCreditMetadata(old, [{name: 'Benefit', amount: 20, frequency: 'annual', last_verified: '2026-12-01'}])[0].last_verified, '2026-12-01');
  assert.equal(mergeCreditMetadata([...old, old[0]], [{name: 'Benefit', amount: 10, frequency: 'annual'}])[0].credit_key, undefined);
});

test('official co-brand paths are narrow', () => {
  for (const url of ['https://citicards.com/a', 'https://www.jpmorgan.com/a', 'https://www.apple.com/apple-card/', 'https://www.costco.com/f/-/credit-card', 'https://www.expedia.com/one-key-cards']) assert.equal(officialCreditSource(url), true);
  for (const url of ['https://www.amazon.com/seller', 'https://www.apple.com/iphone/', 'https://www.costco.com/other', 'https://mycardgtb.com/']) assert.equal(officialCreditSource(url), false);
});

test('weekly markdown keeps all table rows together', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'credit-table-'));
  try {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/audit/db-audit.ts', '--today', '2026-12-31', '--out-dir', dir], {encoding: 'utf8'});
    assert.equal(run.status, 0, run.stderr);
    const md = fs.readFileSync(path.join(dir, '2026-12-31-db-audit.md'), 'utf8');
    const json = JSON.parse(fs.readFileSync(path.join(dir, '2026-12-31-db-audit.json'), 'utf8'));
    const lines = md.split('\n');
    const start = lines.indexOf('| Issue type | High | Medium | Low |');
    assert.equal(lines[start + 1], '|---|---|---|---|');
    const rows = lines.slice(start + 2, start + 2 + Object.keys(json.counts).length);
    assert.equal(rows.length, Object.keys(json.counts).length);
    assert.ok(rows.every(row => /^\| .+ \|$/.test(row)));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('credit counts appear only in existing weekly notifications', () => {
  const severity = {high: 1, medium: 2, low: 3};
  assert.equal(renderWeeklySummary([], [], '2026-12-31', '2026-12-24', 'audit', severity), 'NO_REPLY');
  const msg = renderWeeklySummary([], [{card_id: 'x', type: 'missing_sources', severity: 'medium', detail: 'missing'}], '2026-12-31', '2026-12-24', 'audit', severity);
  assert.match(msg, /高 1、中 2、低 3/);
});
