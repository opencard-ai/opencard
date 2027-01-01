import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { GET as cardsGet } from "../app/api/cards/route";
import { POST as mcpPost } from "../app/api/mcp/route";
import { publicApiLimit } from "../lib/public-api-rate-limit";

test("public limiter pipelines counters and falls back locally", async () => {
  const originalFetch = globalThis.fetch;
  const names = ["UPSTASH_KV_REST_API_URL", "UPSTASH_KV_REST_API_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"] as const;
  const saved = names.map(name => process.env[name]);
  for (const name of names) delete process.env[name];
  const request = new Request("http://localhost/api/cards", { headers: { "x-vercel-forwarded-for": "192.0.2.10" } });
  try {
    assert.equal(await publicApiLimit(request, "cards"), null);
    const cached = await cardsGet(request);
    assert.equal(cached.status, 200);
    assert.equal(cached.headers.get("cache-control"), "public, s-maxage=3600, stale-while-revalidate=3600");
    assert.equal(cached.headers.get("vary"), null);
    process.env.UPSTASH_KV_REST_API_URL = "http://localhost:9999";
    process.env.UPSTASH_KV_REST_API_TOKEN = "test";
    let commands: string[][] = [];
    let count = 1;
    globalThis.fetch = (async (_input, init) => {
      commands = JSON.parse(String(init?.body));
      return Response.json([{ result: 1 }, { result: 1 }, { result: count }, { result: 1 }]);
    }) as typeof fetch;
    assert.equal(await publicApiLimit(request, "cards"), null);
    assert.match(commands[0][1], /^opencard:api-calls:cards:\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(commands[1].slice(0, 4), ["expire", commands[0][1], 7776000, "NX"]);
    assert.match(commands[2][1], new RegExp(`^opencard:ratelimit:public-api:cards:${createHash("sha256").update("192.0.2.10").digest("hex")}:\\d+$`));
    count = 61;
    const denied = await cardsGet(request);
    assert.equal(denied.status, 429);
    assert.equal(denied.headers.get("cache-control"), "no-store");
    assert.ok(Number(denied.headers.get("retry-after")) > 0);
    const rpc = await mcpPost(new Request("http://localhost/api/mcp", { method: "POST", headers: { "x-real-ip": "192.0.2.10" }, body: "{}" }));
    assert.equal(rpc.status, 429);
    assert.equal(rpc.headers.get("cache-control"), "no-store");
    assert.ok(Number(rpc.headers.get("retry-after")) > 0);
    assert.deepEqual(await rpc.json(), { jsonrpc: "2.0", error: { code: -32000, message: "Rate limit exceeded" }, id: null });
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    assert.equal(await publicApiLimit(request, "cards"), null);
    globalThis.fetch = (() => new Promise(() => {})) as typeof fetch;
    assert.equal(await publicApiLimit(request, "cards"), null);
  } finally {
    globalThis.fetch = originalFetch;
    names.forEach((name, i) => { if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i]; });
  }
});
