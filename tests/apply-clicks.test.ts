import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyCounterKey, incrementApplyClick, readApplyCounts, type ApplyCounterStore } from "../lib/apply-clicks";
import { createApplyHandler } from "../lib/apply-redirect";
import { getCardById, type CreditCard } from "../lib/cards";
import { getCardLinks } from "../lib/card-links";
import CardAccessLinks from "../app/components/CardAccessLinks";
import AffiliateLink from "../app/components/AffiliateLink";
import { runApplyClickReport } from "../scripts/apply-clicks";

function mockStore() {
  const calls: unknown[][] = [];
  const values: Record<string, unknown> = {};
  const store: ApplyCounterStore = {
    async hincrby(key, field, n) { calls.push(["hincrby", key, field, n]); values[field] = Number(values[field] ?? 0) + n; },
    async expire(key, seconds) { calls.push(["expire", key, seconds]); },
    async hgetall(key) { calls.push(["hgetall", key]); return values; },
  };
  return { store, calls, values };
}
const id = "chase-ink-biz-cash";
const day = "2026-12-02";
const context = (card_id = id) => ({ params: Promise.resolve({ card_id }) });
const request = (headers: Record<string, string> = {}, method = "GET") => new Request("https://example.test/api/apply/chase-ink-biz-cash?url=https://untrusted.example", { headers: { "user-agent": "Mozilla/5.0 Chrome/120.0 Safari/537.36", ...headers }, method });

test("bot filtering affects counting only and fails open", async () => {
  let scheduled = 0;
  const handle = createApplyHandler(() => { scheduled++; }, async () => null);
  const browsers = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0",
    "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 OPR/105.0",
    "Mozilla/5.0 (Linux; Android 11; CUBOT CHEETAH 2 Build/MRA58K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/101.0.4951.54 Mobile Safari/537.36",
    "Mozilla/5.0 (Linux; Android 14; CUBOT; P80) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 Instagram 300.0.0.0.0 Android",
    "Mozilla/5.0 (Linux; Android 14; Curlphone UptimePro MonitorPlus UndiciPhone) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
  ];
  const baseline = await handle(request({ "user-agent": browsers[0] }), context());
  assert.equal(scheduled, 1);
  for (const ua of browsers.slice(1)) {
    const response = await handle(request({ "user-agent": ua }), context());
    assert.equal(response.status, baseline.status);
    assert.deepEqual([...response.headers], [...baseline.headers]);
  }
  assert.equal(scheduled, browsers.length);
  for (const ua of ["Googlebot/2.1", "bingbot/2.0", "GPTBot/1.0", "ClaudeBot/1.0", "AhrefsBot/1.0", "DotBot/1.0", "bot/1.0", "Twitterbot/1.0", "curl/8.0", "Java/17", "undici", "uptime/1.0", "monitor/1.0", "WhatsApp/2.0", "python-requests/2.31", "HeadlessChrome/120", "facebookexternalhit/1.1", "", "   ", null]) {
    const req = ua === null ? new Request("https://example.test/api/apply/chase-ink-biz-cash") : request({ "user-agent": ua });
    const response = await handle(req, context());
    assert.equal(response.status, baseline.status);
    assert.deepEqual([...response.headers], [...baseline.headers]);
    assert.equal(await response.text(), await baseline.clone().text());
    assert.equal(scheduled, browsers.length);
  }
  const throwing = request();
  const originalGet = throwing.headers.get.bind(throwing.headers);
  throwing.headers.get = name => { if (name.toLowerCase() === "user-agent") throw new Error("detection failure"); return originalGet(name); };
  const response = await handle(throwing, context());
  assert.equal(response.status, baseline.status);
  assert.deepEqual([...response.headers], [...baseline.headers]);
  assert.equal(scheduled, browsers.length + 1);
});

test("increments UTC card hash and refreshes 400-day TTL; rejects invalid ids and dates", async () => {
  const { store, calls } = mockStore();
  await incrementApplyClick(id, async () => store, new Date(`${day}T23:59:59Z`));
  assert.deepEqual(calls, [["hincrby", `opencard:apply-clicks:${day}`, id, 1], ["expire", `opencard:apply-clicks:${day}`, 34560000]]);
  for (const invalid of ["", "UPPER", "a/b", "a%2fb", "a@b.com", "user-jane", "token-secret", "a-1234567", "a-deadbeefdeadbeef", "../private", "a\n", "a".repeat(121)]) {
    await incrementApplyClick(invalid, async () => { assert.fail("invalid slug reached store"); });
  }
  assert.equal(calls.length, 2);
  for (const invalid of ["bad", "2026-02-30", "2026-13-01"]) assert.throws(() => applyCounterKey(invalid));
  await incrementApplyClick(id, async () => null);
});

test("factory, increment and expiry failures resolve and log only validated id and error type", async t => {
  const log = t.mock.method(console, "error", () => {});
  t.after(() => log.mock.restore());
  const sensitive = "https://mock.upstash.example/private?token=planted-secret";
  for (const failure of [new Error(sensitive), new TypeError(sensitive), sensitive, { message: sensitive }, null, undefined]) {
    for (const stage of ["factory", "hincrby", "expire"] as const) {
      log.mock.resetCalls();
      const { store } = mockStore();
      const fail = async () => { throw failure; };
      if (stage !== "factory") store[stage] = fail;
      await assert.doesNotReject(() => incrementApplyClick(id, stage === "factory" ? fail : async () => store));
      assert.equal(log.mock.callCount(), 1);
      const type = failure instanceof Error ? failure.name : typeof failure;
      assert.deepEqual(log.mock.calls[0].arguments, [`[apply-clicks] increment failed: card_id=${id} errorType=${type}`]);
      assert.ok(!JSON.stringify(log.mock.calls[0].arguments).includes(sensitive));
    }
  }
});
test("logging errors also fail open", async t => {
  const log = t.mock.method(console, "error", () => { throw new Error("logger failure"); });
  t.after(() => log.mock.restore());
  await assert.doesNotReject(() => incrementApplyClick(id, async () => { throw new Error("store failure"); }));
});

test("route redirects only to official catalog URL and schedules without blocking", async () => {
  const { store, calls } = mockStore();
  const pending: (() => Promise<void>)[] = [];
  const handle = createApplyHandler(work => pending.push(work), async () => store);
  const response = await handle(request(), context());
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), getCardLinks(id)?.applyUrl);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.equal(calls.length, 0);
  assert.equal(pending.length, 1);
  await pending[0]();
  assert.equal(calls[0][2], id);
  assert.equal(calls.length, 2);
});
test("HEAD, prefetch, RSC and internal render requests do not count", async () => {
  let scheduled = 0;
  const handle = createApplyHandler(() => { scheduled += 1; }, async () => { assert.fail("reached store"); });
  for (const headers of [{ rsc: "1" }, { "next-router-prefetch": "1" }, { purpose: "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { "x-opencard-removed-render": "1" }] as Record<string, string>[]) {
    assert.equal((await handle(request(headers), context())).status, 302);
  }
  assert.equal((await handle(request({}, "HEAD"), context())).status, 302);
  assert.equal(scheduled, 0);
});
test("Redis failure and scheduler failure still redirect", async t => {
  const log = t.mock.method(console, "error", () => {});
  t.after(() => log.mock.restore());
  const pending: (() => Promise<void>)[] = [];
  const handle = createApplyHandler(work => pending.push(work), async () => { throw new Error("store unavailable"); });
  assert.equal((await handle(request(), context())).status, 302);
  await assert.doesNotReject(pending[0]);
  assert.equal(log.mock.callCount(), 1);
  const noScheduler = createApplyHandler(() => { throw new Error("scheduler unavailable"); }, async () => null);
  assert.equal((await noScheduler(request(), context())).status, 302);
});
test("invalid, unknown, closed, legacy closed, alias and missing-destination cards never redirect or count", async () => {
  const card = getCardById(id)!;
  const variants: (CreditCard | null)[] = [null, { ...card, status: "discontinued" }, { ...card, discontinued: true }, { ...card, card_id: "another-card" }];
  for (const variant of variants) {
    const handle = createApplyHandler(() => assert.fail("counted invalid card"), async () => null, () => variant);
    const response = await handle(request(), context());
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("location"), null);
  }
  const handle = createApplyHandler(() => assert.fail("counted missing destination"), async () => null, () => card, () => undefined);
  assert.equal((await handle(request(), context())).status, 404);
  assert.equal((await handle(request(), context("a%2fb"))).status, 404);
  assert.equal((await handle(new Request("https://example.test/api/apply/%63hase-ink-biz-cash"), context())).status, 404);
});
test("official and affiliate anchors use redirect; account and phone links stay direct", () => {
  const card = getCardById(id)!;
  const links = getCardLinks(id)!;
  const html = renderToStaticMarkup(createElement(CardAccessLinks, { card, lang: "en", l: key => key }));
  assert.ok(html.includes(`href="/api/apply/${id}"`));
  assert.ok(html.includes(`href="${links.loginUrl}"`));
  assert.ok(!html.includes(`href="${links.applyUrl}"`));
  const affiliateProps = { cardId: id, href: "https://partner.example/apply", placement: "test", lang: "en" as const, children: "Apply" };
  const affiliate = renderToStaticMarkup(createElement(AffiliateLink, affiliateProps));
  assert.ok(affiliate.includes(`href="/api/apply/${id}"`));
  assert.ok(affiliate.includes('rel="sponsored nofollow noopener noreferrer"'));
  assert.ok(affiliate.includes('target="_blank"'));
});
test("read-only report validates fields/counts and sorts by count then slug", async () => {
  const { store, calls, values } = mockStore();
  Object.assign(values, { "chase-ink-biz-cash": "3", "citi-double-cash": 3, "amex-gold": 1, "user-private": 100, bad: -1, fractional: 1.5, empty: "", bool: true, huge: Number.MAX_SAFE_INTEGER + 1 });
  const output: string[] = [];
  assert.equal(await runApplyClickReport([day], async () => store, s => output.push(s)), 0);
  assert.deepEqual(JSON.parse(output[0]).counts, [
    { day, card_id: "chase-ink-biz-cash", clicks: 3 }, { day, card_id: "citi-double-cash", clicks: 3 }, { day, card_id: "amex-gold", clicks: 1 },
  ]);
  assert.deepEqual(calls, [["hgetall", `opencard:apply-clicks:${day}`]]);
  assert.deepEqual(await readApplyCounts(day, async () => ({ ...store, hgetall: async () => null })), []);
  for (const args of [["bad"], [day, "extra"]]) assert.equal(await runApplyClickReport(args, async () => store, s => output.push(s)), 1);
  assert.equal(await runApplyClickReport([day], async () => null, s => output.push(s)), 1);
  assert.equal(await runApplyClickReport([day], async () => { throw new Error("planted-secret"); }, s => output.push(s)), 1);
  assert.ok(output.every(s => !s.includes("planted-secret")));
});
