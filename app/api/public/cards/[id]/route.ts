import { publicApiRejection } from "@/lib/public-api-rate-limit";
import { boundedJson, getCard, InputError, PUBLIC_HEADERS, preflight } from "@/lib/developer-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const rejection = await publicApiRejection(request, "public-card-detail", PUBLIC_HEADERS);
  if (rejection) return rejection;
  const { id } = await params;
  try {
    const result = getCard({ card_id: id });
    if (!result) return new Response(JSON.stringify({ error: "Card not found" }), { status: 404, headers: { ...PUBLIC_HEADERS, "Cache-Control": "no-store" } });
    return new Response(boundedJson(result), { headers: PUBLIC_HEADERS });
  } catch (e) {
    if (e instanceof InputError) return new Response(JSON.stringify({ error: e.message }), { status: 400, headers: { ...PUBLIC_HEADERS, "Cache-Control": "no-store" } });
    throw e;
  }
}

export async function OPTIONS(request: Request) {
  const rejection = await publicApiRejection(request, "public-card-detail", PUBLIC_HEADERS);
  if (rejection) return rejection;
  return preflight("GET, OPTIONS");
}
