import { createHash } from "node:crypto";
import { v1Config } from "@/lib/v1/config";
import { getV1Db } from "@/lib/v1/db";
import { appendLedger } from "@/lib/v1/credits";
import { generateApiKey, hashesEqual, newId } from "@/lib/v1/keys";
import { clientIp, internalError, notEnabled, readJsonBody, v1Error, v1Json } from "@/lib/v1/http";
import { sharedV1RateLimit } from "@/lib/v1/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

class InviteUsed extends Error {}
class RegistrationCapped extends Error {
  constructor(readonly retryAfter: number) { super(); }
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function inviteOk(code: string | null): boolean {
  if (!code) return false;
  const h = sha(code);
  return v1Config.inviteCodes().some((c) => hashesEqual(sha(c), h));
}

export async function POST(req: Request) {
  const off = notEnabled();
  if (off) return off;
  const rl = await sharedV1RateLimit(`register:${clientIp(req)}`, v1Config.registerRateLimitPerHour(), 3600_000);
  if (!rl.allowed) {
    const res = v1Error(429, "rate_limited", { rateLimit: rl });
    res.headers.set("Retry-After", String(Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 1000))));
    return res;
  }
  const invite = req.headers.get("x-invite-code");
  const open = v1Config.openSignup();
  if ((!open || invite !== null) && !inviteOk(invite)) return v1Error(403, "invite_required", { rateLimit: rl });
  const inviteHash = invite === null ? null : sha(invite);

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return v1Error(parsed.status, parsed.error, { rateLimit: rl });
  const b = parsed.body as Record<string, unknown> | null;
  const name = b && typeof b === "object" ? b.agent_name : undefined;
  const email = b && typeof b === "object" ? b.contact_email : undefined;
  const errors: string[] = [];
  if (typeof name !== "string" || !/^[A-Za-z0-9 ._-]{1,80}$/.test(name)) errors.push("agent_name");
  if (email !== undefined && (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) errors.push("contact_email");
  if (errors.length) return v1Error(422, "invalid_request", { rateLimit: rl }, { fields: errors });

  try {
    const db = await getV1Db();
    const key = generateApiKey();
    const agentId = newId("ag");
    const grant = v1Config.probationGrant();
    if (inviteHash !== null) {
      const used = await db.query(`SELECT 1 FROM invite_codes WHERE code_hash = $1`, [inviteHash]);
      if (used.rows.length) return v1Error(403, "invite_used", { rateLimit: rl });
    }
    const claimed = await db.transaction(async (tx) => {
      if (open) {
        // Bound connection occupancy while waiting; supported by PostgreSQL and PGlite.
        await tx.query(`SET LOCAL lock_timeout = '3s'`);
        // Stable namespace shared by all registration instances. Hold through commit/rollback.
        await tx.query(`SELECT pg_advisory_xact_lock(182836, 1)`);
        // Recheck optional codes after waiting, so concurrent reuse keeps the invite_used error.
        if (inviteHash !== null) {
          const used = await tx.query(`SELECT 1 FROM invite_codes WHERE code_hash = $1`, [inviteHash]);
          if (used.rows.length) throw new InviteUsed();
        }
        // A separate statement after acquiring the lock sees the preceding commit at READ COMMITTED.
        const { rows } = await tx.query<{ count: string; retry_after: number }>(
          `SELECT count(*) AS count,
                  GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
                    (date_trunc('day', statement_timestamp() AT TIME ZONE 'UTC') + interval '1 day')
                      AT TIME ZONE 'UTC' - statement_timestamp()
                  ))))::int AS retry_after
             FROM agents
            WHERE created_at >= date_trunc('day', statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
        );
        if (Number(rows[0].count) >= v1Config.registerDailyCap()) throw new RegistrationCapped(rows[0].retry_after);
      }
      await tx.query(
        // Open registrations use statement time: a lock wait may span UTC midnight.
        `INSERT INTO agents (agent_id, api_key_prefix, api_key_hash, agent_name, contact_email, score, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, ${open ? "statement_timestamp()" : "now()"})`,
        [agentId, key.lookup, key.hash, name, (email as string | undefined) ?? null, v1Config.initialScore],
      );
      // One-time invite: the code (hashed) is bound to exactly this agent. A concurrent reuse loses here.
      if (inviteHash !== null) {
        const inv = await tx.query(
          `INSERT INTO invite_codes (code_hash, used_by, used_at) VALUES ($1, $2, now()) ON CONFLICT (code_hash) DO NOTHING RETURNING code_hash`,
          [inviteHash, agentId],
        );
        if (!inv.rows.length) throw new InviteUsed();
      }
      if (grant > 0) await appendLedger(tx, { agentId, delta: grant, reason: "probation_grant", refId: agentId, state: "confirmed" });
      return true;
    }).catch((e) => { if (e instanceof InviteUsed) return false; throw e; });
    if (!claimed) return v1Error(403, "invite_used", { rateLimit: rl });
    // The plaintext key is returned exactly once, here, and never stored or logged.
    return v1Json(
      { agent_id: agentId, api_key: key.plaintext, tier: "probation", credits: { balance: grant, pending: 0 }, note: "Store this api_key now; it cannot be retrieved again." },
      201,
      { balance: grant, pending: 0, tier: "probation", rateLimit: rl },
    );
  } catch (err) {
    if (err instanceof RegistrationCapped) {
      const res = v1Error(429, "registration_capped", { rateLimit: rl });
      res.headers.set("Retry-After", String(err.retryAfter));
      return res;
    }
    if ((err as { code?: unknown } | null)?.code === "55P03") {
      const res = v1Error(503, "registration_busy", { rateLimit: rl });
      res.headers.set("Retry-After", "3");
      return res;
    }
    return internalError(err);
  }
}
