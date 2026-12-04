/** Checks reachability of every https source URL in data/cards (plain HTTP GET, redirects followed).
 *   npx tsx scripts/audit/url-check.ts [--out artifacts/audit/<date>-url-check.json] [--official-only]
 * Same host requests are serialized 1.5 s apart; hosts run in parallel. 401/403/429 = bot-blocked, not broken.
 * A 404/410 is retried once with a Referer (an official card page of the same card); if that returns 2xx it is 'blocked' (referer_only), not broken. */
import fs from 'node:fs';
import path from 'node:path';
import { samePage } from '../offer-watch/collect';

import { auditArgs, auditDate, stringArg, writeJson, cliError } from './shared';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';
const SKIP_HOSTS = /nerdwallet|thepointsguy|uscreditcardguide|forbes|wallethub|businessinsider|cnn\.com|creditkarma|bankrate|upgradedpoints|frequentmiler|doctorofcredit|awardwallet|reddit|maxrewards|yahoo|usnews|cnbc|motleyfool|lendingtree|onemileatatime/i;
export type UrlJob = { card_id: string; url: string; referer?: string };
export type UrlResult = Omit<UrlJob, 'referer'> & {
  status: number | null; final_url?: string; same_page?: boolean;
  soft_404?: boolean; blocked?: boolean; referer_only?: boolean; error?: string;
};
const baseDomain = (h: string) => h.split('.').slice(-2).join('.');
/** Referer for a partner/apply page: a same-issuer-domain source of the same card (prefer a /card/ product page), else the host root. */
export function pickReferer(url: string, others: string[]): string {
  const u = new URL(url); const d = baseDomain(u.hostname);
  const cands = others.filter(o => {
    try {
      const candidate = new URL(o);
      return o !== url && candidate.protocol === u.protocol && baseDomain(candidate.hostname) === d && !/\.pdf$/i.test(candidate.pathname);
    } catch { return false; }
  });
  return cands.find(o => /\/card\//.test(o)) || cands[0] || `${u.origin}/`;
}
const HEADERS = { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' };
/** One deadline covers headers, Referer retry and body consumption. */
export async function check(j: UrlJob, fetcher: typeof fetch = fetch, timeoutMs = 20000): Promise<UrlResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let response = await fetcher(j.url, { redirect: 'follow', signal: ctl.signal, headers: HEADERS });
    let refererOnly = false;
    if ((response.status === 404 || response.status === 410) && j.referer) {
      const original = response;
      // Release unused response streams, including failed retry responses.
      await original.body?.cancel();
      const retry = await fetcher(j.url, { redirect: 'follow', signal: ctl.signal, headers: { ...HEADERS, referer: j.referer } });
      if (retry.ok) { response = retry; refererOnly = true; }
      else await retry.body?.cancel();
    }
    const final_url = response.url || j.url;
    const body = response.bodyUsed ? '' : (await response.text()).slice(0, 200000);
    const notFoundPage = /page (?:not found|cannot be found|you requested (?:could not|cannot) be found)|404 error|we can.t find (?:that|the) page/i.test(body.replace(/<[^>]+>/g, ' ').slice(0, 20000));
    return { card_id: j.card_id, url: j.url, status: response.status, final_url,
      same_page: samePage(j.url, final_url), soft_404: response.ok && notFoundPage && !refererOnly,
      blocked: refererOnly || [401, 403, 429].includes(response.status),
      ...(refererOnly ? { referer_only: true } : {}) };
  } catch (error) {
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    return { card_id: j.card_id, url: j.url, status: null,
      error: ctl.signal.aborted ? 'timeout' : code && /^[A-Z_0-9]+$/.test(code) ? code : 'fetch failed' };
  } finally { clearTimeout(timer); }
}

export function classifyUrlResult(result: UrlResult) {
  if (result.error) return 'error';
  if (result.blocked || result.referer_only) return 'blocked';
  if (result.status === 404 || result.status === 410) return 'http_404_410';
  if (result.status === null || result.status >= 400) return 'other_http';
  if (result.soft_404) return 'soft_404';
  if (result.same_page === false) return 'redirected_elsewhere';
  return 'ok';
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const options = auditArgs(args, ['out'], ['official-only']);
  if (options.help) {
    console.log('Usage: url-check.ts [--out FILE] [--official-only]\nChecks HTTPS card sources; 20s deadline per URL. Exits 0 when report written (including broken URLs), 1 on failure, 2 on invalid arguments.');
    return;
  }
  const out = stringArg(options.out, '--out') || `artifacts/audit/${auditDate()}-url-check.json`;
  const jobs: UrlJob[] = [];
  for (const f of fs.readdirSync('data/cards').filter(f => f.endsWith('.json'))) {
    const c: { card_id: string; sources?: unknown[] } = JSON.parse(fs.readFileSync(path.join('data/cards', f), 'utf8'));
    const urls = (Array.isArray(c.sources) ? c.sources : []).map((s: unknown) => (typeof s === 'string' ? s : (s as { url?: unknown } | null)?.url)).filter((u: unknown): u is string => typeof u === 'string' && /^https:\/\//.test(u));
    for (const url of new Set<string>(urls)) { let host = ''; try { host = new URL(url).hostname; } catch { continue; } if (options['official-only'] && SKIP_HOSTS.test(host)) continue; jobs.push({ card_id: c.card_id, url, referer: pickReferer(url, urls) }); }
  }
  const byHost = new Map<string, typeof jobs>();
  for (const j of jobs) { const h = new URL(j.url).hostname; (byHost.get(h) || byHost.set(h, []).get(h)!).push(j); }
  const results: UrlResult[] = [];
  await Promise.all([...byHost.values()].map(async list => { for (const j of list) { results.push(await check(j)); await new Promise(r => setTimeout(r, 1500)); } }));
  results.sort((a, b) => a.card_id.localeCompare(b.card_id) || a.url.localeCompare(b.url));
  writeJson(out, { checked_at: new Date().toISOString(), count: results.length, results });
  const counts = { ok: 0, redirected_elsewhere: 0, http_404_410: 0, soft_404: 0, blocked: 0, other_http: 0, error: 0 };
  for (const result of results) counts[classifyUrlResult(result)]++;
  console.log(out, results.length, JSON.stringify(counts));
}
if (!process.env.URL_CHECK_NO_RUN && process.argv[1] && /(?:^|[/\\])url-check\.ts$/.test(process.argv[1])) {
  main().catch(error => cliError('url-check', error));
}
