import { NextRequest, NextResponse } from "next/server";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { readAiBody, historyField, messageField, textField, localeField, type Message } from "@/lib/ai-input";
import { getCardById, type CreditCard } from "@/lib/cards";
import { formatVariableOfferMax, formatWelcomeBonus, isVariableOffer, welcomeBonusKind } from "@/lib/welcome-offer";

const MINIMAX_API_URL = "https://api.minimax.io/v1/chat/completions";

const BASE_CONTEXT = `You are a helpful US credit card assistant on OpenCard, a site indexing 200+ US consumer and business credit cards across major issuers (American Express, Chase, Citi, Capital One, Bank of America, Wells Fargo, U.S. Bank, Discover, Barclays, Synchrony).

IMPORTANT RULES:
- Never promise approval or guarantee rewards.
- All information is for reference only; check official sources before applying.
- Never help users falsify application information.
- Affiliate links are for reference and do not affect recommendation objectivity.
- If you don't have specific data on a card, say so honestly rather than guessing.`;

function buildCardContext(card: CreditCard): string {
  const parts: string[] = [];
  parts.push(`Card: ${card.name} (${card.issuer})`);
  parts.push(`Annual fee: $${card.annual_fee}`);
  const closed = card.status === "discontinued" || card.discontinued === true;
  if (closed) parts.push(`Status: CLOSED to new applicants${card.discontinued_date ? ` since ${card.discontinued_date}` : ""}. No welcome offer; existing cardholders can keep using it and may ask the issuer about a product change. Do not suggest applying.`);
  if (card.earning_rates?.length) {
    const rates = card.earning_rates.slice(0, 6).map(r => `${r.rate}× ${r.category}`).join(", ");
    parts.push(`Earning: ${rates}`);
  }
  if (card.recurring_credits?.length) {
    const credits = card.recurring_credits.map(c => {
      const amt = c.is_free_night ? "Free Night Award" : (c.amount > 0 ? `$${c.amount}` : "");
      return `${c.name}${amt ? ` (${amt}/${c.frequency})` : ""}`;
    }).join("; ");
    parts.push(`Recurring credits: ${credits}`);
  }
  if (card.welcome_offer && !closed) {
    const wo = card.welcome_offer;
    const bonusLabel = formatWelcomeBonus(wo);
    if (bonusLabel && welcomeBonusKind(wo) === "percent_discount") parts.push(`Welcome offer: ${bonusLabel}`);
    else if (bonusLabel) parts.push(`Welcome bonus: ${bonusLabel} after $${wo.spending_requirement?.toLocaleString() ?? "?"} in ${wo.time_period_months ?? 3} months`);
    else if (isVariableOffer(wo)) {
      const max = formatVariableOfferMax(wo);
      parts.push(`Welcome offer: varies by applicant${max ? ` (as high as ${max})` : ""}; the issuer shows the exact amount when you apply${wo.spending_requirement ? `. Spend $${wo.spending_requirement.toLocaleString()} in ${wo.time_period_months ?? 3} months` : ""}`);
    }
  }
  return parts.join("\n");
}

export async function POST(req: NextRequest) {
  // Rate limit check
  const ip = getClientIp(req);
  const { allowed, remaining, resetAt } = await rateLimit(ip);
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "X-RateLimit-Remaining": String(remaining), "X-RateLimit-Reset": String(resetAt), "Retry-After": String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))) } }
    );
  }

  let locale = "en";
  let messages: Message[] = [];
  let cardName = "";
  let cardId = "";
  try {
    const body = await readAiBody(req);
    if (body.messages !== undefined) messages = historyField(body.messages);
    else {
      const message = messageField(body.message).trim();
      if (message) messages = [{ role: "user", content: message }];
    }
    cardName = textField(body.cardName, 200);
    cardId = textField(body.cardId, 200);
    locale = localeField(body.locale);
  } catch (error) {
    const reason = (error as Error).message;
    return NextResponse.json({ error: reason === "message" ? "Please keep each message under 4,000 characters." : "Invalid request" }, { status: reason === "size" ? 413 : 400 });
  }

  if (messages.length === 0) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const apiKey = process.env.MINIMAX_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "AI not configured" }, { status: 500 });
  }

  const langMap: Record<string, string> = {
    en: "English",
    zh: "Chinese (Traditional)",
    es: "Spanish",
  };
  const lang = langMap[locale] || "English";

  try {
    let cardSpecificContext = "";
    if (cardId) {
      const card = getCardById(cardId);
      if (card) {
        cardSpecificContext = `\n\nThe user is currently viewing this card:\n${buildCardContext(card)}`;
      }
    } else if (cardName) {
      cardSpecificContext = `\n\nThe user is currently viewing: ${cardName}`;
    }

    const systemPrompt = `${BASE_CONTEXT}${cardSpecificContext}

IMPORTANT: Always respond in ${lang} only. Never switch languages.

User question:`;

    const chatMessages = [
      { role: "system", content: systemPrompt },
      ...messages.slice(-10)
    ];

    const response = await fetch(MINIMAX_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: "MiniMax-M3.1-Flash",
        messages: chatMessages,
        temperature: 0.7,
        max_tokens: 4096,
        // Skip M2.7's reasoning pass — chat needs to feel snappy. Without
        // this the assistant takes 30-60s per turn vs Text-01's near-instant
        // reply. Re-enable per request if a particular tool needs reasoning.
        reasoning_effort: "low",
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("MiniMax API error:", response.status, errorText);
      return NextResponse.json(
        { error: "AI service error" },
        { status: response.status }
      );
    }

    const data = await response.json();
    // M2.7 emits <think>...</think> reasoning tokens; strip them before sending
    // to the chat UI so the assistant bubble doesn't leak chain-of-thought.
    const rawReply = data.choices?.[0]?.message?.content || "Sorry, AI is temporarily unavailable.";
    const reply = rawReply.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

    return NextResponse.json({ reply });
  } catch (error) {
    console.error("Chat API error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
