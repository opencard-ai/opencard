import { sessionHash } from "@/lib/my-cards-session";
import { NextRequest, NextResponse } from "next/server";
import { resolveCardIds } from "@/lib/card-aliases";

import { normalizeCardInstances } from "@/lib/card-instances";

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
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json({
      email: typeof userData.email_for_send === "string" ? Buffer.from(userData.email_for_send, "base64").toString("utf8").split("").reverse().join("") : "",
      // Never return the hash — only card data
      cards: Array.isArray(userData.cards) ? resolveCardIds(userData.cards as string[]) : (userData.cards || []),
      card_instances: normalizeCardInstances(userData.card_instances, userData.cards),
      marketing_optin: userData.marketing_optin || false,
      created_at: userData.created_at,
    });
  } catch (err) {
    console.error("GET user error:", err);
    return NextResponse.json({ error: "Failed to fetch user" }, { status: 500 });
  }
}
