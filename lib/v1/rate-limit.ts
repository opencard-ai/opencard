/**
 * Per-key fixed-window limiter for /api/v1 (per-instance, in-memory).
 * Separate from lib/rate-limit.ts so the existing IP limiter is untouched and
 * no module-level timer keeps test processes alive. Cross-instance store is a KC decision.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function v1RateLimit(key: string, max: number, windowMs: number, now = Date.now()) {
  if (buckets.size > 10000) {
    for (const [k, v] of buckets) if (now > v.resetAt) buckets.delete(k);
  }
  let entry = buckets.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  entry.count++;
  return {
    allowed: entry.count <= max,
    remaining: Math.max(0, max - entry.count),
    resetAt: entry.resetAt,
  };
}

export function resetV1RateLimitForTesting(): void {
  buckets.clear();
}

/** Shared atomic fixed-window limit; falls back to the local instance on failure. */
export async function sharedV1RateLimit(key: string, max: number, windowMs: number) {
  const { createHash } = await import("node:crypto");
  const url = process.env.UPSTASH_KV_REST_API_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_KV_REST_API_TOKEN || process.env.KV_REST_API_TOKEN;
  const now = Date.now();
  if (url && token) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { Redis } = await import("@upstash/redis");
      const bucket = Math.floor(now / windowMs);
      const resetAt = (bucket + 1) * windowMs;
      const redisKey = `opencard:ratelimit:v1:${createHash("sha256").update(key).digest("hex")}:${bucket}`;
      const redis = new Redis({ url, token, retry: false });
      const script = "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return n";
      const count = Number(await Promise.race([redis.eval(script, [redisKey], [Math.ceil(windowMs / 1000) + 60]), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 1000); })]));
      if (!Number.isSafeInteger(count) || count < 1) throw new Error("invalid count");
      return { allowed: count <= max, remaining: Math.max(0, max - count), resetAt };
    } catch { /* Enforce a per-instance limit if Redis is unavailable. */ }
    finally { if (timer) clearTimeout(timer); }
  }
  return v1RateLimit(key, max, windowMs, now);
}
