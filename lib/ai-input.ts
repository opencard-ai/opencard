import { getAllCards } from "@/lib/cards";
import type { UserPreferences } from "@/lib/recommend";

export const BODY_LIMIT = 1024 * 1024;
export const MESSAGE_LIMIT = 4000;
export const HISTORY_LIMIT = 10;
export const CARD_LIMIT = 50;
export type Message = { role: "user" | "assistant"; content: string };

export async function readAiBody(req: Request): Promise<Record<string, unknown>> {
  const length = req.headers.get("content-length");
  if (length && /^\d+$/.test(length) && Number(length) > BODY_LIMIT) throw new Error("size");
  const reader = req.body?.getReader();
  if (!reader) throw new Error("invalid");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > BODY_LIMIT) { await reader.cancel().catch(() => {}); throw new Error("size"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid");
  return body as Record<string, unknown>;
}

export function textField(value: unknown, limit: number): string {
  return typeof value === "string" ? value.slice(0, limit) : "";
}
export function localeField(value: unknown): "en" | "zh" | "zh-cn" | "es" {
  return value === "zh" || value === "zh-cn" || value === "es" ? value : "en";
}
export function messageField(value: unknown): string {
  if (typeof value !== "string") return "";
  if (value.length > MESSAGE_LIMIT) throw new Error("message");
  return value;
}
export function historyField(value: unknown): Message[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("invalid");
  // Validate all shapes, then trim only the retained history contents.
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("invalid");
    const item = entry as Record<string, unknown>;
    if ((item.role !== "user" && item.role !== "assistant") || typeof item.content !== "string") throw new Error("invalid");
  }
  return value.slice(-HISTORY_LIMIT).map((item: Message) => ({ role: item.role, content: item.content.slice(0, MESSAGE_LIMIT) }));
}
export function cardsField(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const known = new Set(getAllCards().map(c => c.card_id));
  return [...new Set(value.filter((id): id is string => typeof id === "string" && known.has(id)))].slice(0, CARD_LIMIT);
}
export function preferencesField(value: unknown, existingCards: string[]): (UserPreferences & { locale: string }) | null {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("invalid");
  const p = value as Record<string, unknown>;
  const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 100).slice(0, 20) : [];
  const number = (v: unknown, max: number) => typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : undefined;
  // The scoring code accepts missing values although UserPreferences marks them required.
  return { rewardTypes: strings(p.rewardTypes), topCategories: strings(p.topCategories), annualFeeTolerance: number(p.annualFeeTolerance, 100000) as number, travelFrequency: number(p.travelFrequency, 5) as number, creditScore: textField(p.creditScore, 100), preferredIssuer: textField(p.preferredIssuer, 100), internationalUse: p.internationalUse === true, currentCards: existingCards.length ? existingCards : cardsField(p.currentCards), locale: localeField(p.locale) };
}
