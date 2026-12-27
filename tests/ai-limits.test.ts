import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as chat } from "../app/api/chat/route";
import { POST as recommend } from "../app/api/recommend/route";
import { normalizeIp, rateLimit } from "../lib/rate-limit";
import { cardsField, preferencesField } from "../lib/ai-input";
import { getAllCards } from "../lib/cards";

test("AI endpoints enforce input and shared rate limits", async () => {
  const names = ["UPSTASH_KV_REST_API_URL", "UPSTASH_KV_REST_API_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "MINIMAX_API_KEY"] as const;
  const saved = names.map(n => process.env[n]);
  const originalFetch = globalThis.fetch;
  let count = 1;
  let modelBody: { max_tokens: number; messages: { content: string }[] } = { max_tokens: 0, messages: [] };
  let commands: (string | number)[][] = [];
  process.env.UPSTASH_KV_REST_API_URL = "http://localhost:9999";
  process.env.UPSTASH_KV_REST_API_TOKEN = "mock";
  process.env.MINIMAX_API_KEY = "mock";
  globalThis.fetch = (async (input, init) => {
    if (String(input).includes("localhost:9999")) {
      commands = JSON.parse(String(init?.body));
      return Response.json([{ result: count }]);
    }
    assert.match(String(input), /^https:\/\/api\.minimax\.io\//);
    modelBody = JSON.parse(String(init?.body));
    return Response.json({ choices: [{ message: { content: "Hello" } }] });
  }) as typeof fetch;
  const request = (body: unknown, headers: Record<string, string> = {}) => new NextRequest("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": "2001:db8:1:2::1", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  try {
    for (const endpoint of [chat, recommend]) {
      assert.equal((await endpoint(request({ message: "hello", locale: "en" }))).status, 200);
      assert.equal(modelBody.max_tokens, 4096);
      assert.equal((await endpoint(request({ message: "x".repeat(4001) }))).status, 400);
      assert.equal((await endpoint(request("x".repeat(1048577)))).status, 413);
      assert.equal((await endpoint(request("{}", { "content-length": "1048577" }))).status, 413);
      assert.equal((await endpoint(request({ messages: [{ role: "system", content: "bad" }] }))).status, 400);
      assert.equal((await endpoint(request({ messages: [{ role: "user", content: 42 }] }))).status, 400);
      const history = Array.from({ length: 15 }, (_, i) => ({ role: "user", content: `turn ${i}` }));
      assert.equal((await endpoint(request({ message: "new", messages: history }))).status, 200);
      assert.equal(modelBody.messages[1].content, "turn 5");
      assert.equal(modelBody.messages.length, endpoint === chat ? 11 : 12);
      const longHistory = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "中".repeat(5000) }));
      assert.ok(Buffer.byteLength(JSON.stringify({ message: "new", messages: longHistory })) > 65536);
      assert.equal((await endpoint(request({ message: "new", messages: longHistory }))).status, 200);
      assert.equal(modelBody.messages[1].content.length, 4000);
      assert.equal(modelBody.messages[1].content, "中".repeat(4000));
      assert.equal((await endpoint(request({ message: "new", messages: [{ role: "system", content: "old" }, ...longHistory] }))).status, 400);
      count = 21;
      const denied = await endpoint(request({ message: "hello" }));
      assert.equal(denied.status, 429);
      assert.ok(Number(denied.headers.get("retry-after")) > 0);
      assert.ok((await denied.json())[endpoint === chat ? "error" : "reply"]);
      count = 1;
    }
    assert.equal((await chat(request({ message: "hello", messages: [] }))).status, 400);
    assert.equal((await chat(request({ message: "hello" }))).status, 200);
    assert.equal((await recommend(request({ message: "hello", locale: "zh-cn" }))).status, 200);
    assert.match(modelBody.messages[0].content, /Always respond in Chinese \(Simplified\) only/);
    assert.equal((await recommend(request({ message: "hello", locale: "unknown" }))).status, 200);
    assert.match(modelBody.messages[0].content, /Always respond in English only/);
    assert.match(String(commands[0][3]), /^opencard:ratelimit:ai:[a-f0-9]{64}:\d+$/);
    assert.match(String(commands[0][1]), /EXPIRE/);
    const ids = getAllCards().slice(0, 55).map(c => c.card_id);
    assert.deepEqual(cardsField([ids[0], ids[0], "unknown", 1, ...ids]), ids.slice(0, 50));
    assert.equal((await recommend(request({ message: "my cards", existingCards: [ids[0], ids[0], "unknown"] }))).status, 200);
    const portfolio = modelBody.messages[0].content.split("USER ALREADY OWNS THESE CARDS")[1].split("When the user asks")[0];
    assert.equal(portfolio.split(ids[0]).length - 1, 1);
    const prefs = preferencesField({ rewardTypes: [1, "travel"], preferredIssuer: {}, currentCards: [ids[0], ids[0]] }, []);
    assert.deepEqual(prefs?.rewardTypes, ["travel"]);
    assert.deepEqual(prefs?.currentCards, [ids[0]]);
    assert.equal(prefs?.preferredIssuer, "");
    assert.equal(prefs?.annualFeeTolerance, undefined);
    assert.equal(prefs?.travelFrequency, undefined);
    assert.equal(normalizeIp("::ffff:c000:201"), normalizeIp("192.0.2.1"));
    assert.equal(normalizeIp("::ffff:192.0.2.1"), normalizeIp("192.0.2.1"));
    assert.equal(normalizeIp("0:0:0:0:0:ffff:c000:201"), "192.0.2.1");
    assert.equal(normalizeIp("2001:db8:1:2::1"), normalizeIp("2001:0db8:0001:0002:ffff::1"));
    assert.notEqual(normalizeIp("2001:db8:1:2::1"), normalizeIp("2001:db8:1:3::1"));
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    for (let i = 0; i < 20; i++) assert.equal((await rateLimit("192.0.2.91")).allowed, true);
    assert.equal((await rateLimit("192.0.2.91")).allowed, false);
    globalThis.fetch = (() => new Promise(() => {})) as typeof fetch;
    assert.equal((await rateLimit("192.0.2.92")).allowed, true);
    delete process.env.UPSTASH_KV_REST_API_URL;
    delete process.env.UPSTASH_KV_REST_API_TOKEN;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    delete process.env.MINIMAX_API_KEY;
    const preview = await chat(request({ message: "hello" }));
    assert.equal(preview.status, 500);
    assert.deepEqual(await preview.json(), { error: "AI not configured" });
  } finally {
    globalThis.fetch = originalFetch;
    names.forEach((name, i) => { if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i]; });
  }
});
