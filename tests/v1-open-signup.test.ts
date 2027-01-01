import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { POST as register } from "@/app/api/v1/agents/route";
import { GET as me } from "@/app/api/v1/agents/me/route";
import { GET as card } from "@/app/api/v1/cards/[card_id]/route";
import { POST as verify } from "@/app/api/v1/verify/route";
import { getAllCards } from "@/lib/cards";
import { v1Config } from "@/lib/v1/config";
import { clientIp } from "@/lib/v1/http";
import { appendLedger } from "@/lib/v1/credits";
import { setV1DbForTesting, type V1Db } from "@/lib/v1/db";
import { resetV1RateLimitForTesting } from "@/lib/v1/rate-limit";
import { makeTestDb } from "./v1-harness";

const envNames = ["V1_API_ENABLED", "V1_OPEN_SIGNUP", "V1_INVITE_CODES", "V1_REGISTER_LIMIT_PER_HOUR",
  "V1_REGISTER_DAILY_CAP", "V1_RATE_LIMIT_PER_MIN", "V1_PROBATION_GRANT", "V1_FREE_QUOTA",
  "V1_INSUFFICIENT_CREDITS_STATUS"];
const base = "http://localhost/api/v1";
const signup = (code?: string, ip = "192.0.2.1", body = '{"agent_name":"open-test"}') => register(new Request(`${base}/agents`, {
  method: "POST", headers: { "content-type": "application/json", "x-vercel-forwarded-for": ip,
    ...(code === undefined ? {} : { "x-invite-code": code }) }, body,
}));
const auth = (key: string) => new Request(`${base}/agents/me`, { headers: { authorization: `Bearer ${key}` } });
const getCard = (key: string) => card(auth(key), { params: Promise.resolve({ card_id: getAllCards()[0].card_id }) });

describe("optional open signup", () => {
  let pg: PGlite;
  let db: V1Db;
  let saved: (string | undefined)[];
  beforeEach(async () => {
    saved = envNames.map((n) => process.env[n]);
    for (const n of envNames) delete process.env[n];
    process.env.V1_API_ENABLED = "true";
    process.env.V1_OPEN_SIGNUP = "true";
    ({ pg, db } = await makeTestDb());
    setV1DbForTesting(db);
    resetV1RateLimitForTesting();
  });
  afterEach(async () => {
    setV1DbForTesting(null);
    resetV1RateLimitForTesting();
    await pg.close();
    envNames.forEach((n, i) => { if (saved[i] === undefined) delete process.env[n]; else process.env[n] = saved[i]; });
  });

  it("registers without touching invites, grants probation credits and returns the key once", async () => {
    // Removing the table proves the code-free path never queries or writes it.
    await pg.exec("DROP TABLE invite_codes");
    const res = await signup();
    assert.equal(res.status, 201);
    const b = await res.json();
    assert.match(b.api_key, /^ocv_live_[A-Za-z0-9_-]{43}$/);
    assert.equal(b.tier, "probation");
    assert.deepEqual(b.credits, { balance: 20, pending: 0 });
    const stored = (await pg.query<{ api_key_hash: string }>("SELECT api_key_hash FROM agents")).rows[0];
    assert.equal(stored.api_key_hash, "sha256:" + createHash("sha256").update(b.api_key).digest("hex"));
    assert.ok(!JSON.stringify((await pg.query("SELECT * FROM agents")).rows).includes(b.api_key));
    const ledger = (await pg.query("SELECT delta, reason, state FROM credit_ledger")).rows;
    assert.deepEqual(ledger, [{ delta: 20, reason: "probation_grant", state: "confirmed" }]);
    const own = await (await me(auth(b.api_key))).json();
    assert.ok(!("api_key" in own));
  });

  it("defaults closed and preserves invite_required and invite_used responses", async () => {
    delete process.env.V1_OPEN_SIGNUP;
    for (const code of [undefined, "bad"]) {
      const r = await signup(code);
      assert.equal(r.status, 403);
      assert.deepEqual(await r.json(), { error: "invite_required" });
    }
    process.env.V1_INVITE_CODES = "synthetic-invite";
    assert.equal((await signup("synthetic-invite")).status, 201);
    const reused = await signup("synthetic-invite");
    assert.equal(reused.status, 403);
    assert.deepEqual(await reused.json(), { error: "invite_used" });
  });

  it("accepts optional valid invites, consumes them, and rejects explicit bad/empty/used codes", async () => {
    process.env.V1_INVITE_CODES = "synthetic-invite";
    for (const code of ["bad", ""]) {
      const r = await signup(code);
      assert.equal(r.status, 403);
      assert.deepEqual(await r.json(), { error: "invite_required" });
    }
    assert.equal((await signup("synthetic-invite")).status, 201);
    const reused = await signup("synthetic-invite");
    assert.equal(reused.status, 403);
    assert.deepEqual(await reused.json(), { error: "invite_used" });
    assert.equal((await signup()).status, 201);
    assert.equal((await pg.query("SELECT * FROM invite_codes")).rows.length, 1);
  });

  it("counts every attempt before database work and sends a private IP-limit 429 with Retry-After", async () => {
    process.env.V1_REGISTER_LIMIT_PER_HOUR = "2";
    let calls = 0;
    setV1DbForTesting({ query: async () => { calls++; throw new Error(); }, transaction: async () => { calls++; throw new Error(); } });
    assert.equal((await signup("bad")).status, 403);
    assert.equal((await signup(undefined, "192.0.2.1", "invalid-json")).status, 400);
    const r = await signup();
    assert.equal(r.status, 429);
    assert.deepEqual(await r.json(), { error: "rate_limited" });
    assert.ok(Number(r.headers.get("Retry-After")) > 0);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.equal(calls, 0);
  });

  it("normalizes valid IPs and groups malformed or missing addresses safely", () => {
    const req = (ip?: string) => new Request(base, { headers: ip ? { "x-vercel-forwarded-for": ip } : {} });
    assert.equal(clientIp(req("2001:0db8:0:0::1")), clientIp(req("2001:db8::1")));
    assert.equal(clientIp(req("192.0.2.5, 192.0.2.6")), "192.0.2.6");
    assert.equal(clientIp(req("arbitrary-bucket")), "unknown");
    assert.equal(clientIp(req()), "unknown");
    assert.equal(clientIp(new Request(base, { headers: { "x-forwarded-for": "192.0.2.1", "x-real-ip": "192.0.2.2" } })), "192.0.2.2");
    const brokenRequest = { headers: { get() { throw new Error("unreadable header"); } } } as unknown as Request;
    assert.equal(clientIp(brokenRequest), "unknown");
  });

  it("accepts a zone-id header without a 500 and groups it with the same IPv6 prefix", async () => {
    process.env.V1_REGISTER_LIMIT_PER_HOUR = "1";
    assert.equal((await signup(undefined, "fe80::1%eth0")).status, 201);
    const r = await signup(undefined, "fe80::2");
    assert.equal(r.status, 429);
    assert.deepEqual(await r.json(), { error: "rate_limited" });
  });

  it("shares a registration bucket between mapped IPv6 and plain IPv4", async () => {
    process.env.V1_REGISTER_LIMIT_PER_HOUR = "1";
    assert.equal((await signup(undefined, "::ffff:1.2.3.4")).status, 201);
    assert.equal((await signup(undefined, "1.2.3.4")).status, 429);
    assert.equal((await signup(undefined, "::ffff:102:304")).status, 429);
    assert.equal((await signup(undefined, "1.2.3.5")).status, 201);
  });

  it("shares IPv6 /64 registration buckets and separates different /64s", async () => {
    process.env.V1_REGISTER_LIMIT_PER_HOUR = "1";
    assert.equal((await signup(undefined, "2001:db8:1:2::1")).status, 201);
    const r = await signup(undefined, "2001:0db8:0001:0002:ffff:ffff:ffff:ffff");
    assert.equal(r.status, 429);
    assert.deepEqual(await r.json(), { error: "rate_limited" });
    assert.equal((await signup(undefined, "2001:db8:1:3::1")).status, 201);
  });

  it("sets a local timeout before locking and rolls back a 55P03 as registration_busy", async () => {
    const prior = await pg.query("SHOW lock_timeout");
    let lockAttempted = false;
    setV1DbForTesting({
      query: db.query,
      transaction: (fn) => db.transaction((tx) => fn({
        async query<T>(sql: string, params?: unknown[]) {
          if (sql.includes("pg_advisory_xact_lock")) {
            lockAttempted = true;
            assert.deepEqual((await tx.query("SHOW lock_timeout")).rows, [{ lock_timeout: "3s" }]);
            // PGlite cannot create cross-connection contention; inject the PostgreSQL SQLSTATE.
            throw Object.assign(new Error("synthetic lock timeout"), { code: "55P03" });
          }
          return tx.query<T>(sql, params);
        },
      })),
    });
    const r = await signup();
    assert.equal(lockAttempted, true);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: "registration_busy" });
    assert.equal(r.headers.get("Retry-After"), "3");
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.ok(r.headers.has("X-RateLimit-Remaining"));
    assert.deepEqual((await pg.query("SHOW lock_timeout")).rows, prior.rows);
    for (const table of ["agents", "invite_codes", "credit_ledger"]) {
      assert.equal((await pg.query(`SELECT * FROM ${table}`)).rows.length, 0);
    }
  });

  it("allows exactly N then caps with Retry-After and no agent, invite or ledger inserted", async () => {
    process.env.V1_REGISTER_DAILY_CAP = "2";
    process.env.V1_INVITE_CODES = "unused-invite";
    assert.equal((await signup()).status, 201);
    assert.equal((await signup()).status, 201);
    const r = await signup("unused-invite");
    assert.equal(r.status, 429);
    assert.deepEqual(await r.json(), { error: "registration_capped" });
    assert.ok(Number(r.headers.get("Retry-After")) >= 1);
    assert.ok(Number(r.headers.get("Retry-After")) <= 86400);
    assert.equal((await pg.query("SELECT * FROM agents")).rows.length, 2);
    assert.equal((await pg.query("SELECT * FROM credit_ledger")).rows.length, 2);
    assert.equal((await pg.query("SELECT * FROM invite_codes")).rows.length, 0);
  });

  it("sanity-checks the cap with overlapping requests on single-connection PGlite", async () => {
    // PGlite serializes transactions itself; this does not prove cross-session PostgreSQL race safety.
    process.env.V1_REGISTER_DAILY_CAP = "2";
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => signup(undefined, `192.0.2.${i + 1}`)));
    assert.equal(results.filter((r) => r.status === 201).length, 2);
    assert.equal(results.filter((r) => r.status === 429).length, 6);
    assert.equal((await pg.query("SELECT * FROM agents")).rows.length, 2);
    assert.equal((await pg.query("SELECT * FROM credit_ledger")).rows.length, 2);
  });

  it("keeps invite_used precedence for concurrent optional-code reuse at the cap", async () => {
    process.env.V1_REGISTER_DAILY_CAP = "1";
    process.env.V1_INVITE_CODES = "concurrent-invite";
    const results = await Promise.all([signup("concurrent-invite"), signup("concurrent-invite")]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 403]);
    assert.equal((await results.find((r) => r.status === 403)!.json()).error, "invite_used");
    assert.equal((await pg.query("SELECT * FROM agents")).rows.length, 1);
  });

  it("uses UTC midnight rather than a trailing window, counts invite agents, and leaves invite mode uncapped", async () => {
    process.env.V1_REGISTER_DAILY_CAP = "1";
    assert.equal((await signup()).status, 201);
    await pg.query("UPDATE agents SET created_at = date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '1 second'");
    process.env.V1_OPEN_SIGNUP = "false";
    process.env.V1_INVITE_CODES = "invite-a,invite-b";
    assert.equal((await signup("invite-a")).status, 201);
    assert.equal((await signup("invite-b")).status, 201);
    process.env.V1_OPEN_SIGNUP = "true";
    assert.equal((await signup()).status, 429);
  });

  it("clamps the cap and fails safely for invalid configuration", () => {
    assert.equal(v1Config.registerDailyCap(), 200);
    for (const [value, expected] of [["0", 1], ["100001", 100000], ["-10", 1], ["oops", 200], ["1.5", 200]] as const) {
      process.env.V1_REGISTER_DAILY_CAP = value;
      assert.equal(v1Config.registerDailyCap(), expected);
    }
    process.env.V1_OPEN_SIGNUP = "TRUE";
    assert.equal(v1Config.openSignup(), false);
  });

  it("keeps all four routes disabled unless V1_API_ENABLED is exactly true", async () => {
    for (const value of [undefined, "false", "TRUE"]) {
      if (value === undefined) delete process.env.V1_API_ENABLED; else process.env.V1_API_ENABLED = value;
      const responses = [await signup(), await me(auth("invalid")), await getCard("invalid"), await verify(new Request(base, { method: "POST" }))];
      for (const r of responses) { assert.equal(r.status, 404); assert.deepEqual(await r.json(), { error: "not_found" }); }
    }
    assert.equal((await pg.query("SELECT * FROM agents")).rows.length, 0);
  });

  it("enforces the same per-key request limit for open agents", async () => {
    process.env.V1_RATE_LIMIT_PER_MIN = "1";
    const b = await (await signup()).json();
    assert.equal((await me(auth(b.api_key))).status, 200);
    const r = await getCard(b.api_key);
    assert.equal(r.status, 429);
    assert.equal((await r.json()).error, "rate_limited");
    assert.equal((await pg.query("SELECT * FROM credit_ledger")).rows.length, 1);
  });

  it("keeps grants bounded, provisional credits unspendable, free quota disabled and insufficient status configurable", async () => {
    process.env.V1_PROBATION_GRANT = "1";
    await pg.query(`UPDATE v1_write_policy SET signup_grant=1`);
    process.env.V1_FREE_QUOTA = "100";
    assert.equal(v1Config.freeQuota(), 0);
    const b = await (await signup()).json();
    await appendLedger(db, { agentId: b.agent_id, delta: 10, reason: "task_reward", refId: "synthetic-task", state: "provisional" });
    assert.equal((await getCard(b.api_key)).status, 200);
    const r = await getCard(b.api_key);
    assert.equal(r.status, 402);
    assert.equal((await r.json()).error, "insufficient_credits");
    assert.equal(r.headers.get("X-Credits-Balance"), "0");
    assert.equal(r.headers.get("X-Credits-Pending"), "10");
    process.env.V1_INSUFFICIENT_CREDITS_STATUS = "403";
    assert.equal((await getCard(b.api_key)).status, 403);
    assert.equal((await pg.query("SELECT * FROM credit_ledger WHERE reason = 'query_cost'")).rows.length, 1);
    process.env.V1_PROBATION_GRANT = "0";
    await pg.query(`UPDATE v1_write_policy SET signup_grant=0`);
    const zero = await (await signup()).json();
    assert.equal(zero.credits.balance, 0);
    assert.equal((await pg.query("SELECT * FROM credit_ledger WHERE agent_id = $1", [zero.agent_id])).rows.length, 0);
    process.env.V1_PROBATION_GRANT = "10001";
    assert.equal(v1Config.probationGrant(), 20);
  });
});
