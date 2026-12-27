import { sessionHash } from "@/lib/my-cards-session";
import { NextRequest, NextResponse } from "next/server";

const Redis = (await import("@upstash/redis")).Redis;

const redis = new Redis({
  url: process.env.UPSTASH_KV_REST_API_URL!,
  token: process.env.UPSTASH_KV_REST_API_TOKEN!,
});

const USER_PREFIX = "opencard:user:";

export async function GET(req: NextRequest) {
  const emailHash = sessionHash(req);
  if (!emailHash) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  try {
    const userKey = `${USER_PREFIX}${emailHash}`;
    const userData = await redis.hgetall(userKey) as Record<string, unknown> | null;

    if (!userData || !userData.created_at) {
      return NextResponse.json({ subscribed: false });
    }

    return NextResponse.json({
      subscribed: userData.status === "confirmed",
      card_count: ((userData.cards as string[]) || []).length,
      created_at: userData.created_at,
    });
  } catch (err) {
    console.error("Subscription status error:", err);
    return NextResponse.json({ error: "Failed to check status" }, { status: 500 });
  }
}
