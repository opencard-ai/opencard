import { getCardById, isClosedToNewApplicants } from "./cards";
import { getCardLinks } from "./card-links";
import { getAffiliateUrl, isValidAffiliateUrl } from "./affiliate";
import { incrementApplyClick, isApplyCardId, type ApplyCounterFactory } from "./apply-clicks";
import { isLikelyBotRequest } from "./apply-bot-filter";

type Context = { params: Promise<{ card_id: string }> };
type Schedule = (work: () => Promise<void>) => void;

/** Shared by GET/HEAD; dependencies allow tests to use only a mock counter store. */
export function createApplyHandler(schedule: Schedule, getStore?: ApplyCounterFactory, findCard = getCardById, findLinks = getCardLinks) {
  return async function handle(request: Request, { params }: Context): Promise<Response> {
    const { card_id } = await params;
    const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };
    if (!isApplyCardId(card_id) || new URL(request.url).pathname.includes("%")) return new Response(null, { status: 404, headers });
    const card = findCard(card_id);
    // Reject aliases: the counter fields must be canonical public catalog ids.
    if (!card || card.card_id !== card_id || isClosedToNewApplicants(card)) return new Response(null, { status: 404, headers });
    const destination = getAffiliateUrl(card) ?? findLinks(card_id)?.applyUrl;
    if (!isValidAffiliateUrl(destination)) return new Response(null, { status: 404, headers });
    if (request.method === "GET" && !request.headers.has("rsc") && !request.headers.has("next-router-prefetch") &&
        !request.headers.get("purpose")?.toLowerCase().includes("prefetch") &&
        !request.headers.get("sec-purpose")?.toLowerCase().includes("prefetch") &&
        request.headers.get("x-opencard-removed-render") !== "1" && !isLikelyBotRequest(request.headers)) {
      try {
        schedule(() => incrementApplyClick(card_id, getStore));
      } catch { /* Scheduling failure must not prevent a valid redirect. */ }
    }
    return new Response(null, { status: 302, headers: { ...headers, Location: destination } });
  };
}
