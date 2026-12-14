import fs from 'node:fs';
import path from 'node:path';
import { previousDate } from './slot-date.mjs';
import { manifestAt } from './core.mjs';

export function addMissingDay(date, repo, summaryFile) {
  const previous = previousDate(date);
  const manifest = manifestAt(repo);
  if (manifest.files.some(f => f.path === `gsc/${previous}-daily.json`)) return false;
  const summary = fs.readFileSync(summaryFile, 'utf8');
  const prefix = summary.trim() === 'NO_REPLY' ? '' : summary.trimEnd() + '\n';
  fs.writeFileSync(summaryFile, `${prefix}Missing GSC daily report: gsc/${previous}-daily.json is absent from ops-state.\n`);
  return true;
}
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  try { addMissingDay(...process.argv.slice(2)); } catch (e) { console.error(`missing-day: ${e.message}`); process.exitCode = 2; }
}
