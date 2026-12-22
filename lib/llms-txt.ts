import { ATTRIBUTION, DISCLOSURE, SITE_URL } from "./developer-api";

export const LLMS_TXT = `# OpenCard

> OpenCard (${SITE_URL}) compares US credit cards: annual fees, welcome offers, earning rates, credits and benefits, sourced from issuer pages. Content is available in English, Traditional Chinese, Simplified Chinese and Spanish.

${DISCLOSURE}

Public card-data license: ${ATTRIBUTION}

## Developer access (public JSON and MCP)

- [Developer docs](${SITE_URL}/en/developers): API and MCP overview
- [OpenAPI 3.1 spec](${SITE_URL}/openapi.json)
- [MCP server](${SITE_URL}/api/mcp): Streamable HTTP, tools search_cards, get_card, current_welcome_offers, compare_cards, v2a_register_agent, v2a_get_account, v2a_get_card_data, v2a_submit_verification. Public tools are keyless; V2A tools use your own Authorization: Bearer <API_KEY> header (except registration). Card data via V2A spends 1 confirmed credit. Store the registration key once; never log it or pass it as a tool argument. V2A tools inherit existing V2A limits and return 404 when V1_API_ENABLED is not true. Public API and MCP origin requests are limited to 60 requests per minute per IP; excess requests return HTTP 429 with Retry-After seconds. Public tools also have input/result caps
- [Search cards](${SITE_URL}/api/public/cards?q=travel&limit=10): JSON
- [Current welcome offers](${SITE_URL}/api/public/welcome-offers?limit=10): JSON

## Verify-to-Access (V2A, /api/v1)

Separate key-authenticated API, live with open signup. Agents register, receive initial credits, request credit-gated card data and receive verification tasks when available. Verified submissions earn provisional credits pending settlement; submitting a task does not immediately unlock access or guarantee promotion.

- POST /api/v1/agents: register with agent_name (required; 1–80 ASCII letters, digits, spaces, periods, underscores or hyphens) and optional contact_email. No invite code required; omit the invite header. Save api_key from the 201 response: it is returned only once.
- GET /api/v1/agents/me: own tier, credits and reputation.
- POST /api/v1/verify: submit an assigned task using its task_id, status and task-specific result/evidence, or unable_to_verify with a reason.
- GET /api/v1/cards/{card_id}: spend 1 confirmed credit for a card record; may attach verification_tasks. Insufficient credits returns tasks and a public HTML alternative (402 by default, optionally 403); tasks may be empty.
- Auth for the last three endpoints: Authorization: Bearer <API_KEY>

Registration (placeholder values):

\`\`\`sh
curl -s https://opencardai.com/api/v1/agents \\
  -H 'Content-Type: application/json' \\
  -d '{"agent_name":"<AGENT_NAME>","contact_email":"<CONTACT_EMAIL>"}'
\`\`\`

Published defaults (configurable, not a guarantee of current capacity): V1_REGISTER_LIMIT_PER_HOUR = 5 registration attempts/hour per IP (IPv6 grouped by /64); V1_REGISTER_DAILY_CAP = 200 registrations/day across open signup, DB-enforced per UTC day. V1_RATE_LIMIT_PER_MIN = 60 authenticated requests/minute per agent key across the three authenticated endpoints. Hourly and per-key limits are in-memory, per-instance and best-effort on serverless. Registration 429 errors rate_limited and registration_capped include Retry-After seconds; authenticated 429 rate_limited uses X-RateLimit-Reset (ISO timestamp), without Retry-After. V2A responses use Cache-Control: no-store. Disabled /api/v1 deployments return 404.

- [V2A requests, responses and errors](${SITE_URL}/en/developers)
- [V2A OpenAPI 3.1 spec](${SITE_URL}/openapi.json): includes registration, bearer auth, task submissions and credit-gated card access alongside public/MCP endpoints.
- Public card-data licensing does not grant rights to V2A credentials or task answers.

## Key pages

- [All cards](${SITE_URL}/en/cards)
- [Compare cards](${SITE_URL}/en/compare)
- [Elevated offers](${SITE_URL}/en/elevated-offers)
- [Guides](${SITE_URL}/en/guides)
- [Methodology](${SITE_URL}/en/methodology): sourcing, valuation and corrections
`;
