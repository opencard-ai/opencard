import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveCandidateSource } from './candidate-source';
const dir = mkdtempSync(join(tmpdir(), 'adaptor-baseline-'));
try {
  const cardPath = join(dir, 'card.json');
  writeFileSync(cardPath, JSON.stringify({ recurring_credits: [{ amount: 300 }] }));
  const config = { cardPath, candidate: { annual_fee: 42 }, candidate_from_card: ['recurring_credits'] };
  assert.deepEqual(resolveCandidateSource(config).candidate, { annual_fee: 42, recurring_credits: [{ amount: 300 }] });
  writeFileSync(cardPath, JSON.stringify({ recurring_credits: [{ amount: 400 }] }));
  assert.equal((resolveCandidateSource(config).candidate.recurring_credits as Array<{amount: number}>)[0].amount, 400);
  assert.throws(() => resolveCandidateSource({ ...config, candidate_from_card: ['annual_fee'] }));
} finally { rmSync(dir, { recursive: true, force: true }); }
