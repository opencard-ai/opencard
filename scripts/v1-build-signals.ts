/** Offline signal builder. Private gold supplies only card/field/type metadata.
 * Usage: node --import tsx scripts/v1-build-signals.ts <gold.json> <whitelist.json> <out.json>
 * Catalog values are deliberately omitted: blind tasks need no inferred schema mapping.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { permittedSources, type SourceRule, type TaskType } from "../lib/v1/tasks";
import type { TaskSignal } from "../lib/v1-settle/task-ingest";
import { logFailure } from "../lib/v1-settle/admin";

const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const fields: Partial<Record<TaskType, RegExp>> = {
  link_check: /^sources\[\d*\]\.url$/,
  fee_check: /^annual_fee$/,
  welcome_offer_check: /^welcome_offer$/,
};

export function buildSignals(gold: unknown, whitelist: unknown, cards: unknown[]) {
  const entries = obj(whitelist).entries;
  const items = obj(gold).items;
  if (!Array.isArray(entries) || !Array.isArray(items)) throw new Error("invalid input structure");
  const rules: SourceRule[] = entries.map((entry) => {
    const e = obj(entry);
    if (typeof e.pattern !== "string" || typeof e.kind !== "string" ||
        (e.fields !== undefined && (!Array.isArray(e.fields) || !e.fields.every((f) => typeof f === "string")))) {
      throw new Error("invalid whitelist structure");
    }
    return { pattern: e.pattern, kind: e.kind, fields: (e.fields ?? []) as string[], dispatchable: e.dispatchable === true };
  });
  // Project metadata explicitly; no private answer or provenance enters candidates.
  const metadata = items.map((item) => {
    const g = obj(item);
    return { card_id: g.card_id, field: g.field, type: g.type };
  });
  const covered = new Set(metadata.map((g) => g.card_id));
  const signals: TaskSignal[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const card of cards.map(obj).sort((a, b) => Number(covered.has(b.card_id)) - Number(covered.has(a.card_id)))) {
    if (typeof card.card_id !== "string" || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(card.card_id)) { skipped++; continue; }
    const sources = Array.isArray(card.sources) ? card.sources : [];
    const urls = sources.map((s) => obj(s).url).filter((u): u is string => typeof u === "string");
    const candidates = [
      ...metadata.filter((g) => g.card_id === card.card_id),
      { field: "annual_fee", type: "fee_check" },
      { field: "welcome_offer", type: "welcome_offer_check" },
      ...sources.map((_, i) => ({ field: `sources[${i}].url`, type: "link_check" })),
    ];
    for (const c of candidates) {
      if (typeof c.type !== "string" || !Object.hasOwn(fields, c.type) ||
          typeof c.field !== "string" || !fields[c.type as TaskType]!.test(c.field)) { skipped++; continue; }
      const key = `${card.card_id}:${c.field}`;
      if (seen.has(key)) continue;
      // A link task must target its actual catalog source, never an invented index.
      const index = /^sources\[(\d+)\]\.url$/.exec(c.field);
      const target = index ? obj(sources[Number(index[1])]).url : undefined;
      const allowed = permittedSources(c.type === "link_check" && c.field !== "sources[].url" ? (typeof target === "string" ? [target] : []) : urls, c.field, rules);
      if (!allowed.length) { skipped++; continue; }
      seen.add(key);
      signals.push({ card_id: card.card_id, field: c.field, type: c.type as TaskType,
        origin: "weekly", allowed_sources: [...new Set(allowed)], blind: true, current_value: null });
    }
  }
  const by_type = { link_check: 0, fee_check: 0, welcome_offer_check: 0 };
  for (const signal of signals) by_type[signal.type as keyof typeof by_type]++;
  return { signals, counts: { created: signals.length, skipped, by_type } };
}

function main() {
  const [goldPath, whitelistPath, outputPath] = process.argv.slice(2);
  if (!goldPath || !whitelistPath || !outputPath) throw new Error("three paths required");
  const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
  const cards = readdirSync("data/cards").filter((file) => file.endsWith(".json")).sort()
    .map((file) => read(path.join("data/cards", file)));
  const result = buildSignals(read(goldPath), read(whitelistPath), cards);
  writeFileSync(outputPath, JSON.stringify(result.signals), { mode: 0o600, flag: "wx" });
  console.log(JSON.stringify(result.counts));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); } catch (e) { logFailure("build signals", e); process.exitCode = 1; }
}
