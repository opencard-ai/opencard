import { aiCounterKey, type AiCounterStore } from "./ai-referrers";

export const APPLY_CLICK_TTL_SECONDS = 400 * 24 * 60 * 60;
export interface ApplyCounterStore extends AiCounterStore {
  expire(key: string, seconds: number): Promise<unknown>;
}
export type ApplyCounterFactory = () => Promise<ApplyCounterStore | null>;

/** Strict public card ids only; never accept encoded or personal segments. */
export function isApplyCardId(value: string): boolean {
  return value.length <= 120 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) &&
    value.replace(/\D/g, "").length < 7 &&
    !/[a-f0-9]{16}|(?:email|phone|ssn|token|password|session|user)-/i.test(value);
}

/** Lazy, connection-free import; no environment files are loaded. */
export async function applyCounterStore(): Promise<ApplyCounterStore | null> {
  const url = process.env.UPSTASH_KV_REST_API_URL;
  const token = process.env.UPSTASH_KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const { Redis } = await import("@upstash/redis");
  return new Redis({ url, token, retry: false });
}
export function applyCounterKey(day: string): string {
  aiCounterKey(day); // Identical date validation, without changing AI keys or TTL.
  return `opencard:apply-clicks:${day}`;
}

/** Only the UTC day and validated card id reach Redis. Logging also fails open. */
export async function incrementApplyClick(cardId: string, getStore: ApplyCounterFactory = applyCounterStore, now = new Date()): Promise<void> {
  if (!isApplyCardId(cardId)) return;
  try {
    const key = applyCounterKey(now.toISOString().slice(0, 10));
    const store = await getStore();
    if (!store) return;
    await store.hincrby(key, cardId, 1);
    await store.expire(key, APPLY_CLICK_TTL_SECONDS);
  } catch (err) {
    try {
      const name = err instanceof Error && typeof err.name === "string" ? err.name : typeof err;
      console.error(`[apply-clicks] increment failed: card_id=${cardId} errorType=${name}`);
    } catch { /* Logging must also fail open. */ }
  }
}

export async function readApplyCounts(day: string, getStore: ApplyCounterFactory = applyCounterStore) {
  const key = applyCounterKey(day);
  const store = await getStore();
  if (!store) throw new Error("Apply counters unavailable");
  const counts = await store.hgetall(key) ?? {};
  return Object.entries(counts).flatMap(([card_id, count]) => {
    if (!isApplyCardId(card_id) || (typeof count !== "number" && typeof count !== "string") ||
        (typeof count === "string" && !/^\d+$/.test(count)) ||
        !Number.isSafeInteger(Number(count)) || Number(count) < 0) return [];
    return [{ day, card_id, clicks: Number(count) }];
  }).sort((a, b) => b.clicks - a.clicks || a.card_id.localeCompare(b.card_id));
}
