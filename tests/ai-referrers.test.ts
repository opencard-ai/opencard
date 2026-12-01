import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { AI_SOURCES, aiCounterKey, aiCounterStore, classifyAiSource, incrementAiVisit, normalizeLandingPath, readAiCounts, trackAiRequest, type AiCounterStore } from "../lib/ai-referrers";
import { runAiReferrerReport } from "../scripts/ai-referrers";

const hosts = ["chatgpt.com", "chat.openai.com", "perplexity.ai", "claude.ai", "gemini.google.com", "copilot.microsoft.com", "you.com", "phind.com"];
const sources = ["chatgpt", "chatgpt", "perplexity", "claude", "gemini", "copilot", "you", "phind"];
test("classify exact AI hosts and campaign aliases, ignoring case, www and paths", () => {
  hosts.forEach((host, i) => {
    for (const value of [host, `https://www.${host.toUpperCase()}/chat/123?q=test`, `${host}/search`]) {
      assert.equal(classifyAiSource(value, null), sources[i]);
      assert.equal(classifyAiSource(null, value), sources[i]);
    }
  });
  for (const source of AI_SOURCES) assert.equal(classifyAiSource(null, source.toUpperCase()), source);
  assert.equal(classifyAiSource("https://claude.ai/chat", "chatgpt"), "chatgpt");
  assert.equal(classifyAiSource("https://claude.ai/chat", "newsletter"), "claude");
});
test("reject unrelated, deceptive and empty sources", () => {
  for (const value of [null, "", " ", "google", "https://example.com", "https://chatgpt.com.evil.test", "https://evilchatgpt.com", "https://chatgpt.com@evil.test", "https://user@chatgpt.com", "https://claude.ai:1234", "javascript:chatgpt", "ftp://phind.com", "constructor", "https://toString", "chatgpt-newsletter"]) {
    assert.equal(classifyAiSource(value, null), null, String(value));
    assert.equal(classifyAiSource(null, value), null, String(value));
  }
  assert.equal(classifyAiSource("chatgpt", null), null, "bare alias belongs only to utm_source");
});
test("normalize only safe locale and public route shapes, without query or hash", () => {
  assert.equal(normalizeLandingPath("/en/cards/chase-ink-biz-cash/?email=private@example.com#token"), "/en/cards/chase-ink-biz-cash");
  for (const path of ["/en", "/zh", "/zh-cn/guides", "/es/guides/delta-amex-cards-compared", "/en/best/cash-back", "/en/stay/hotel/hyatt-regency"]) assert.equal(normalizeLandingPath(path), path);
  for (const path of ["/", "/cards/test", "/fr/cards/test", "/api/users", "/en/account/private", "/en/cards/a@b.com", "/en/cards/jane%40example.com", "/en/cards/123456789", "/en/cards/user-jane", "/en/cards/session-secret", "/en/cards/a-123456789", "/en/cards/ssn-123-45-6789", "/en/cards/call-555-123-4567", "/en/cards/a-deadbeefdeadbeef", "/en/cards/a/b", "/en/cards/../private", "/en//cards/test", "/en/cards/" + "a".repeat(161), "/en/cards/a\nsecret"]) assert.equal(normalizeLandingPath(path), null, path);
});
function mockStore() {
  const calls: unknown[][] = [];
  const values: Record<string, Record<string, unknown>> = {};
  const store: AiCounterStore = {
    async hincrby(key, field, n) {
      calls.push([key, field, n]);
      values[key] ??= {};
      values[key][field] = Number(values[key][field] ?? 0) + n;
    },
    async hgetall(key) { calls.push([key]); return values[key] ?? null; },
  };
  return { store, calls, values };
}
test("daily UTC key and hash field contain only date, source and normalized path", async () => {
  const { store, calls } = mockStore();
  await incrementAiVisit("chatgpt", "/en/cards/citi-double-cash", async () => store, new Date("2026-11-28T23:59:59Z"));
  assert.deepEqual(calls, [["opencard:ai-referrers:2026-11-28", "chatgpt:/en/cards/citi-double-cash", 1]]);
  await incrementAiVisit("chatgpt", "/en?private=yes", async () => store);
  assert.equal(calls.length, 1);
  for (const date of ["bad", "2026-02-30", "2026-13-01"]) assert.throws(() => aiCounterKey(date));
});
test("counter fails open on missing env and absent Redis", async () => {
  assert.equal(await aiCounterStore({}), null);
  assert.equal(await aiCounterStore({ UPSTASH_KV_REST_API_URL: "mock-only" }), null);
  await incrementAiVisit("claude", "/zh", () => aiCounterStore({}));
  await incrementAiVisit("claude", "/zh", async () => null);
});
test("increment failures log only source and error type and still resolve", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  t.after(() => log.mock.restore());
  const path = "/en/cards/citi-double-cash";
  const url = "https://example.upstash.io";
  const token = "gQsecret";
  const message = `${url} token=${token}`;
  const failures: [unknown, string][] = [
    [new Error(message), "Error"],
    [new TypeError(message), "TypeError"],
    [message, "string"],
    [{ message }, "object"],
    [null, "object"],
    [undefined, "undefined"],
  ];
  for (const [failure, name] of failures) {
    for (const stage of ["factory", "write"]) {
      log.mock.resetCalls();
      const { store } = mockStore();
      store.hincrby = async () => { throw failure; };
      const getStore = stage === "factory" ? async () => { throw failure; } : async () => store;
      await assert.doesNotReject(() => incrementAiVisit("chatgpt", path, getStore));
      assert.equal(log.mock.callCount(), 1);
      const args = log.mock.calls[0].arguments;
      assert.equal(args.length, 1);
      assert.ok(typeof args[0] === "string", "log contains only text");
      const text = args[0] as string;
      for (const forbidden of [path, url, token, message, "https://", "token="]) {
        assert.ok(!text.includes(forbidden), "log excludes sensitive failure and request data");
      }
      assert.ok(text === `[ai-referrers] increment failed: source=chatgpt errorType=${name}`,
        "log contains only the static prefix, source and error type");
    }
  }
});
test("increment still resolves if error logging throws", async (t) => {
  const log = t.mock.method(console, "error", () => { throw new Error("logger failure"); });
  t.after(() => log.mock.restore());
  await assert.doesNotReject(() => incrementAiVisit("claude", "/zh", async () => { throw new Error("store failure"); }));
});
test("request hook schedules once without waiting or forwarding PII; skips non-documents", async () => {
  const { store, calls } = mockStore();
  const pending: Promise<unknown>[] = [];
  const event = { waitUntil(p: Promise<unknown>) { pending.push(p); } };
  const request = { method: "GET", url: "https://example.test/en/cards/citi-double-cash?utm_source=ChatGPT&email=private#fragment", headers: new Headers({ referer: "https://claude.ai/private-chat", "x-forwarded-for": "192.0.2.1", "user-agent": "private-agent" }) };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  trackAiRequest(request, event, async () => { await gate; return store; });
  assert.equal(pending.length, 1);
  assert.equal(calls.length, 0, "page is not blocked by the counter");
  release();
  await Promise.all(pending);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], "chatgpt:/en/cards/citi-double-cash");
  for (const headers of [{ rsc: "1" }, { "next-router-prefetch": "1" }, { purpose: "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { "x-opencard-removed-render": "1" }] as Record<string, string>[]) {
    trackAiRequest({ ...request, headers: new Headers({ ...Object.fromEntries(request.headers), ...headers }) }, event, async () => store);
  }
  for (const method of ["POST", "HEAD"]) trackAiRequest({ ...request, method }, event, async () => store);
  for (const path of ["/cards/test", "/api/test", "/en/cards/private@example.com"]) trackAiRequest({ ...request, url: `https://example.test${path}?utm_source=claude` }, event, async () => store);
  assert.equal(pending.length, 1);
});
test("proxy serves unattributed requests without scheduling Redis work", () => {
  const pending: Promise<unknown>[] = [];
  const event = { waitUntil(p: Promise<unknown>) { pending.push(p); } };
  // No recognized referrer means no Redis factory can be reached, regardless of env.
  const response = proxy(new NextRequest("https://example.test/en?utm_source=newsletter"), event);
  assert.equal(response.headers.get("x-middleware-next"), "1");
  assert.equal(pending.length, 0);
});
test("read-only report aggregates mocked counts, defaults empty, validates dates and fails safely", async () => {
  const { store, calls } = mockStore();
  const now = new Date("2026-11-28T00:00:00Z");
  await incrementAiVisit("chatgpt", "/en", async () => store, now);
  await incrementAiVisit("chatgpt", "/en", async () => store, now);
  await incrementAiVisit("claude", "/zh/guides", async () => store, now);
  calls.length = 0;
  const output: string[] = [];
  assert.equal(await runAiReferrerReport(["2026-11-28"], async () => store, s => output.push(s)), 0);
  assert.deepEqual(JSON.parse(output[0]).counts, [
    { day: "2026-11-28", source: "chatgpt", path: "/en", visits: 2 },
    { day: "2026-11-28", source: "claude", path: "/zh/guides", visits: 1 },
  ]);
  assert.deepEqual(calls, [["opencard:ai-referrers:2026-11-28"]], "report uses HGETALL only");
  assert.deepEqual(await readAiCounts("2026-11-29", async () => store), []);
  for (const args of [["2026-02-30"], ["2026-11-28", "extra"]]) assert.equal(await runAiReferrerReport(args, async () => store, s => output.push(s)), 1);
  assert.equal(await runAiReferrerReport(["2026-11-28"], async () => null, s => output.push(s)), 1);
  assert.equal(await runAiReferrerReport(["2026-11-28"], async () => { throw new Error("never print this"); }, s => output.push(s)), 1);
  assert.ok(output.every(s => !s.includes("never print this")));
});
