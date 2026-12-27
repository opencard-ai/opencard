import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSession, setSession } from "@/lib/my-cards-session";

const Redis = (await import("@upstash/redis")).Redis;
const redis = new Redis({ url: process.env.UPSTASH_KV_REST_API_URL!, token: process.env.UPSTASH_KV_REST_API_TOKEN! });
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || "https://opencardai.com";

const CSRF_COOKIE = "opencard_verify_csrf";
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const validToken = (token: string | null): token is string => Boolean(token && /^[a-f0-9]{64}$/.test(token));

function csrfValue(token: string, nonce: string, secret: string) {
  return createHmac("sha256", secret).update(`verify:${token}:${nonce}`).digest("hex");
}

export async function GET(req: NextRequest) {
  const token = new URL(req.url).searchParams.get("token");
  if (!validToken(token)) return new Response("Invalid verification link", { status: 400, headers });
  const secret = process.env.MY_CARDS_SESSION_SECRET;
  if (!secret) return new Response("Service unavailable", { status: 503, headers });
  const nonce = randomBytes(32).toString("hex");
  const csrf = csrfValue(token, nonce, secret);
  const response = new NextResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Confirm My Cards</title></head><body style="font-family:Arial,sans-serif;max-width:520px;margin:64px auto;padding:0 24px;color:#222"><h1>Confirm My Cards</h1><p>Press confirm to verify your email and continue to My Cards.</p><form method="post" action="/api/my-cards/verify-confirm"><input type="hidden" name="token" value="${token}"><input type="hidden" name="csrf" value="${csrf}"><button type="submit" style="background:#222;color:white;border:0;border-radius:6px;padding:12px 24px;cursor:pointer">Confirm</button></form></body></html>`, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff" } });
  response.cookies.set(CSRF_COOKIE, nonce, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/api/my-cards/verify-confirm", maxAge: 600 });
  return response;
}

export async function POST(req: NextRequest) {
  const secret = process.env.MY_CARDS_SESSION_SECRET;
  if (!secret) return new Response("Service unavailable", { status: 503, headers });
  if (req.headers.get("sec-fetch-site") === "cross-site") return new Response("Forbidden", { status: 403, headers });
  let form: FormData;
  try { form = await req.formData(); } catch { return new Response("Invalid request", { status: 400, headers }); }
  const token = form.get("token"), csrf = form.get("csrf"), nonce = req.cookies.get(CSRF_COOKIE)?.value;
  if (typeof token !== "string" || !validToken(token) || typeof csrf !== "string" || !/^[a-f0-9]{64}$/.test(csrf) || !nonce || !/^[a-f0-9]{64}$/.test(nonce) || !timingSafeEqual(Buffer.from(csrf, "hex"), Buffer.from(csrfValue(token, nonce, secret), "hex"))) {
    return new Response("Forbidden", { status: 403, headers });
  }
  try {
    // Atomic consumption prevents replay. Old pending links have no intent and retain subscription semantics.
    const pending = await redis.getdel<unknown>(`opencard:pending:${token}`);
    if (!pending) return new Response("This verification link has expired or was already used.", { status: 400, headers });
    const data = typeof pending === "string" ? JSON.parse(pending) : pending as Record<string, unknown>;
    const hash = data.email_hash;
    if (typeof hash !== "string") return new Response("Invalid verification link", { status: 400, headers });
    const session = createSession(hash);
    if (!session) return new Response("Service unavailable", { status: 503, headers });
    const key = `opencard:user:${hash}`;
    const existing = await redis.hgetall(key) as Record<string, unknown> | null;
    const subscribe = data.intent !== "login";
    if (!existing?.created_at) {
      await redis.hset(key, {
        email_hash: hash, email_for_send: data.email_for_send, email_hint: data.email_hint || "",
        ...(subscribe && Array.isArray(data.cards) ? { cards: data.cards } : {}),
        ...(subscribe && Array.isArray(data.card_instances) ? { card_instances: data.card_instances } : {}),
        marketing_optin: subscribe && Boolean(data.marketing_optin),
        status: subscribe ? "confirmed" : "unsubscribed", created_at: Date.now(), updated_at: Date.now(),
      });
    } else if (subscribe && (data.intent === "subscribe" || existing.status !== "confirmed")) {
      // Never replace an existing wallet with data submitted before verification.
      await redis.hset(key, { status: "confirmed", marketing_optin: Boolean(data.marketing_optin), updated_at: Date.now() });
    }
    if (subscribe) await redis.sadd("opencard:subscribers", hash);
    const response = NextResponse.redirect(new URL("/en/my-cards", BASE_URL), 303);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    setSession(response, session);
    return response;
  } catch {
    return new Response("Verification failed. Please request another link.", { status: 500, headers });
  }
}
