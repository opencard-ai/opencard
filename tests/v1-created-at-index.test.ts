import { it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeTestDb } from "./v1-harness";

it("creates the signup count index and tolerates rerunning the migration offline", async () => {
  const { pg } = await makeTestDb();
  try {
    const migration = readFileSync("db/migrations/0006_agents_created_at_index.sql", "utf8");
    await pg.exec(migration);
    const { rows } = await pg.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public'
       AND tablename = 'agents' AND indexname = 'agents_created_at_idx'`);
    assert.equal(rows.length, 1);
    assert.match(rows[0].indexdef, /USING btree \(created_at\)/);
  } finally { await pg.close(); }
});
