import { readBoundedBody } from "@/lib/bounded-body";
import { publicApiRejection } from "@/lib/public-api-rate-limit";
import { handleRpc, MAX_BODY_BYTES } from "@/lib/mcp-server";
import { CORS_HEADERS, preflight } from "@/lib/developer-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { ...CORS_HEADERS, "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version, Authorization", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

export async function POST(request: Request) {
  const rejection = await publicApiRejection(request, "mcp", CORS_HEADERS);
  if (rejection) return rejection;
  let body: unknown;
  try {
    body = JSON.parse(await readBoundedBody(request, MAX_BODY_BYTES));
  } catch (error) {
    if (error instanceof Error && error.message === "size") return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, 413);
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (Array.isArray(body)) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported" } }, 400);
  const clientIpHeaders: Record<string, string> = {};
  for (const name of ["x-forwarded-for", "x-real-ip"]) {
    const value = request.headers.get(name);
    if (value) clientIpHeaders[name] = value;
  }
  const res = await handleRpc(body, {
    authorization: request.headers.get("authorization") ?? undefined, clientIpHeaders,
  });
  if (res === null) return new Response(null, { status: 202, headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } });
  return json(res);
}

// Stateless server: no server-initiated SSE stream, no sessions to delete.
export async function GET(request: Request) {
  const rejection = await publicApiRejection(request, "mcp", CORS_HEADERS);
  if (rejection) return rejection;
  return new Response("Method Not Allowed. POST JSON-RPC to this endpoint (MCP Streamable HTTP).", { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } });
}
export const DELETE = GET;

export async function OPTIONS(request: Request) {
  const rejection = await publicApiRejection(request, "mcp", CORS_HEADERS);
  if (rejection) return rejection;
  const response = preflight("POST, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", HEADERS["Access-Control-Allow-Headers"]);
  return response;
}
