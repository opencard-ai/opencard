import { publicApiRejection } from "@/lib/public-api-rate-limit";
import { getAllCards } from "@/lib/cards";
import { resolveCardId } from "@/lib/card-aliases";
import { NextResponse } from "next/server";
import { toPublicCardRecord, toPublicWelcomeOffer } from "@/lib/public-card";

export const dynamic = "force-dynamic";

const cacheHeaders = { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=3600" };
const noStore = { "Cache-Control": "no-store" };
const cachedJson = (data: unknown) => NextResponse.json(data, { headers: cacheHeaders });

export async function GET(request: Request) {
  const rejection = await publicApiRejection(request, "cards");
  if (rejection) return rejection;
  const { searchParams } = new URL(request.url);
  // Preserve the legacy shape: grouped by default, flat records for summary=1.
  const summary = searchParams.get("summary") === "1";
  const issuer = searchParams.get("issuer");
  const cardId = searchParams.get("card_id");
  const idsParam = searchParams.get("ids");
  const validId = /^[a-z0-9][a-z0-9-]{0,80}$/;
  if (cardId !== null && !validId.test(cardId)) {
    return NextResponse.json({ error: "Invalid card_id" }, { status: 400, headers: noStore });
  }
  if (searchParams.has("summary") && !["0", "1"].includes(searchParams.get("summary")!)) {
    return NextResponse.json({ error: "summary must be 0 or 1" }, { status: 400, headers: noStore });
  }
  if (idsParam !== null && idsParam.split(",").some(id => !validId.test(id.trim()))) {
    return NextResponse.json({ error: "ids must contain comma-separated card IDs" }, { status: 400, headers: noStore });
  }
  const cards = getAllCards();
  if (cards.length === 0) {
    return NextResponse.json({ error: "Card catalog unavailable" }, { status: 503, headers: noStore });
  }

  // Filter by card_id if provided - always returns full data
  if (cardId) {
    const canonicalId = resolveCardId(cardId);
    const card = cards.find(c => c.card_id === canonicalId);
    if (!card) {
      return NextResponse.json({ error: "Card not found" }, { status: 404, headers: noStore });
    }
    return cachedJson(toPublicCardRecord(card));
  }

  // Multi-id batch: returns full data only for the listed comma-separated ids.
  // Used by my-cards to avoid pulling all 218 cards' RC payload on first paint.
  if (idsParam) {
    const wanted = new Set(
      idsParam
        .split(",")
        .map(s => s.trim())
        // Retired ids (merged duplicates) resolve to the canonical card.
        .map(resolveCardId),
    );
    if (wanted.size === 0) return cachedJson([]);
    if (wanted.size > 100) {
      return NextResponse.json({ error: "Too many ids (max 100)" }, { status: 400, headers: noStore });
    }
    return cachedJson(cards.filter(c => wanted.has(c.card_id)).map(toPublicCardRecord));
  }

  // Filter by issuer if provided
  const filtered = issuer
    ? cards.filter(c => c.issuer?.toLowerCase() === issuer.toLowerCase())
    : cards;

  if (summary) {
    // Flat mode: return the legacy summary field selection.
    const result = filtered.map(card => ({
      card_id: card.card_id,
      name: card.name,
      issuer: card.issuer,
      network: card.network,
      annual_fee: card.annual_fee,
      foreign_transaction_fee: card.foreign_transaction_fee,
      credit_required: card.credit_required,
      welcome_offer: toPublicWelcomeOffer(card.welcome_offer) || null,
      earning_rates: card.earning_rates,
      recurring_credits: card.recurring_credits || [],
      travel_benefits: card.travel_benefits,
      insurance: card.insurance,
      hotel_program: card.hotel_program || null,
      tags: card.tags,
      last_updated: card.last_updated,
      status: card.status || "active",
    }));
    return cachedJson(result);
  }

  // Summary mode (default): group by issuer
  const grouped: Record<string, { card_id: string; name: string; annual_fee: number; issuer: string }[]> = {};
  for (const card of filtered) {
    if (!grouped[card.issuer]) grouped[card.issuer] = [];
    grouped[card.issuer].push({
      card_id: card.card_id,
      name: card.name,
      annual_fee: card.annual_fee,
      issuer: card.issuer,
    });
  }

  const issuers = Object.keys(grouped).sort();
  const result: { issuer: string; cards: { card_id: string; name: string; annual_fee: number; issuer: string }[] }[] = [];
  for (const iss of issuers) {
    result.push({
      issuer: iss,
      cards: grouped[iss].sort((a, b) => a.name.localeCompare(b.name)),
    });
  }

  return cachedJson(result);
}
