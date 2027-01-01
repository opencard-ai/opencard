import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import * as unsubscribeSecurity from "../lib/my-cards-unsubscribe";
import * as sessions from "../lib/my-cards-session";
import * as limits from "../lib/my-cards-rate-limit";
import * as cards from "../lib/card-instances";
import * as aliases from "../lib/card-aliases";

process.env.MY_CARDS_SESSION_SECRET = "test-only-session-secret";
process.env.UPSTASH_KV_REST_API_URL = "https://example.invalid";
process.env.UPSTASH_KV_REST_API_TOKEN = "test-only";
// Fixture values model the different Redis data types used by the routes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const values = new Map<string, any>();
const sent: { to: string; html: string }[] = [];
class Redis {
  async hgetall(k: string) { return values.get(k) || null; }
  async hset(k: string, v: object) { values.set(k, { ...values.get(k), ...v }); return 1; }
  async hdel(k: string, field: string) { const v = values.get(k) || {}; delete v[field]; }
  async get(k: string) { return values.get(k) || null; }
  async getdel(k: string) { const v = values.get(k); values.delete(k); return v || null; }
  async set(k: string, v: unknown) { values.set(k, v); return "OK"; }
  async del(...keys: string[]) { keys.forEach(k => values.delete(k)); return 1; }
  async expire() { return 1; }
  async sadd() { return 1; }
  async srem() { return 1; }
  pipeline() {
    const ops: (() => number)[] = [];
    const p = { incr(k: string) { ops.push(() => { const n = Number(values.get(k) || 0) + 1; values.set(k, n); return n; }); return p; }, expire() { ops.push(() => 1); return p; }, async exec() { return ops.map(x => x()); } };
    return p;
  }
}
const modules: Record<string, unknown> = {
  "next/server": { NextRequest, NextResponse }, "@upstash/redis": { Redis }, "node:crypto": crypto,
  "@/lib/my-cards-session": sessions, "@/lib/my-cards-unsubscribe": unsubscribeSecurity, "@/lib/my-cards-rate-limit": limits,
  "@/lib/card-instances": cards, "@/lib/card-aliases": aliases,
  "@/lib/email": { sendEmail: async (msg: { to: string; html: string }) => { sent.push(msg); return { ok: true }; } },
};
async function route(path: string): Promise<Record<string, (req: NextRequest) => Promise<Response>>> {
  const source = fs.readFileSync(`app/api/my-cards/${path}route.ts`, "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  return vm.runInNewContext(`(async()=>{${compiled}; return exports;})()`, {
    exports: {}, require: (name: string) => { assert(name in modules, name); return modules[name]; }, process, Buffer, URL, Response, console, Date, setTimeout,
  });
}
function req(path: string, method = "GET", body?: unknown, cookie?: string, ip = "192.0.2.10") {
  return new NextRequest(`https://example.invalid/api/my-cards/${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), "x-forwarded-for": ip }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
const hash = (email: string) => crypto.createHash("sha256").update(email).digest("hex");

test("data routes require a session and use only the session identity", async () => {
  values.clear();
  const a = hash("a@example.invalid"), b = hash("b@example.invalid");
  values.set(`opencard:user:${a}`, { created_at: 1, cards: ["a-card"] });
  values.set(`opencard:user:${b}`, { created_at: 1, cards: ["b-card"] });
  const endpoints: [string, string][] = [["", "GET"], ["save/", "POST"], ["remove/", "POST"], ["delete/", "DELETE"], ["credit-use/", "POST"], ["credit-use/", "DELETE"], ["credit-uses/", "GET"], ["fna-use/", "POST"], ["fna-use/", "DELETE"], ["fna-uses/", "GET"], ["set-open-date/", "GET"], ["set-open-date/", "POST"], ["subscription-status/", "GET"], ["subscribe/", "PUT"], ["unsubscribe/", "POST"]];
  for (const [path, method] of endpoints) {
    const handler = (await route(path))[method];
    const request = req(`${path}?email=b@example.invalid`, method, method === "GET" ? undefined : { email: "b@example.invalid", card_id: "b-card" });
    assert.equal((await handler(request)).status, 401, `${method} ${path}`);
  }
  const token = sessions.createSession(a)!;
  const cookie = `${sessions.SESSION_COOKIE}=${token}`;
  const read = await (await route("" )).GET(req("?email=b@example.invalid", "GET", undefined, cookie));
  assert.deepEqual((await read.json()).cards, ["a-card"]);
  const saved = await (await route("save/")).POST(req("save/", "POST", { email: "b@example.invalid", card_id: "amex-platinum" }, cookie));
  assert.equal(saved.status, 200);
  assert.deepEqual(values.get(`opencard:user:${b}`).cards, ["b-card"]);
  await (await route("delete/")).DELETE(req("delete/?email=b@example.invalid", "DELETE", undefined, cookie));
  assert.equal(values.has(`opencard:user:${a}`), false);
  assert.equal(values.has(`opencard:user:${b}`), true);
  assert.equal(sessions.sessionHash(req("", "GET", undefined, `${sessions.SESSION_COOKIE}=${token}x`)), null);
  assert.equal(sessions.sessionHash(req("", "GET", undefined, cookie), Date.now() + 31 * 86400000), null);
});

test("verification issues session, preserves existing wallet, and link cannot be replayed", async () => {
  values.clear(); sent.length = 0;
  const h = hash("a@example.invalid");
  values.set(`opencard:user:${h}`, { created_at: 1, status: "confirmed", cards: ["existing"], email_for_send: Buffer.from("a@example.invalid".split("").reverse().join("")).toString("base64") });
  const verify = await route("verify/");
  assert.equal((await verify.POST(req("verify/", "POST", { email: " A@example.invalid " }))).status, 200);
  const token = sent[0].html.match(/token=([a-f0-9]{64})/)![1];
  const confirm = await route("verify-confirm/");
  const page = await confirm.GET(req(`verify-confirm/?token=${token}`));
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.doesNotMatch(page.headers.get("set-cookie")!, /opencard_session=/);
  assert(values.has(`opencard:pending:${token}`));
  const html = await page.text();
  const csrf = html.match(/name="csrf" value="([a-f0-9]{64})"/)![1];
  const cookie = page.headers.get("set-cookie")!.split(";")[0];
  const again = await confirm.GET(req(`verify-confirm/?token=${token}`));
  assert.equal(again.status, 200);
  assert(values.has(`opencard:pending:${token}`));
  const post = (site = "same-origin") => new NextRequest("https://example.invalid/api/my-cards/verify-confirm", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: "null", "sec-fetch-site": site }, body: new URLSearchParams({ token, csrf }).toString() });
  assert.equal((await confirm.POST(post("cross-site"))).status, 403);
  const forged = new NextRequest("https://example.invalid/api/my-cards/verify-confirm", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" }, body: new URLSearchParams({ token, csrf }).toString() });
  assert.equal((await confirm.POST(forged)).status, 403);
  assert(values.has(`opencard:pending:${token}`));
  const response = await confirm.POST(post());
  assert.equal(response.status, 303);
  assert.match(response.headers.get("set-cookie")!, /HttpOnly/i);
  assert.match(response.headers.get("set-cookie")!, /SameSite=lax/i);
  const session = (response as NextResponse).cookies.get(sessions.SESSION_COOKIE)!.value;
  assert.equal(sessions.sessionHash(req("", "GET", undefined, `${sessions.SESSION_COOKIE}=${session}`)), h);
  assert.deepEqual(values.get(`opencard:user:${h}`).cards, ["existing"]);
  assert.equal((await confirm.POST(post())).status, 400);
});

test("subscription confirmation preserves an existing wallet and legacy links", async () => {
  for (const intent of ["subscribe", undefined]) {
    values.clear();
    const h = hash("subscribe@example.invalid"), token = "a".repeat(64);
    values.set(`opencard:user:${h}`, { created_at: 1, status: "unsubscribed", cards: ["existing"] });
    values.set(`opencard:pending:${token}`, { email_hash: h, intent, cards: ["replacement"], marketing_optin: true });
    const confirm = await route("verify-confirm/");
    const page = await confirm.GET(req(`verify-confirm/?token=${token}`));
    const csrf = (await page.text()).match(/name="csrf" value="([a-f0-9]{64})"/)![1];
    const cookie = page.headers.get("set-cookie")!.split(";")[0];
    const request = new NextRequest("https://example.invalid/api/my-cards/verify-confirm", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie }, body: new URLSearchParams({ token, csrf }).toString() });
    assert.equal((await confirm.POST(request)).status, 303);
    assert.equal(values.get(`opencard:user:${h}`).status, "confirmed");
    assert.deepEqual(values.get(`opencard:user:${h}`).cards, ["existing"]);
  }
});

test("verification and subscription share per-recipient and per-IP limits", async () => {
  values.clear(); sent.length = 0;
  const verify = await route("verify/"), subscribe = await route("subscribe/");
  for (let i = 0; i < 5; i++) assert.equal((await (i === 1 ? subscribe : verify).POST(req("verify/", "POST", { email: " A@example.invalid " }, undefined, `192.0.2.${i}`))).status, 200);
  assert.equal((await subscribe.POST(req("subscribe/", "POST", { email: "a@example.invalid" }, undefined, "192.0.2.99"))).status, 429);
  assert.equal(sent.length, 5);
  values.clear();
  for (let i = 0; i < 10; i++) assert.equal((await verify.POST(req("verify/", "POST", { email: `user${i}@example.invalid` }))).status, 200);
  assert.equal((await subscribe.POST(req("subscribe/", "POST", { email: "last@example.invalid" }))).status, 429);
});

test("old unsubscribe links and one-click POST work without a session", async () => {
  values.clear();
  const h = hash("a@example.invalid"), key = `opencard:user:${h}`;
  values.set(key, { created_at: 1, status: "confirmed" });
  const unsubscribe = await route("unsubscribe/");
  assert.equal((await unsubscribe.GET(req(`unsubscribe/?hash=${h}`))).status, 200);
  assert.equal(values.get(key).status, "unsubscribed");
  values.set(key, { created_at: 1, status: "confirmed" });
  const post = new NextRequest(`https://example.invalid/api/my-cards/unsubscribe?hash=${h}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
  assert.equal((await unsubscribe.POST(post)).status, 200);
  assert.equal(values.get(key).status, "unsubscribed");
});

test("missing session secret fails closed and production cookie is secure", () => {
  const previous = process.env.MY_CARDS_SESSION_SECRET;
  delete process.env.MY_CARDS_SESSION_SECRET;
  assert.equal(sessions.createSession(hash("a@example.invalid")), null);
  assert.equal(sessions.sessionHash(req("")), null);
  process.env.MY_CARDS_SESSION_SECRET = previous;
  const original = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "production" });
  const response = new NextResponse();
  sessions.setSession(response, sessions.createSession(hash("a@example.invalid"))!);
  assert.match(response.headers.get("set-cookie")!, /Secure/i);
  Object.assign(process.env, { NODE_ENV: original });
});

test("stale Aspire usage can be read, posted, and deleted without affecting current credits", async () => {
  values.clear();
  const h = hash("aspire@example.invalid");
  values.set(`opencard:user:${h}`, { created_at: 1 });
  const cookie = `${sessions.SESSION_COOKIE}=${sessions.createSession(h)!}`;
  const body = { card_id: "amex-hilton-honors-aspire", credit_key: "global-entry-tsa-precheck", period_key: "CMY-2024", used_amount: 120 };
  const key = `opencard:user:${h}:credit_uses`;
  values.set(key, { [`${body.card_id}:${body.credit_key}:${body.period_key}`]: JSON.stringify({ used_amount: 120, used_at: "2026-01-01" }) });
  const list = await route("credit-uses/");
  assert.equal((await (await list.GET(req("credit-uses/", "GET", undefined, cookie))).json()).entries[0].credit_key, body.credit_key);
  const use = await route("credit-use/");
  assert.equal((await use.POST(req("credit-use/", "POST", body, cookie))).status, 200);
  assert.equal((await (await list.GET(req("credit-uses/", "GET", undefined, cookie))).json()).entries[0].used_amount, 120);
  assert.equal((await use.DELETE(req("credit-use/", "DELETE", body, cookie))).status, 200);
  assert.equal((await (await list.GET(req("credit-uses/", "GET", undefined, cookie))).json()).entries.length, 0);
});

test('unsubscribe routes enforce signed and legacy cutoff paths', async () => {
  const h = hash('route-signature@example.invalid');
  const routeHandler = await route('unsubscribe/');
  values.set(`opencard:user:${h}`, { status: 'confirmed' });
  const sig = unsubscribeSecurity.unsubscribeSignature(h);
  process.env.MY_CARDS_LEGACY_UNSUBSCRIBE_CUTOFF = '2000-01-01T00:00:00Z';
  try {
    assert.equal((await routeHandler.GET(req(`unsubscribe/?hash=${h}&sig=${sig}`))).status, 200);
    assert.equal((await routeHandler.GET(req(`unsubscribe/?hash=${h}&sig=${'0'.repeat(64)}`))).status, 400);
    assert.equal((await routeHandler.GET(req(`unsubscribe/?hash=${h}`))).status, 400);
    assert.equal((await routeHandler.POST(req(`unsubscribe/?hash=${h}&sig=${sig}`, 'POST'))).status, 200);
    assert.equal((await routeHandler.POST(req(`unsubscribe/?hash=${h}&sig=${'0'.repeat(64)}`, 'POST'))).status, 401);
    process.env.MY_CARDS_LEGACY_UNSUBSCRIBE_CUTOFF = '2999-01-01T00:00:00Z';
    assert.equal((await routeHandler.GET(req(`unsubscribe/?hash=${h}`))).status, 200);
  } finally { delete process.env.MY_CARDS_LEGACY_UNSUBSCRIBE_CUTOFF; }
});
