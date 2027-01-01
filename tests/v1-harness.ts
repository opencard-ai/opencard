import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { v1Config } from "@/lib/v1/config";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { V1Db, Queryable } from "@/lib/v1/db";

export const GOLD_SENTINEL = "GOLD_SENTINEL_9f2c71";
const root = path.join(__dirname, "..");

export async function makeTestDb(): Promise<{ db: V1Db; pg: PGlite }> {
  const pg = new PGlite();
  const migDir = path.join(root, "db/migrations");
  for (const f of readdirSync(migDir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(readFileSync(path.join(migDir, f), "utf8"));
  // Owner-controlled test policy; production provisions approved hashes separately.
  await pg.query(`UPDATE v1_write_policy SET open_signup=true, signup_grant=$1, task_reward=$2`, [v1Config.probationGrant(), v1Config.taskReward()]);
  const codes = ["synthetic-invite", "unused-invite", "concurrent-invite", "invite-a", "invite-b", "fake-invite-code-for-tests", "other-code",
    ...Array.from({ length: 200 }, (_, i) => `fake-invite-${i}`),
    ...Array.from({ length: 100 }, (_, i) => `fake-invite-settle-${i}`),
    ...Array.from({ length: 20 }, (_, i) => `fake-invite-review-${i}`)];
  const hashes = codes.map((code) => createHash("sha256").update(code).digest("hex"));
  await pg.query(`INSERT INTO v1_allowed_invites(code_hash) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING`, [hashes]);
  const wrap = (q: { query: PGlite["query"] }): Queryable => ({
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await q.query(sql, params as never[]);
      return { rows: r.rows as T[] };
    },
  });
  const db: V1Db = {
    ...wrap(pg),
    transaction: (fn) => pg.transaction((tx) => fn(wrap(tx as unknown as { query: PGlite["query"] }))),
  };
  return { db, pg };
}

/** Seeds FAKE fixtures directly via SQL (the only place the gold table is written). */
export async function seedFixtures(pg: PGlite): Promise<void> {
  const wl = JSON.parse(readFileSync(path.join(root, "tests/fixtures/v1/sources-whitelist.fake.json"), "utf8"));
  for (const e of wl.entries) {
    await pg.query(`INSERT INTO sources_whitelist (pattern, issuer, kind, tos_notes, dispatchable, fields) VALUES ($1,$2,$3,$4,$5, '["annual_fee","welcome_offer","sources[].url","status"]'::jsonb)`, [e.pattern, e.issuer, e.kind, e.tos_notes, e.dispatchable !== false]);
  }
  const fx = JSON.parse(readFileSync(path.join(root, "tests/fixtures/v1/tasks.fake.json"), "utf8"));
  const insert = async (t: Record<string, unknown>, isGold: boolean) => {
    await pg.query(
      `INSERT INTO tasks (task_id, card_id, field, type, instructions_code, allowed_sources, current_value, blind, is_gold, origin, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10, now() + interval '7 days')`,
      [t.task_id, t.card_id, t.field, t.type, t.instructions_code, JSON.stringify(t.allowed_sources),
        t.current_value === null ? null : JSON.stringify(t.current_value), t.blind, isGold, t.origin],
    );
  };
  for (const t of fx.tasks) await insert(t, false);
  for (const g of fx.gold) {
    await insert(g, true);
    await pg.query(`INSERT INTO task_gold_answers (task_id, gold_answer) VALUES ($1, $2::jsonb)`, [g.task_id, JSON.stringify(g.gold_answer)]);
  }
}

/** Test shortcut: assign every task to every agent (normally done by GET /cards via pickTasks). */
export async function assignAll(pg: PGlite): Promise<void> {
  await pg.query(
    `INSERT INTO task_assignments (assignment_id, task_id, agent_id, expires_at)
     SELECT 'as_' || md5(t.task_id || a.agent_id), t.task_id, a.agent_id, now() + interval '1 hour' FROM tasks t CROSS JOIN agents a
     ON CONFLICT (task_id, agent_id) DO NOTHING`,
  );
}

export function evidence(url = "https://issuer-alpha.example.com/cards/fake-card-alpha") {
  return {
    url,
    retrieved_at: new Date().toISOString(),
    excerpt: "FAKE excerpt: Annual fee $95",
    content_hash: "sha256:" + "a".repeat(64),
  };
}
