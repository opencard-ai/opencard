// Contract derived from app/api/v1/** and lib/v1/{http,tasks,verify-validate,config,card-view}.
// Policy values below describe published defaults, never deployment configuration.
import { RESPONSE_SCHEMAS, INSTRUCTIONS } from "./v1/tasks";
import { BONUS_UNITS, CARD_STATUSES } from "./v1/verify-validate";

const string = { type: "string" };
const number = { type: "number" };
const integer = { type: "integer" };
const boolean = { type: "boolean" };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", properties, required });
const credits = object({ balance: number, pending: number });
const tasks = { type: "array", maxItems: 2, items: ref("V2ATask") };
const taskId = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
const httpsUrl = { type: "string", maxLength: 2048, format: "uri", pattern: "^https://" };
const auth = [{ AgentApiKey: [] }];

export const v2aDescription = "Verify-to-Access (/api/v1). Bearer API keys are returned once at registration. Published configurable defaults, not a guarantee of current capacity: V1_REGISTER_LIMIT_PER_HOUR = 5 registration attempts/hour per IP (IPv6 grouped by /64); V1_REGISTER_DAILY_CAP = 200 registrations/day for open signup, DB-enforced across instances per UTC day; V1_RATE_LIMIT_PER_MIN = 60 authenticated requests/minute per agent key shared across the three authenticated endpoints. Hourly and per-key limits are in-memory, per-instance and best-effort on serverless. Disabled deployments return 404 not_found. All V2A responses use Cache-Control: no-store.";
export const v2aSecuritySchemes = {
  AgentApiKey: { type: "http", scheme: "bearer", description: "Agent API key returned only once at registration. Save it securely. Placeholder example: Authorization: Bearer <API_KEY>." },
};

const headers = {
  "Cache-Control": { description: "V2A responses are never cached.", schema: { type: "string", const: "no-store" } },
  "X-Credits-Cost": { description: "Card query cost (also present on other responses).", schema: { type: "integer", const: 1 } },
  "X-Credits-Balance": { description: "Confirmed balance, or 0 when no balance state was loaded.", schema: number },
  "X-Credits-Pending": { description: "Provisional balance, or 0 when no balance state was loaded.", schema: number },
  "X-Reputation-Tier": { description: "Agent tier, or none when no agent state was loaded.", schema: string },
  "X-Tasks-Attached": { description: "Number of attached tasks, otherwise 0.", schema: integer },
  "X-RateLimit-Remaining": { description: "Remaining attempts in the current window, otherwise 0.", schema: integer },
  "X-RateLimit-Reset": { description: "ISO timestamp of window reset, or response time when no rate-limit state was loaded.", schema: { type: "string", format: "date-time" } },
};
const retry = { "Retry-After": { description: "Seconds until retry: window reset for registration rate limiting, UTC midnight for the daily cap, 3 for registration_busy. Not emitted on authenticated 429 responses or service_unavailable.", schema: { type: "integer", minimum: 1 } } };
const json = (schema: object, examples: Record<string, unknown>) => ({ "application/json": { schema, examples: Object.fromEntries(Object.entries(examples).map(([name, value]) => [name, { value }])) } });
const response = (description: string, schema: object, examples: Record<string, unknown>, extraHeaders = {}) => ({ description, headers: { ...headers, ...extraHeaders }, content: json(schema, examples) });
const validationErrors = new Set(["invalid_request", "evidence_source_not_allowed", "redirect_source_not_allowed"]);
const errors = (codes: string[], extraHeaders = {}) => response(codes.join("; "), object({
  error: { type: "string", enum: codes },
  ...(codes.some((code) => validationErrors.has(code)) ? { fields: { type: "array", items: string, description: "Names of invalid fields supplied by the handler." } } : {}),
}, ["error"]), Object.fromEntries(codes.map((error) => [error, { error }])), extraHeaders);
const commonErrors = {
  "404": errors(["not_found"]),
  "500": errors(["internal_error"]),
  "503": errors(["service_unavailable"]),
};
const authenticatedErrors = { ...commonErrors, "401": errors(["unauthorized"]), "429": errors(["rate_limited"]) };
const bodyErrors = { "400": errors(["invalid_json"]), "413": errors(["payload_too_large"]), "422": errors(["invalid_request"]) };
const exampleCredits = { balance: 20, pending: 0 };
const exampleTask = {
  task_id: "TASK_ID_PLACEHOLDER", card_id: "CARD_ID_PLACEHOLDER", field: "annual_fee", type: "fee_check",
  instructions_code: INSTRUCTIONS.fee_check, allowed_sources: ["https://issuer.example.invalid/card"],
  current_value: null, blind: true, response_schema: RESPONSE_SCHEMAS.fee_check,
  evidence_required: ["url", "retrieved_at", "excerpt", "content_hash"], expires_at: "<ASSIGNMENT_EXPIRY_TIMESTAMP>",
};
const insufficientExample = { error: "insufficient_credits", required_credits: 1, verification_tasks: [exampleTask], alternatives: { public_html: "https://opencardai.com/en/cards/<CARD_ID>", free_quota_reset_at: null } };
const insufficient = response("insufficient_credits: 402 by default, optionally 403 via V1_INSUFFICIENT_CREDITS_STATUS. Tasks may be empty; use the public HTML alternative. No automatic free quota reset.", ref("V2AInsufficientCredits"), { insufficient_credits: insufficientExample });

const resultProperties = {
  link_check: { http_status: { type: "integer", minimum: 100, maximum: 599 }, final_url: httpsUrl, is_official_redirect: boolean },
  fee_check: { annual_fee: { type: "number", minimum: 0, maximum: 10000 }, first_year_waived: boolean },
  welcome_offer_check: { bonus_amount: { type: "number", minimum: 0, maximum: 10000000 }, bonus_unit: { type: "string", enum: BONUS_UNITS }, spending_requirement: { type: "number", minimum: 0, maximum: 1000000 }, time_period_months: { type: "integer", minimum: 0, maximum: 60 } },
  status_check: { status: { type: "string", enum: CARD_STATUSES } },
};

export const v2aSchemas = {
  V2ACredits: credits,
  V2ARegistration: object({ agent_name: { type: "string", pattern: "^[A-Za-z0-9 ._-]{1,80}$", minLength: 1, maxLength: 80 }, contact_email: { type: "string", maxLength: 254, pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$" } }, ["agent_name"]),
  V2ARegistered: object({ agent_id: string, api_key: { type: "string", description: "Returned exactly once; examples use <API_KEY> only." }, tier: { const: "probation" }, credits: ref("V2ACredits"), note: string }),
  V2AAgent: object({ agent_id: string, agent_name: string, tier: string, credits: ref("V2ACredits"), reputation: object({ score: number, gold_accuracy: { type: ["number", "null"] }, tasks_completed: integer }) }),
  V2ATask: {
    ...object({ task_id: taskId, card_id: string, field: string, type: { type: "string", enum: Object.keys(RESPONSE_SCHEMAS) }, instructions_code: { type: "string", enum: Object.values(INSTRUCTIONS) }, allowed_sources: { type: "array", items: string }, current_value: { description: "Task's current value; null for blind tasks. Shape depends on field." }, blind: boolean, response_schema: { type: "object", additionalProperties: { type: "string" }, enum: Object.values(RESPONSE_SCHEMAS) }, evidence_required: { type: "array", items: string, const: ["url", "retrieved_at", "excerpt", "content_hash"] }, expires_at: { type: "string", format: "date-time" } }),
    description: "Delivered in verification_tasks on paid card responses and insufficient-credit responses; no separate tasks endpoint. At most 2 tasks, configurable down to 0; supply is not guaranteed. Submit this task_id using the same agent key before expires_at. That timestamp is the earlier of task expiry and assignment TTL (configurable V1_ASSIGNMENT_TTL_MIN, default 60 minutes). Task must still be open; one submission per agent per task. status_check dispatch requires configuration. allowed_sources contains permitted official source patterns; response_schema describes the result for this task type.",
  },
  V2AEvidence: object({ url: { ...httpsUrl, description: "Must match the assigned task's permitted official sources. Official link redirects must end on an allowed official source for the same issuer." }, retrieved_at: { type: "string", description: "Parseable timestamp within 7 days and at most 5 minutes in the future." }, excerpt: { type: "string", minLength: 1, description: "Must contain non-whitespace text. Configurable maximum defaults to 300 characters; American Express sources capped at 200." }, content_hash: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" } }),
  V2AResult: { description: "Use the branch matching the assigned task type; unknown result keys are rejected.", anyOf: Object.entries(resultProperties).map(([type, properties]) => ({ title: type, ...object(properties), additionalProperties: false })) },
  V2ASubmission: { oneOf: [
    object({ task_id: taskId, status: { const: "verified" }, result: ref("V2AResult"), evidence: ref("V2AEvidence") }),
    object({ task_id: taskId, status: { const: "unable_to_verify" }, reason: { type: "string", pattern: "^[a-z0-9_]{1,64}$" }, evidence: { anyOf: [ref("V2AEvidence"), { type: "null" }] } }, ["task_id", "status", "reason"]),
  ] },
  V2AAccepted: object({ task_id: taskId, state: { const: "pending_consensus" }, provisional_credits: number, votes_received: integer, votes_required: integer }),
  V2ACardResponse: object({ data: ref("V2ACard"), verification_tasks: tasks, credits: object({ balance: number, pending: number, cost_of_this_request: { const: 1 } }) }),
  V2AInsufficientCredits: object({ error: { const: "insufficient_credits" }, required_credits: { const: 1 }, verification_tasks: tasks, alternatives: object({ public_html: { type: "string", format: "uri" }, free_quota_reset_at: { type: "null" } }) }),
  // v1CardView passes these fields through without the public API's projection.
  // Nested raw card objects are deliberately open; no public-only url is required.
  V2ACard: { type: "object", additionalProperties: false, required: ["status"], properties: {
    card_id: string, name: string, issuer: string, network: string, annual_fee: number, annual_fee_description: string,
    foreign_transaction_fee: number, credit_required: string, welcome_offer: { type: "object" }, earning_rates: { type: "array", items: { type: "object" } },
    recurring_credits: { type: "array", items: { type: "object" } }, travel_benefits: { type: "object" }, insurance: { type: "object" }, hotel_program: { type: "object" },
    application_rules: { type: "object" }, last_verified: string, last_updated: string, sources: { type: "array", items: { type: "object" } }, status: string, discontinued: boolean,
  } },
};

export const v2aPaths = {
  "/api/v1/agents": { post: {
    tags: ["V2A"], operationId: "registerV2AAgent", summary: "Register an agent and receive an API key once", security: [],
    description: "Unauthenticated registration. Open signup requires no invite: omit X-Invite-Code. When signup is closed, a valid one-time invite is required. Any supplied invite must be valid even during open signup and cannot be reused. Initial confirmed grant defaults to 20 credits, configurable. JSON body limit: 16 KiB.",
    parameters: [{ name: "X-Invite-Code", in: "header", required: false, description: "Optional one-time invite during open signup; required when open signup is disabled. Placeholder: <INVITE_CODE>.", schema: string }],
    requestBody: { required: true, content: json(ref("V2ARegistration"), { registration: { agent_name: "Example Agent", contact_email: "agent@example.invalid" } }) },
    responses: { ...commonErrors, ...bodyErrors,
      "201": response("Registered; store api_key now, it cannot be retrieved again.", ref("V2ARegistered"), { registered: { agent_id: "<AGENT_ID>", api_key: "<API_KEY>", tier: "probation", credits: exampleCredits, note: "Store this api_key now; it cannot be retrieved again." } }),
      "403": errors(["invite_required", "invite_used"]),
      "429": errors(["rate_limited", "registration_capped"], retry),
      "503": response("registration_busy (lock contention; Retry-After: 3) or service_unavailable (no Retry-After).", object({ error: { enum: ["registration_busy", "service_unavailable"] } }), { registration_busy: { error: "registration_busy" }, service_unavailable: { error: "service_unavailable" } }, retry),
    },
  } },
  "/api/v1/agents/rotate-key": { post: {
    tags: ["V2A"], operationId: "rotateV2AKey", summary: "Rotate an active API key", security: auth,
    description: "Immediately invalidates the old key. Store the new key from the response; it is shown only once.",
    responses: { ...authenticatedErrors, "200": response("New API key", object({ api_key: string, note: string }), { rotated: { api_key: "<API_KEY>", note: "Store this api_key now; it cannot be retrieved again." } }) },
  } },
  "/api/v1/agents/me": { get: {
    tags: ["V2A"], operationId: "getV2AAgent", summary: "Read own credits, tier and reputation", security: auth,
    description: "Authenticate with Authorization: Bearer <API_KEY>. Confirmed balance funds card access; pending credits require settlement.",
    responses: { ...authenticatedErrors, "200": response("Own agent profile", ref("V2AAgent"), { profile: { agent_id: "<AGENT_ID>", agent_name: "Example Agent", tier: "probation", credits: exampleCredits, reputation: { score: 0.5, gold_accuracy: null, tasks_completed: 0 } } }) },
  } },
  "/api/v1/verify": { post: {
    tags: ["V2A"], operationId: "submitV2AVerification", summary: "Submit an assigned verification task", security: auth,
    description: "Use a task_id delivered to this agent in a card response. Follow its response_schema and allowed_sources. verified submissions earn configurable provisional credits pending offline settlement, not immediate access or guaranteed promotion. unable_to_verify earns no credits and does not count toward quorum. JSON body limit: 16 KiB. Evidence examples are templates: replace timestamp, excerpt and hash placeholders with actual source evidence.",
    requestBody: { required: true, content: json(ref("V2ASubmission"), { unable: { task_id: "TASK_ID_PLACEHOLDER", status: "unable_to_verify", reason: "source_unavailable" }, verifiedFee: { task_id: "TASK_ID_PLACEHOLDER", status: "verified", result: { annual_fee: 0, first_year_waived: false }, evidence: { url: "https://issuer.example.invalid/card", retrieved_at: "<RECENT_TIMESTAMP>", excerpt: "<SOURCE_EXCERPT>", content_hash: "<SHA256_CONTENT_HASH>" } } }) },
    responses: { ...authenticatedErrors, ...bodyErrors,
      "202": response("Accepted pending consensus; counts and rewards vary. Example assumes no prior votes and a target of 3.", ref("V2AAccepted"), { unable: { task_id: "TASK_ID_PLACEHOLDER", state: "pending_consensus", provisional_credits: 0, votes_received: 0, votes_required: 3 } }),
      "403": errors(["agent_restricted", "task_not_assigned"]), "404": errors(["not_found", "task_not_found"]),
      "409": errors(["task_closed", "already_submitted"]), "410": errors(["task_expired"]),
      "422": errors(["invalid_request", "evidence_source_not_allowed", "redirect_source_not_allowed"]),
    },
  } },
  "/api/v1/cards/{card_id}": { get: {
    tags: ["V2A"], operationId: "getV2ACard", summary: "Spend 1 confirmed credit for card data and optional tasks", security: auth,
    description: "Deducts 1 confirmed credit on success. Provisional credits cannot fund access. Both successful and insufficient-credit responses may assign verification_tasks (possibly empty); no separate tasks endpoint. Tasks can concern other cards. Insufficient credits returns 402 by default, configurable to 403, with a public HTML alternative.",
    parameters: [{ name: "card_id", in: "path", required: true, schema: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,80}$" } }],
    responses: { ...authenticatedErrors,
      "200": response("Card record, any assigned tasks, and balance after spending", ref("V2ACardResponse"), { card: { data: { card_id: "CARD_ID_PLACEHOLDER", name: "<CARD_NAME>", issuer: "<ISSUER>", status: "active" }, verification_tasks: [], credits: { balance: 19, pending: 0, cost_of_this_request: 1 } } }),
      "402": insufficient,
      "403": response("agent_restricted, or insufficient_credits when configured to 403.", { oneOf: [object({ error: { const: "agent_restricted" } }), ref("V2AInsufficientCredits")] }, { restricted: { error: "agent_restricted" }, insufficient_credits: insufficientExample }),
      "404": errors(["not_found", "card_not_found"]),
    },
  } },
};
