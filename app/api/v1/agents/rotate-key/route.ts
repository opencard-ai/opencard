import { getV1Db } from "@/lib/v1/db";
import { generateApiKey, hashApiKey } from "@/lib/v1/keys";
import { agentRateLimit, authenticate, internalError, notEnabled, v1Error, v1Json } from "@/lib/v1/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const off = notEnabled();
  if (off) return off;
  try {
    const db = await getV1Db();
    const agent = await authenticate(req, db);
    if (!agent) return v1Error(401, "unauthorized");
    const rl = agentRateLimit(agent.agent_id);
    if (!rl.allowed) return v1Error(429, "rate_limited", { rateLimit: rl });
    const old = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") || "")![1];
    const key = generateApiKey();
    const result = await db.query<{ rotated: boolean }>("SELECT public.v1_rotate_key($1,$2,$3,$4) AS rotated", [agent.agent_id, hashApiKey(old), key.lookup, key.hash]);
    if (!result.rows[0]?.rotated) return v1Error(401, "unauthorized");
    return v1Json({ api_key: key.plaintext, note: "Store this api_key now; it cannot be retrieved again." }, 200, { rateLimit: rl });
  } catch (err) { return internalError(err); }
}
