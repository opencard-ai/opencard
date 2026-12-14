import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import os from 'node:os';
import { incoming } from './ops-state/core.mjs';
import ts from 'typescript';
import { loadGscAuth } from './gsc-auth';
import * as cohorts from './gsc-cohorts';
import { gscWindows } from './gsc-windows';

test('analytics windows follow the supplied UTC anchor across month and year boundaries', () => {
  const windows = gscWindows(new Date('2026-01-02T00:00:00Z'));
  assert.deepEqual(Object.values(windows).map(date => date.toISOString().slice(0, 10)),
    ['2025-12-25', '2025-12-31', '2025-12-18', '2025-12-24']);
});

interface InspectionRequest { inspectionUrl: string; siteUrl: string }
interface AnalyticsRequest { dimensions?: string[]; startRow: number; startDate: string; endDate: string; rowLimit: number }

for (const cloud of [false, true]) for (const alert of [false, true]) for (const weekly of [false, true]) for (const variant of ['normal', 'sparse', 'capped']) test(`daily entry point builds cohorts, sitemap metrics and report without live credentials (cloud=${cloud}, alert=${alert}, weekly=${weekly}, variant=${variant})`, async t => {
  const retained = 'https://opencardai.com/en/cards/chase-sapphire-reserve';
  const excluded = 'https://opencardai.com/es/cards/amex-blue-cash-everyday';
  const cards = [retained, excluded, 'https://opencardai.com/zh/cards/card-three', 'https://opencardai.com/zh-cn/cards/card-four'];
  if (variant === 'sparse') cards.splice(1);
  const inspections: InspectionRequest[] = [];
  const analytics: AnalyticsRequest[] = [];
  const files = new Map<string, string>();
  if (cloud) {
    files.set('/state/history.json', JSON.stringify(Array.from({ length: 30 }, () => ({ date: 'synthetic' }))));
    files.set('/state/cohort-baseline.json', JSON.stringify({ capturedAt: '2026-11-01T00:00:00Z', indexableUrls: [retained] }));
  }
  const output: string[] = [];
  const errors: string[] = [];
  const override = cloud && weekly && variant === 'sparse' ? '2026-11-22' : undefined;
  const fakeProcess = { cwd: () => '/fixture', env: cloud ? { GSC_STATE_DIR: '/state', GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_id: 'synthetic', refresh_token: 'synthetic', site_url: 'https://example.test' }) } : {}, argv: ['node', 'script', '--out-dir', '/out', ...(weekly ? ['--weekly'] : []), ...(override ? ['--date', override] : [])], exitCode: 0 };
  const row = (keys: string[]) => ({ keys, clicks: 0, impressions: 100, ctr: 0, position: 8 });
  const modules: Record<string, unknown> = {
    googleapis: { google: {
      auth: { OAuth2: class { setCredentials() {} } },
      searchconsole: () => ({
        urlInspection: { index: { inspect: async ({ requestBody }: { requestBody: InspectionRequest }) => {
          inspections.push(requestBody);
          if (alert && requestBody.inspectionUrl.endsWith('/zh')) throw new Error('PRIVATE PROVIDER BODY');
          return { data: { inspectionResult: { indexStatusResult: requestBody.inspectionUrl.endsWith('/es') ? {} : {
            verdict: 'PASS', coverageState: 'Submitted and indexed', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-11-20T12:00:00Z',
          } } } };
        } } },
        searchanalytics: { query: async ({ siteUrl, requestBody }: { siteUrl: string; requestBody: AnalyticsRequest }) => {
          assert.equal(siteUrl, cloud ? 'https://example.test' : 'https://opencardai.com');
          analytics.push(requestBody);
          let rows;
          if (requestBody.dimensions?.[0] === 'page' && requestBody.dimensions.length === 2) {
            rows = requestBody.startRow === 0 || variant === 'capped'
              ? Array.from({ length: 25000 }, (_, i) => row([retained, `query ${i}`]))
              : [row([retained, 'last query'])];
          } else if (requestBody.dimensions?.length === 2) rows = [row(['retained query', retained]), row(['excluded query', excluded])];
          else if (requestBody.dimensions) rows = [...cards.map((url, i) => ({ ...row([url]), impressions: 100 - i })).reverse(), row(['https://other.test/en/cards/foreign']), ...(variant === 'sparse' ? [] : [row([retained])])];
          else rows = [alert && requestBody.startDate === (override ? '2026-11-07' : '2026-11-08') ? { ...row([]), clicks: 100, impressions: 1000 } : row([])];
          return { data: { rows } };
        } },
        sitemaps: { list: async () => ({ data: { sitemap: [{
          contents: [{ type: 'web', submitted: 14, indexed: 10 }],
          errors: 0, warnings: alert ? 1 : 0,
        }] } }) },
      }),
    } },
    fs: {
      mkdirSync: () => {},
      readFileSync: (name: string) => name.endsWith('.gsc-token.json') ? '{}' : files.get(name),
      existsSync: (name: string) => files.has(name),
      writeFileSync: (name: string, value: string) => files.set(name, value),
    },
    path,
    '../app/sitemap': () => [{ url: retained }],
    '../lib/cards': { getAllCards: () => [
      { card_id: 'chase-sapphire-reserve' }, { card_id: 'amex-blue-cash-everyday' },
    ] },
    '../lib/guides': { GUIDES: [] },
    './gsc-cohorts': cohorts,
    './gsc-windows': { gscWindows },
    './gsc-auth': { loadGscAuth: (google: unknown) => cloud ? loadGscAuth(google, fakeProcess.env as NodeJS.ProcessEnv) : { auth: {}, siteUrl: 'https://opencardai.com' } },
  };
  const source = fs.readFileSync(path.join(process.cwd(), 'scripts/gsc-daily.ts'), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  await vm.runInNewContext(compiled, {
    exports: {}, process: fakeProcess, URL,
    Date: class extends Date { constructor(value?: string | number) { super(value ?? '2026-11-23T02:00:00Z'); } },
    require: (name: string) => {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
    console: { log: (line: string) => output.push(line), error: (...args: unknown[]) => errors.push(args.join(' ')) },
  });
  assert.deepEqual(errors, []);
  assert.equal(fakeProcess.exitCode, alert ? 1 : 0);
  const history = JSON.parse(files.get(cloud ? '/state/history.json' : '/fixture/.gsc-report-history.json')!);
  const report = history.at(-1);
  assert.equal(history.length, cloud ? 30 : 1);
  assert.equal(report.sitemap.submitted, 14);
  assert.equal(report.cohorts.retained.current.impressions, variant === 'sparse' ? 100 : 200);
  assert.equal(report.cohorts.excluded.current.impressions, variant === 'sparse' ? 0 : 99);
  assert.deepEqual(report.opportunities.map((item: { url: string }) => item.url), [retained]);
  assert.ok(files.has(cloud ? '/state/cohort-baseline.json' : '/fixture/.gsc-cohort-baseline.json'));
  assert.match(output.join(''), /GSC Daily Report/);
  assert.equal(report.date, '2026-11-22');
  assert.equal(report.period.startDate, override ? '2026-11-14' : '2026-11-15');
  assert.equal(report.period.endDate, override ? '2026-11-20' : '2026-11-21');
  assert.equal(report.previousPeriod.startDate, override ? '2026-11-07' : '2026-11-08');
  assert.equal(report.previousPeriod.endDate, override ? '2026-11-13' : '2026-11-14');
  assert.ok(analytics.every(request => request.startDate === report.period.startDate && request.endDate === report.period.endDate || request.startDate === report.previousPeriod.startDate && request.endDate === report.previousPeriod.endDate));
  assert.equal(inspections.length, variant === 'sparse' ? 7 : 10);
  assert.deepEqual(inspections.map(item => item.inspectionUrl), [
    ...['/en', '/zh', '/zh-cn', '/es', '/en/compare', '/en/developers'].map(p => `https://opencardai.com${p}`), ...cards,
  ]);
  assert.ok(inspections.every(item => item.siteUrl === (cloud ? 'https://example.test/' : 'https://opencardai.com/')));
  const saved = JSON.parse(files.get('/out/2026-11-22-inspections.json')!);
  assert.equal(saved.inspections[0].verdict, 'PASS');
  assert.equal(saved.inspections[0].coverageState, 'Submitted and indexed');
  assert.equal(saved.inspections[0].lastCrawlTime, '2026-11-20T12:00:00Z');
  assert.equal(saved.inspections[0].inspectedAt, '2026-11-23T02:00:00.000Z');
  assert.equal(saved.inspections[0].reportDate, report.date);
  assert.ok(!('lastCrawlTime' in saved.inspections[3]));
  if (alert) assert.equal(saved.inspections[1].error, 'inspect_failed');
  assert.doesNotMatch([...files.values(), ...output, ...errors].join(''), /PRIVATE PROVIDER BODY/);
  const pages = JSON.parse(files.get('/out/2026-11-22-pages.json')!);
  for (const [key, period] of [['current', report.period], ['previous', report.previousPeriod]] as const) {
    assert.equal(pages[key].period.startDate, period.startDate);
    assert.equal(pages[key].period.endDate, period.endDate);
    assert.equal(pages[key].rowCount, variant === 'sparse' ? 2 : 6);
    assert.equal(pages[key].truncated, false);
    assert.ok(pages[key].rows.some((item: { url: string }) => item.url === retained));
    assert.deepEqual(Object.keys(pages[key].rows[0]).sort(), ['clicks', 'ctr', 'impressions', 'position', 'url']);
  }
  assert.equal(files.has('/out/2026-11-22-page-query.json'), weekly);
  assert.equal(files.has('/out/2026-11-22-weekly.json'), weekly);
  if (weekly) {
    const data = JSON.parse(files.get('/out/2026-11-22-page-query.json')!);
    assert.equal(data.rowCount, variant === 'capped' ? 50000 : 25001);
    assert.equal(data.cap, 50000);
    assert.equal(data.truncated, variant === 'capped');
    assert.equal(data.rows.at(-1).query, variant === 'capped' ? 'query 24999' : 'last query');
    assert.deepEqual(analytics.filter(r => r.dimensions?.join() === 'page,query').map(r => r.startRow), [0, 25000]);
    assert.equal(files.get('/out/2026-11-22-page-query.json')!.trim().split('\n').length, 1);
  }
  const candidate = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-candidate-'));
  t.after(() => fs.rmSync(candidate, { recursive: true, force: true }));
  for (const [name, value] of files) {
    if (name.startsWith('/out/')) fs.writeFileSync(path.join(candidate, path.basename(name)), value);
  }
  for (const [name, local] of [['history.json', '.gsc-report-history.json'], ['cohort-baseline.json', '.gsc-cohort-baseline.json']]) {
    fs.writeFileSync(path.join(candidate, name), files.get(cloud ? `/state/${name}` : `/fixture/${local}`)!);
  }
  assert.equal(incoming(candidate, 'gsc', report.date).length, weekly ? 9 : 6);
  if (cloud && weekly) {
    assert.equal(files.get('/out/2026-11-22-daily.md'), output[0] + '\n');
    const daily = JSON.parse(files.get('/out/2026-11-22-daily.json')!);
    const weekly = JSON.parse(files.get('/out/2026-11-22-weekly.json')!);
    assert.deepEqual(weekly.period, daily.period);
    assert.deepEqual(weekly.previousPeriod, daily.previousPeriod);
    assert.equal(weekly.alerts.length, alert ? 3 : 0);
    assert.equal(report.cohortBaseline, '2026-11-01T00:00:00Z');
    assert.equal(JSON.parse(files.get('/state/cohort-baseline.json')!).capturedAt, '2026-11-01T00:00:00Z');
    assert.match(files.get('/out/2026-11-22-weekly.md')!, /GSC Weekly Summary/);
  }
});
