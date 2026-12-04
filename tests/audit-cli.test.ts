import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireLock, main as weeklyMain } from '../scripts/audit/weekly';
import { main as dbMain } from '../scripts/audit/db-audit';
import { main as urlMain } from '../scripts/audit/url-check';
import { UsageError, cliError } from '../scripts/audit/shared';

test('all executable audit scripts support help without reading card data or network', async t => {
  const messages: string[] = [];
  t.mock.method(console, 'log', (message: string) => messages.push(message));
  assert.equal(weeklyMain(['--help']), 0);
  dbMain(['--help']);
  await urlMain(['--help']);
  assert.equal(messages.filter(message => message.startsWith('Usage:')).length, 3);
  assert.throws(() => weeklyMain(['--unknown']), UsageError);
  assert.throws(() => dbMain(['--unknown']), UsageError);
  await assert.rejects(urlMain(['--unknown']), UsageError);
});

test('weekly validates environment and CLI failures set nonzero exits without echoing input', t => {
  const oldDate = process.env.OPENCARD_AUDIT_TODAY;
  const oldDir = process.env.OPENCARD_AUDIT_DIR;
  const oldExit = process.exitCode;
  const errors: string[] = [];
  t.mock.method(console, 'error', (message: string) => errors.push(message));
  try {
    process.env.OPENCARD_AUDIT_DIR = '/';
    assert.throws(() => weeklyMain([]), UsageError);
    process.env.OPENCARD_AUDIT_DIR = 'artifacts/audit';
    process.env.OPENCARD_AUDIT_TODAY = 'private-value';
    assert.throws(() => weeklyMain([]), UsageError);
    cliError('test', new UsageError('invalid arguments'));
    assert.equal(process.exitCode, 2);
    cliError('test', new Error('private-value'));
    assert.equal(process.exitCode, 1);
    assert.ok(errors.every(message => !message.includes('private-value')));
  } finally {
    if (oldDate === undefined) delete process.env.OPENCARD_AUDIT_TODAY;
    else process.env.OPENCARD_AUDIT_TODAY = oldDate;
    if (oldDir === undefined) delete process.env.OPENCARD_AUDIT_DIR;
    else process.env.OPENCARD_AUDIT_DIR = oldDir;
    process.exitCode = oldExit;
  }
});

test('weekly never steals a live lock even after three hours, and fails on filesystem errors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-lock-test-'));
  try {
    const lock = path.join(dir, 'weekly.lock');
    assert.equal(acquireLock(lock), true);
    const old = new Date(Date.now() - 4 * 60 * 60 * 1000);
    fs.utimesSync(lock, old, old);
    assert.equal(acquireLock(lock), false);
    assert.match(fs.readFileSync(lock, 'utf8'), new RegExp(`^${process.pid} `));
    fs.writeFileSync(lock, '');
    assert.equal(acquireLock(lock), false, 'a fresh lock may still be writing its PID');
    fs.utimesSync(lock, old, old);
    assert.equal(acquireLock(lock), true);
    assert.throws(() => acquireLock(path.join(dir, 'missing', 'weekly.lock')), { code: 'ENOENT' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('local JSON audit works without DB env, respects blocked results and validates explicit inputs', t => {
  const oldCwd = process.cwd();
  const errors: string[] = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'table', () => {});
  t.mock.method(console, 'error', (message: string) => errors.push(message));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-db-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'data/cards'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data/cards/synthetic.json'), JSON.stringify({
      card_id: 'synthetic', name: 'Synthetic Visa', issuer: 'Synthetic', network: 'visa', annual_fee: 0,
      last_verified: '2026-12-04', sources: ['https://chase.com/synthetic'],
      welcome_offer: { bonus_points: 50000, spending_requirement: 0, description: 'Earn 50k points', point_program: 'synthetic' },
    }));
    const args = ['--today', '2026-12-04', '--out-dir', path.join(dir, 'reports')];
    process.chdir(dir);
    dbMain(args);
    assert.ok(errors.some(message => /URL reachability skipped/.test(message)));
    const reportFile = path.join(dir, 'reports/2026-12-04-db-audit.json');
    let report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    assert.equal(report.url_check, null);
    assert.ok(report.findings.some((f: { type: string }) => f.type === 'suspicious_value'));
    assert.ok(!report.findings.some((f: { field?: string }) => f.field === 'welcome_offer.time_period_months'), 'zero spend does not require a spending window');
    assert.ok(!report.findings.some((f: { type: string }) => f.type === 'description_mismatch'));
    const urls = path.join(dir, 'urls.json');
    fs.writeFileSync(urls, JSON.stringify({ results: [{ card_id: 'synthetic', url: 'https://chase.com/synthetic', status: 200, blocked: true, referer_only: true, same_page: false }] }));
    dbMain([...args, '--urls', urls]);
    report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    assert.ok(!report.findings.some((f: { type: string }) => f.type === 'source_redirects_elsewhere'));
    assert.throws(() => dbMain([...args, '--today', '2026-02-30']), UsageError);
    assert.throws(() => dbMain([...args, '--urls', path.join(dir, 'missing.json')]), /specified URL report does not exist/);
    fs.writeFileSync(urls, '{}');
    assert.throws(() => dbMain([...args, '--urls', urls]), /results array/);
    fs.writeFileSync(urls, '{broken JSON');
    assert.throws(() => dbMain([...args, '--urls', urls]), SyntaxError);
  } finally { process.chdir(oldCwd); fs.rmSync(dir, { recursive: true, force: true }); }
});
