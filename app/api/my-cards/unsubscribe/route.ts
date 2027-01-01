import { NextRequest, NextResponse } from "next/server";
import { validUnsubscribeLink } from "@/lib/my-cards-unsubscribe";
import { sessionHash } from "@/lib/my-cards-session";

const Redis = (await import("@upstash/redis")).Redis;
const redis = new Redis({ url: process.env.UPSTASH_KV_REST_API_URL!, token: process.env.UPSTASH_KV_REST_API_TOKEN! });

async function unsubscribe(hash: string): Promise<boolean> {
  const key = `opencard:user:${hash}`;
  const user = await redis.hgetall(key);
  if (!user) return false;
  await redis.srem("opencard:subscribers", hash);
  await redis.hset(key, { marketing_optin: false, status: "unsubscribed", unsubscribed_at: Date.now() });
  return true;
}

// Signed links and temporarily supported legacy links also work for RFC 8058 POST.
export async function POST(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const session = sessionHash(req);
  const hash = params.get("hash") || session;
  if (!hash || !(hash === session || validUnsubscribeLink(hash, params.get("sig")))) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  try {
    await unsubscribe(hash);
    return NextResponse.json({ success: true });
  } catch { return NextResponse.json({ error: "Failed to unsubscribe" }, { status: 500 }); }
}

export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const hash = params.get("hash");
  if (!hash || !validUnsubscribeLink(hash, params.get("sig"))) return new Response("Invalid unsubscribe link.", { status: 400 });
  try {
    await unsubscribe(hash);
    return new Response("Unsubscribed from OpenCard reminders.", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch { return new Response("Failed to unsubscribe.", { status: 500 }); }
}
