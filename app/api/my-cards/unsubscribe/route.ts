import { NextRequest, NextResponse } from "next/server";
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

// Legacy emails contain an unsigned hash. Accept it only for unsubscribe, including RFC 8058 POST.
export async function POST(req: NextRequest) {
  const hash = new URL(req.url).searchParams.get("hash") || sessionHash(req);
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  try {
    await unsubscribe(hash);
    return NextResponse.json({ success: true });
  } catch { return NextResponse.json({ error: "Failed to unsubscribe" }, { status: 500 }); }
}

export async function GET(req: NextRequest) {
  const hash = new URL(req.url).searchParams.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return new Response("Invalid unsubscribe link.", { status: 400 });
  try {
    if (!await unsubscribe(hash)) return new Response("Subscription not found.", { status: 404 });
    return new Response("Unsubscribed from OpenCard reminders.", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch { return new Response("Failed to unsubscribe.", { status: 500 }); }
}
