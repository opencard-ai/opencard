/** First-party aggregate counts only. Never persist request headers or queries. */
export const AI_SOURCES = ["chatgpt", "perplexity", "claude", "gemini", "copilot", "you", "phind"] as const;
export type AiSource = typeof AI_SOURCES[number];
const HOSTS: Record<string, AiSource> = {
  "chatgpt.com": "chatgpt", "chat.openai.com": "chatgpt",
  "perplexity.ai": "perplexity", "claude.ai": "claude",
  "gemini.google.com": "gemini", "copilot.microsoft.com": "copilot",
  "you.com": "you", "phind.com": "phind",
};
function classify(value: string | null, aliases: boolean): AiSource | null {
  if (!value || value.length > 2048) return null;
  const source = value.trim().toLowerCase();
  if (aliases && (AI_SOURCES as readonly string[]).includes(source)) return source as AiSource;
  try {
    const url = new URL(source.includes("://") ? source : `https://${source}`);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^www\./, "");
    return Object.hasOwn(HOSTS, host) ? HOSTS[host] : null;
  } catch { return null; }
}
/** Explicit campaign attribution wins when both are recognized; count once. */
export function classifyAiSource(referer: string | null, utmSource: string | null): AiSource | null {
  return classify(utmSource, true) ?? classify(referer, false);
}

const STATIC_ROUTES = new Set(["", "cards", "guides", "compare", "best", "find", "about", "contact", "privacy", "terms", "methodology", "developers", "elevated-offers", "benefit-expiration-tracker", "my-cards", "stay", "stay/saved", "stay/how-we-rank"]);
/** Restrict to public route shapes; reject encoded, personal or junk segments. */
export function normalizeLandingPath(input: string): string | null {
  const path = input.split(/[?#]/, 1)[0].replace(/\/+$/, "");
  if (path.length > 160 || /[%@.\\\s\x00-\x1f]/.test(path)) return null;
  const match = path.match(/^\/(en|zh|zh-cn|es)(?:\/(.*))?$/);
  if (!match) return null;
  const route = match[2] ?? "";
  if (STATIC_ROUTES.has(route)) return path;
  if (!/^(cards|guides|best|stay\/hotel)\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(route)) return null;
  if (route.replace(/\D/g, "").length >= 7 || /[a-f0-9]{16}|(?:email|phone|ssn|token|password|session|user)-/i.test(route)) return null;
  return path;
}

export interface AiCounterStore {
  hincrby(key: string, field: string, increment: number): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, unknown> | null>;
}
type RedisEnv = { UPSTASH_KV_REST_API_URL?: string; UPSTASH_KV_REST_API_TOKEN?: string };
/** Lazy construction keeps missing env harmless and imports free of connections. */
export async function aiCounterStore(env: RedisEnv = {
  UPSTASH_KV_REST_API_URL: process.env.UPSTASH_KV_REST_API_URL,
  UPSTASH_KV_REST_API_TOKEN: process.env.UPSTASH_KV_REST_API_TOKEN,
}): Promise<AiCounterStore | null> {
  if (!env.UPSTASH_KV_REST_API_URL || !env.UPSTASH_KV_REST_API_TOKEN) return null;
  const { Redis } = await import("@upstash/redis");
  return new Redis({ url: env.UPSTASH_KV_REST_API_URL, token: env.UPSTASH_KV_REST_API_TOKEN, retry: false });
}
export function aiCounterKey(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) throw new Error("Expected YYYY-MM-DD");
  return `opencard:ai-referrers:${day}`;
}
export type CounterFactory = () => Promise<AiCounterStore | null>;
export async function incrementAiVisit(source: AiSource, path: string, getStore: CounterFactory = aiCounterStore, now = new Date()): Promise<void> {
  try {
    if (!(AI_SOURCES as readonly string[]).includes(source) || normalizeLandingPath(path) !== path) return;
    const store = await getStore();
    await store?.hincrby(aiCounterKey(now.toISOString().slice(0, 10)), `${source}:${path}`, 1);
  } catch (err) {
    try {
      // Client messages may contain credentials; log only source and error type.
      const name = err instanceof Error && typeof err.name === "string" ? err.name : typeof err;
      console.error(`[ai-referrers] increment failed: source=${source} errorType=${name}`);
    } catch {
      // Logging must also fail open.
    }
  }
}

/** GET documents only: avoid prefetches, RSC navigations, HEAD and internal renders. */
export function trackAiRequest(
  request: { method: string; headers: Headers; url: string },
  event: { waitUntil(promise: Promise<unknown>): void },
  getStore: CounterFactory = aiCounterStore,
): void {
  if (request.method !== "GET" || request.headers.has("rsc") || request.headers.has("next-router-prefetch") ||
      request.headers.get("purpose") === "prefetch" || request.headers.get("sec-purpose")?.includes("prefetch") ||
      request.headers.get("x-opencard-removed-render") === "1") return;
  const url = new URL(request.url);
  const source = classifyAiSource(request.headers.get("referer"), url.searchParams.get("utm_source"));
  const path = normalizeLandingPath(url.pathname);
  // Locale redirects are counted at their final destination, not twice.
  if (source && path) event.waitUntil(incrementAiVisit(source, path, getStore));
}

export async function readAiCounts(day: string, getStore: CounterFactory = aiCounterStore) {
  const key = aiCounterKey(day);
  const store = await getStore();
  if (!store) throw new Error("AI counters unavailable");
  const counts = await store.hgetall(key) ?? {};
  return Object.entries(counts).flatMap(([field, count]) => {
    const colon = field.indexOf(":");
    const source = field.slice(0, colon);
    const path = field.slice(colon + 1);
    if (!(AI_SOURCES as readonly string[]).includes(source) || normalizeLandingPath(path) !== path || !Number.isSafeInteger(Number(count)) || Number(count) < 0) return [];
    return [{ day, source, path, visits: Number(count) }];
  }).sort((a, b) => b.visits - a.visits || a.source.localeCompare(b.source) || a.path.localeCompare(b.path));
}
