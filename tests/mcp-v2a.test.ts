import { afterEach, beforeEach, describe, it } from "node:test";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { POST } from "@/app/api/mcp/route";
import { compareCards, InputError, MAX_RESPONSE_BYTES, boundedJson } from "@/lib/developer-api";
import { MCP_VERSION, TOOLS } from "@/lib/mcp-server";
import { LLMS_TXT } from "@/lib/llms-txt";
import { setV1DbForTesting } from "@/lib/v1/db";
import { resetV1RateLimitForTesting } from "@/lib/v1/rate-limit";
import { assignAll, evidence, makeTestDb, seedFixtures } from "./v1-harness";

const ids = ["chase-sapphire-preferred", "amex-gold"];
async function call(name: string, args: object = {}, key?: string, ip = "192.0.2.10", ipHeader = "x-forwarded-for") {
  const response = await POST(new Request("https://opencardai.com/api/mcp", {
    method: "POST", headers: { "content-type": "application/json", [ipHeader]: ip, ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }));
  assert.equal(response.headers.get("cache-control"), "no-store");
  const rpc = await response.json();
  assert.ok(!rpc.error, "expected a tool result, not a protocol error");
  const text = rpc.result.content[0].text;
  if (key) assert.ok(!text.includes(key), "incoming credential must never be echoed");
  return { isError: rpc.result.isError, value: JSON.parse(text) };
}

test("comparison includes public side-by-side fields, is bounded and validates ids", async () => {
  const result = compareCards({ card_ids: ids });
  assert.deepEqual(result.cards.map((c) => c.card_id), ids);
  for (const card of result.cards) for (const field of ["annual_fee", "foreign_transaction_fee", "welcome_offer", "top_earning_rates", "credit_required", "status", "key_benefits", "url", "last_updated"]) assert.ok(field in card, field);
  assert.match(result.disclosure, /verify terms/);
  assert.match(result.attribution, /CC BY 4.0/);
  assert.ok(Buffer.byteLength(boundedJson(result)) < MAX_RESPONSE_BYTES);
  for (const card_ids of [[], [ids[0]], [...ids, ...ids, ids[0]], ["../bad", ids[0]], [12, ids[0]], ["unknown-card", ids[0]]]) {
    assert.throws(() => compareCards({ card_ids }), InputError);
    assert.equal((await call("compare_cards", { card_ids })).isError, true);
  }
  for (const [name, args] of [["search_cards", { limit: 1 }], ["get_card", { card_id: ids[0] }], ["current_welcome_offers", { limit: 1 }], ["compare_cards", { card_ids: ids }]] as const) {
    assert.equal((await call(name, args, "<INVALID_KEY>")).isError, false);
  }
});

test("registry contract, version, annotations and placeholder-only discovery", async () => {
  const registry = JSON.parse(fs.readFileSync("server.json", "utf8"));
  assert.equal(registry.$schema, "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json");
  assert.equal(registry.name, "io.github.opencard-ai/opencard");
  assert.equal(registry.version, MCP_VERSION);
  assert.equal(registry.title, "OpenCard AI (opencardai.com)");
  assert.ok(registry.title.length <= 100);
  assert.equal(registry.websiteUrl, "https://opencardai.com/en/developers");
  assert.deepEqual(registry.icons, [{ src: "https://opencardai.com/brand/icon-512.png", mimeType: "image/png", sizes: ["512x512"] }]);
  const initialized = await (await POST(new Request("https://opencardai.com/api/mcp", {
    method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
  }))).json();
  assert.equal(initialized.result.serverInfo.version, registry.version);
  assert.equal(initialized.result.serverInfo.title, registry.title);
  assert.ok(registry.description.length <= 100);
  assert.deepEqual(registry.repository, { url: "https://github.com/opencard-ai/opencard", source: "github" });
  assert.ok(!("packages" in registry));
  assert.equal(registry.remotes[0].type, "streamable-http");
  assert.equal(registry.remotes[0].url, "https://opencardai.com/api/mcp");
  assert.deepEqual(registry.remotes[0].headers[0], { name: "Authorization", description: "Only needed for authenticated V2A tools; use the agent's own API key.", isRequired: false, isSecret: true, placeholder: "Bearer <API_KEY>" });
  for (const tool of TOOLS) {
    assert.equal(tool.annotations.readOnlyHint, !["v2a_register_agent", "v2a_get_card_data", "v2a_submit_verification"].includes(tool.name));
    if (!tool.annotations.readOnlyHint) assert.equal("destructiveHint" in tool.annotations && tool.annotations.destructiveHint, false);
  }
  for (const source of [JSON.stringify(registry), fs.readFileSync("app/[lang]/developers/page.tsx", "utf8"), LLMS_TXT]) assert.doesNotMatch(source, /v_live_|ocv_live_[A-Za-z0-9]/);
});

const envNames = ["V1_API_ENABLED", "V1_OPEN_SIGNUP", "V1_PROBATION_GRANT", "V1_REGISTER_LIMIT_PER_HOUR", "V1_REGISTER_DAILY_CAP", "V1_RATE_LIMIT_PER_MIN", "V1_INSUFFICIENT_CREDITS_STATUS"];
describe("MCP uses real V2A handlers in process", () => {
  let pg: PGlite;
  let saved: (string | undefined)[];
  let logs: string[];
  let originalLogs: Pick<typeof console, "error" | "log" | "warn" | "info">;
  beforeEach(async () => {
    saved = envNames.map((n) => process.env[n]);
    for (const name of envNames) delete process.env[name];
    process.env.V1_API_ENABLED = "true";
    process.env.V1_OPEN_SIGNUP = "true";
    process.env.V1_PROBATION_GRANT = "1";
    const harness = await makeTestDb();
    pg = harness.pg;
    setV1DbForTesting(harness.db);
    await seedFixtures(pg);
    resetV1RateLimitForTesting();
    logs = [];
    originalLogs = { error: console.error, log: console.log, warn: console.warn, info: console.info };
    for (const method of ["error", "log", "warn", "info"] as const) {
      console[method] = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
    }
  });
  afterEach(async () => {
    Object.assign(console, originalLogs);
    setV1DbForTesting(null);
    resetV1RateLimitForTesting();
    await pg.close();
    envNames.forEach((n, i) => { if (saved[i] === undefined) delete process.env[n]; else process.env[n] = saved[i]; });
    assert.equal(logs.length, 0, "normal flows must not log response text or credentials");
  });

  it("registers once, reads account, spends credit, surfaces 402/403, submits verified and unable", async () => {
    const registration = await call("v2a_register_agent", { agent_name: "MCP test" });
    assert.equal(registration.isError, false);
    assert.equal(registration.value.status, 201);
    assert.match(registration.value.message, /ONCE.*Authorization: Bearer/);
    const key = registration.value.body.api_key;
    assert.ok(typeof key === "string" && key.length > 0, "registration must return its one-time key");
    assert.equal((await call("v2a_get_account", {}, "<INVALID_KEY>")).value.status, 401);
    const me = await call("v2a_get_account", {}, key);
    assert.equal(me.value.body.credits.balance, 1);
    const paid = await call("v2a_get_card_data", { card_id: ids[0] }, key);
    assert.equal(paid.value.body.credits.cost_of_this_request, 1);
    assert.ok(Array.isArray(paid.value.body.verification_tasks));
    assert.equal(paid.value.body.credits.balance, 0);
    for (const status of [402, 403]) {
      process.env.V1_INSUFFICIENT_CREDITS_STATUS = String(status);
      const empty = await call("v2a_get_card_data", { card_id: ids[0] }, key);
      assert.equal(empty.isError, true);
      assert.equal(empty.value.status, status);
      assert.equal(empty.value.body.error, "insufficient_credits");
      assert.ok(Array.isArray(empty.value.body.verification_tasks));
      assert.equal(empty.value.body.alternatives.public_html, `https://opencardai.com/en/cards/${ids[0]}`);
    }
    await assignAll(pg);
    const submitted = await call("v2a_submit_verification", { task_id: "t_fake_fee_a", status: "verified", result: { annual_fee: 95, first_year_waived: false }, evidence: evidence() }, key);
    assert.equal(submitted.value.status, 202);
    assert.equal(submitted.value.body.state, "pending_consensus");
    const unable = await call("v2a_submit_verification", { task_id: "t_fake_link_b", status: "unable_to_verify", reason: "source_unavailable" }, key);
    assert.equal(unable.value.status, 202);
    assert.equal(unable.value.body.provisional_credits, 0);
    const invalid = await call("v2a_submit_verification", { task_id: "t_fake_offer_c", status: "verified" }, key);
    assert.equal(invalid.value.status, 422);
    assert.ok(invalid.value.body.fields.includes("evidence"));
    const missing = await call("v2a_get_card_data", { card_id: "unknown-card" }, key);
    assert.equal(missing.value.body.error, "card_not_found");
    assert.ok(!missing.value.message);
    const unknownTask = await call("v2a_submit_verification", { task_id: "no_such_task", status: "unable_to_verify", reason: "source_unavailable" }, key);
    assert.equal(unknownTask.value.status, 404);
    assert.equal(unknownTask.value.body.error, "task_not_found");
    assert.ok(!unknownTask.value.message);
    const invalidSignup = await call("v2a_register_agent", { agent_name: "" });
    assert.equal(invalidSignup.value.status, 422);
    assert.deepEqual(invalidSignup.value.body.fields, ["agent_name"]);
    setV1DbForTesting({ query: async () => { throw new Error(key); }, transaction: async () => { throw new Error(key); } });
    const failure = await call("v2a_get_account", {}, key);
    assert.equal(failure.value.status, 500);
    assert.ok(logs.length > 0, "exercise the canonical handler error logger");
    assert.ok(logs.every((line) => !line.includes(key)), "error logs must exclude credentials even in exception messages");
    logs.length = 0;
  });

  it("requires header auth, never accepts a key argument, and preserves disabled errors", async () => {
    setV1DbForTesting({ query: async () => { throw new Error("must not call database without key"); }, transaction: async () => { throw new Error("must not call database without key"); } });
    for (const name of ["v2a_get_account", "v2a_get_card_data", "v2a_submit_verification"]) {
      const result = await call(name);
      assert.equal(result.isError, true);
      assert.match(result.value.error, /Configure an Authorization: Bearer header/);
    }
    assert.equal((await call("v2a_get_account", { api_key: "<API_KEY>" })).isError, true);
    delete process.env.V1_API_ENABLED;
    for (const name of ["v2a_register_agent", "v2a_get_account", "v2a_get_card_data", "v2a_submit_verification"]) {
      const off = await call(name, {}, "<API_KEY>");
      assert.equal(off.isError, true);
      assert.equal(off.value.status, 404);
      assert.equal(off.value.body.error, "not_found");
      assert.equal(off.value.message, "V2A API is not enabled on this deployment");
    }
  });

  it("forwards both IP headers for registration limits and shares the per-key limiter", async () => {
    process.env.V1_REGISTER_LIMIT_PER_HOUR = "1";
    const first = await call("v2a_register_agent", { agent_name: "IP test" });
    const same = await call("v2a_register_agent", { agent_name: "IP test" });
    assert.equal(same.value.status, 429);
    assert.equal(same.isError, true);
    assert.ok(Number(same.value.headers["Retry-After"]) > 0);
    assert.ok(same.value.headers["X-RateLimit-Reset"]);
    assert.equal((await call("v2a_register_agent", { agent_name: "IP test" }, undefined, "192.0.2.11", "x-real-ip")).value.status, 201);
    assert.equal((await call("v2a_register_agent", { agent_name: "IP test" }, undefined, "192.0.2.11", "x-real-ip")).value.status, 429);
    process.env.V1_RATE_LIMIT_PER_MIN = "1";
    const key = first.value.body.api_key;
    assert.equal((await call("v2a_get_account", {}, key)).value.status, 200);
    const limited = await call("v2a_get_card_data", { card_id: ids[0] }, key);
    assert.equal(limited.value.status, 429);
    assert.equal(limited.value.body.error, "rate_limited");
    assert.ok(limited.value.headers["X-RateLimit-Reset"]);
  });
});
