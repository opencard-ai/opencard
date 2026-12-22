import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";

export type PublicRoute = "mcp" | "cards" | "public-cards" | "public-card-detail" | "public-welcome-offers";

/** Count every handled origin hit, including rejected hits and requests without an IP. */
export async function publicApiLimit(request: Request, route: PublicRoute): Promise<number | null> {
  const url = process.env.UPSTASH_KV_REST_API_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_KV_REST_API_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const now = Date.now();
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim()
    || request.headers.get("cf-connecting-ip")?.trim();
  const dailyKey = `opencard:api-calls:${route}:${new Date(now).toISOString().slice(0, 10)}`;
  const minute = Math.floor(now / 60000);
  const rateKey = ip && `opencard:ratelimit:public-api:${route === "mcp" ? "mcp" : "cards"}:${createHash("sha256").update(ip).digest("hex")}:${minute}`;
  try {
    const redis = new Redis({ url, token, retry: false });
    const pipeline = redis.pipeline();
    pipeline.incr(dailyKey).expire(dailyKey, 90 * 86400, "NX");
    if (rateKey) pipeline.incr(rateKey).expire(rateKey, 120, "NX");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        pipeline.exec(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 1000); }),
      ]);
      if (rateKey && Number(result[2]) > 60) return Math.max(1, Math.ceil(((minute + 1) * 60000 - now) / 1000));
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    // Missing or unavailable Redis must never block the public API.
  }
  return null;
}

export async function publicApiRejection(request: Request, route: PublicRoute, headers: Record<string, string> = {}): Promise<Response | null> {
  const retry = await publicApiLimit(request, route);
  if (retry === null) return null;
  const body = route === "mcp" && request.method === "POST"
    ? { jsonrpc: "2.0", error: { code: -32000, message: "Rate limit exceeded" }, id: null }
    : { error: "Rate limit exceeded" };
  return Response.json(body, { status: 429, headers: { ...headers, "Cache-Control": "no-store", "Retry-After": String(retry) } });
}
