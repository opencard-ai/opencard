import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { Redis } from "@upstash/redis";

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 20;
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

// Canonicalize IPv6 by expanding its compressed groups, then keep the /64.
export function normalizeIp(input: string): string {
  const ip = input.trim().toLowerCase();
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return "unknown";
  // IPv4-mapped addresses should share their IPv4 bucket.
  if (ip.includes(".")) {
    const tail = ip.slice(ip.lastIndexOf(":") + 1);
    if (ip.startsWith("::ffff:") && isIP(tail) === 4) return tail;
    return "unknown";
  }
  const parts = ip.split("::");
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts[1] ? parts[1].split(":") : [];
  const groups = parts.length === 2 ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  if (groups.slice(0, 5).every(group => parseInt(group, 16) === 0) && parseInt(groups[5], 16) === 0xffff) {
    const high = parseInt(groups[6], 16);
    const low = parseInt(groups[7], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return groups.slice(0, 4).map(group => group.padStart(4, "0")).join(":") + "::/64";
}
export function getClientIp(req: Request): string {
  return req.headers.get("x-vercel-forwarded-for")?.split(",").at(-1)?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
}
function localLimit(key: string, now: number) {
  for (const [k, entry] of rateLimitMap) if (entry.resetAt <= now) rateLimitMap.delete(k);
  let entry = rateLimitMap.get(key);
  if (!entry) { entry = { count: 0, resetAt: now + WINDOW_MS }; rateLimitMap.set(key, entry); }
  entry.count++;
  return { allowed: entry.count <= MAX_REQUESTS, remaining: Math.max(0, MAX_REQUESTS - entry.count), resetAt: entry.resetAt };
}
export async function rateLimit(ip: string) {
  const now = Date.now();
  const hash = createHash("sha256").update(normalizeIp(ip)).digest("hex");
  const url = process.env.UPSTASH_KV_REST_API_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_KV_REST_API_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    const minute = Math.floor(now / WINDOW_MS);
    const resetAt = (minute + 1) * WINDOW_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const redis = new Redis({ url, token, retry: false });
      const key = `opencard:ratelimit:ai:${hash}:${minute}`;
      const script = "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], 120) end; return n";
      const result = await Promise.race([redis.eval(script, [key], []), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 1000); })]);
      const count = Number(result);
      if (!Number.isFinite(count) || count < 1) throw new Error("invalid count");
      return { allowed: count <= MAX_REQUESTS, remaining: Math.max(0, MAX_REQUESTS - count), resetAt };
    } catch {
      // Redis errors and timeouts retain a per-instance limit for availability.
    } finally { if (timer) clearTimeout(timer); }
  }
  return localLimit(hash, now);
}
export { v1RateLimit as rateLimitApiKey } from "./v1/rate-limit";
