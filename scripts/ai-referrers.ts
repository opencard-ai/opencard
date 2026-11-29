/** Read-only: npx tsx scripts/ai-referrers.ts [YYYY-MM-DD], UTC (default today).
 * Uses the existing UPSTASH_KV_REST_API_URL/TOKEN environment; never loads .env.
 */
import { pathToFileURL } from "node:url";
import { readAiCounts, type CounterFactory } from "../lib/ai-referrers";

export async function runAiReferrerReport(args: string[], getStore?: CounterFactory, output: (text: string) => void = console.log): Promise<number> {
  try {
    if (args.length > 1) throw new Error("Expected one date");
    const day = args[0] ?? new Date().toISOString().slice(0, 10);
    output(JSON.stringify({ day, counts: await readAiCounts(day, getStore) }, null, 2));
    return 0;
  } catch {
    output("AI counts unavailable. Check YYYY-MM-DD and the existing Redis environment configuration.");
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runAiReferrerReport(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
