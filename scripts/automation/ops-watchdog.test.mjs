import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluate, main } from './ops-watchdog.mjs';

const run = (id, created_at, event = 'schedule', extra = {}) => ({ id, created_at, event, head_branch: 'main', status: 'completed', conclusion: 'success', ...extra });
const runs = (...workflow_runs) => ({ workflow_runs });
const filesFor = (date, monday = false) => [`gsc/${date}-daily.json`, `gsc/${date}-daily.md`, `gsc/${date}-pages.json`, ...(monday ? [`gsc/${date}-weekly.json`, `gsc/${date}-weekly.md`, `audit/${date}-db-audit.json`, `audit/${date}-db-audit.md`, `audit/${date}-url-check.json`] : [])];
const offerFiles = ['offer-watch/ledger.json', 'offer-watch/history.jsonl', 'offer-watch/daily-state.json'];
const state = files => ({ truncated: false, tree: ['MANIFEST.json', ...files].map(path => ({ path, type: 'blob' })) });
const base = {
  now: '2026-12-29T15:23:00Z',
  gscRuns: runs(...['28', '27', '26'].map((d, i) => run(i + 1, `2026-12-${d}T17:30:00Z`))),
  offerRuns: runs(...['28', '27', '26'].map((d, i) => run(i + 11, `2026-12-${d}T19:39:00Z`))),
  auditRuns: runs(run(21, '2026-12-28T18:47:00Z'), run(22, '2026-12-21T18:47:00Z')),
  manifest: { runs: { offer: { last_run_id: '11', pt_date: '2026-12-28' } } },
  state: state([...offerFiles, ...filesFor('2026-12-28', true), ...filesFor('2026-12-27'), ...filesFor('2026-12-26'), ...filesFor('2026-12-21', true)]),
};

test('outputs determine slot status and missing outputs report attribution', () => {
  assert.equal(evaluate(base).text, 'NO_REPLY');
  assert.equal(evaluate({ ...base, gscRuns: runs(), offerRuns: runs(), auditRuns: runs() }).text, 'NO_REPLY');
  const empty = evaluate({ ...base, state: state([]), manifest: { runs: {} }, gscRuns: runs(), auditRuns: runs(), offerRuns: runs() });
  for (const key of ['gsc', 'audit', 'offer']) assert.equal(empty[key], 'missed');
  assert.equal((empty.text.match(/^- /gm) || []).length, 8);
  assert.match(empty.text, /no successful run found for slot/);
  assert.ok(empty.text.endsWith('No automatic catch-up was started. See the run link.\n'));
  const missing = evaluate({ ...base, state: state(base.state.tree.map(x => x.path).filter(p => p !== 'gsc/2026-12-28-pages.json')) });
  assert.equal(missing.text, '[MISSED] OpenCard ops watchdog 2026-12-29\n- gsc: slot 2026-12-28, deadline 2026-12-29T00:30:00.000Z; missing: gsc/2026-12-28-pages.json; a successful run exists but outputs are missing.\nNo automatic catch-up was started. See the run link.\n');
  assert.equal(missing.offer, 'ok'); assert.equal(missing.audit, 'ok');
  assert.equal(evaluate({ ...base, manifest: { runs: { ...base.manifest.runs, unrelated: 'odd' } } }).text, 'NO_REPLY');
});
test('deadline selects previous slot until the exact deadline', () => {
  const previous = { ...base, now: '2026-12-29T00:29:59Z' };
  assert.equal(evaluate(previous).slots.gsc[0].date, '2026-12-27');
  assert.equal(evaluate({ ...previous, now: '2026-12-29T00:30:00Z' }).slots.gsc[0].date, '2026-12-28');
  assert.equal(evaluate({ ...previous, now: '2026-12-29T01:46:59Z' }).slots.audit[0].date, '2026-12-21');
  assert.equal(evaluate({ ...previous, now: '2026-12-29T01:47:00Z' }).slots.audit[0].date, '2026-12-28');
  assert.equal(evaluate({ ...previous, now: '2026-12-29T02:38:59Z' }).slots.offer[0].date, '2026-12-27');
  assert.equal(evaluate({ ...previous, now: '2026-12-29T02:39:00Z' }).slots.offer[0].date, '2026-12-28');
});
test('Monday needs weekly files; other days do not', () => {
  const r = evaluate({ ...base, state: state([...offerFiles, ...filesFor('2026-12-28'), ...filesFor('2026-12-27'), ...filesFor('2026-12-26'), ...filesFor('2026-12-21', true)]) });
  assert.deepEqual(r.slots.gsc[0].missing, ['gsc/2026-12-28-weekly.json', 'gsc/2026-12-28-weekly.md']);
  assert.equal(r.audit, 'missed');
});
test('incident replay and overwritten dispatch record', () => {
  const withoutMondayGsc = base.state.tree.map(x => x.path).filter(p => !p.startsWith('gsc/2026-12-28-'));
  const incident = { ...base, state: state([...withoutMondayGsc, ...filesFor('2026-12-25'), ...filesFor('2026-12-14', true)]), gscRuns: runs(...base.gscRuns.workflow_runs.slice(1)) };
  const early = evaluate({ ...incident, now: '2026-12-29T00:13:42Z' });
  for (const job of ['gsc', 'offer', 'audit']) assert.ok(!early.slots[job].some(slot => slot.date === '2026-12-28'));
  assert.equal(early.text, 'NO_REPLY');
  const missed = evaluate({ ...incident, now: '2026-12-29T00:31:00Z' });
  assert.equal(missed.gsc, 'missed'); assert.match(missed.text, /gsc: slot 2026-12-28/);
  assert.doesNotMatch(missed.text, /- offer-watch:|- weekly-audit:/);
  const backfill = { ...base, now: '2026-12-30T15:23:00Z',
    state: state([...offerFiles, ...filesFor('2026-12-29'), ...filesFor('2026-12-28', true), ...filesFor('2026-12-27'), ...filesFor('2026-12-21', true)]),
    gscRuns: runs(run(40, '2026-12-30T10:00:00Z', 'workflow_dispatch'), run(41, '2026-12-29T17:30:00Z')),
    manifest: { runs: { offer: { last_run_id: '11', pt_date: '2026-12-29' }, gsc: { last_run_id: '41', pt_date: '2026-12-29' } } } };
  const result = evaluate(backfill);
  assert.equal(result.slots.gsc.find(s => s.date === '2026-12-28').success, false);
  assert.equal(result.text, 'NO_REPLY');
});
test('audit slots are Mondays and a missed Monday remains alerting on Wednesday', () => {
  const r = evaluate({ ...base, now: '2026-12-30T15:23:00Z', auditRuns: runs(base.auditRuns.workflow_runs[1]), state: state(base.state.tree.map(x => x.path).filter(p => !p.startsWith('audit/2026-12-28-'))) });
  assert.deepEqual(r.slots.audit.map(s => s.date), ['2026-12-28', '2026-12-21']);
  for (const slot of r.slots.audit) assert.equal(new Date(`${slot.date}T12:00:00Z`).getUTCDay(), 1);
  assert.match(r.text, /weekly-audit: slot 2026-12-28/);
});
test('audit requires a complete set on one execution date within the Monday week', () => {
  const prefix = base.state.tree.filter(item => !item.path.startsWith('audit/')).map(item => item.path).filter(p => p !== 'MANIFEST.json');
  const auditFiles = date => [`audit/${date}-db-audit.json`, `audit/${date}-db-audit.md`, `audit/${date}-url-check.json`];
  const check = files => evaluate({ ...base, state: state([...prefix, ...auditFiles('2026-12-21'), ...files]) }).slots.audit[0].missing;
  assert.deepEqual(check(auditFiles('2026-12-29')), []);
  assert.deepEqual(check(auditFiles('2027-01-03')), []);
  for (const date of ['2026-12-27', '2027-01-04']) assert.notEqual(check(auditFiles(date)).length, 0);
  assert.notEqual(check([auditFiles('2026-12-28')[0], ...auditFiles('2026-12-29').slice(1)]).length, 0);
  const dispatched = { ...base, auditRuns: runs(run(42, '2026-12-29T10:00:00Z', 'workflow_dispatch'), base.auditRuns.workflow_runs[1]), manifest: { runs: { ...base.manifest.runs, audit: { last_run_id: '42', pt_date: '2026-12-29' } } }, state: state([...prefix, ...auditFiles('2026-12-21'), ...auditFiles('2026-12-29')]) };
  assert.equal(evaluate(dispatched).audit, 'ok');
});
test('PT attribution across PST and PDT and nonqualifying runs', () => {
  for (const [created, now, date] of [['2026-12-29T02:00:00Z', '2026-12-29T15:23:00Z', '2026-12-28'], ['2027-03-14T07:30:00Z', '2027-03-14T15:23:00Z', '2027-03-13'], ['2027-03-15T06:30:00Z', '2027-03-15T15:23:00Z', '2027-03-14']]) {
    const r = evaluate({ ...base, now, gscRuns: runs(run(1, created)) });
    assert.equal(r.slots.gsc.find(s => s.date === date).success, true);
  }
  for (const [now, date] of [['2026-12-29T00:01:00Z', '2026-12-28'], ['2027-03-15T00:01:00Z', '2027-03-14']]) assert.equal(evaluate({ ...base, now }).pt_date, date);
  for (const extra of [{ conclusion: 'failure' }, { event: 'pull_request' }, { head_branch: 'topic' }, { status: 'in_progress', conclusion: null }]) assert.equal(evaluate({ ...base, gscRuns: runs(run(1, '2026-12-28T17:30:00Z', 'schedule', extra)) }).slots.gsc[0].success, false);
  assert.equal(evaluate({ ...base, gscRuns: runs(run(99, 'bad', 'pull_request'), ...base.gscRuns.workflow_runs) }).gsc, 'ok');
});
test('malformed inputs fail closed and CLI writes no summary on exit 2', t => {
  for (const gscRuns of [null, [], {}, { workflow_runs: {} }, runs(null), runs({}), runs(run(1, 'bad'))]) assert.throws(() => evaluate({ ...base, gscRuns }));
  assert.throws(() => evaluate({ ...base, now: 'bad' }));
  assert.throws(() => evaluate({ ...base, state: { truncated: true, tree: [] } }));
  assert.throws(() => evaluate({ ...base, manifest: {} }));
  for (const key of ['offer', 'gsc', 'audit']) assert.throws(() => evaluate({ ...base, manifest: { runs: { [key]: 'odd' } } }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const argv = [];
  for (const [flag, value] of [['gsc-runs', base.gscRuns], ['offer-runs', base.offerRuns], ['audit-runs', base.auditRuns], ['state-tree', base.state], ['manifest', base.manifest]]) { const file = path.join(dir, flag); fs.writeFileSync(file, JSON.stringify(value)); argv.push(`--${flag}`, file); }
  const out = path.join(dir, 'out'); argv.push('--now', base.now, '--out-dir', out);
  assert.equal(main(argv), 0); assert.equal(fs.readFileSync(path.join(out, 'watchdog.txt'), 'utf8'), 'NO_REPLY');
  fs.rmSync(out, { recursive: true });
  for (const malformed of ['{', JSON.stringify({ workflow_runs: {} }), JSON.stringify(runs(run(1, 'bad')))]) {
    fs.writeFileSync(path.join(dir, 'gsc-runs'), malformed); assert.equal(main(argv), 2); assert.equal(fs.existsSync(out), false);
  }
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('./ops-watchdog.mjs', import.meta.url)), ...argv], { encoding: 'utf8', cwd: dir });
  assert.ifError(child.error); assert.equal(child.status, 2); assert.equal(fs.existsSync(out), false);
});
test('workflow has UTC schedule, read permissions, pinned actions and guarded notify/secrets', () => {
  const wf = fs.readFileSync(new URL('../../.github/workflows/ops-watchdog.yml', import.meta.url), 'utf8');
  assert.match(wf, /cron: '23 15 \* \* \*'/); assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /git\/ref\/heads\/ops-state/); assert.match(wf, /git\/trees\/\$tree\?recursive=1/); assert.match(wf, /MANIFEST.json\?ref=\$sha/); assert.match(wf, /--state-tree/);
  assert.match(wf, /permissions:\n  contents: read/); assert.match(wf, /actions: read/);
  assert.doesNotMatch(wf, /\bwrite\b|gh workflow run|secrets: inherit/);
  assert.match(wf, /persist-credentials: false/);
  for (const pin of ['11d5960a326750d5838078e36cf38b85af677262', '49933ea5288caeca8642d1e84afbd3f7d6820020', 'ea165f8d65b6e75b540449e92b4886f43607fa02']) assert.ok(wf.includes(pin));
  const notify = wf.split('  notify:')[1];
  assert.match(notify, /if: \$\{\{ !startsWith\(github.event_name, 'pull_request'\) && github.ref == 'refs\/heads\/main' \}\}/);
  assert.match(notify, /send: \$\{\{ github.ref == 'refs\/heads\/main' && !startsWith\(github.event_name, 'pull_request'\) \}\}/);
  for (const name of ['AGENTMAIL_API_KEY', 'AGENTMAIL_FROM_INBOX', 'OWNER_EMAIL']) assert.ok(notify.includes(`${name}: \${{ !startsWith(github.event_name, 'pull_request') && secrets.${name} || '' }}`));
  assert.match(notify, /job: ops-watchdog/); assert.match(notify, /kind: missed/); assert.match(notify, /summary_file: watchdog.txt/);
  for (const [workflow, file] of [['offer-watch', 'offer'], ['weekly-audit', 'audit'], ['gsc', 'gsc']]) {
    assert.ok(wf.includes(`actions/workflows/${workflow}-cloud.yml/runs?branch=main&per_page=50`));
    assert.ok(wf.includes(`--${file}-runs "$RUNNER_TEMP/${file}.json"`));
  }
  const pr = wf.split('  pull_request:')[1].split('permissions:')[0];
  for (const file of ['.github/workflows/ops-watchdog.yml', 'scripts/automation/ops-watchdog.mjs', 'scripts/automation/ops-watchdog.test.mjs']) assert.ok(pr.includes(file));
  assert.match(wf, /run: node --test scripts\/automation\/ops-watchdog.test.mjs/);
});
