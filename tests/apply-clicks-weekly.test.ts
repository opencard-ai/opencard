import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runApplyClicksWeekly } from "../scripts/apply-clicks-weekly";
import type { ApplyCounterStore } from "../lib/apply-clicks";

const now = new Date("2026-12-08T12:00:00Z");
const store: ApplyCounterStore = {
  async hincrby() { assert.fail("read-only"); },
  async expire() { assert.fail("read-only"); },
  async hgetall(key) {
    return ({
      "2026-12-03": { "chase-ink-biz-cash": 2, "other-card": 4 },
      "2026-12-04": { "chase-ink-biz-cash": 3 },
      "2026-11-29": { "chase-ink-biz-cash": 2, "old-card": 3 },
    } as Record<string, Record<string, number>>)[key.slice(-10)] ?? {};
  },
};

test("weekly report builds tables, caps exclusions and compares both weeks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "weekly-"));
  try {
    const output: string[] = [];
    const args = ["--end", "2026-12-07", "--out-dir", dir, "--exclude", "2026-12-03:chase-ink-biz-cash:5", "--exclude", "2026-11-29:old-card:1"];
    assert.equal(await runApplyClicksWeekly(args, async () => store, s => output.push(s), now), 0);
    const report = JSON.parse(await readFile(join(dir, "apply-clicks-weekly-2026-12-07.json"), "utf8"));
    assert.deepEqual(report.window, { start: "2026-12-01", end: "2026-12-07" });
    assert.equal(report.partial, false);
    assert.deepEqual(report.rows.map((r: { card_id: string }) => r.card_id), ["other-card", "chase-ink-biz-cash"]);
    assert.deepEqual(report.totals.week, { raw: 9, excluded: 2, adjusted: 7 });
    assert.deepEqual(report.totals.prev_week, { raw: 5, excluded: 1, adjusted: 4 });
    assert.equal(report.totals.delta_adjusted, 3);
    assert.equal(report.totals.delta_pct, 75);
    assert.deepEqual(report.exclusions.map((e: { applied: number }) => e.applied), [1, 1, 1]);
    assert.ok(report.comparison.some((r: { card_id: string; delta: number }) => r.card_id === "old-card" && r.delta === -2));
    assert.match(output[0], /capped at stored count/);
    assert.match(output[0], /\| other-card \| · \| · \| 4/);
    assert.equal(await readFile(join(dir, "apply-clicks-weekly-2026-12-07.md"), "utf8"), output[0]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("partial day, zero baseline and output format", async () => {
  const dir = await mkdtemp(join(tmpdir(), "weekly-"));
  try {
    assert.equal(await runApplyClicksWeekly(["--end", "2026-12-08", "--out-dir", dir, "--format", "json"], async () => ({ ...store, hgetall: async () => ({}) }), () => {}, now), 0);
    const report = JSON.parse(await readFile(join(dir, "apply-clicks-weekly-2026-12-08.json"), "utf8"));
    assert.equal(report.partial, true);
    assert.equal(report.totals.delta_pct, null);
    await assert.rejects(readFile(join(dir, "apply-clicks-weekly-2026-12-08.md")));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("invalid arguments and store failures return generic errors without leaking secrets", async () => {
  const output: string[] = [];
  for (const args of [["--end", "2026-02-30"], ["--end", "bad"], ["--exclude", "2026-12-03:Bad:1"], ["--exclude", "2026-12-03:card:-1"], ["--format", "xml"], ["--end"]]) {
    assert.equal(await runApplyClicksWeekly(args, async () => store, s => output.push(s), now), 1);
  }
  assert.equal(await runApplyClicksWeekly([], async () => { throw new Error("planted-secret"); }, s => output.push(s), now), 1);
  assert.ok(output.every(s => !s.includes("planted-secret")));
});
