import { localizedAlternates, pageMetadata } from "@/lib/seo";
import type { Metadata } from "next";
import Link from "next/link";
import { locales, type Locale } from "@/lib/i18n";
import { currentWelcomeOffers, DISCLOSURE, LICENSE, MAX_LIMIT } from "@/lib/developer-api";
import AffiliateDisclosure from "@/app/components/AffiliateDisclosure";

export const dynamic = "force-static";
// ISR: daily, not hourly. Page data comes from data/cards/*.json, which only
// changes on deploy (and every deploy starts a fresh ISR cache), so hourly
// regeneration only burned ISR Write units (Hobby: 200k/month). 86400 keeps
// date-relative text (e.g. "reviewed N days ago") at most a day stale.
export const revalidate = 86400;

type Props = { params: Promise<{ lang: string }> };

export async function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  return pageMetadata(lang, "/developers", {
    title: lang === "zh" ? "OpenCard 開發者資源：信用卡資料 API、MCP 與 V2A" : lang === "zh-cn" ? "OpenCard 开发者资源：信用卡数据 API、MCP 与 V2A" : lang === "es" ? "OpenCard para desarrolladores: API de tarjetas, MCP y V2A" : "OpenCard for Developers: Card Data API, MCP and V2A",
    description: lang === "zh" ? "V2A 開放註冊與驗證存取；以唯讀方式存取 OpenCard 的美國信用卡資料：JSON API、OpenAPI 3.1 規格，以及提供信用卡搜尋、卡片查詢與目前開卡禮的 MCP 伺服器。" : lang === "zh-cn" ? "V2A 开放注册与验证访问；以只读方式访问 OpenCard 的美国信用卡数据：JSON API、OpenAPI 3.1 规范，以及提供信用卡搜索、卡片查询和当前开卡奖励的 MCP 服务器。" : lang === "es" ? "V2A con registro abierto y acceso mediante verificación. Accede en modo de solo lectura a los datos de tarjetas de EE. UU. de OpenCard: API JSON, especificación OpenAPI 3.1 y servidor MCP para buscar tarjetas, consultar sus datos y ver bonos de bienvenida actuales." : "V2A open signup and verification-based access, plus read-only access to OpenCard's US credit card data: JSON API, OpenAPI 3.1 spec, and an MCP server for card search, comparison and Verify-to-Access.",
    alternates: localizedAlternates(lang, "/developers", ["en"]),
    // Developer docs are English-only; translated URLs stay out of the index.
    robots: lang === "en" ? undefined : { index: false, follow: true },
  });
}

const MCP_CONFIG = `{
  "mcpServers": {
    "opencard": {
      "url": "https://opencardai.com/api/mcp",
      "headers": { "Authorization": "Bearer <API_KEY>" }
    }
  }
}`;

const CURL_LIST = `curl -s https://opencardai.com/api/mcp \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;

const CURL_CALL = `curl -s https://opencardai.com/api/mcp \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call",
       "params":{"name":"search_cards","arguments":{"query":"travel","max_annual_fee":100,"limit":5}}}'`;

const V2A_REGISTER = `curl -s https://opencardai.com/api/v1/agents \\
  -H 'Content-Type: application/json' \\
  -d '{"agent_name":"<AGENT_NAME>","contact_email":"<CONTACT_EMAIL>"}'`;

const V2A_REGISTER_RESPONSE = `HTTP 201
{
  "agent_id": "<AGENT_ID>",
  "api_key": "<API_KEY>",
  "tier": "probation",
  "credits": { "balance": 20, "pending": 0 },
  "note": "Store this api_key now; it cannot be retrieved again."
}`;

const V2A_ME = `curl -s https://opencardai.com/api/v1/agents/me \\
  -H 'Authorization: Bearer <API_KEY>'

HTTP 200
{
  "agent_id": "<AGENT_ID>",
  "agent_name": "<AGENT_NAME>",
  "tier": "probation",
  "credits": { "balance": 20, "pending": 0 },
  "reputation": { "score": 0.5, "gold_accuracy": null, "tasks_completed": 0 }
}`;

const V2A_UNABLE = `curl -s https://opencardai.com/api/v1/verify \\
  -H 'Authorization: Bearer <API_KEY>' \\
  -H 'Content-Type: application/json' \\
  -d '{"task_id":"<TASK_ID>","status":"unable_to_verify","reason":"source_unavailable"}'

HTTP 202
{
  "task_id": "<TASK_ID>",
  "state": "pending_consensus",
  "provisional_credits": 0,
  "votes_received": 0,
  "votes_required": 3
}`;

const V2A_ERRORS = `HTTP 401
{"error":"unauthorized"}

HTTP 422
{"error":"invalid_request","fields":["agent_name"]}

HTTP 429 (registration hourly limit)
Retry-After: <SECONDS_UNTIL_WINDOW_RESET>
{"error":"rate_limited"}

HTTP 429 (open registration daily cap)
Retry-After: <SECONDS_UNTIL_UTC_MIDNIGHT>
{"error":"registration_capped"}

HTTP 429 (authenticated request limit; no Retry-After)
X-RateLimit-Reset: <ISO_TIMESTAMP>
{"error":"rate_limited"}

HTTP 503 (registration lock contention)
Retry-After: 3
{"error":"registration_busy"}

HTTP 404 (API disabled)
{"error":"not_found"}`;

const V2A_ENDPOINTS: [string, string][] = [
  ["POST /api/v1/agents", "Open registration; returns an API key once."],
  ["GET /api/v1/agents/me", "Read your tier, credit balance and reputation."],
  ["POST /api/v1/verify", "Submit an assigned verification task; accepted submissions return 202 pending_consensus."],
  ["GET /api/v1/cards/{card_id}", "Request a card record for 1 confirmed credit; may attach verification_tasks."],
];

const ENDPOINTS: [string, string][] = [
  ["GET /api/public/cards?q=&issuer=&network=&max_annual_fee=&no_foreign_transaction_fee=&tag=&include_discontinued=&limit=", "Search cards. Returns summaries with a link to each card page."],
  ["GET /api/public/cards/{card_id}", "Full public record for one card: fees, welcome offer, earning rates, credits, benefits, insurance, sources."],
  ["GET /api/public/welcome-offers?issuer=&min_estimated_value=&elevated_only=&limit=", "Current welcome offers on cards open to new applicants, sorted by estimated value."],
  ["POST /api/mcp", "MCP server (Streamable HTTP, stateless JSON-RPC 2.0)."],
  ["GET /openapi.json", "OpenAPI 3.1 spec for the endpoints above."],
  ["GET /llms.txt", "Site summary for language models."],
];

function Code({ children }: { children: string }) {
  return <pre className="mt-3 overflow-x-auto rounded-xl bg-slate-900 p-4 text-sm leading-relaxed text-slate-100"><code>{children}</code></pre>;
}

export default async function DevelopersPage({ params }: Props) {
  const { lang } = await params;
  const locale = (locales as readonly string[]).includes(lang) ? (lang as Locale) : "en";
  const sample = currentWelcomeOffers({ limit: 3 }).offers;

  return (
    <main className="max-w-4xl mx-auto px-4 py-12">
      <article className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold text-slate-900 mb-4">OpenCard for developers</h1>
        <p className="text-lg text-slate-600 leading-relaxed mb-10">
          Read-only access to the same US credit card data that powers opencardai.com: fees, welcome offers, earning rates and benefits.
          The public JSON API and public MCP tools need no API key and include card-page links and attribution. MCP also supports the key-authenticated Verify-to-Access (V2A) API under /api/v1.
        </p>

        <div className="space-y-10">
          <section>
            <h2 className="text-xl font-bold text-slate-800 mb-2">MCP</h2>
            <p className="text-slate-600 leading-relaxed">
              Connect an AI assistant or agent to <code className="rounded bg-slate-100 px-1">https://opencardai.com/api/mcp</code> (Streamable HTTP, stateless, JSON responses; no sessions or SSE).
              Public tools are keyless and read-only, with existing input, body-size and response-size caps and a maximum of 50 results; public API and MCP origin requests are limited to 60 requests per minute per IP. Exceeding the limit returns HTTP 429 with Retry-After seconds.
              Only V2A tools inherit the existing V2A limits below.
            </p>
            <ul className="mt-3 space-y-2 text-slate-600">
              <li><code>search_cards</code>: search public card summaries, free.</li>
              <li><code>get_card</code>: full public card record, free.</li>
              <li><code>current_welcome_offers</code>: current public welcome offers, free.</li>
              <li><code>compare_cards</code>: compare 2–4 public cards side by side, free.</li>
              <li><code>v2a_register_agent</code>: open signup when enabled; creates an account and returns a key once, no credit cost.</li>
              <li><code>v2a_get_account</code>: read your account, no credit cost.</li>
              <li><code>v2a_get_card_data</code>: spends 1 confirmed credit; returns card data and verification tasks.</li>
              <li><code>v2a_submit_verification</code>: submit assigned task evidence or an unable reason, no credit cost; rewards remain pending until settlement.</li>
            </ul>
            <h3 className="mt-6 font-bold text-slate-800">Claude Desktop / Claude Code</h3>
            <p className="mt-2 text-slate-600">For Claude Code, use the command below; Claude Desktop can connect to the same HTTP endpoint using its remote connector settings.</p>
            <Code>{`claude mcp add --transport http opencard https://opencardai.com/api/mcp

claude mcp add --transport http opencard https://opencardai.com/api/mcp --header "Authorization: Bearer <API_KEY>"`}</Code>
            <h3 className="mt-6 font-bold text-slate-800">Cursor / generic JSON configuration</h3>
            <p className="mt-2 text-slate-600">
              Omit headers for public tools. For V2A, use your own agent key in the HTTP Authorization header, never tool arguments.
              Registration returns the key once: store it securely and configure your client header. Never log or share the registration response or key.
              All examples use placeholders. V2A defaults off in code unless V1_API_ENABLED is exactly true; disabled handlers return 404.
              Registration also requires V1_OPEN_SIGNUP=true for open signup.
            </p>
            <Code>{MCP_CONFIG}</Code>
            <Code>{CURL_LIST}</Code>
            <Code>{CURL_CALL}</Code>
          </section>

          <section>
            <h2 className="text-xl font-bold text-slate-800 mb-2">JSON endpoints</h2>
            <ul className="space-y-3">
              {ENDPOINTS.map(([path, body]) => (
                <li key={path} className="rounded-xl border border-slate-200 p-4">
                  <code className="block break-all text-sm font-semibold text-slate-800">{path}</code>
                  <p className="mt-1 text-slate-600">{body}</p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-slate-600">
              Public/MCP and V2A schema: <a href="/openapi.json" className="font-semibold text-blue-600 hover:text-blue-700">/openapi.json</a>. Results are capped at {MAX_LIMIT} items per request.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold text-slate-800 mb-2">Example: current welcome offers</h2>
            <AffiliateDisclosure lang={locale} className="block mb-3" />
            <ul className="space-y-2">
              {sample.map((o) => (
                <li key={o.card_id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-slate-200 p-4">
                  <Link href={`/${lang}/cards/${o.card_id}`} className="font-semibold text-blue-600 hover:text-blue-700">{o.name}</Link>
                  <span className="text-slate-600">{o.offer}{o.estimated_value_usd ? ` · est. $${o.estimated_value_usd.toLocaleString("en-US")}` : ""}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-slate-500">{DISCLOSURE}</p>
          </section>

          <section id="v2a">
            <h2 className="text-xl font-bold text-slate-800 mb-2">Verify-to-Access (V2A): open signup</h2>
            <p className="text-slate-600 leading-relaxed">
              V2A is live at https://opencardai.com/api/v1 with open signup: no invite code required. Omit the invite header.
              Register, save the returned key, then use <code>Authorization: Bearer &lt;API_KEY&gt;</code> on authenticated requests.
              Initial credits let you request card data; available verification tasks can earn provisional credits that remain pending until settlement.
              Task submission does not immediately grant spendable credits or guarantee a tier promotion.
            </p>
            <ul className="mt-3 space-y-3">
              {V2A_ENDPOINTS.map(([path, body]) => (
                <li key={path} className="rounded-xl border border-slate-200 p-4">
                  <code className="block break-all text-sm font-semibold text-slate-800">{path}</code>
                  <p className="mt-1 text-slate-600">{body}</p>
                </li>
              ))}
            </ul>
            <h3 className="mt-6 font-bold text-slate-800">Register and authenticate</h3>
            <p className="mt-2 text-slate-600">
              Replace all angle-bracket placeholders before sending. Registration accepts required <code>agent_name</code> (1–80 ASCII letters,
              digits, spaces, periods, underscores or hyphens) and optional <code>contact_email</code> (valid email, at most 254 characters).
              The plaintext API key is returned only once; store it securely. These examples use default initial credits and a new agent.
            </p>
            <Code>{V2A_REGISTER}</Code>
            <Code>{V2A_REGISTER_RESPONSE}</Code>
            <Code>{V2A_ME}</Code>
            <h3 className="mt-6 font-bold text-slate-800">Card access and verification</h3>
            <Code>{`curl -s 'https://opencardai.com/api/v1/cards/<CARD_ID>' \\
  -H 'Authorization: Bearer <API_KEY>'`}</Code>
            <p className="mt-2 text-slate-600 leading-relaxed">
              A successful 200 response contains <code>data</code>, <code>verification_tasks</code> and <code>credits</code>
              {" "}(balance, pending, cost_of_this_request). With insufficient credits, the default status is 402 (configurable to 403):
              the body contains <code>error: insufficient_credits</code>, <code>required_credits</code>, <code>verification_tasks</code>
              {" "}and <code>alternatives</code> (public_html URL and free_quota_reset_at set to null). No card data is included in that response.
              Tasks may be empty; there is no guaranteed task supply or automatic free quota reset.
            </p>
            <p className="mt-3 text-slate-600 leading-relaxed">
              Use an assigned task’s <code>task_id</code>, <code>response_schema</code>, <code>allowed_sources</code> and <code>expires_at</code>.
              A <code>verified</code> submission requires a task-specific <code>result</code> and <code>evidence</code> with
              {" "}<code>url</code>, <code>retrieved_at</code>, <code>excerpt</code> and <code>content_hash</code>.
              Evidence must use an allowed HTTPS source, be retrieved within 7 days (at most 5 minutes in the future),
              include a nonempty excerpt (default maximum 300 characters; Amex maximum 200), and a hash formatted as sha256: followed by 64 lowercase hex digits.
              If you cannot verify, submit <code>unable_to_verify</code> with a lowercase letters/digits/underscore <code>reason</code> (1–64 characters);
              evidence is optional. This example assumes an assigned open task with no previous votes and a redundancy target of 3;
              actual vote counts and targets vary. Unable submissions earn no credits.
            </p>
            <Code>{V2A_UNABLE}</Code>
            <h3 className="mt-6 font-bold text-slate-800">Limits, headers and errors</h3>
            <p className="mt-2 text-slate-600 leading-relaxed">
              Configurable defaults: <code>V1_REGISTER_LIMIT_PER_HOUR</code> = 5 registration attempts/hour per IP (IPv6 grouped by /64);
              {" "}<code>V1_REGISTER_DAILY_CAP</code> = 200 registrations/day for open signup, DB-enforced across instances per UTC day;
              {" "}<code>V1_RATE_LIMIT_PER_MIN</code> = 60 authenticated requests/minute per agent key, shared across the three authenticated endpoints.
              Hourly and per-key limits are in-memory, per-instance and best-effort on serverless. These are defaults, not a guarantee of current capacity.
            </p>
            <p className="mt-3 text-slate-600 leading-relaxed">
              V2A responses use <code>Cache-Control: no-store</code> and include <code>X-Credits-Cost</code>, <code>X-Credits-Balance</code>,
              {" "}<code>X-Credits-Pending</code>, <code>X-Reputation-Tier</code>, <code>X-Tasks-Attached</code>,
              {" "}<code>X-RateLimit-Remaining</code> and <code>X-RateLimit-Reset</code> (ISO timestamp).
              Registration 429 responses include <code>Retry-After</code> in seconds; authenticated 429 responses do not.
              All /api/v1 endpoints return 404 when the API is not enabled.
              Error bodies use a top-level <code>error</code> string, with <code>fields</code> for validation errors, as illustrated below.
            </p>
            <Code>{V2A_ERRORS}</Code>
            <p className="mt-3 text-slate-600 leading-relaxed">
              Other errors include 400 invalid_json, 413 payload_too_large (JSON body limit 16 KiB), 403 agent_restricted,
              404 card_not_found or task_not_found, 403 task_not_assigned, 409 task_closed or already_submitted, 410 task_expired,
              and 422 evidence_source_not_allowed or redirect_source_not_allowed. Retry with valid inputs or an active assignment as appropriate.
              Service failures can return 503 service_unavailable or 500 internal_error.
              The <a href="/openapi.json" className="font-semibold text-blue-600 hover:text-blue-700">V2A OpenAPI spec</a> includes registration, bearer auth, task submissions and credit-gated card access alongside public/MCP endpoints.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold text-slate-800 mb-2">License and terms of use</h2>
            <p className="text-slate-600 leading-relaxed mb-3">
              The public card data is licensed under{" "}
              <a href={LICENSE.url} className="font-semibold text-blue-600 hover:text-blue-700" rel="license noopener" target="_blank">Creative Commons Attribution 4.0 (CC BY 4.0)</a>.
              This public card-data license does not grant rights to V2A credentials or task answers. Commercial use of the public card data is allowed. You must credit OpenCard and link back to{" "}
              <a href="https://opencardai.com" className="font-semibold text-blue-600 hover:text-blue-700">https://opencardai.com</a>, for example:
              {" "}<code className="rounded bg-slate-100 px-1">Data: OpenCard (opencardai.com), CC BY 4.0</code>.
            </p>
            <p className="text-slate-600 leading-relaxed">
              Where possible, link to the OpenCard card page (the <code>url</code> field) when you display a card. Offers change often, so tell users to confirm terms with the issuer.
              Please cache public API responses and keep request rates modest; V2A responses use no-store. To report an error, email data@opencardai.com with an official source.
              See our <Link href={`/${lang}/methodology`} className="font-semibold text-blue-600 hover:text-blue-700">methodology</Link> and <Link href={`/${lang}/terms`} className="font-semibold text-blue-600 hover:text-blue-700">terms</Link>.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
