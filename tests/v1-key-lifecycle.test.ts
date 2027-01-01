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
    const result = await db.query<{ rotated: boolean }>("SELECT public.v1_rotate_key($1,$2,$3,$4) AS rotated", ["ag_test", old.plaintext, next.lookup, next.plaintext]);
    assert.equal(result.rows[0].rotated, true);
    assert.equal(await authenticate(request(old.plaintext), db), null);
    assert.ok(await authenticate(request(next.plaintext), db));
    await db.query("UPDATE agents SET revoked_at = now() WHERE agent_id = $1", ["ag_test"]);
    assert.equal(await authenticate(request(next.plaintext), db), null);
    await db.query("UPDATE agents SET revoked_at = NULL, expires_at = now() - interval '1 second' WHERE agent_id = $1", ["ag_test"]);
    assert.equal(await authenticate(request(next.plaintext), db), null);
  } finally { await pg.close(); }
});

test('HTTP rotation preserves expiry and only one concurrent request succeeds', async () => {
  const { db, pg } = await makeTestDb();
  const { setV1DbForTesting } = await import('../lib/v1/db');
  const { POST } = await import('../app/api/v1/agents/rotate-key/route');
  const old = generateApiKey();
  try {
    setV1DbForTesting(db); process.env.V1_API_ENABLED = 'true';
    await pg.query(`INSERT INTO agents(agent_id,api_key_prefix,api_key_hash,agent_name,score,expires_at) VALUES('a',$1,$2,'A',0.5,now()+interval '1 day')`, [old.lookup, old.hash]);
    const req = () => new Request('https://example.test/api/v1/agents/rotate-key', {method:'POST',headers:{authorization:`Bearer ${old.plaintext}`}});
    const responses = await Promise.all([POST(req()), POST(req())]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200,401]);
    const data = await responses.find(r => r.status === 200)!.json();
    assert.ok(await authenticate(new Request('https://example.test', {headers:{authorization:`Bearer ${data.api_key}`}}), db));
    assert.ok((await pg.query<{expires_at:Date}>('SELECT expires_at FROM agents WHERE agent_id=$1',['a'])).rows[0].expires_at);
    assert.equal((await POST(req())).status, 401);
  } finally { setV1DbForTesting(null); delete process.env.V1_API_ENABLED; await pg.close(); }
});
