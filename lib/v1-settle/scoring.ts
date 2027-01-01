/**
 * Offline settlement for Verify-to-Access (spec 5.x step 6). NOT imported by any /api/v1 route:
 * this is the only code that reads task_gold_answers, and it runs from scripts/v1-settle.ts with a
 * privileged DB role. Consensus output goes only to consensus_suggestions; data/cards is never written.
 */
import type { Queryable, V1Db } from "../v1/db";
import { appendLedger } from "../v1/credits";
import { newId } from "../v1/keys";
import type { TaskType } from "../v1/tasks";

import { v1Config, DEFAULT_TIER_CONFIG, type TierConfig } from "../v1/config";
export { DEFAULT_TIER_CONFIG } from "../v1/config";

/** link_check: scheme-insensitive host+path; query/fragment stripped; trailing slash ignored. */
export function normalizeLinkUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    const p = u.pathname.replace(/\/+$/, "");
    return `${u.host.toLowerCase()}${p}`;
  } catch {
    return null;
  }
}

/** Canonical comparable form of a result for a task type. Unknown keys are dropped. */
export function canonical(type: TaskType, r: Record<string, unknown>): string {
  switch (type) {
    case "link_check":
      return JSON.stringify([r.http_status, normalizeLinkUrl(r.final_url), r.is_official_redirect]);
    case "fee_check":
      return JSON.stringify([r.annual_fee, r.first_year_waived]);
    case "welcome_offer_check":
      return JSON.stringify([r.bonus_amount, r.bonus_unit, r.spending_requirement, r.time_period_months]);
    case "status_check":
      return JSON.stringify([r.status]);
  }
}

const SCHEMA_KEYS: Record<TaskType, string[]> = {
  link_check: ["http_status", "final_url", "is_official_redirect"],
  fee_check: ["annual_fee", "first_year_waived"],
  welcome_offer_check: ["bonus_amount", "bonus_unit", "spending_requirement", "time_period_months"],
  status_check: ["status"],
};

/**
 * Gold grading compares ONLY the schema keys present in the gold answer (e.g. a fee_check gold with just
 * annual_fee ignores first_year_waived). Extra keys in gold outside the response schema are ignored.
 * A gold answer with no gradable keys never passes.
 */
export function matchesGold(type: TaskType, result: Record<string, unknown>, gold: Record<string, unknown>): boolean {
  const keys = SCHEMA_KEYS[type].filter((k) => k in gold);
  if (!keys.length) return false;
  return keys.every((k) =>
    type === "link_check" && k === "final_url"
      ? normalizeLinkUrl(result[k]) !== null && normalizeLinkUrl(result[k]) === normalizeLinkUrl(gold[k])
      : result[k] === gold[k],
  );
}

/** Compare numeric fields within a placeholder absolute tolerance; other fields remain exact. */
export function answersMatch(type: TaskType, a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return SCHEMA_KEYS[type].every((k) => {
    if (type !== "link_check" && typeof a[k] === "number" && typeof b[k] === "number") return Math.abs((a[k] as number) - (b[k] as number)) <= v1Config.numericTolerance();
    if (type === "link_check" && k === "final_url") return normalizeLinkUrl(a[k]) === normalizeLinkUrl(b[k]);
    return a[k] === b[k];
  });
}

async function settleReward(tx: Queryable, voteId: string, agentId: string, ok: boolean, hidden = true) {
  const { rows } = await tx.query<{ entry_id: string; delta: number }>(
    `SELECT entry_id, delta FROM credit_ledger WHERE ref_id = $1 AND reason = 'task_reward' AND state = 'provisional' AND delta > 0
       AND NOT EXISTS (SELECT 1 FROM credit_ledger c WHERE c.ref_id = $1 AND c.reason = 'clawback')`,
    [voteId],
  );
  for (const r of rows) {
    // Cancel pending with an inverse entry; originals are never updated.
    const clawback = await appendLedger(tx, { agentId, delta: -Number(r.delta), reason: "clawback", refId: voteId, state: "provisional" });
    if (hidden) await tx.query(`INSERT INTO v1_hidden_gold_ledger(entry_id,agent_id) VALUES ($1,$2)`, [clawback, agentId]);
    if (ok) {
      const reward = await appendLedger(tx, { agentId, delta: Number(r.delta), reason: "task_reward", refId: voteId, state: "confirmed" });
      if (hidden) await tx.query(`INSERT INTO v1_hidden_gold_ledger(entry_id,agent_id) VALUES ($1,$2)`, [reward, agentId]);
    }
  }
}

async function updateAgent(tx: Queryable, agentId: string, scoreDelta: number, cfg: TierConfig) {
  await tx.query(
    `UPDATE agents SET score = LEAST($3, GREATEST(0, score + $2)), tasks_completed = tasks_completed + 1 WHERE agent_id = $1`,
    [agentId, scoreDelta, v1Config.reputationScoreCap],
  );
  const { rows } = await tx.query<{ pass: string | number; graded: string | number; tier: string }>(
    `SELECT COUNT(*) FILTER (WHERE v.outcome = 'gold_pass') AS pass,
            COUNT(*) FILTER (WHERE v.outcome IN ('gold_pass','gold_fail')) AS graded,
            (SELECT tier FROM agents WHERE agent_id = $1) AS tier
       FROM votes v WHERE v.agent_id = $1`,
    [agentId],
  );
  const pass = Number(rows[0].pass), graded = Number(rows[0].graded);
  const acc = graded ? pass / graded : null;
  let tier = rows[0].tier;
  if (acc !== null && graded >= cfg.restrict_min_gold && acc < cfg.restrict_below_accuracy) tier = "restricted";
  else if (tier === "probation" && acc !== null && graded >= cfg.standard_min_gold && acc >= cfg.standard_min_accuracy) tier = "standard";
  await tx.query(`UPDATE agents SET gold_accuracy = $2, tier = $3 WHERE agent_id = $1`, [agentId, acc, tier]);
}

export interface SettleSummary {
  gold_pass: number; gold_fail: number; agreed: number; disagreed: number; expired_votes: number;
  suggestions: number; settled_tasks: number; expired_tasks: number; disputed_tasks: number;
}

type VoteRow = { vote_id: string; agent_id: string; weight: string | number; result: { result?: Record<string, unknown>; evidence?: unknown } };

/** Gold grading for one task (own transaction). */
async function gradeGoldTask(db: V1Db, taskId: string, cfg: TierConfig, sum: SettleSummary) {
  await db.transaction(async (tx) => {
    const t = await tx.query<{ type: TaskType; gold_answer: Record<string, unknown> }>(
      `SELECT t.type, g.gold_answer FROM tasks t JOIN task_gold_answers g ON g.task_id = t.task_id WHERE t.task_id = $1 AND t.state = 'quorum' FOR UPDATE OF t`,
      [taskId],
    );
    if (!t.rows[0]) return;
    const votes = await tx.query<VoteRow>(
      `SELECT vote_id, agent_id, weight, result FROM votes WHERE task_id = $1 AND outcome = 'pending' ORDER BY submitted_at FOR UPDATE`,
      [taskId],
    );
    if (votes.rows.length !== 3) { await expireLockedTask(tx, taskId, votes.rows, sum); return; }
    for (const v of votes.rows) {
      const ok = matchesGold(t.rows[0].type, v.result.result ?? {}, t.rows[0].gold_answer);
      await tx.query(`UPDATE votes SET outcome = $2 WHERE vote_id = $1`, [v.vote_id, ok ? "gold_pass" : "gold_fail"]);
      await settleReward(tx, v.vote_id, v.agent_id, ok, true);
      await updateAgent(tx, v.agent_id, ok ? cfg.score_gold_pass : cfg.score_gold_fail, cfg);
      await tx.query(`INSERT INTO v1_unpublished_gold(vote_id,agent_id) VALUES ($1,$2)`, [v.vote_id, v.agent_id]);
      if (ok) sum.gold_pass++; else sum.gold_fail++;
    }
    // Gold tasks at quorum close without a suggestion (their answer is already known).
    const closed = await tx.query(`UPDATE tasks SET state = 'settled' WHERE task_id = $1 AND state = 'quorum' RETURNING 1`, [taskId]);
    sum.settled_tasks += closed.rows.length;
  });
}

/** Caller holds the task lock. Also resolves malformed quorum tasks instead of stranding them. */
async function expireLockedTask(tx: Queryable, taskId: string, votes: VoteRow[], sum: SettleSummary) {
  for (const v of votes) {
    await tx.query(`UPDATE votes SET outcome = 'expired' WHERE vote_id = $1`, [v.vote_id]);
    await settleReward(tx, v.vote_id, v.agent_id, false);
    sum.expired_votes++;
  }
  await tx.query(`UPDATE tasks SET state = 'expired' WHERE task_id = $1`, [taskId]);
  sum.expired_tasks++;
}

/** Open tasks of either class expire without grading or changing reputation. */
async function expireTask(db: V1Db, taskId: string, sum: SettleSummary) {
  await db.transaction(async (tx) => {
    const t = await tx.query(`SELECT 1 FROM tasks WHERE task_id = $1 AND state = 'open' AND expires_at <= now() FOR UPDATE`, [taskId]);
    if (!t.rows.length) return;
    const votes = await tx.query<VoteRow>(`SELECT vote_id, agent_id FROM votes WHERE task_id = $1 AND outcome = 'pending' ORDER BY submitted_at, vote_id FOR UPDATE`, [taskId]);
    await expireLockedTask(tx, taskId, votes.rows, sum);
  });
}

/** Reputation-weighted majority for one non-gold task at quorum (own transaction). */
async function settleConsensusTask(db: V1Db, taskId: string, cfg: TierConfig, sum: SettleSummary) {
  await db.transaction(async (tx) => {
    const tr = await tx.query<{ task_id: string; card_id: string; field: string; type: TaskType; current_value: unknown }>(
      `SELECT task_id, card_id, field, type, current_value FROM tasks WHERE task_id = $1 AND NOT is_gold AND state = 'quorum' FOR UPDATE`,
      [taskId],
    );
    const t = tr.rows[0];
    if (!t) return;
    const votes = await tx.query<VoteRow>(
      `SELECT vote_id, agent_id, weight, result FROM votes WHERE task_id = $1 AND outcome = 'pending' ORDER BY submitted_at, vote_id FOR UPDATE`,
      [taskId],
    );
    const buckets = new Map<string, { w: number; n: number; sample: Record<string, unknown> }>();
    for (const v of votes.rows) {
      const sample = v.result.result ?? {};
      const existing = [...buckets.entries()].find(([, b]) => answersMatch(t.type, sample, b.sample));
      const k = existing?.[0] ?? canonical(t.type, sample);
      const b = buckets.get(k) ?? { w: 0, n: 0, sample: v.result.result ?? {} };
      b.w += Number(v.weight); b.n++; buckets.set(k, b);
    }
    if (votes.rows.length !== 3) { await expireLockedTask(tx, taskId, votes.rows, sum); return; }
    const total = [...buckets.values()].reduce((a, b) => a + b.w, 0);
    const ranked = [...buckets.entries()].sort((a, b) => b[1].w - a[1].w);
    const top = ranked[0];
    if (!top || total <= 0 || top[1].w / total <= v1Config.confidencePercent() / 100 || (ranked[1] && ranked[1][1].w === top[1].w)) {
      await tx.query(`UPDATE tasks SET state = 'disputed' WHERE task_id = $1`, [taskId]);
      for (const v of votes.rows) {
        await tx.query(`UPDATE votes SET outcome = 'disputed' WHERE vote_id = $1`, [v.vote_id]);
        await settleReward(tx, v.vote_id, v.agent_id, false);
      }
      sum.disputed_tasks++;
      return;
    }
    for (const v of votes.rows) {
      const ok = answersMatch(t.type, v.result.result ?? {}, top[1].sample);
      await tx.query(`UPDATE votes SET outcome = $2 WHERE vote_id = $1`, [v.vote_id, ok ? "agreed" : "disagreed"]);
      await settleReward(tx, v.vote_id, v.agent_id, ok);
      await updateAgent(tx, v.agent_id, ok ? cfg.score_agree : cfg.score_disagree, cfg);
      if (ok) sum.agreed++; else sum.disagreed++;
    }
    // A stored link string describes a healthy unchanged URL. Errors and redirects remain suggestions.
    const current = t.type === "link_check" && typeof t.current_value === "string"
      ? { http_status: 200, final_url: t.current_value, is_official_redirect: false }
      : t.current_value;
    const currentMatches = current && typeof current === "object" && answersMatch(t.type, current as Record<string, unknown>, top[1].sample);
    if (!currentMatches) {
      await tx.query(
        `INSERT INTO consensus_suggestions (suggestion_id, task_id, card_id, field, current_value, suggested_value, support)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb)`,
        [newId("cs"), t.task_id, t.card_id, t.field, t.current_value == null ? null : JSON.stringify(t.current_value),
          JSON.stringify(top[1].sample), JSON.stringify({ votes: top[1].n, weight: top[1].w, total_weight: total, confidence: top[1].w / total,
            evidence: votes.rows.filter((v) => answersMatch(t.type, v.result.result ?? {}, top[1].sample)).map((v) => v.result.evidence) })],
      );
      sum.suggestions++;
    }
    await tx.query(`UPDATE tasks SET state = 'settled' WHERE task_id = $1`, [taskId]);
    sum.settled_tasks++;
  });
}

/** Settles task by task, each in its own transaction, so one bad task never blocks or rolls back the rest. */
export async function settle(db: V1Db): Promise<SettleSummary> {
  const sum: SettleSummary = { gold_pass: 0, gold_fail: 0, agreed: 0, disagreed: 0, expired_votes: 0, suggestions: 0, settled_tasks: 0, expired_tasks: 0, disputed_tasks: 0 };
  // One global weekly epoch, before grading this run, decouples publication from gold events.
  await db.transaction(async (tx) => {
    const epoch = await tx.query(`UPDATE v1_publication_epoch SET published_week=date_trunc('week', now() AT TIME ZONE 'UTC') WHERE singleton AND published_week < date_trunc('week', now() AT TIME ZONE 'UTC') RETURNING singleton`);
    if (!epoch.rows.length) return;
    await tx.query(`UPDATE agents SET public_score=score, public_tier=tier, public_gold_accuracy=gold_accuracy, public_tasks_completed=tasks_completed`);
    await tx.query(`DELETE FROM v1_hidden_gold_ledger`);
    await tx.query(`DELETE FROM v1_unpublished_gold`);
  });
  const cfg = DEFAULT_TIER_CONFIG;
  const ids = async (sql: string) => (await db.query<{ task_id: string }>(sql)).rows.map((r) => r.task_id);
  // Gold and regular votes remain pending until quorum; incomplete open tasks expire identically.
  for (const id of await ids(`SELECT task_id FROM tasks WHERE is_gold AND state = 'quorum'`)) await gradeGoldTask(db, id, cfg, sum);
  // 2) Expire overdue open tasks.
  for (const id of await ids(`SELECT task_id FROM tasks WHERE state = 'open' AND expires_at <= now()`)) await expireTask(db, id, sum);
  // 3) Consensus on non-gold tasks at quorum.
  for (const id of await ids(`SELECT task_id FROM tasks WHERE NOT is_gold AND state = 'quorum'`)) await settleConsensusTask(db, id, cfg, sum);
  return sum;
}
