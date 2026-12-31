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
  assert.deepEqual(preserveCreditMetadata(old, [{credit_key: 'x', amount: 20}]), [{credit_key: 'x', amount: 20}]);
});
