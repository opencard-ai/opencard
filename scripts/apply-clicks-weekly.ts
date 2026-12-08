/** Read-only weekly apply-click report; uses the existing Redis environment. */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { applyCounterKey, isApplyCardId, readApplyCounts, type ApplyCounterFactory } from "../lib/apply-clicks";

type Exclusion = { day: string; card_id: string; n: number; applied: number };
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const cell = (n: number) => n === 0 ? "·" : String(n);

export async function runApplyClicksWeekly(args: string[], getStore?: ApplyCounterFactory, output: (text: string) => void = console.log, now = new Date()): Promise<number> {
  try {
    const today = now.toISOString().slice(0, 10);
    let end = shift(today, -1), outDir = existsSync("/workspace/bot-daily/opencard") ? "/workspace/bot-daily/opencard" : process.cwd();
    let format = "both";
    const exclusions: Exclusion[] = [{ day: "2026-12-03", card_id: "chase-ink-biz-cash", n: 1, applied: 0 }];
    for (let i = 0; i < args.length; i += 2) {
      const option = args[i], value = args[i + 1];
      if (!value || value.startsWith("--")) throw new Error("Missing argument");
      if (option === "--end") end = value;
      else if (option === "--out-dir") outDir = value;
      else if (option === "--format" && ["md", "json", "both"].includes(value)) format = value;
      else if (option === "--exclude") {
        const parts = value.split(":");
        if (parts.length !== 3 || !isApplyCardId(parts[1]) || !/^\d+$/.test(parts[2]) || !Number.isSafeInteger(Number(parts[2]))) throw new Error("Invalid exclusion");
        applyCounterKey(parts[0]);
        exclusions.push({ day: parts[0], card_id: parts[1], n: Number(parts[2]), applied: 0 });
      } else throw new Error("Invalid option");
    }
    applyCounterKey(end);
    const days = Array.from({ length: 7 }, (_, i) => shift(end, i - 6));
    const prev_days = Array.from({ length: 7 }, (_, i) => shift(end, i - 13));
    // Also validate derived dates, including the lower edge of the supported range.
    [...prev_days, ...days].forEach(applyCounterKey);
    const data = await Promise.all([...prev_days, ...days].map(day => readApplyCounts(day, getStore)));
    const counts = new Map<string, number>();
    for (const entries of data) for (const entry of entries) counts.set(`${entry.day}:${entry.card_id}`, entry.clicks);
    const deducted = new Map<string, number>();
    for (const exclusion of exclusions) {
      if (![...prev_days, ...days].includes(exclusion.day)) continue;
      const key = `${exclusion.day}:${exclusion.card_id}`;
      exclusion.applied = Math.min(exclusion.n, (counts.get(key) ?? 0) - (deducted.get(key) ?? 0));
      deducted.set(key, (deducted.get(key) ?? 0) + exclusion.applied);
    }
    const ids = [...new Set(data.flat().map(entry => entry.card_id))];
    const raw = (day: string, id: string) => counts.get(`${day}:${id}`) ?? 0;
    const excluded = (day: string, id: string) => deducted.get(`${day}:${id}`) ?? 0;
    const rows = ids.filter(id => days.some(day => raw(day, id) > 0)).map(card_id => {
      const daily = Object.fromEntries(days.map(day => [day, raw(day, card_id)]));
      const raw_total = sum(Object.values(daily)), removed = sum(days.map(day => excluded(day, card_id)));
      return { card_id, days: daily, raw_total, excluded: removed, adjusted_total: raw_total - removed };
    }).sort((a, b) => b.adjusted_total - a.adjusted_total || a.card_id.localeCompare(b.card_id));
    const per_day = Object.fromEntries(days.map(day => {
      const r = sum(ids.map(id => raw(day, id))), e = sum(ids.map(id => excluded(day, id)));
      return [day, { raw: r, adjusted: r - e }];
    }));
    const weekTotal = (week: string[]) => {
      const r = sum(week.flatMap(day => ids.map(id => raw(day, id))));
      const e = sum(week.flatMap(day => ids.map(id => excluded(day, id))));
      return { raw: r, excluded: e, adjusted: r - e };
    };
    const week = weekTotal(days), prev_week = weekTotal(prev_days), delta_adjusted = week.adjusted - prev_week.adjusted;
    const delta_pct = prev_week.adjusted === 0 ? null : delta_adjusted / prev_week.adjusted * 100;
    const comparison = ids.map(card_id => {
      const prev_adjusted = sum(prev_days.map(day => raw(day, card_id) - excluded(day, card_id)));
      const this_adjusted = sum(days.map(day => raw(day, card_id) - excluded(day, card_id)));
      return { card_id, prev_adjusted, this_adjusted, delta: this_adjusted - prev_adjusted };
    }).sort((a, b) => b.this_adjusted - a.this_adjusted || a.card_id.localeCompare(b.card_id));
    const report = { window: { start: days[0], end }, previous_window: { start: prev_days[0], end: prev_days[6] }, partial: end >= today, days, prev_days, rows, totals: { per_day, week, prev_week, delta_adjusted, delta_pct }, comparison, exclusions: exclusions.filter(e => [...prev_days, ...days].includes(e.day)), generated_at: now.toISOString() };
    const lines = [
      `# Weekly apply clicks: ${days[0]}..${end} UTC`,
      `Previous window: ${prev_days[0]}..${prev_days[6]} UTC  `,
      `Generated at: ${report.generated_at}  `,
      `Partial/incomplete day: ${report.partial ? "yes" : "no"}`,
      "", "Days are UTC (PT 4 PM rollover during standard time; 5 PM during daylight time). Counts are redirects, not unique users.", "",
      `| Card | ${days.map(day => day.slice(5)).join(" | ")} | 週合計 raw | 扣除測試 | 週合計 adjusted |`,
      `| --- | ${days.map(() => "---:").join(" | ")} | ---: | ---: | ---: |`,
      ...rows.map(row => `| ${row.card_id} | ${days.map(day => cell(row.days[day])).join(" | ")} | ${row.raw_total} | ${row.excluded} | ${row.adjusted_total} |`),
      `| Total | ${days.map(day => cell(per_day[day].raw)).join(" | ")} | ${week.raw} | ${week.excluded} | ${week.adjusted} |`,
      "", `Previous week: raw ${prev_week.raw}, adjusted ${prev_week.adjusted}. This week: raw ${week.raw}, adjusted ${week.adjusted}.`,
      `Adjusted delta: ${delta_adjusted} (${delta_pct === null ? "n/a" : `${delta_pct.toFixed(2)}%`}).`, "",
      "| Card | Previous adjusted | This adjusted | Delta |", "| --- | ---: | ---: | ---: |",
      ...comparison.map(row => `| ${row.card_id} | ${row.prev_adjusted} | ${row.this_adjusted} | ${row.delta} |`),
      "", "Exclusions in these windows:",
      ...(report.exclusions.length ? report.exclusions.map(e => `- ${e.day} ${e.card_id}: ${e.n} requested, ${e.applied} applied${e.applied < e.n ? " (capped at stored count)" : ""}`) : ["- None"]),
      "", "Historical counts cannot be split into bot vs human (no UA stored); bot filtering only applies going forward if/when the bot-filter change ships.", "",
    ];
    const markdown = lines.join("\n");
    if (format !== "json") await writeFile(join(outDir, `apply-clicks-weekly-${end}.md`), markdown);
    if (format !== "md") await writeFile(join(outDir, `apply-clicks-weekly-${end}.json`), `${JSON.stringify(report, null, 2)}\n`);
    output(markdown);
    return 0;
  } catch {
    output("Apply counts unavailable. Check YYYY-MM-DD and the existing Redis environment configuration.");
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runApplyClicksWeekly(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
