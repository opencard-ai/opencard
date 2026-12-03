/** Read-only: npx tsx scripts/apply-clicks.ts [YYYY-MM-DD], UTC (default today).
 * Uses existing UPSTASH_KV_REST_API_URL/TOKEN; never loads .env.
 */
import { pathToFileURL } from "node:url";
import { readApplyCounts, type ApplyCounterFactory } from "../lib/apply-clicks";

export async function runApplyClickReport(args: string[], getStore?: ApplyCounterFactory, output: (text: string) => void = console.log): Promise<number> {
  try {
    if (args.length > 1) throw new Error("Expected one date");
    const day = args[0] ?? new Date().toISOString().slice(0, 10);
    output(JSON.stringify({ day, counts: await readApplyCounts(day, getStore) }, null, 2));
    return 0;
  } catch {
    output("Apply counts unavailable. Check YYYY-MM-DD and the existing Redis environment configuration.");
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runApplyClickReport(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
