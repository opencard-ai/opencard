import { sessionHash } from "@/lib/my-cards-session";
import { NextRequest, NextResponse } from "next/server";

const Redis = (await import("@upstash/redis")).Redis;

const redis = new Redis({
  url: process.env.UPSTASH_KV_REST_API_URL!,
  token: process.env.UPSTASH_KV_REST_API_TOKEN!,
});

const USER_PREFIX = "opencard:user:";

/**
 * DELETE /api/my-cards/delete?email=xxx
 * Permanently deletes all user data. GDPR/CCPA compliant.
 */
export async function DELETE(req: NextRequest) {
  const emailHash = sessionHash(req);
  if (!emailHash) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  try {
    const userKey = `${USER_PREFIX}${emailHash}`;

    await redis.del(userKey);
    await redis.srem("opencard:subscribers", emailHash);

    return NextResponse.json({ success: true, message: "All data deleted" });
  } catch (err) {
    console.error("Delete user error:", err);
    return NextResponse.json({ error: "Failed to delete user" }, { status: 500 });
  }
}
