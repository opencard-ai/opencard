import test from 'node:test';
import assert from 'node:assert/strict';
import { auditArgs, auditDate, stringArg, parseAuditAmount, UsageError, writeJson } from '../scripts/audit/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('audit arguments support help, both value syntaxes and boolean flags', () => {
  const args = auditArgs(['--out=report.json', '--official-only'], ['out'], ['official-only']);
  assert.equal(args.out, 'report.json');
  assert.equal(args['official-only'], true);
  assert.equal(auditArgs(['-h']).help, true);
  assert.equal(auditArgs(['--help']).help, true);
  assert.equal(auditArgs(['--out', 'report.json'], ['out']).out, 'report.json');
});

test('invalid flags, missing/blank values and positionals fail without echoing input', () => {
  for (const args of [['--unknown=private-value'], ['--out'], ['--out', '--help'], ['unexpected']]) {
    assert.throws(() => auditArgs(args, ['out']), error => error instanceof UsageError && !error.message.includes('private-value'));
  }
  for (const value of ['', ' ', '--help', true]) assert.throws(() => stringArg(value, '--out'), UsageError);
  assert.equal(stringArg(undefined, '--out'), undefined);
});

test('audit dates use Pacific calendar day across UTC midnight, DST and year boundaries', () => {
  for (const [instant, expected] of [
    ['2027-01-01T07:59:59Z', '2026-12-31'], ['2027-01-01T08:00:00Z', '2027-01-01'],
    ['2026-03-08T09:59:59Z', '2026-03-08'], ['2026-03-08T10:00:00Z', '2026-03-08'],
    ['2026-11-01T08:59:59Z', '2026-11-01'], ['2026-11-01T09:00:00Z', '2026-11-01'],
  ]) assert.equal(auditDate(undefined, new Date(instant)), expected);
  assert.equal(auditDate('2028-02-29'), '2028-02-29');
  for (const date of ['', '2026-02-29', '2026-04-31', '2026-1-01', 'private-value']) assert.throws(() => auditDate(date), UsageError);
});

test('amount parsing handles thousands suffix without NaN or false mismatches', () => {
  for (const [input, expected] of [['50k', 50000], ['50K', 50000], ['50,000', 50000], ['0', 0]] as const) assert.equal(parseAuditAmount(input), expected);
});

test('JSON reports retain two-space formatting and trailing newline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-json-test-'));
  try {
    const file = path.join(dir, 'nested', 'report.json');
    writeJson(file, { count: 0 });
    assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "count": 0\n}\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
