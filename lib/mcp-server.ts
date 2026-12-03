/**
 * Minimal, stateless MCP server (JSON-RPC 2.0 over Streamable HTTP,
 * JSON responses only, no sessions, no SSE). Public tools wrap developer-api;
 * V2A tools invoke the existing route handlers without duplicating business logic.
 */
import { ATTRIBUTION, boundedJson, currentWelcomeOffers, getCard, InputError, searchCards, MAX_LIMIT, compareCards, DISCLOSURE } from "./developer-api";

import { POST as registerAgent } from "@/app/api/v1/agents/route";
import { GET as getAccount } from "@/app/api/v1/agents/me/route";
import { GET as getCardData } from "@/app/api/v1/cards/[card_id]/route";
import { POST as submitVerification } from "@/app/api/v1/verify/route";

export const MCP_VERSION = "2026.12.2";
export interface RpcContext {
  authorization?: string;
  clientIpHeaders?: Record<string, string>;
}
const cardIdSchema = { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,80}$" };
const readOnly = { readOnlyHint: true, openWorldHint: false, idempotentHint: true };
const mutating = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export const MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const MAX_BODY_BYTES = 16_000;

const limitSchema = { type: "integer", minimum: 1, maximum: MAX_LIMIT, default: 20, description: `Max results (1-${MAX_LIMIT}).` };

export const TOOLS = [
  {
    name: "search_cards",
    title: "Search US credit cards",
    description: "Search OpenCard's public US credit card catalog by keyword, issuer, network, annual fee, foreign transaction fee or tag. Returns summaries with a link to each card page. Closed cards are excluded unless include_discontinued is true. " + DISCLOSURE,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", maxLength: 100, description: "Keywords matched against card name, issuer, tags and earning categories, e.g. 'sapphire' or 'dining travel'." },
        issuer: { type: "string", maxLength: 100, description: "Issuer name (substring), e.g. 'Chase', 'American Express'." },
        network: { type: "string", enum: ["visa", "mastercard", "amex", "discover"] },
        max_annual_fee: { type: "number", minimum: 0, maximum: 10000 },
        no_foreign_transaction_fee: { type: "boolean" },
        tag: { type: "string", maxLength: 60, description: "Exact tag, e.g. 'no-annual-fee'." },
        include_discontinued: { type: "boolean", default: false },
        limit: limitSchema,
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  },
  {
    name: "get_card",
    title: "Get one credit card",
    description: "Full public record for one card by card_id (from search_cards): fees, welcome offer, earning rates, credits, benefits, insurance, sources and last_updated.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["card_id"],
      properties: { card_id: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,80}$", description: "e.g. 'chase-sapphire-preferred'." } },
    },
    annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  },
  {
    name: "current_welcome_offers",
    title: "Current welcome offers",
    description: "Current public welcome (sign-up) offers on cards open to new applicants, sorted by OpenCard's estimated value. Verify with the issuer before applying. " + DISCLOSURE,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        issuer: { type: "string", maxLength: 100 },
        min_estimated_value: { type: "number", minimum: 0, maximum: 100000, description: "Minimum estimated value in USD." },
        elevated_only: { type: "boolean", description: "Only offers above the card's usual bonus." },
        limit: limitSchema,
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  },
  {
    name: "compare_cards", title: "Compare US credit cards",
    description: "Compare 2–4 cards side by side using free public data: fees, welcome offer, top earning rates, credit required, status, key benefits and freshness. Costs no credits. " + DISCLOSURE,
    inputSchema: { type: "object", additionalProperties: false, required: ["card_ids"], properties: {
      card_ids: { type: "array", minItems: 2, maxItems: 4, items: cardIdSchema },
    } }, annotations: readOnly,
  },
  {
    name: "v2a_register_agent", title: "Register a V2A agent",
    description: "Open signup (when enabled); no authentication or credit cost. Creates an account and returns its API key ONCE. Store securely, configure the Authorization header, and never log the response.",
    inputSchema: { type: "object", additionalProperties: false, required: ["agent_name"], properties: {
      agent_name: { type: "string", pattern: "^[A-Za-z0-9 ._-]{1,80}$" },
      contact_email: { type: "string", maxLength: 254, description: "Optional valid email address." },
    } }, annotations: mutating,
  },
  {
    name: "v2a_get_account", title: "Get your V2A account",
    description: "Read your tier, confirmed/pending credits and reputation. Requires your own key in the Authorization header; costs no credits.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} }, annotations: readOnly,
  },
  {
    name: "v2a_get_card_data", title: "Get credit-gated card data",
    description: "Spends 1 confirmed credit per successful card request. Requires your own key in the Authorization header. Returns card data and verification_tasks; insufficient credits returns tasks and a public alternative without spending credits.",
    inputSchema: { type: "object", additionalProperties: false, required: ["card_id"], properties: { card_id: cardIdSchema } }, annotations: mutating,
  },
  {
    name: "v2a_submit_verification", title: "Submit an assigned verification",
    description: "Submit verified result/evidence or unable_to_verify with reason for an assigned task. Requires your own key in the Authorization header; costs no credits. Verified submissions may earn provisional credits pending settlement; unable submissions earn none. Follow the task response_schema and allowed_sources; handler validates evidence freshness and excerpt limits.",
    inputSchema: { type: "object", additionalProperties: false, required: ["task_id", "status"], properties: {
      task_id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
      status: { type: "string", enum: ["verified", "unable_to_verify"] },
      result: { type: "object", description: "Required for verified; exactly the assigned task's response_schema." },
      evidence: { type: ["object", "null"], description: "Required for verified; optional for unable_to_verify.", required: ["url", "retrieved_at", "excerpt", "content_hash"], properties: {
        url: { type: "string", maxLength: 2048, description: "Allowed HTTPS source." },
        retrieved_at: { type: "string", description: "Timestamp within 7 days, at most 5 minutes in the future." },
        excerpt: { type: "string", minLength: 1, description: "Nonblank; configured maximum (default 300 characters), Amex maximum 200." },
        content_hash: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" },
      } },
      reason: { type: "string", pattern: "^[a-z0-9_]{1,64}$", description: "Required for unable_to_verify." },
    } }, annotations: mutating,
  },
] as const;

type Json = Record<string, unknown>;
type RpcId = string | number | null;

function ok(id: RpcId, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}
function err(id: RpcId, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
function toolText(value: unknown, isError = false) {
  return { content: [{ type: "text", text: boundedJson(value) }], isError };
}

async function callTool(name: string, args: Json, ctx: RpcContext) {
  const allowed = TOOLS.find((t) => t.name === name);
  if (!allowed) return null;
  const known = Object.keys(allowed.inputSchema.properties);
  const extra = Object.keys(args).filter((k) => !known.includes(k));
  if (extra.length) throw new InputError(`Unknown argument(s): ${extra.join(", ")}`);
  if (name === "search_cards") return toolText(searchCards(args));
  if (name === "current_welcome_offers") return toolText(currentWelcomeOffers(args));
  if (name === "compare_cards") return toolText(compareCards(args));
  if (name.startsWith("v2a_")) return callV2a(name, args, ctx);
  const card = getCard(args);
  return card ? toolText(card) : toolText({ error: `No card with card_id '${String(args.card_id)}'. Use search_cards to find ids.` }, true);
}

/** Invoke canonical handlers in process. Never log requests or response text. */
async function callV2a(name: string, args: Json, ctx: RpcContext) {
  const registering = name === "v2a_register_agent";
  if (!registering && !/^Bearer\s+\S+$/i.test(ctx.authorization ?? "")) {
    return toolText({ error: "Configure an Authorization: Bearer header" }, true);
  }
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const name of ["x-forwarded-for", "x-real-ip"]) {
    const value = ctx.clientIpHeaders?.[name];
    if (value) headers.set(name, value);
  }
  if (!registering && ctx.authorization) headers.set("Authorization", ctx.authorization);
  const post = registering || name === "v2a_submit_verification";
  const path = registering ? "agents" : name === "v2a_get_account" ? "agents/me" : name === "v2a_get_card_data" ? `cards/${encodeURIComponent(String(args.card_id ?? ""))}` : "verify";
  const request = new Request(`https://opencardai.com/api/v1/${path}`, {
    method: post ? "POST" : "GET", headers, ...(post ? { body: JSON.stringify(args) } : {}),
  });
  const response = registering ? await registerAgent(request)
    : name === "v2a_get_account" ? await getAccount(request)
    : name === "v2a_get_card_data" ? await getCardData(request, { params: Promise.resolve({ card_id: typeof args.card_id === "string" ? args.card_id : "" }) })
    : await submitVerification(request);
  const body = await response.json();
  const responseHeaders: Record<string, string> = {};
  for (const header of ["Retry-After", "X-RateLimit-Reset"]) {
    const value = response.headers.get(header);
    if (value) responseHeaders[header] = value;
  }
  // Only the disabled sentinel gets this message; preserve card/task-not-found errors.
  const message = response.status === 404 && body.error === "not_found"
    ? "V2A API is not enabled on this deployment"
    : registering && response.ok ? "Store this API key securely now; it is returned ONCE. Configure it as the Authorization: Bearer header in your MCP client. Never log or share this response." : undefined;
  return toolText({ status: response.status, body, headers: responseHeaders, ...(message ? { message } : {}) }, !response.ok);
}

/** Handle one JSON-RPC message. Returns null for notifications (no response). */
export async function handleRpc(msg: unknown, ctx: RpcContext = {}): Promise<Json | null> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return err(null, -32600, "Invalid Request");
  const m = msg as Json;
  const id = (typeof m.id === "string" || typeof m.id === "number") ? m.id : null;
  const isNotification = !("id" in m);
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return err(id, -32600, "Invalid Request");
  if (isNotification) return null;
  const params = (m.params && typeof m.params === "object" && !Array.isArray(m.params) ? m.params : {}) as Json;

  switch (m.method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return ok(id, {
        protocolVersion: MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "opencard", title: "OpenCard credit cards and Verify-to-Access", version: MCP_VERSION },
        instructions: "Search and compare US credit cards for free. Public tools need no key and cost no credits. V2A tools use your own key from the Authorization: Bearer HTTP header, never tool arguments. Registration returns a key once: store it securely and never log the response. v2a_get_card_data spends 1 confirmed credit; verification rewards remain pending until settlement. Link to the returned url when showing a card. Offers change; tell users to verify with the issuer. " + ATTRIBUTION + " " + DISCLOSURE,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS });
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      const args = params.arguments ?? {};
      if (typeof args !== "object" || args === null || Array.isArray(args)) return err(id, -32602, "arguments must be an object");
      try {
        const result = await callTool(name, args as Json, ctx);
        if (!result) return err(id, -32602, `Unknown tool: ${name}`);
        return ok(id, result);
      } catch (e) {
        if (e instanceof InputError) return ok(id, toolText({ error: e.message }, true));
        return err(id, -32603, "Internal error");
      }
    }
    default:
      return err(id, -32601, `Method not found: ${m.method}`);
  }
}
