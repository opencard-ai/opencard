import { sessionHash } from "@/lib/my-cards-session";
import { normalizeCardInstances, addCardInstance, type UserCardInstance } from "@/lib/card-instances";
import { NextRequest, NextResponse } from "next/server";

const Redis = (await import("@upstash/redis")).Redis;

const redis = new Redis({
  url: process.env.UPSTASH_KV_REST_API_URL!,
  token: process.env.UPSTASH_KV_REST_API_TOKEN!,
});

const USER_PREFIX = "opencard:user:";

// Validate card_id format: lowercase, hyphen, alphanumeric only
function isValidCardId(cardId: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,60}$/.test(cardId);
}

export async function POST(req: NextRequest) {
  const emailHash = sessionHash(req);
  if (!emailHash) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  try {
    const { card_id, nickname, last4 } = await req.json();
    if (!card_id || !isValidCardId(card_id)) {
      return NextResponse.json({ error: "Invalid card_id" }, { status: 400 });
    }
    const userKey = `${USER_PREFIX}${emailHash}`;

    const userData = await redis.hgetall(userKey) as Record<string, unknown> | null;
    if (!userData || !userData.created_at) {
      return NextResponse.json({ error: "User not subscribed" }, { status: 404 });
    }

    const instances = normalizeCardInstances(userData.card_instances, userData.cards);
    const now = Date.now();
    const instance: UserCardInstance = {
      instance_id: addCardInstance([], card_id)[0].instance_id,
      card_id,
      ...(typeof nickname === "string" && nickname.trim() ? { nickname: nickname.trim().slice(0, 80) } : {}),
      ...(typeof last4 === "string" && /^\d{1,4}$/.test(last4.trim()) ? { last4: last4.trim().slice(-4) } : {}),
      created_at: now,
      status: "active",
    };
    const updatedInstances = [...instances, instance];
    const updatedCards = [...new Set(updatedInstances.map((x) => x.card_id))];

    await redis.hset(userKey, {
      cards: updatedCards,
      card_instances: updatedInstances,
      updated_at: now,
    });

    return NextResponse.json({ success: true, cards: updatedCards, card_instances: updatedInstances, instance });
  } catch (err) {
    console.error("Save card error:", err);
    return NextResponse.json({ error: "Failed to save card" }, { status: 500 });
  }
}
