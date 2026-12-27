import { NextRequest, NextResponse } from "next/server";
import { createSession, setSession } from "@/lib/my-cards-session";

const Redis = (await import("@upstash/redis")).Redis;
const redis = new Redis({ url: process.env.UPSTASH_KV_REST_API_URL!, token: process.env.UPSTASH_KV_REST_API_TOKEN! });
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || "https://opencardai.com";

export async function GET(req: NextRequest) {
  const token = new URL(req.url).searchParams.get("token");
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return new Response("Invalid verification link", { status: 400 });
  if (!process.env.MY_CARDS_SESSION_SECRET) return new Response("Service unavailable", { status: 503 });
  try {
    // Atomic consumption prevents replay. Old pending links have no intent and retain subscription semantics.
    const pending = await redis.getdel<unknown>(`opencard:pending:${token}`);
    if (!pending) return new Response("This verification link has expired or was already used.", { status: 400 });
    const data = typeof pending === "string" ? JSON.parse(pending) : pending as Record<string, unknown>;
    const hash = data.email_hash;
    if (typeof hash !== "string") return new Response("Invalid verification link", { status: 400 });
    const session = createSession(hash);
    if (!session) return new Response("Service unavailable", { status: 503 });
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
    return new Response("Verification failed. Please request another link.", { status: 500 });
  }
}
