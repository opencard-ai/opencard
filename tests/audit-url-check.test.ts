import test from 'node:test';
import assert from 'node:assert/strict';
import { check, classifyUrlResult, pickReferer, type UrlResult } from '../scripts/audit/url-check';

const job = { card_id: 'synthetic', url: 'https://issuer.invalid/apply', referer: 'https://issuer.invalid/card/product' };

test('URL classification counts blocked and soft 404 responses before redirects', () => {
  const base: UrlResult = { card_id: job.card_id, url: job.url, status: 200, same_page: true };
  for (const [extra, expected] of [
    [{}, 'ok'], [{ status: 404 }, 'http_404_410'], [{ status: 410 }, 'http_404_410'],
    [{ status: 403, blocked: true }, 'blocked'], [{ status: 404, referer_only: true }, 'blocked'],
    [{ status: 503 }, 'other_http'], [{ status: null }, 'other_http'],
    [{ error: 'timeout', status: null }, 'error'], [{ same_page: false }, 'redirected_elsewhere'],
    [{ same_page: false, soft_404: true }, 'soft_404'],
    [{ same_page: false, blocked: true }, 'blocked'],
  ] as const) assert.equal(classifyUrlResult({ ...base, ...extra }), expected);
});

test('Referer retry releases both unused bodies and retains original failed status', async () => {
  const responses = [new Response('missing', { status: 404 }), new Response('blocked', { status: 403 })];
  const fetcher: typeof fetch = async () => responses.shift()!;
  const original = [...responses];
  const result = await check(job, fetcher);
  assert.equal(result.status, 404);
  assert.equal(classifyUrlResult(result), 'http_404_410');
  assert.ok(original.every(response => response.bodyUsed));
});

test('successful Referer retry is blocked, carries no Referer field, and sends correct headers', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    assert.ok(init?.signal);
    if (++calls === 1) return new Response('missing', { status: 410 });
    assert.equal(new Headers(init?.headers).get('referer'), job.referer);
    return new Response('page not found', { status: 200 });
  };
  const result = await check(job, fetcher);
  assert.equal(result.referer_only, true);
  assert.equal(result.soft_404, false);
  assert.equal(classifyUrlResult(result), 'blocked');
  assert.equal('referer' in result, false);
  assert.equal(calls, 2);
});

test('soft 404 bodies and body-read failures are reported instead of silently counted as OK', async () => {
  const soft = await check({ ...job, referer: undefined }, async () => new Response('<h1>Page not found</h1>'));
  assert.equal(soft.soft_404, true);
  const broken = await check(job, async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error('private-value')); } })));
  assert.equal(broken.error, 'fetch failed');
});

test('deadline aborts stalled fetch headers and stalled response bodies', async () => {
  const stalled: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  assert.equal((await check(job, stalled, 5)).error, 'timeout');
  const bodyStalled: typeof fetch = async (_url, init) => new Response(new ReadableStream({ start(controller) {
    init!.signal!.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true });
  } }));
  assert.equal((await check(job, bodyStalled, 5)).error, 'timeout');
});

test('Referer ignores malformed URLs, PDF fragments and insecure candidates; fallback keeps port', () => {
  assert.equal(pickReferer('https://issuer.invalid:8443/apply', ['not a url', 'https://issuer.invalid/terms.PDF#page=1', 'http://issuer.invalid/card/product']), 'https://issuer.invalid:8443/');
});
