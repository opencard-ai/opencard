import { createHash } from "node:crypto";
import type { Redis } from "@upstash/redis";

/** Shared fixed windows across verify and subscribe; Redis increments are atomic. */
export async function emailRequestAllowed(redis: Redis, request: Request, normalizedEmail: string, mode: "email" | "update" = "email"): Promise<boolean> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "unknown";
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const now = Date.now();
  const hour = Math.floor(now / 3600000);
  const day = Math.floor(now / 86400000);
  try {
    const pipeline = redis.pipeline();
    const ipKey = `opencard:ratelimit:my-cards:${mode}:ip:${hash(ip)}:${hour}`;
    const emailKey = `opencard:ratelimit:my-cards:${mode}:recipient:${hash(normalizedEmail)}:${day}`;
    pipeline.incr(ipKey).expire(ipKey, 7200, "NX").incr(emailKey).expire(emailKey, 172800, "NX");
    const result = await pipeline.exec();
    return Number(result[0]) <= (mode === "email" ? 10 : 200) && Number(result[2]) <= (mode === "email" ? 3 : 300);
  } catch { return false; }
}
