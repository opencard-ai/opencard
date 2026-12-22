import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LICENSE, searchCards, getCard, currentWelcomeOffers, InputError, MAX_LIMIT, boundedJson, MAX_RESPONSE_BYTES } from "../lib/developer-api";
import { handleRpc, TOOLS } from "../lib/mcp-server";
import { openApiSpec } from "../lib/openapi-spec";
import { LLMS_TXT } from "../lib/llms-txt";
import { POST as mcpPost, GET as mcpGet } from "../app/api/mcp/route";
import { GET as cardsGet } from "../app/api/public/cards/route";
import { GET as cardGet } from "../app/api/public/cards/[id]/route";
import { GET as offersGet, OPTIONS as offersOptions } from "../app/api/public/welcome-offers/route";
import { OPTIONS as mcpOptions } from "../app/api/mcp/route";
import sitemap from "../app/sitemap";

const rpc = (body: unknown) => mcpPost(new Request("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }));

test("searchCards filters, limits and excludes closed cards", () => {
  const all = searchCards({ limit: MAX_LIMIT });
  assert.ok(all.total > 50);
  assert.equal(all.cards.length, MAX_LIMIT);
  assert.ok(all.cards.every((c) => c.status !== "discontinued"));
  const free = searchCards({ max_annual_fee: 0, limit: 50 });
  assert.ok(free.cards.every((c) => c.annual_fee === 0));
  const chase = searchCards({ issuer: "chase", query: "sapphire" });
  assert.ok(chase.cards.some((c) => c.card_id === "chase-sapphire-preferred"));
  assert.ok(chase.cards[0].url.startsWith("https://opencardai.com/en/cards/"));
  assert.throws(() => searchCards({ limit: 51 }), InputError);
  assert.throws(() => searchCards({ network: "jcb" }), InputError);
  assert.throws(() => searchCards({ query: "x".repeat(101) }), InputError);
  assert.throws(() => searchCards({ max_annual_fee: "abc" }), InputError);
});

test("getCard returns a public record without dormant affiliate fields", () => {
  const r = getCard({ card_id: "chase-sapphire-preferred" });
  assert.ok(r);
  assert.equal(r!.card.card_id, "chase-sapphire-preferred");
  assert.equal("affiliate_url" in r!.card, false);
  assert.equal(getCard({ card_id: "no-such-card-xyz" }), null);
  assert.throws(() => getCard({ card_id: "../etc/passwd" }), InputError);
  assert.throws(() => getCard({}), InputError);
});

test("currentWelcomeOffers is sorted, open-only and bounded", () => {
  const r = currentWelcomeOffers({ limit: 10 });
  assert.ok(r.offers.length > 0 && r.offers.length <= 10);
  for (let i = 1; i < r.offers.length; i++) assert.ok((r.offers[i - 1].estimated_value_usd ?? 0) >= (r.offers[i].estimated_value_usd ?? 0));
  assert.match(r.disclosure, /compensation/);
  assert.ok(Buffer.byteLength(JSON.stringify(currentWelcomeOffers({ limit: MAX_LIMIT }))) < MAX_RESPONSE_BYTES);
  assert.match(boundedJson({ big: "x".repeat(MAX_RESPONSE_BYTES) }), /too large/);
});

test("MCP: initialize, tools/list, tools/call, errors", async () => {
  const init = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.ok(init.result.capabilities.tools);
  const note = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(note.status, 202);
  const list = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(list.result.tools.map((t: { name: string }) => t.name), ["search_cards", "get_card", "current_welcome_offers", "compare_cards", "v2a_register_agent", "v2a_get_account", "v2a_get_card_data", "v2a_submit_verification"]);
  assert.ok(TOOLS.filter((t) => !t.name.startsWith("v2a_")).every((t) => t.annotations.readOnlyHint));
  const call = await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_card", arguments: { card_id: "chase-sapphire-preferred" } } })).json();
  assert.equal(call.result.isError, false);
  assert.equal(JSON.parse(call.result.content[0].text).card.card_id, "chase-sapphire-preferred");
  const bad = await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search_cards", arguments: { limit: 999 } } })).json();
  assert.equal(bad.result.isError, true);
  const extra = await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "search_cards", arguments: { sql: "drop" } } })).json();
  assert.equal(extra.result.isError, true);
  const unknown = await (await rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "delete_card", arguments: {} } })).json();
  assert.equal(unknown.error.code, -32602);
  assert.equal((await (await rpc({ jsonrpc: "2.0", id: 7, method: "nope" })).json()).error.code, -32601);
  assert.equal((await rpc("{not json")).status, 400);
  assert.equal((await rpc([{ jsonrpc: "2.0", id: 1, method: "ping" }])).status, 400);
  assert.equal((await rpc("x".repeat(20_000))).status, 413);
  assert.equal((await mcpGet(new Request("http://x/api/mcp"))).status, 405);
  assert.equal((await handleRpc(null))!.error !== undefined, true);
});

test("public JSON routes", async () => {
  const s = await cardsGet(new Request("http://x/api/public/cards?q=sapphire&limit=3"));
  assert.equal(s.status, 200);
  assert.ok((await s.json()).cards.length <= 3);
  assert.equal((await cardsGet(new Request("http://x/api/public/cards?limit=0"))).status, 400);
  assert.equal((await cardGet(new Request("http://x"), { params: Promise.resolve({ id: "chase-sapphire-preferred" }) })).status, 200);
  assert.equal((await cardGet(new Request("http://x"), { params: Promise.resolve({ id: "nope-nope" }) })).status, 404);
  assert.equal((await cardGet(new Request("http://x"), { params: Promise.resolve({ id: "BAD ID" }) })).status, 400);
  assert.equal((await offersGet(new Request("http://x/api/public/welcome-offers?limit=2"))).status, 200);
});

test("OpenAPI, llms.txt and developer page", () => {
  assert.equal(openApiSpec.openapi, "3.1.0");
  for (const p of ["/api/public/cards", "/api/public/cards/{card_id}", "/api/public/welcome-offers", "/api/mcp"]) assert.ok(p in openApiSpec.paths);
  assert.match(LLMS_TXT, /^# OpenCard/);
  assert.match(LLMS_TXT, /openapi\.json/);
  const page = fs.readFileSync("app/[lang]/developers/page.tsx", "utf8");
  assert.match(page, /AffiliateDisclosure/);
  for (const f of ["lib/developer-api.ts", "lib/mcp-server.ts", "app/api/mcp/route.ts"]) {
    const src = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(src, /process\.env|V1_|@vercel\/kv|@upstash|neon/i, f);
  }
});

test("V2A discovery describes open signup, auth, endpoints and default limits", () => {
  const page = fs.readFileSync("app/[lang]/developers/page.tsx", "utf8");
  const config = fs.readFileSync("lib/v1/config.ts", "utf8");
  for (const src of [LLMS_TXT, page]) {
    assert.match(src, /Verify-to-Access \(V2A/);
    assert.match(src, /open signup/i);
    assert.match(src, /V2A OpenAPI/);
    assert.doesNotMatch(src, /public\/MCP only|excludes V2A/);
    assert.match(src, /no invite code required/i);
    for (const endpoint of ["POST /api/v1/agents", "GET /api/v1/agents/me", "POST /api/v1/verify", "GET /api/v1/cards/{card_id}"]) {
      assert.ok(src.includes(endpoint), endpoint);
    }
    // JSX entities and llms.txt both render the same Bearer placeholder.
    assert.match(src, /Authorization: Bearer (?:<API_KEY>|&lt;API_KEY&gt;)/);
    for (const [name, value] of [["V1_REGISTER_LIMIT_PER_HOUR", 5], ["V1_REGISTER_DAILY_CAP", 200], ["V1_RATE_LIMIT_PER_MIN", 60]] as const) {
      assert.match(config, new RegExp(`intEnv\\("${name}", ${value},`));
      assert.match(src, new RegExp(`${name}(?:</code>)? = ${value} `));
    }
    assert.match(src, /per-instance/);
    assert.match(src, /best-effort on serverless/);
    assert.match(src, /DB-enforced/);
    assert.match(src, /UTC day/);
    assert.match(src, /Retry-After/);
    assert.match(src, /404/);
    assert.match(src, /pending.*settlement/);
  }
  assert.match(LLMS_TXT, /https:\/\/opencardai\.com\/en\/developers/);
  assert.match(LLMS_TXT, /5 registration attempts\/hour/);
  assert.match(LLMS_TXT, /200 registrations\/day/);
  for (const error of ["unauthorized", "invalid_request", "rate_limited", "registration_capped", "not_found"]) {
    assert.ok(page.includes(`{"error":"${error}"`), error);
  }
  assert.match(page, /HTTP 401/);
  assert.match(page, /HTTP 422/);
  assert.match(page, /HTTP 429/);
  assert.match(page, /does not grant rights to V2A credentials or task answers/);
});

test("relevance ranking: name, then issuer, then other; alphabetical within group", () => {
  const r = searchCards({ query: "sapphire", limit: 50 });
  assert.ok(r.cards.length > 0 && r.cards.every((c) => /sapphire/i.test(c.name + c.card_id)));
  const names = r.cards.map((c) => c.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  const chase = searchCards({ query: "chase", limit: 50 }).cards;
  const firstIssuerOnly = chase.findIndex((c) => !/chase/i.test(c.name + c.card_id));
  if (firstIssuerOnly >= 0) assert.ok(chase.slice(firstIssuerOnly).every((c) => !/chase/i.test(c.name + c.card_id)));
  const travel = searchCards({ query: "travel", limit: 50 }).cards;
  const firstOther = travel.findIndex((c) => !/travel/i.test(c.name + c.card_id + c.issuer));
  if (firstOther >= 0) assert.ok(travel.slice(firstOther).every((c) => !/travel/i.test(c.name + c.card_id)));
});

test("CORS, preflight, cache headers, license", async () => {
  const res = await cardsGet(new Request("http://x/api/public/cards?q=sapphire"));
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.match(res.headers.get("cache-control")!, /s-maxage=3600, stale-while-revalidate=86400/);
  const body = await res.json();
  assert.deepEqual(body.license, LICENSE);
  assert.match(body.attribution, /CC BY 4\.0.*https:\/\/opencardai\.com/);
  const pre = await offersOptions(new Request("http://x/api/public/welcome-offers", { method: "OPTIONS" }));
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("access-control-allow-methods")!, /GET/);
  assert.match(pre.headers.get("access-control-allow-headers")!, /Content-Type/);
  const mpre = await mcpOptions(new Request("http://x/api/mcp", { method: "OPTIONS" }));
  assert.match(mpre.headers.get("access-control-allow-methods")!, /POST/);
  const m = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "current_welcome_offers", arguments: { limit: 1 } } });
  assert.equal(m.headers.get("access-control-allow-origin"), "*");
  assert.match(JSON.parse((await m.json()).result.content[0].text).attribution, /CC BY 4\.0/);
  assert.equal((await mcpGet(new Request("http://x/api/mcp"))).status, 405);
  assert.deepEqual(openApiSpec.info.license, { name: "CC-BY-4.0", url: "https://creativecommons.org/licenses/by/4.0/" });
  assert.match(LLMS_TXT, /CC BY 4\.0/);
});

test("sitemap and footer include /developers", () => {
  assert.ok(sitemap().some((e) => e.url === "https://opencardai.com/en/developers"));
  assert.match(fs.readFileSync("app/components/FTCDisclosure.tsx", "utf8"), /\/developers`/);
  assert.match(fs.readFileSync("app/[lang]/developers/page.tsx", "utf8"), /CC BY 4\.0/);
});
