# Verify-to-Access Phase 1 (optional open signup)

Implements architecture v0.2 §§0, 4–6, 8–9, 11–12. The existing `lib/v1` skeleton, `pg` DB abstraction, migrations and PGlite tests are retained. New dependencies/services: none. All V2A routes return 404 unless `V1_API_ENABLED=true`. Public HTML and `GET /api/cards` receive no V2A gating or edits.

The frozen §9.5 vote outcome list is amended by [the Phase 1 spec amendment](spec-amendment-vote-outcomes.md) to include terminal `disputed` and `expired` outcomes.

## Frozen API

| Method | Path | Behavior |
| --- | --- | --- |
| POST | `/api/v1/agents` | Optional open signup or one-time `X-Invite-Code`; plaintext `ocv_live_…` key shown once, SHA-256 stored; probation grant |
| GET | `/api/v1/agents/me` | Own confirmed/pending credits, tier and reputation |
| GET | `/api/v1/cards/[card_id]` | Bearer authentication; costs exactly 1 confirmed credit; `data`, `credits`, 0–2 `verification_tasks`; insufficient credits returns 402 (configurable 403), tasks and free HTML alternative |
| POST | `/api/v1/verify` | Assigned, unexpired tasks only; verified result + evidence or `unable_to_verify` + reason; 202 with pending consensus |

Every handled response includes `X-Credits-Balance`, `X-Credits-Pending`, `X-Credits-Cost`, `X-Reputation-Tier`, `X-Tasks-Attached`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` and `Cache-Control: no-store`. Before authentication, balance/rate headers use zero placeholders. Registration follows the opt-in policy below; older unconditional “invite required” wording is superseded. No fifth endpoint or collection alias is added.

Tasks include opaque ID, card/field/type, structured instructions, official allowed sources, current value (null when blind), response schema, evidence requirements and assignment expiry. They never include gold classification/answers or other agents' identities. Welcome offers must use public logged-out product pages, never personalized/referral offers. Follow source robots/ToS notes; never bypass bot checks.

Dispatch selects gold independently at `V1_HONEYPOT_PERCENT` (10–20%, placeholder 15%) per slot. This is a sampling target over dispatches, not a guaranteed proportion in a two-task response. Keep both approved pools stocked and measure the realized ratio: a depleted selected pool yields fewer tasks without substituting another type. Probation prioritizes link checks; assignments reserve three seats, expire for reassignment, and prefer different hashed IPv4 /24 or IPv6 /64 groups. This is best effort independence, not proof of distinct operators. Tasks are independent of the card being queried.

## Signup policy and runtime environment

Both flags require the exact string `true`. Defaults preserve invite-only registration and keep the entire API off.

| Variable | Default | Behavior / bounds |
| --- | --- | --- |
| `V1_API_ENABLED` | `false` | Entire `/api/v1` surface 404s unless enabled; independent of open signup |
| `V1_OPEN_SIGNUP` | `false` | Explicit opt-in to code-free registration |
| `V1_INVITE_CODES` | empty | Comma-separated, one-use codes; empty closes invite-only signup |
| `V1_REGISTER_LIMIT_PER_HOUR` | `5` | All registration attempts per IP per instance; 1–1000 |
| `V1_REGISTER_DAILY_CAP` | `200` | Open-mode cap; integer values clamped to 1–100000 |
| `V1_RATE_LIMIT_PER_MIN` | `60` | Requests per agent per instance; 1–10000 |
| `V1_PROBATION_GRANT` | `20` | Confirmed initial credits; 0–10000 |
| `V1_FREE_QUOTA` | `0` | Disabled; only 0 supported, no reset or free API reads |
| `V1_STATUS_CHECK_ENABLED` | `false` | Opt-in status-check task dispatch |
| `V1_INSUFFICIENT_CREDITS_STATUS` | `402` | Only `403` overrides the default |

Invalid numeric values use defaults. Existing numeric settings also use defaults for out-of-range values; the new daily cap clamps integer values. No migration or new dependency is needed.

In invite mode, missing/invalid codes return `403 {"error":"invite_required"}`; consumed codes return `403 {"error":"invite_used"}`. In open mode, omit the header to register without an invite. An explicitly supplied code (even empty) must be configured and unused: invalid/used codes keep those same errors. Valid optional codes are consumed atomically; code-free signup never accesses `invite_codes`. The plaintext key is returned only in the 201 response; store it securely.

Open registration (`V1_API_ENABLED=true`, `V1_OPEN_SIGNUP=true`):

```sh
curl -X POST http://localhost:3000/api/v1/agents \
  -H 'Content-Type: application/json' \
  -d '{"agent_name":"example-agent"}'
```

Invite registration (`V1_API_ENABLED=true`, open signup absent/off); substitute an unused invite locally:

```sh
curl -X POST http://localhost:3000/api/v1/agents \
  -H 'Content-Type: application/json' -H 'X-Invite-Code: <unused-invite>' \
  -d '{"agent_name":"example-agent"}'
```

All enabled registration attempts count toward the IP limiter before body parsing or database work. Its 429 JSON is `{"error":"rate_limited"}` with `Retry-After` seconds until the local hourly window resets. Missing/malformed IPs share an `unknown` bucket, which can throttle everyone's signups if the proxy header is missing. IPv6 addresses share a /64 bucket, zone IDs are stripped, and IPv4-mapped IPv6 shares the plain IPv4 bucket. Trust forwarded headers only behind an ingress that overwrites client-supplied values.

The global cap applies **only in open mode**, but counts all agents created since **UTC midnight**, including invited agents. A transaction sets `SET LOCAL lock_timeout = '3s'` before taking `pg_advisory_xact_lock(182836, 1)`, then counts under READ COMMITTED and inserts the agent, optional invite claim and grant before releasing the lock at commit. PostgreSQL/Neon and PGlite support both statements. SQLSTATE `55P03` rolls back and returns `503 {"error":"registration_busy"}` with `Retry-After: 3`; retry after that delay. PGlite uses a single connection, so its overlapping-request cap test is a sanity check and does not verify PostgreSQL races. Open inserts use statement time so a wait spanning midnight does not backdate signup. At the cap, nothing is inserted: `429 {"error":"registration_capped"}` includes `Retry-After` seconds until next UTC midnight. Both registration 429s and the busy 503 retain the normal no-store/credit/rate headers and disclose no address, hash or secret. Invite-only mode remains uncapped; deploy consistent policy on all instances before opening signup.

Known limits: IP and per-key request limits are in-memory **per instance**, best-effort on serverless; cold starts/other instances reset or bypass them. Existing schema has no registration IP column, so there is no database-backed per-IP bound. Rotating IPs and multiple keys can consume the global allowance and grants; `contact_email` is optional and unverified. The daily cap bounds new identities, not aggregate requests or lifetime credits. Follow-ups: measure abuse, consider verified contacts/challenges and shared rate-limit storage, and review grant economics. Existing confirmed/provisional ledger rules, per-key limits, insufficient-credit status and disabled free quota apply equally to open agents.

Go-live checklist:

- Verify existing migrations/grants and restricted database runtime role; run V2A tests and smoke-test optional invite consumption.
- Keep both flags off until ready; choose cap, IP limit and probation grant, and ensure ingress overwrites forwarded headers.
- Deploy consistent settings, enable `V1_API_ENABLED=true` and explicitly opt in with `V1_OPEN_SIGNUP=true`; verify 201, both 429s and credit exhaustion.
- Monitor daily registrations, cap events and abuse; disable open signup to return to invitations, or disable the API for 404s. Keep the offline settlement worker running.

## Enable locally / deploy the beta

1. Provision the existing Neon/Postgres database. Create the non-owner `opencard_api` login separately with a generated password. Do not put credentials in commands, commits or logs.
2. On the operator's machine (or the GitHub Actions runner as described below), create `~/.opencard-v1-private/admin.env` with mode **600**, containing `V1_ADMIN_DATABASE_URL=<owner URL>`. The owner URL is read **only** from this file, never from process/Vercel env. Never upload this file to Vercel or copy it into the repository.
3. Run `npx tsx scripts/v1-migrate.ts`. Migrations 0001–0005 create the five frozen tables plus `consensus_suggestions`, isolated `task_gold_answers`, assignments, invites and historical scoring metadata. 0004 enforces exactly three votes, a unique suggestion per task, immutable ledger rows and network diversity metadata. Incompatible old quorum values abort migration for operator review. 0005 adds terminal disputed vote outcomes, repairs existing disputed votes, and restricts API task updates to open → quorum; the offline role retains settlement transitions.

   Pending migration `0006_agents_created_at_index.sql` adds the daily signup-count index. Do not merge until KC approves via the OpenCard lead; do not apply it to production as part of this PR. The migration runner applies all pending files, so obtain separate application approval before running it. Migrations use forward SQL only; operator rollback is `DROP INDEX IF EXISTS agents_created_at_idx;`.
4. Apply `db/roles/opencard_api_grants.sql` as the owner using your local DB client (after every migration). The API role cannot read gold answers, scoring metadata, migration state or suggestions, and cannot delete/truncate tables. Do not use an owner URL for the runtime. Agent contact email is insert-only for the API; no `agents` UPDATE privilege is granted. `public.v1_lock_agent(text)` is an owner-created, fixed-search-path `SECURITY DEFINER` function that only locks the matching agent row and returns its public score/tier snapshot, preserving serialized spending and vote snapshots without profile writes. Its execution is revoked from PUBLIC and granted only to the API role.

   The expected permission role is `opencard_api`. To use a differently named runtime login, create it as a non-owner with `INHERIT` and run `GRANT opencard_api TO runtime_login` as the owner, then use that login in `V1_DATABASE_URL`. The transition guard checks `pg_has_role(..., 'USAGE')`: the API role itself, logins that directly or indirectly inherit its privileges, and logins that issue `SET ROLE opencard_api` are limited to open → quorum. The settle/admin role used by `V1_ADMIN_DATABASE_URL` must not hold a USAGE grant of `opencard_api` (direct or inherited), and must not `SET ROLE` to it. On PostgreSQL 16+, a CREATEROLE owner's automatic ADMIN grant has INHERIT FALSE by default (`createrole_self_grant=''`), so it does not confer USAGE and does not block settlement. The grants script continues to target the permission role, so changing the login requires no migration edits.

   Migrations 0004 and 0005 may also be reapplied by hand, in order, as the owner; their index, column, constraint, function and trigger definitions tolerate reruns. Reapply the grants script afterward as usual.
5. Load the supplied private reference data, without copying it into git:

   ```sh
   npx tsx scripts/v1-load-gold.ts ../gold-v1.2.json ../sources-whitelist-v1.1.json
   ```

   On the first load, this seeds the whitelist and skips gold entries without regular signals. Import regular pipeline signals in step 6, then rerun this loader to create matching gold tasks. The loader requires a matching regular task for the same card/field/type, copies its blind flag, current value and approved source list, and never derives public values from a gold answer. Source matching ignores query strings and fragments on both reference URLs and approved source patterns; stored/public source URLs remain unchanged. Entries without a matching presentation or whose reference URL is outside that source list are skipped (`gold_skipped_no_template`). Both loaders use `t_<24 hex>` IDs; reload rotates legacy UUIDs too. The loader respects official/dispatchable/field restrictions and logs counts only. Changed, closed or expired gold tasks get fresh IDs; historical answers are preserved. Source withdrawal retires the task. Refresh or withdraw gold immediately when official values change; a reload does not revalidate the reference file against live sources.
6. Import regular task signals from existing audit/adaptor/scraper findings:

   ```sh
   npx tsx scripts/v1-ingest-tasks.ts /private/path/signals.json
   ```

   Input is an array with `card_id`, `field`, `type`, `origin`, `allowed_sources`, `blind`, `current_value`. Allowed origins: `url-check`, `weekly`, `db-audit`, `card-adaptor`, `scraper`, `manual`. For example (synthetic):

   ```json
   [{"card_id":"example-card","field":"annual_fee","type":"fee_check","origin":"weekly","allowed_sources":["https://issuer.example/cards/example-card"],"blind":true,"current_value":null}]
   ```

   Source must already be officially approved in the loaded whitelist. Non-null numeric/current values use the task's response schema; link current values may be the target URL. Blind tasks retain supplied current values privately for comparison but always expose null. `ingestTask` is also an importable privileged pipeline boundary. Existing production pipeline commands are unchanged; operators prepare field-level signals from their findings. Run one ingestion process at a time; duplicates of active card/field tasks are skipped. Rerun the gold loader after ingestion so both pools are populated.
7. Set runtime `V1_DATABASE_URL` to the restricted role's pooled URL; set secret `V1_INVITE_CODES` (comma-separated one-use invitations), then explicitly set `V1_API_ENABLED=true`. Leave the flag absent/off on production until ready. No admin URL belongs in Vercel.
8. Run `npx tsx scripts/v1-settle.ts` periodically on the operator machine or use the GitHub Actions refresh below. This is required for credits/reputation to settle; no privileged web route or Vercel cron is installed. Use the same policy configuration for API and operator commands. Operator scripts log counts and sanitized error classes/codes only.

## Daily refresh and settlement with GitHub Actions

`.github/workflows/v2a-daily-refresh.yml` replaces the work performed by
`opencard-v2a-daily-task-refresh-settle` after an approved cutover; this does not
mean the Grok routine is already disabled. Operator-machine commands remain supported.
KC must add these repository Actions secrets before live work can succeed:

- `V1_ADMIN_DATABASE_URL`: owner/admin database URL (never the API runtime role).
- `V1_GOLD_JSON`: complete private gold JSON document.
- `V1_WHITELIST_JSON`: complete private production whitelist JSON document.

The workflow cannot perform refresh/settle until all three secrets exist. **The
first scheduled run after merge will fail until KC adds them.** Missing inputs
fail explicitly without exposing their values; PR validation needs no secrets.
Only schedule and manual dispatch are enabled, and the live job requires `main`.
It has only `contents: read`, serializes runs without cancelling settlement, and
fails the run on script failure or a smoke response other than 401. The existing
email monitor catches failed runs; no notification integration is added here.

The schedule is `30 13 * * *`: 13:30 UTC / 05:30 PST daily. GitHub cron is UTC-only
and ignores timezone settings here; from 2027-03-14 this drifts to 06:30 PDT until
2027-11-07. GitHub may delay scheduled jobs; the default regular/gold lifetimes
are 24 hours, so this is not a continuous-availability guarantee. Ingestion creates
fresh tasks after expiry; it skips active card/field tasks without extending their
expiry. A refresh just before expiry can therefore skip a task that expires soon
afterward, leaving it absent until the next successful refresh. Gold reload likewise
preserves an unchanged open task's expiry. API dispatch and submission enforce
expiry immediately; settlement later marks overdue open tasks expired and reverses
pending rewards. Assignment expiry frees an abandoned seat but never renews the task.

Secrets are scoped to the materialization step with shell tracing disabled.
The runner writes the single `V1_ADMIN_DATABASE_URL=...` assignment to
`$HOME/.opencard-v1-private/admin.env` with mode 600; the existing admin reader
continues to ignore process env. Gold and whitelist become mode-600 files in
`$RUNNER_TEMP/v2a-private`, in a mode-700 directory. Always-cleanup removes these
files and generated signals; no private inputs are uploaded as artifacts or
committed. Gold, whitelist and production signals stay out of git.

`node --import tsx scripts/v1-build-signals.ts <gold.json> <whitelist.json> <out.json>`
builds fresh signals offline from `data/cards/*.json`. Gold supplies only
card/field/type metadata to prioritize covered cards and include supported fields.
All source URLs come from the public catalog and pass the real `permittedSources`
helper against the private whitelist. Signals use origin `weekly`, blind tasks and
null current values, avoiding inferred catalog-to-response mappings. Unsupported
status checks and invalid/missing source metadata are skipped. Logs contain counts
only; no answers, IDs, provenance or bulk URLs are copied into signals or logs.
No fourth secret or committed production signals file is needed.

The job builds signals, loads gold/whitelist, ingests regular tasks, **loads gold
again**, then settles. This extra load is necessary because the loader requires
matching regular task templates: a fresh database's first load skips those gold
entries. Loads are idempotent and ingestion skips duplicate active card/field tasks.
The smoke check sends an unauthenticated GET to
`https://opencardai.com/api/v1/agents/me` and requires 401; 404 means disabled.
No migration or deployment runs in this workflow. Keep policy settings consistent
with the API; this workflow uses the repository defaults unless explicitly configured.

## Consensus, scoring and accounting

Three verified votes from unique agents reach quorum; unable votes are retained and excluded, earn nothing and incur no reputation penalty. `votes.weight` snapshots the locked submitting agent score clamped to the placeholder reputation cap (probation starts at a low placeholder score). Consensus compares categorical answers and groups numeric answers within configured absolute tolerance, using deterministic vote submission order and representative answers. The winning weight must strictly exceed the configured confidence threshold; ties/zero weights dispute. Gold grading uses only keys supplied in the private reference answer, with its exact matching rules (link host/path normalization ignores scheme, query, fragment and trailing slash).

The offline worker grades gold only at a full three-pending-vote quorum, expires overdue open tasks of both classes without grading, and settles non-gold quorum tasks transactionally with row locks. Neither class changes rewards or reputation after only one or two votes. A malformed quorum (zero, fewer or more than three pending votes) expires with pending rewards reversed and appears in the settlement expiry counts. Agreement adjusts score, gold history adjusts accuracy/tier; trusted promotion remains manual pending policy. Disputes resolve votes to terminal `disputed` outcomes and release pending credits without penalizing reputation. Evidence summaries, support count and weighted confidence accompany suggestions. Agreement with the current value is retained as settled votes rather than a change suggestion. No code writes `data/cards/*.json`: official confirmation + human PR remains required.

The ledger is immutable even for the owner: settlement cancels a provisional reward by appending a negative **provisional** `clawback`, then appends a **confirmed** reward if correct. Pending = sum of provisional rows; spendable = sum of confirmed rows. Incorrect/expired/disputed work nets zero reward. Retries do not append duplicate settlement entries. Later operator reversals must append confirmed clawbacks; balances may become negative. The original Phase 0 provisional-to-confirmed UPDATE is disallowed by migration 0004.

## Placeholder defaults and open TBDs

**`lib/v1/config.ts` is the single policy module. TODO markers identify placeholder policy, not observed statistics or finalized product decisions.** `v1_scoring_config` is retained for historical gold provenance; tier overrides there are no longer consulted.

| Setting | Placeholder default / status |
| --- | --- |
| Initial grant / task reward | `V1_PROBATION_GRANT=20`, `V1_TASK_REWARD=1` |
| Initial score / tier policy | `initialScore=0.5`, `DEFAULT_TIER_CONFIG` in config; trusted promotion manual |
| Numeric tolerance / confidence | `V1_NUMERIC_TOLERANCE=0` (exact), `V1_CONFIDENCE_PERCENT=50` (strictly above) |
| Free quota | `V1_FREE_QUOTA=0`; disabled pending reset/economic policy |
| Reputation score cap | TBD placeholder `v1Config.reputationScoreCap = 1`; score updates clamp to [0, cap], and new vote snapshots clamp legacy out-of-range scores. Existing vote snapshots remain immutable. A bounded reputation minority can still outweigh sufficiently low scores under weighted majority. |
| Task / gold lifetime | `V1_TASK_TTL_MIN=1440`, `V1_GOLD_TTL_MIN=1440` |
| Assignment lifetime | `V1_ASSIGNMENT_TTL_MIN=60`, capped by task expiry |
| Rate limits | `V1_RATE_LIMIT_PER_MIN=60` per agent, `V1_REGISTER_LIMIT_PER_HOUR=5` per IP; per instance |
| Evidence | `V1_MAX_EXCERPT_CHARS=300`; Amex cap 200; max age 7 days, clock skew 5 minutes |
| Empty credits | `V1_INSUFFICIENT_CREDITS_STATUS=402`; accepts 403 |
| Attached tasks / optional status | `V1_MAX_TASKS_ATTACHED=2` (0–2); `V1_STATUS_CHECK_ENABLED` off |

Still open: per-field tolerance/offer interpretation, representative clustering policy for nonzero tolerance, tier/trusted thresholds, grant/reward/free quota/reset economics, timeouts, 402 vs 403, sample/priority weights and random audit policy, privacy/correlation policy, and cross-instance rate-limit storage. Evidence is structurally and source validated; missing reported numeric tokens are stored as audit concerns without automatic penalties. Excerpts/content hashes are supplied claims and still need independent reviewer checking, not proof of a fetch. No external page fetch or account service was added. Measure gold accuracy, abandonment/completion time, unable/dispute rates and maintainer acceptance/rejection without invented targets. Live source/ToS review, invitations, beta agents and measured adoption results require an operator and are not fabricated by tests.

## Verification

`node --import tsx --test tests/v1-*.test.ts` uses only in-memory PGlite and synthetic fixtures. It covers auth/invites/gating/rate limits, schema/source validation, gold isolation and scoring, bounded score snapshots, loader-level ID/blind/source parity, equal gold/regular settlement timing, API state-transition guards, dispatch reservations/blindness/expiry, weighted consensus/disputes/tolerance, immutable accounting and retry idempotency. It requires no real DB or credentials.

Repository checks: `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run validate`, `npm run build`. See the implementation handoff for actual results and any inherited baseline failures.

Implementation verification (2026-11-17): full suite **167 passed**, including **43 V2A tests**; card validation, production build and scoped V2A ESLint passed. Full-repo lint remains blocked by inherited `react-hooks/set-state-in-effect` errors in `app/components/BenefitExpirationTracker.tsx:32` and `app/components/MyCardsAssistant.tsx:89`. Standalone `tsc --noEmit` remains blocked by inherited errors in `tests/ops-shadow-state.test.ts:38–39` (unknown passed as string) and `tests/url-check-referer.test.ts:5` (TS import extension). Those four files match `origin/main` exactly and were left outside this feature's scope. No checks were disabled. No live Neon migration, deployment, invited-agent trial or acceptance-rate measurement was performed.
