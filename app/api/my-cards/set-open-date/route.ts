import { sessionHash } from "@/lib/my-cards-session";
import { NextRequest, NextResponse } from "next/server";

const Redis = (await import("@upstash/redis")).Redis;

// Lazy initialization to avoid module load errors
function getRedis() {
  const url = process.env.UPSTASH_KV_REST_API_URL;
  const token = process.env.UPSTASH_KV_REST_API_TOKEN;
  if (!url || !token) {
    throw new Error("Missing UPSTASH_KV_REST_API_URL or UPSTASH_KV_REST_API_TOKEN");
  }
  return new Redis({ url, token });
}

const USER_PREFIX = "opencard:user:";

export async function POST(req: NextRequest) {
  const emailHash = sessionHash(req);
  if (!emailHash) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  let redis;
  try {
    redis = getRedis();
  } catch (err: any) {
    console.error("Redis init failed:", err.message);
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
  }
  
  try {
    const { card_id, month, year } = await req.json();
    if (!card_id) {
      return NextResponse.json({ error: "card_id required" }, { status: 400 });
    }
    if (month === undefined || !year) {
      return NextResponse.json({ error: "month and year required" }, { status: 400 });
    }
    const openDatesKey = `${USER_PREFIX}${emailHash}:open_dates`;
    
    const existing = await redis.get(openDatesKey);
    const dates: { [key: string]: any } = existing ? existing : {}; // Add type annotation
    
    dates[card_id] = { month: Number(month), year: Number(year), updated_at: Date.now() };
    
    await redis.set(openDatesKey, JSON.stringify(dates));

    return NextResponse.json({ success: true, card_id, month, year });
  } catch (err: any) {
    console.error("set-open-date error:", err);
    return NextResponse.json({ error: "Failed to set open date" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const emailHash = sessionHash(req);
  if (!emailHash) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  let redis;
  try {
    redis = getRedis();
  } catch (err: any) {
    console.error("Redis init failed:", err.message);
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
  }
  
  try {
    const openDatesKey = `${USER_PREFIX}${emailHash}:open_dates`;
    
    const existing = await redis.get(openDatesKey);
    const dates: { [key: string]: any } = existing ? existing : {}; // Add type annotation

    return NextResponse.json({ open_dates: dates });
  } catch (err: any) {
    console.error("get-open-dates error:", err);
    return NextResponse.json({ error: "Failed to fetch open dates" }, { status: 500 });
  }
}
