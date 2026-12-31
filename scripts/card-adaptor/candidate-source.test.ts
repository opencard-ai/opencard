import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveCandidateSource } from './candidate-source';
const dir = mkdtempSync(join(tmpdir(), 'adaptor-baseline-'));
try {
  const cardPath = join(dir, 'card.json');
  writeFileSync(cardPath, JSON.stringify({ recurring_credits: [{ amount: 300 }] }));
  const config = { cardPath, candidate: { annual_fee: 42 }, candidate_from_card: ['recurring_credits'] };
  assert.deepEqual(resolveCandidateSource(config).candidate, { annual_fee: 42, recurring_credits: [{ amount: 300 }] });
  writeFileSync(cardPath, JSON.stringify({ recurring_credits: [{ amount: 400 }], welcome_offer: { bonus_points: 50000, last_verified: 'old' } }));
  assert.equal((resolveCandidateSource(config).candidate.recurring_credits as Array<{amount: number}>)[0].amount, 400);
  const withOverride = resolveCandidateSource({ cardPath, candidate_from_card: ['welcome_offer'], candidate_card_overrides: { welcome_offer: { last_verified: 'AUTO_DATE' } } });
  assert.deepEqual((withOverride.candidate as Record<string, unknown>).welcome_offer, { bonus_points: 50000, last_verified: 'AUTO_DATE' });
  assert.throws(() => resolveCandidateSource({ ...config, candidate_from_card: ['annual_fee'] }));
} finally { rmSync(dir, { recursive: true, force: true }); }

for (const file of readdirSync('scripts/card-adaptor/cards').filter(f => f.endsWith('.json'))) {
  const config = JSON.parse(readFileSync(join('scripts/card-adaptor/cards', file), 'utf8'));
  assert.doesNotThrow(() => resolveCandidateSource(config), file);
}
