# Audit scripts

Run from the repository root with `node --import tsx scripts/audit/<script>.ts`
(or `npx tsx`). No database credentials, API keys or optional DB environment
variables are needed: “database” means the local `data/cards` JSON catalog.
Scripts read card data and write reports; they never publish card changes.

| Script | Purpose | Flags |
| --- | --- | --- |
| `url-check.ts` | GET HTTPS source URLs, follow redirects, retry 404/410 with a same-card issuer Referer | `--out FILE`, `--official-only`, `--help` / `-h` |
| `db-audit.ts` | Audit local JSON, optionally consume URL results; write JSON and Markdown | `--today YYYY-MM-DD`, `--urls FILE`, `--out-dir DIR`, `--help` / `-h` |
| `weekly.ts` | Run both audits, compare against latest earlier report, render notification | `--help` / `-h` |
| `weekly-summary.ts` | Pure Traditional Chinese summary renderer; not a CLI | none |
| `finding-key.ts` | Stable finding keys and new/escalated classification; not a CLI | none |
| `shared.ts` | Argument/date validation, report serialization and safe CLI errors | none |

Value flags accept `--flag VALUE` and `--flag=VALUE`. Unknown flags, missing or
empty values and invalid dates are errors. Existing flag names remain supported.
No `--dry-run` is needed: these scripts only generate audit reports. No limit flag
is provided because partial weekly reports would produce incomplete baselines.

Defaults: Pacific calendar date (`America/Los_Angeles`),
`artifacts/audit/<date>-url-check.json`, and
`artifacts/audit/<date>-db-audit.{json,md}`. JSON retains two-space indentation and
a trailing newline. A missing default URL report skips reachability with a clear
stderr message; an explicitly requested missing or malformed `--urls` input fails.
Findings, including broken links, are report content and do not fail a completed
audit. URL requests have a 20-second deadline covering headers, retry and body;
hosts run in parallel, with 1.5 seconds between same-host requests. 401/403/429
and successful Referer recovery count as blocked. `--official-only` retains the
existing third-party host exclusion list; it is not a canonical issuer allowlist.

Environment variable names: `OPENCARD_AUDIT_DIR`, `OPENCARD_AUDIT_TODAY`
(weekly report history/output directory and pinned Pacific date),
`URL_CHECK_NO_RUN` (legacy URL CLI suppression), `NODE_NO_WARNINGS`,
`NODE_OPTIONS` (Node runtime configuration). No required secrets or DB env vars.

Exit codes: 0 = completed (or weekly overlap skipped); 1 = operational failure;
2 = invalid arguments/configuration, or weekly card-data change detected.
Weekly stdout is a summary of new high/medium findings and severity escalations,
or exactly `NO_REPLY` when there is no notification, no earlier baseline, or a
live lock. Diagnostics go to stderr. Summary text is capped at 1800 characters.
Finding key normalization and baseline identities are unchanged.

`npm run -s audit:weekly` runs `weekly.ts`. `weekly-audit-cloud.yml` and
`ops-shadow-with-state.yml` pin the date and use a runner-temp report directory
through the existing env vars. Earlier dated reports supply the baseline;
same-day reruns keep the first saved report. Children write into scratch space,
then reports are promoted after the card-data hash check. Weekly uses a
single-host PID lock in the OS temp directory; live owners are never evicted
just because a run is old. Fresh incomplete locks are conservatively skipped.
State persistence and notification remain the workflows' responsibility.
See `docs/operations/offer-audit-cloud.md` and `ops-shadow-with-state.md`.

Offline tests (fetch is mocked; local catalog fixtures live in OS temp):

```sh
node --import tsx --test tests/audit-*.test.ts tests/url-check-referer.test.ts
```
