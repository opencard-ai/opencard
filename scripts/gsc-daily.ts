/**
 * Google Search Console Daily Report
 *
 * Usage: npx tsx scripts/gsc-daily.ts
 * Runs via cron job.
 */

import { google, type searchconsole_v1 } from 'googleapis';
import { loadGscAuth } from './gsc-auth';
import fs from 'fs';
import path from 'path';
import generateSitemap from '../app/sitemap';
import { getAllCards } from '../lib/cards';
import { GUIDES } from '../lib/guides';
import { Baseline, COHORT_LABELS, Cohort, IndexPolicy, classifyPolicy, compareCohorts, normalizeUrl, cardIdsFromRecords } from './gsc-cohorts';
import { gscWindows } from './gsc-windows';

const STATE_DIR = process.env.GSC_STATE_DIR;
const REPORT_PATH = path.join(STATE_DIR || process.cwd(), STATE_DIR ? 'history.json' : '.gsc-report-history.json');
const BASELINE_PATH = path.join(STATE_DIR || process.cwd(), STATE_DIR ? 'cohort-baseline.json' : '.gsc-cohort-baseline.json');
const SITE_URL = 'https://opencardai.com';
export const INSPECTION_URLS = [
  '/en', '/zh', '/zh-cn', '/es', '/en/compare', '/en/developers',
].map(path => `${SITE_URL}${path}`);
export const ANALYTICS_ROW_LIMIT = 25000;
export const ANALYTICS_ROW_CAP = 50000;

interface Inspection {
  inspectionUrl: string;
  reportDate: string;
  inspectedAt: string;
  verdict?: string | null;
  coverageState?: string | null;
  indexingState?: string | null;
  lastCrawlTime?: string | null;
  googleCanonical?: string | null;
  userCanonical?: string | null;
  error?: 'inspect_failed';
}

interface SearchMetric {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

interface PageMetric extends SearchMetric {
  url: string;
  policy: IndexPolicy;
}

interface OpportunityMetric extends SearchMetric {
  query: string;
  url: string;
}

interface SitemapMetric {
  submitted: number;
  indexed: number;
  errors: number;
  warnings: number;
  lastDownloaded: string | null;
}

interface GSCReport extends SearchMetric {
  date: string;
  period: { startDate: string; endDate: string };
  previousPeriod: { startDate: string; endDate: string } & SearchMetric;
  sitemap: SitemapMetric;
  cohortBaseline: string;
  cohorts: ReturnType<typeof compareCohorts>;
  pageCoverage: { current: number; previous: number; rowLimit: number };
  topPages: PageMetric[];
  opportunities: OpportunityMetric[];
  inspections: Inspection[];
}

function dateString(date: Date): string {
  return date.toISOString().split('T')[0];
}

function percentageChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

function metricFromRow(row: searchconsole_v1.Schema$ApiDataRow | undefined): SearchMetric {
  return {
    clicks: Number(row?.clicks || 0),
    impressions: Number(row?.impressions || 0),
    ctr: Number(row?.ctr || 0) * 100,
    position: Number(row?.position || 0),
  };
}

async function fetchDailyReport(weekly: boolean, dateOverride?: string) {
  const { auth, siteUrl } = loadGscAuth(google);
  if (STATE_DIR) fs.mkdirSync(STATE_DIR, { recursive: true });
  const searchConsole = google.searchconsole({ version: 'v1', auth });

  // Search Console data is normally finalized with a two-day delay.
  const { currentStart, currentEnd, previousStart, previousEnd } = gscWindows(dateOverride ? new Date(`${dateOverride}T00:00:00Z`) : new Date());

  const queryAnalytics = async (
    startDate: Date,
    endDate: Date,
    dimensions?: string[],
    rowLimit = 1,
    startRow = 0,
  ) => {
    const requestBody: Record<string, unknown> = {
      startDate: dateString(startDate),
      endDate: dateString(endDate),
      rowLimit,
      startRow,
    };
    if (dimensions?.length) requestBody.dimensions = dimensions;

    const response = await searchConsole.searchanalytics.query({
      siteUrl,
      requestBody,
    });
    return response.data.rows || [];
  };

  // A full final page at the cap is conservatively marked truncated. GSC can
  // also omit rows internally, even when our pagination reaches a short page.
  const paginated = async (start: Date, end: Date, dimensions: string[]) => {
    const rows = [];
    while (rows.length < ANALYTICS_ROW_CAP) {
      const batch = await queryAnalytics(start, end, dimensions, ANALYTICS_ROW_LIMIT, rows.length);
      rows.push(...batch);
      if (batch.length < ANALYTICS_ROW_LIMIT) break;
    }
    return { rows, rowCount: rows.length, truncated: rows.length >= ANALYTICS_ROW_CAP, cap: ANALYTICS_ROW_CAP };
  };
  const [currentRows, previousRows, pages, previousPages, queryPageRows, sitemapResponse, pageQuery] = await Promise.all([
    queryAnalytics(currentStart, currentEnd),
    queryAnalytics(previousStart, previousEnd),
    paginated(currentStart, currentEnd, ['page']),
    paginated(previousStart, previousEnd, ['page']),
    queryAnalytics(currentStart, currentEnd, ['query', 'page'], 1000),
    searchConsole.sitemaps.list({ siteUrl }),
    weekly ? paginated(currentStart, currentEnd, ['page', 'query']) : undefined,
  ]);
  const pageRows = pages.rows;
  const previousPageRows = previousPages.rows;
  const reportDate = dateOverride || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const cardUrls = pageRows
    .filter(row => {
      try {
        const url = new URL(String(row.keys?.[0] || ''));
        return url.origin === SITE_URL && /^\/[a-z]{2}(?:-[a-z]{2})?\/cards\/[^/]+\/?$/.test(url.pathname);
      } catch { return false; }
    })
    .sort((a, b) => Number(b.impressions || 0) - Number(a.impressions || 0))
    .map(row => String(row.keys![0]));
  const inspectionUrls = [...new Set([...INSPECTION_URLS, ...cardUrls])].slice(0, 10);
  const inspections: Inspection[] = [];
  for (const inspectionUrl of inspectionUrls) {
    const entry: Inspection = { inspectionUrl, reportDate, inspectedAt: new Date().toISOString() };
    try {
      const response = await searchConsole.urlInspection.index.inspect({ requestBody: {
        inspectionUrl,
        // URL-prefix Inspection properties require their trailing slash. Keep
        // the analytics property string returned by the auth loader unchanged.
        siteUrl: siteUrl.startsWith('sc-domain:') ? siteUrl : `${siteUrl.replace(/\/+$/, '')}/`,
      } });
      const status = response.data.inspectionResult?.indexStatusResult;
      if (status) {
        for (const key of ['verdict', 'coverageState', 'indexingState', 'lastCrawlTime', 'googleCanonical', 'userCanonical'] as const) {
          if (status[key] != null) entry[key] = status[key];
        }
      }
    } catch {
      entry.error = 'inspect_failed';
    }
    inspections.push(entry);
  }

  const current = metricFromRow(currentRows[0]);
  const previous = metricFromRow(previousRows[0]);

  const context = {
    indexableUrls: new Set(generateSitemap().map(item => normalizeUrl(item.url))),
    cardIds: cardIdsFromRecords(getAllCards()),
    guideSlugs: new Set(GUIDES.map(guide => guide.slug)),
  };
  // Freeze membership once. Missing GSC impressions never means newly published.
  // This baseline starts today; it cannot reconstruct the August policy change.
  const baseline: Baseline = fs.existsSync(BASELINE_PATH)
    ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
    : { capturedAt: new Date().toISOString(), indexableUrls: [...context.indexableUrls].sort() };
  if (!baseline.capturedAt || !Array.isArray(baseline.indexableUrls) || !baseline.indexableUrls.every(url => typeof url === 'string')) {
    throw new Error('Invalid GSC cohort baseline; restore the original baseline before reporting');
  }
  if (!fs.existsSync(BASELINE_PATH)) fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2), { flag: 'wx' });
  const asPages = (rows: typeof pageRows) => rows.map(row => ({ url: String(row.keys?.[0] || ''), ...metricFromRow(row) }));
  const cohorts = compareCohorts(asPages(pageRows), asPages(previousPageRows), context, baseline);

  const topPages = pageRows
    .map((row): PageMetric => ({
      url: String(row.keys?.[0] || ''),
      policy: classifyPolicy(String(row.keys?.[0] || ''), context),
      ...metricFromRow(row),
    }))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 5);

  const opportunities = queryPageRows
    .map((row): OpportunityMetric => ({
      query: String(row.keys?.[0] || ''),
      url: String(row.keys?.[1] || ''),
      ...metricFromRow(row),
    }))
    .filter((row) => classifyPolicy(row.url, context) === 'indexable' && row.clicks === 0 && row.impressions >= 2 && row.position >= 4 && row.position <= 20)
    .sort((a, b) => b.impressions - a.impressions || a.position - b.position)
    .slice(0, 5);

  const sitemap = (sitemapResponse.data.sitemap || []).reduce<SitemapMetric>(
    (total, item) => {
      for (const content of item.contents || []) {
        if (content.type !== 'web') continue;
        total.submitted += Number(content.submitted || 0);
        total.indexed += Number(content.indexed || 0);
      }
      total.errors += Number(item.errors || 0);
      total.warnings += Number(item.warnings || 0);
      if (item.lastDownloaded && (!total.lastDownloaded || item.lastDownloaded > total.lastDownloaded)) {
        total.lastDownloaded = item.lastDownloaded;
      }
      return total;
    },
    { submitted: 0, indexed: 0, errors: 0, warnings: 0, lastDownloaded: null },
  );

  const report: GSCReport = {
    date: reportDate,
    period: { startDate: dateString(currentStart), endDate: dateString(currentEnd) },
    previousPeriod: {
      startDate: dateString(previousStart),
      endDate: dateString(previousEnd),
      ...previous,
    },
    ...current,
    sitemap,
    cohortBaseline: baseline.capturedAt,
    cohorts,
    pageCoverage: { current: pageRows.length, previous: previousPageRows.length, rowLimit: ANALYTICS_ROW_CAP },
    topPages,
    opportunities,
    inspections,
  };

  const alerts: string[] = [];
  const impressionsChange = percentageChange(current.impressions, previous.impressions);
  const clicksChange = percentageChange(current.clicks, previous.clicks);

  if (impressionsChange !== null && previous.impressions > 100 && impressionsChange <= -50) {
    alerts.push(`⚠️ Sitewide impressions dropped ${Math.abs(impressionsChange).toFixed(0)}% (${previous.impressions} → ${current.impressions}); assess policy cohorts before attributing this to SEO regression.`);
  }
  if (clicksChange !== null && previous.clicks > 10 && clicksChange <= -50) {
    alerts.push(`⚠️ Clicks dropped ${Math.abs(clicksChange).toFixed(0)}% (${previous.clicks} → ${current.clicks})`);
  }
  if (sitemap.errors > 0 || sitemap.warnings > 0) {
    alerts.push(`⚠️ Sitemap reports ${sitemap.errors} error(s) and ${sitemap.warnings} warning(s)`);
  }

  const history = fs.existsSync(REPORT_PATH) ? JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8')) : [];
  history.push(report);
  fs.writeFileSync(REPORT_PATH, JSON.stringify(history.slice(-30), null, 2));

  const snapshot = (result: typeof pages, start: Date, end: Date, withQuery = false) => ({
    period: { startDate: dateString(start), endDate: dateString(end) },
    dataState: 'final', rowCount: result.rowCount, truncated: result.truncated, cap: result.cap,
    rows: result.rows.map(row => ({
      url: String(row.keys?.[0] || ''),
      ...(withQuery ? { query: String(row.keys?.[1] || '') } : {}),
      ...metricFromRow(row),
    })),
  });
  return { report, alerts,
    pages: { date: report.date, ctrUnit: 'percent', current: snapshot(pages, currentStart, currentEnd), previous: snapshot(previousPages, previousStart, previousEnd) },
    pageQuery: pageQuery ? { date: report.date, ctrUnit: 'percent', ...snapshot(pageQuery, currentStart, currentEnd, true) } : undefined,
  };
}

function formatDelta(current: number, previous: number): string {
  const change = percentageChange(current, previous);
  if (change === null) return 'n/a';
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`;
}

function formatReport(report: GSCReport, alerts: string[]): string {
  let message = `📊 **GSC Daily Report** (${report.date})\n\n`;
  if (alerts.length) message += `${alerts.join('\n')}\n\n`;

  message += `📈 **Finalized 7 Days (${report.period.startDate} → ${report.period.endDate})**\n`;
  message += `• Clicks: ${report.clicks} (${formatDelta(report.clicks, report.previousPeriod.clicks)} vs prior 7d)\n`;
  message += `• Impressions: ${report.impressions} (${formatDelta(report.impressions, report.previousPeriod.impressions)} vs prior 7d)\n`;
  message += `• CTR: ${report.ctr.toFixed(2)}% (prior ${report.previousPeriod.ctr.toFixed(2)}%)\n`;
  message += `• Avg position: ${report.position.toFixed(1)} (prior ${report.previousPeriod.position.toFixed(1)})\n\n`;

  message += `🧩 **Policy cohorts — same membership in both periods**\n`;
  for (const key of Object.keys(COHORT_LABELS) as Cohort[]) {
    const { current, previous } = report.cohorts[key];
    const position = (metric: typeof current) => metric.impressions ? metric.position.toFixed(1) : 'n/a';
    message += `• ${COHORT_LABELS[key]}: ${previous.impressions} → ${current.impressions} imp (${formatDelta(current.impressions, previous.impressions)}); ${previous.clicks} → ${current.clicks} clicks; pos ${position(previous)} → ${position(current)}\n`;
  }
  message += `• Baseline captured ${report.cohortBaseline}. New = newly indexable since that snapshot, not newly published or first seen in GSC. No retrospective August attribution.\n`;
  message += `• Current policy intent, not Google's index status. Page rows: ${report.pageCoverage.current} / ${report.pageCoverage.previous} (current / prior; cap ${report.pageCoverage.rowLimit} each). GSC may omit rows; cohort sums need not equal site totals. Aggregate positions can shift with query mix.\n\n`;

  message += `🗺️ **Sitemap Status**\n`;
  message += `• Submitted URLs: ${report.sitemap.submitted}\n`;
  message += `• GSC-reported indexed URLs: ${report.sitemap.indexed}\n`;
  message += `• Errors / warnings: ${report.sitemap.errors} / ${report.sitemap.warnings}\n`;
  message += `• Last downloaded: ${report.sitemap.lastDownloaded || 'unknown'}\n`;
  message += `• Note: sitemap indexed counts may lag; URL Inspection remains authoritative for an individual URL.\n\n`;

  message += `🔎 **URL Inspections**\n`;
  for (const item of report.inspections) {
    message += `• ${item.inspectionUrl}: ${item.error || [item.verdict, item.coverageState].filter(Boolean).join(' / ') || 'unknown'}; last crawl ${item.lastCrawlTime || 'unknown'}\n`;
  }
  message += '\n';

  if (report.topPages.length) {
    message += `🏆 **Top Pages by Impressions**\n`;
    report.topPages.forEach((page, index) => {
      const shortUrl = page.url.replace(`${SITE_URL}/`, '');
      message += `${index + 1}. ${shortUrl} [${page.policy}] — ${page.impressions} imp / ${page.clicks} click / pos ${page.position.toFixed(1)}\n`;
    });
    message += '\n';
  }

  if (report.opportunities.length) {
    message += `🎯 **Near-Page-One Opportunities (indexable policy only; 0 clicks, position 4–20)**\n`;
    report.opportunities.forEach((item, index) => {
      const shortUrl = item.url.replace(`${SITE_URL}/`, '');
      message += `${index + 1}. “${item.query}” → ${shortUrl} — ${item.impressions} imp / pos ${item.position.toFixed(1)}\n`;
    });
  } else {
    message += `🎯 **Near-Page-One Opportunities:** none meeting the current threshold.\n`;
  }

  return message;
}

async function main() {
  try {
    const argv = process.argv?.slice(2) || [];
    let outDir: string | undefined;
    let weekly = false;
    let dateOverride: string | undefined;
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === '--weekly') weekly = true;
      else if (argv[i] === '--date' && argv[i + 1]) dateOverride = argv[++i];
      else if (argv[i] === '--out-dir' && argv[i + 1] && !argv[i + 1].startsWith('--')) outDir = argv[++i];
      else throw new Error('Invalid arguments');
    }
    if (dateOverride && (!/^\d{4}-\d{2}-\d{2}$/.test(dateOverride) || !Number.isFinite(Date.parse(dateOverride)) || new Date(dateOverride).toISOString().slice(0, 10) !== dateOverride)) throw new Error('Invalid --date');
    if (weekly && !outDir) throw new Error('--weekly requires --out-dir');
    const { report, alerts, pages, pageQuery } = await fetchDailyReport(weekly, dateOverride);
    const message = formatReport(report, alerts);
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const write = (kind: string, text: string, data: unknown) => {
        fs.writeFileSync(path.join(outDir!, `${report.date}-${kind}.md`), text + '\n');
        fs.writeFileSync(path.join(outDir!, `${report.date}-${kind}.json`), JSON.stringify(data, null, 2) + '\n');
      };
      write('daily', message, { ...report, alerts });
      for (const [kind, data] of Object.entries({ inspections: { date: report.date, inspections: report.inspections }, pages, ...(pageQuery ? { 'page-query': pageQuery } : {}) })) {
        fs.writeFileSync(path.join(outDir, `${report.date}-${kind}.json`), JSON.stringify(data) + '\n');
      }
      // The finalized seven-day report already contains comparison, cohorts and short
      // lists of alerts, top pages and opportunities; reuse those same metrics.
      if (weekly) write('weekly', message.replace('GSC Daily Report', 'GSC Weekly Summary'), { ...report, alerts, kind: 'weekly' });
    }
    console.log(message);
    if (alerts.length) process.exitCode = 1;
  } catch {
    console.error('❌ GSC Report Error: report failed; check configuration, state and GSC access');
    process.exitCode = 1;
  }
}

main();
