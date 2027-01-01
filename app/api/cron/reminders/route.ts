import { unsubscribeSignature } from "@/lib/my-cards-unsubscribe";
import { NextRequest, NextResponse } from "next/server";
import { activeReminderCredits, bucketCredit } from "../../../../lib/reminder-logic";
import { hiltonAnniversaryHint, hiltonEmailSection, openingMonthText, reminderInstances, type HiltonEmailHint } from "@/lib/hilton-anniversary";
import { sendEmail } from "@/lib/email";
import { resolveCardId } from "@/lib/card-aliases";
import { isCronAuthorized } from "@/lib/cron-auth";

const RedisClass = (await import("@upstash/redis")).Redis;
const redis = new RedisClass({
  url: process.env.UPSTASH_KV_REST_API_URL!,
  token: process.env.UPSTASH_KV_REST_API_TOKEN!,
}) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || "https://opencardai.com";

function isAuthorized(req: NextRequest): boolean {
  return isCronAuthorized(req.headers.get("authorization"), process.env.CRON_SECRET);
}

async function hashEmail(email: string): Promise<string> {
  const normalized = email.toLowerCase().trim();
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(normalized).digest("hex");
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.toLowerCase().trim());
}

function isReminderOptedIn(userData: Record<string, unknown>): boolean {
  const value = userData.marketing_optin;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  // Legacy subscribers created before marketing_optin was stored should still
  // receive the benefit reminders they confirmed, but only when explicitly confirmed.
  return userData.status === "confirmed";
}

// Lookup email from hash (email stored in Redis under the same user key)
async function getEmailFromHash(emailHash: string): Promise<string | null> {
  const userKey = `opencard:user:${emailHash}`;
  const userData = await redis.hgetall(userKey) as Record<string, unknown> | null;
  if (!userData) return null;
  // We stored email_hash and email_hint — reconstruct from hint (not real email, for display only)
  // For actual send, we need the real email. Since we only store hash, we can't recover it.
  // Solution: store (hash -> email) mapping separately, encrypted or access-controlled
  // For now: store real email encrypted with a server-side only key
  return (userData.email_for_send as string) || null;
}

// Better approach: store email_for_send alongside hash
// Let's rebuild: in subscribe, store both email_hash and email_for_send (encrypted)
// For simplicity: store email_for_send as a base64 of reversed email with a salt
async function encodeEmailForStorage(email: string): Promise<string> {
  // Simple obfuscation: reverse email, base64 encode
  const reversed = email.split("").reverse().join("");
  const { createHash } = await import("node:crypto");
  const salt = "opencard_email_v1";
  const hash = createHash("sha256").update(salt + reversed).digest("hex");
  return Buffer.from(reversed).toString("base64");
}

async function decodeEmailFromStorage(encoded: string): Promise<string> {
  try {
    const reversed = Buffer.from(encoded, "base64").toString("ascii");
    return reversed.split("").reverse().join("");
  } catch {
    return "";
  }
}

interface RecurringCredit {
  name: string;
  amount?: number;
  frequency: string;
  reset_type?: string;
  category: string;
  description?: string;
  is_free_night?: boolean;
  expires_at?: string;
}

interface CardData {
  card_id: string;
  instance_id?: string;
  name: string;
  annual_fee: number;
  recurring_credits?: RecurringCredit[];
}

interface OpenDateEntry {
  month?: number;
  year?: number;
  day?: number;
}
type OpenDatesMap = Record<string, OpenDateEntry>;

async function getUserOpenDates(emailHash: string): Promise<OpenDatesMap> {
  try {
    const raw = await redis.get(`opencard:user:${emailHash}:open_dates`);
    if (!raw) return {};
    if (typeof raw === "string") {
      try { return JSON.parse(raw) as OpenDatesMap; } catch { return {}; }
    }
    return (raw as OpenDatesMap) ?? {};
  } catch { return {}; }
}

function openDateForCard(map: OpenDatesMap, cardId: string): string | undefined {
  const e = map[cardId];
  if (!e || typeof e.year !== "number" || typeof e.month !== "number") return undefined;
  // user storage uses 1-indexed month; convert to ISO
  const m = String(e.month).padStart(2, "0");
  const d = String(e.day ?? 1).padStart(2, "0");
  return `${e.year}-${m}-${d}T00:00:00Z`;
}

interface UserProfile {
  email: string;
  cards: string[];
  marketing_optin: boolean;
  status?: string;
  email_for_send?: string;
  created_at: number;
}

async function getCardData(cardIds: string[]): Promise<Record<string, CardData>> {
  try {
    const ids = cardIds.map(encodeURIComponent).join(",");
    const res = await fetch(`${BASE_URL}/api/cards?ids=${ids}`, { next: { revalidate: 3600 } });
    if (!res.ok) return {};
    const payload = await res.json();
    const allCards: CardData[] = Array.isArray(payload)
      ? payload.flatMap((entry: CardData | { cards?: CardData[] }) =>
          Array.isArray((entry as { cards?: CardData[] }).cards)
            ? (entry as { cards: CardData[] }).cards
            : [entry as CardData]
        )
      : [];
    const map: Record<string, CardData> = {};
    for (const card of allCards) {
      if (cardIds.includes(card.card_id)) map[card.card_id] = card;
    }
    return map;
  } catch { return {}; }
}

/**
 * Bucket credits using lib/reminder-logic. Pure-function-driven; covers
 * monthly / quarterly / semi_annual / annual (calendar+anniversary) /
 * cardmember_year / every_4_years. Anniversary-based credits require
 * the user's per-card open_date.
 */
function getCreditsThisPeriod(cards: CardData[], openDates: OpenDatesMap, now: Date = new Date()) {
  const thisMonth: { card: CardData; credit: RecurringCredit }[] = [];
  const upcoming: { card: CardData; credit: RecurringCredit }[] = [];
  const expiringSoon: { card: CardData; credit: RecurringCredit }[] = [];

  for (const card of cards) {
    const cardOpenDate = openDateForCard(openDates, card.instance_id || card.card_id);
    for (const credit of activeReminderCredits(card.recurring_credits || [], now)) {
      const bucket = bucketCredit(
        {
          frequency: credit.frequency,
          reset_type: credit.reset_type,
          cardOpenDate,
        },
        now,
      );
      if (bucket === "thisMonth") thisMonth.push({ card, credit });
      else if (bucket === "expiringSoon") expiringSoon.push({ card, credit });
      // null → mid-period, no reminder
    }
  }
  return { thisMonth, upcoming, expiringSoon };
}

async function sendReminderEmail(to: string, subject: string, html: string): Promise<boolean> {
  try {
    const result = await sendEmail({ to, subject, html });
    if (!result.ok) {
      console.error("Failed to send reminder email", {
        provider: result.provider,
        status: result.status,
        error: result.error,
      });
    }
    return result.ok;
  } catch (err) {
    console.error("Reminder email send error:", err);
    return false;
  }
}

function buildUnsubscribeLink(emailHash: string): string {
  return `${BASE_URL}/api/my-cards/unsubscribe?hash=${emailHash}&sig=${unsubscribeSignature(emailHash)}`;
}

function buildEmailHtml(
  emailHash: string,
  cards: CardData[],
  thisMonth: { card: CardData; credit: RecurringCredit }[],
  upcoming: { card: CardData; credit: RecurringCredit }[],
  expiringSoon: { card: CardData; credit: RecurringCredit }[],
  lang: string = "en",
  hiltonHints: HiltonEmailHint[] = []
): string {
  const UNSUB_LINK = buildUnsubscribeLink(emailHash);
  const CATEGORY_LABELS: Record<string, Record<string, string>> = {
    en: { travel: "Travel", dining: "Dining", entertainment: "Entertainment", shopping: "Shopping", gas: "Gas", grocery: "Grocery", groceries: "Grocery", streaming: "Streaming", other: "Other", airline: "Airline", hotel: "Hotel", ride: "Rideshare", digital: "Digital", fitness: "Fitness", lounge: "Lounge" },
    zh: { travel: "旅遊", dining: "餐飲", entertainment: "娛樂", shopping: "購物", gas: "加油", grocery: "超市", groceries: "超市", streaming: "串流", other: "其他", airline: "航空", hotel: "飯店", ride: "叫車", digital: "數位訂閱", fitness: "健身", lounge: "貴賓室" },
    es: { travel: "Viaje", dining: "Restaurante", entertainment: "Entretenimiento", shopping: "Compras", gas: "Gasolina", grocery: "Supermercado", groceries: "Supermercado", streaming: "Streaming", other: "Otro", airline: "Aerolínea", hotel: "Hotel", ride: "Viaje compartido", digital: "Suscripción digital", fitness: "Fitness", lounge: "Sala VIP" },
  };
  const labels = CATEGORY_LABELS[lang] || CATEGORY_LABELS.en;
  const FNA_LABEL: Record<string, string> = { en: "Free Night Award", zh: "免費住宿券", es: "Noche gratis" };
  const fmtAmount = (credit: RecurringCredit) => {
    if (credit.is_free_night) return FNA_LABEL[lang] || FNA_LABEL.en;
    return credit.amount && credit.amount > 0 ? `$${credit.amount}` : "";
  };
  const catLabel = (c: string) => labels[c] || c;

  const t = (en: string, zh: string, es: string, zhCn?: string) =>
    lang === "zh-cn" ? (zhCn ?? zh) : lang === "zh" ? zh : lang === "es" ? es : en;

  let body = `<div style="font-family: -apple-system, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
    <h2 style="color: #1a1a1a; border-bottom: 2px solid #1a1a1a; padding-bottom: 8px;">
      💳 OpenCard — ${t("Your Credit Card Benefits This Month", "本月福利提醒", "Tus beneficios de este mes")}
    </h2>`;

  if (thisMonth.length > 0) {
    body += `<h3 style="color: #16a34a; margin-top: 24px;">✓ ${t("Available this month", "本月可用", "Disponible este mes")}</h3>
    <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
      <thead><tr style="background:#f8f9fa;"><th style="text-align:left;padding:8px;font-size:12px;color:#666;">${t("Card","卡片","Tarjeta")}</th><th style="text-align:left;padding:8px;font-size:12px;color:#666;">${t("Benefit","福利","Beneficio")}</th><th style="text-align:right;padding:8px;font-size:12px;color:#666;">${t("Amount","金額","Monto")}</th></tr></thead>
      <tbody>${thisMonth.map(({card,credit}) => `<tr style="border-bottom:1px solid #eee;"><td style="padding:8px;font-size:13px;color:#333;">${card.name}</td><td style="padding:8px;font-size:13px;color:#555;">${credit.name}</td><td style="padding:8px;font-size:13px;text-align:right;font-weight:600;">${fmtAmount(credit)}</td></tr>`).join("")}</tbody></table>`;
  }

  if (expiringSoon.length > 0) {
    body += `<h3 style="color:#dc2626;margin-top:24px;">⚠️ ${t("Expiring soon","即將到期","Vence pronto")}</h3>
    <p style="color:#666;font-size:13px;margin-bottom:8px;">${t("These benefits are expiring — use them before they're gone!","這些福利即將到期，還沒使用的話快把握！","¡Estas ventajas están por vencer, úsalas antes de que sea tarde!")}</p>
    <table style="width:100%;border-collapse:collapse;margin-bottom:16px;"><tbody>${expiringSoon.map(({card,credit}) => `<tr style="border-bottom:1px solid #fee2e2;background:#fef2f2;"><td style="padding:8px;font-size:13px;">${card.name}</td><td style="padding:8px;font-size:13px;">${credit.name}</td><td style="padding:8px;text-align:right;font-weight:600;color:#dc2626;">${fmtAmount(credit)}</td></tr>`).join("")}</tbody></table>`;
  }

  if (upcoming.length > 0) {
    body += `<h3 style="color:#2563eb;margin-top:24px;">📅 ${t("Upcoming","即將到來","Próximamente")}</h3>
    <table style="width:100%;border-collapse:collapse;margin-bottom:16px;"><tbody>${upcoming.map(({card,credit}) => `<tr style="border-bottom:1px solid #dbeafe;"><td style="padding:8px;font-size:13px;">${card.name}</td><td style="padding:8px;font-size:13px;">${credit.name}</td><td style="padding:8px;text-align:right;font-weight:600;">${fmtAmount(credit)}</td></tr>`).join("")}</tbody></table>`;
  }

  body += hiltonEmailSection(hiltonHints, lang, BASE_URL);

  body += `<div style="margin-top:32px;padding:16px;background:#f8f9fa;border-radius:8px;">
    <p style="font-size:12px;color:#999;margin:0;">${t("Found an error?","發現錯誤？","¿Encontraste un error?")} → <a href="mailto:opencard@opencardai.com" style="color:#666;">opencard@opencardai.com</a></p>
    <p style="font-size:11px;color:#ccc;margin:8px 0 0;">
      <a href="${UNSUB_LINK}" style="color:#999;text-decoration:underline;">${t("Unsubscribe","取消訂閱","Cancelar suscripción")}</a> · OpenCard · <a href="${BASE_URL}" style="color:#ccc;">opencardai.com</a>
    </p>
  </div></div>`;

  return body;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const subscriberHashes = (await redis.smembers("opencard:subscribers")) as unknown as string[];
    if (!subscriberHashes?.length) return NextResponse.json({ message: "No subscribers", sent: 0 });

    let sent = 0, failed = 0;
    const now = new Date();
    const slot = `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}:${now.getUTCDate() < 20 ? "early" : "late"}`;

    for (const emailHash of subscriberHashes) {
      const userKey = `opencard:user:${emailHash}`;
      const userData = await redis.hgetall(userKey) as Record<string, unknown> | null;

      if (!userData || !userData.created_at) continue;
      if (!isReminderOptedIn(userData)) continue;
      if (userData.status !== "confirmed") continue;

      // Retired card ids (merged duplicates) resolve to the canonical card.
      const instances = reminderInstances(userData).map(x => ({ ...x, card_id: resolveCardId(x.card_id) }));
      const cards = [...new Set(instances.map(x => x.card_id))];
      if (!cards.length) continue;

      // Get real email from stored encoded version
      const encodedEmail = userData.email_for_send as string;
      if (!encodedEmail) { console.warn("No email_for_send for hash:", emailHash); continue; }
      const realEmail = await decodeEmailFromStorage(encodedEmail);
      if (!isValidEmail(realEmail)) { console.warn("Invalid email for hash:", emailHash); continue; }

      const cardsMap = await getCardData(cards);
      const userCards = instances.flatMap(instance => {
        const card = cardsMap[instance.card_id];
        if (!card) return [];
        const copies = instances.filter(x => x.card_id === instance.card_id);
        const suffix = copies.length > 1 ? ` (Card #${copies.findIndex(x => x.instance_id === instance.instance_id) + 1})` : '';
        return [{ ...card, instance_id: instance.instance_id, name: card.name + suffix }];
      });
      if (!userCards.length) continue;

      const openDates = await getUserOpenDates(emailHash);
      const { thisMonth, upcoming, expiringSoon } = getCreditsThisPeriod(userCards, openDates, now);
      const hiltonHints: HiltonEmailHint[] = [];
      for (const card of userCards) {
        const opened = openDates[card.instance_id];
        const hint = hiltonAnniversaryHint(card.card_id, opened, now);
        if (!hint) continue;
        const key = `${userKey}:hilton-hint:${card.instance_id}:${hint.key}`;
        if (!await redis.get(key)) hiltonHints.push({ key, name: card.name, date: openingMonthText(opened), hint });
      }
      if (!thisMonth.length && !expiringSoon.length && !upcoming.length && !hiltonHints.length) continue;

      const subject = thisMonth.length > 0
        ? `💳 OpenCard: ${thisMonth.length} benefit${thisMonth.length > 1 ? "s" : ""} available this month`
        : expiringSoon.length ? `⚠️ OpenCard: ${expiringSoon.length} benefit${expiringSoon.length > 1 ? "s" : ""} expiring soon`
        : upcoming.length ? `💳 OpenCard: ${upcoming.length} upcoming benefits`
        : "💳 OpenCard: Hilton anniversary check";

      const locale = typeof userData.locale === 'string' ? userData.locale : typeof userData.lang === 'string' ? userData.lang : 'en';
      const html = buildEmailHtml(emailHash, userCards, thisMonth, upcoming, expiringSoon, locale, hiltonHints);
      // Reserve the existing twice-monthly delivery slot BEFORE contacting the provider.
      // Leave uncertain/failed attempts reserved for review: never blindly resend after a timeout.
      const deliveryKey = `${userKey}:reminder-delivery:${slot}`;
      if (!await redis.set(deliveryKey, 'pending', { nx: true, ex: 45 * 86400 })) continue;
      if (await sendReminderEmail(realEmail, subject, html)) {
        await redis.set(deliveryKey, 'sent', { ex: 45 * 86400 });
        for (const hint of hiltonHints) await redis.set(hint.key, 'sent', { ex: 400 * 86400 });
        sent++;
      } else {
        await redis.set(deliveryKey, 'needs_review', { ex: 45 * 86400 });
        failed++;
      }
      await new Promise(r => setTimeout(r, 100));
    }

    return NextResponse.json({ sent, failed, total: subscriberHashes.length });
  } catch (err) { console.error("Cron error:", err); return NextResponse.json({ error: "Cron failed" }, { status: 500 }); }
}
