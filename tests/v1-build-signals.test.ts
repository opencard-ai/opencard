import { it } from "node:test";
import assert from "node:assert/strict";
import { buildSignals } from "../scripts/v1-build-signals";
import { ingestTask } from "../lib/v1-settle/task-ingest";
import { makeTestDb } from "./v1-harness";

const url = "https://issuer.example/cards/fake";
const whitelist = { entries: [
  { pattern: "https://issuer.example/cards/", kind: "official", dispatchable: true,
    fields: ["annual_fee", "welcome_offer", "sources[].url"] },
  { pattern: "https://blocked.example/", kind: "official", dispatchable: false, fields: ["annual_fee"] },
  { pattern: "https://review.example/", kind: "third_party", dispatchable: true, fields: ["annual_fee"] },
] };
const card = { card_id: "fake-card", sources: [{ url }, { url: "https://blocked.example/card" }, { url: "https://review.example/card" }] };

it("projects only gold metadata and produces ingestible blind signals from approved catalog URLs", async () => {
  const privateAnswer = "synthetic-answer-must-stay-private";
  const item = { card_id: "fake-card", field: "annual_fee", type: "fee_check" };
  const gold = { items: [{ ...item, gold_answer: privateAnswer, gold_id: "fake-private-id", notes: "private-note", confirmed_by: "private-author" }] };
  const out = buildSignals(gold, whitelist, [card]);
  assert.deepEqual(out, buildSignals({ items: [item] }, whitelist, [card]));
  const serialized = JSON.stringify(out.signals);
  for (const forbidden of ["gold_answer", "gold_id", "task_gold_answers", privateAnswer, "private-note", "private-author"]) {
    assert.ok(!serialized.includes(forbidden));
  }
  assert.equal(out.signals.length, 3);
  const { db, pg } = await makeTestDb();
  try {
    await pg.query(`INSERT INTO sources_whitelist (pattern, issuer, kind, fields, dispatchable)
      VALUES ('https://issuer.example/cards/', 'FAKE', 'official', '["annual_fee","welcome_offer","sources[].url"]', true)`);
    for (const signal of out.signals) {
      assert.deepEqual(Object.keys(signal).sort(), ["allowed_sources", "blind", "card_id", "current_value", "field", "origin", "type"]);
      assert.deepEqual(signal.allowed_sources, [url]);
      assert.equal(signal.blind, true);
      assert.equal(signal.current_value, null);
      assert.equal(await ingestTask(db, signal), true);
      assert.equal(await ingestTask(db, signal), false);
    }
  } finally { await pg.close(); }
});

it("ignores missing or invalid catalog values and unsupported gold fields/types", () => {
  const gold = { items: [
    { card_id: "fake-card", field: "status", type: "status_check" },
    { card_id: "fake-card", field: "sources[99].url", type: "link_check" },
    { card_id: "fake-card", field: "annual_fee", type: "constructor" },
    null,
  ] };
  const out = buildSignals(gold, whitelist, [null, {}, { card_id: "bad/id" },
    { ...card, annual_fee: "invalid", welcome_offer: { bonus_points: "invalid" } },
    { card_id: "missing-sources", sources: [null, {}, { url: 123 }, { url: "invalid-url" }] }]);
  assert.equal(out.signals.length, 3);
  assert.ok(out.signals.every((s) => s.current_value === null && s.type !== "status_check"));
  assert.ok(out.counts.skipped > 0);
  assert.deepEqual(buildSignals({ items: [] }, { entries: [] }, [card]).signals, []);
});

it("fails closed on malformed private input structures", () => {
  assert.throws(() => buildSignals({}, whitelist, [card]));
  assert.throws(() => buildSignals({ items: [] }, {}, [card]));
  assert.throws(() => buildSignals({ items: [] }, { entries: [{ fields: "invalid" }] }, [card]));
});

it("supports gold metadata for generic catalog links and prioritizes covered cards", () => {
  const gold = { items: [{ card_id: "fake-card", field: "sources[].url", type: "link_check" }] };
  const out = buildSignals(gold, whitelist, [{ ...card, card_id: "another-card" }, card]);
  assert.equal(out.signals[0].card_id, "fake-card");
  assert.equal(out.signals[0].field, "sources[].url");
  assert.deepEqual(out.signals[0].allowed_sources, [url]);
});
