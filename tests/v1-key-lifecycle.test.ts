import { test } from "node:test";
import { strict as assert } from "node:assert";
import { makeTestDb } from "./v1-harness";
import { generateApiKey } from "../lib/v1/keys";
import { authenticate } from "../lib/v1/http";

test("legacy keys authenticate, rotation invalidates old keys, and revoked or expired keys fail", async () => {
  const { db, pg } = await makeTestDb();
  try {
    const old = generateApiKey(), next = generateApiKey();
    await db.query("INSERT INTO agents (agent_id, api_key_prefix, api_key_hash, agent_name, score) VALUES ($1,$2,$3,$4,0.5)", ["ag_test", old.lookup, old.hash, "Test"]);
    const request = (key: string) => new Request("https://example.test", { headers: { authorization: `Bearer ${key}` } });
    assert.ok(await authenticate(request(old.plaintext), db));
    const result = await db.query<{ rotated: boolean }>("SELECT public.v1_rotate_key($1,$2,$3,$4) AS rotated", ["ag_test", old.hash, next.lookup, next.hash]);
    assert.equal(result.rows[0].rotated, true);
    assert.equal(await authenticate(request(old.plaintext), db), null);
    assert.ok(await authenticate(request(next.plaintext), db));
    await db.query("UPDATE agents SET revoked_at = now() WHERE agent_id = $1", ["ag_test"]);
    assert.equal(await authenticate(request(next.plaintext), db), null);
    await db.query("UPDATE agents SET revoked_at = NULL, expires_at = now() - interval '1 second' WHERE agent_id = $1", ["ag_test"]);
    assert.equal(await authenticate(request(next.plaintext), db), null);
  } finally { await pg.close(); }
});
