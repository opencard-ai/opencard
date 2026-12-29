import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { args, offerFiles, outputs, validDate } from '../ops-state/core.mjs';
import { slotDate } from '../ops-state/slot-date.mjs';

const DAY = 86400000, GRACE = 7 * 3600000;
function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19)) throw new Error('invalid UTC timestamp');
  return Date.parse(value);
}
function successes(input, now) {
  if (!input || !Array.isArray(input.workflow_runs)) throw new Error('expected workflow_runs array');
  return input.workflow_runs.filter(run => {
    if (!run || !['head_branch', 'event', 'status'].every(k => typeof run[k] === 'string') || !(run.conclusion === null || typeof run.conclusion === 'string')) throw new Error('invalid workflow run');
    return run.head_branch === 'main' && ['schedule', 'workflow_dispatch'].includes(run.event) && run.status === 'completed' && run.conclusion === 'success';
  }).filter(run => timestamp(run.created_at) <= now);
}
export function evaluate({ offerRuns, auditRuns, gscRuns, state, manifest, now }) {
  const time = timestamp(now);
  if (!state || state.truncated !== false || !Array.isArray(state.tree) || state.tree.some(x => !x || typeof x.path !== 'string' || typeof x.type !== 'string') || !manifest || typeof manifest !== 'object' || Array.isArray(manifest) || !manifest.runs || typeof manifest.runs !== 'object' || Array.isArray(manifest.runs)) throw new Error('invalid ops-state');
  const files = new Set(state.tree.filter(x => x.type === 'blob').map(x => x.path));
  if (!files.has('MANIFEST.json')) throw new Error('missing manifest');
  for (const key of ['offer', 'gsc', 'audit']) {
    if (!Object.hasOwn(manifest.runs, key)) continue;
    const record = manifest.runs[key];
    if (!record || typeof record !== 'object' || !validDate(record.pt_date) || !/^\d+$/.test(String(record.last_run_id))) throw new Error('invalid manifest run');
  }
  const ptDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);
  const specs = [
    { key: 'offer', label: 'offer-watch', minute: 19 * 60 + 39, runs: offerRuns },
    { key: 'audit', label: 'weekly-audit', minute: 18 * 60 + 47, weekly: true, runs: auditRuns },
    { key: 'gsc', label: 'gsc', minute: 17 * 60 + 30, runs: gscRuns },
  ];
  const result = { pt_date: ptDate, slots: {} }, lines = [];
  for (const spec of specs) {
    const runs = successes(spec.runs, time);
    let slot = Math.floor(time / DAY) * DAY + spec.minute * 60000;
    if (spec.weekly) slot -= ((new Date(slot).getUTCDay() + 6) % 7) * DAY;
    while (slot + GRACE > time) slot -= (spec.weekly ? 7 : 1) * DAY;
    const window = [];
    for (let i = 0; i < (spec.weekly ? 2 : 3); i++, slot -= (spec.weekly ? 7 : 1) * DAY) {
      const date = slotDate(new Date(slot).toISOString()), deadline = new Date(slot + GRACE).toISOString();
      const record = manifest.runs[spec.key];
      // Attribution is informational: a later run can overwrite a dispatch record.
      const success = runs.some(run => {
        let runDate = run.event === 'workflow_dispatch' && record && String(record.last_run_id) === String(run.id) ? record.pt_date : slotDate(run.created_at);
        if (spec.weekly && run.event === 'workflow_dispatch' && record && String(record.last_run_id) === String(run.id)) {
          const day = new Date(`${runDate}T00:00:00Z`);
          runDate = new Date(+day - ((day.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
        }
        return runDate === date;
      });
      let expected = spec.key === 'offer' ? offerFiles.map(file => `offer-watch/${file}`) : [];
      if (spec.key === 'gsc') {
        expected = [`gsc/${date}-daily.json`, `gsc/${date}-daily.md`, `gsc/${date}-pages.json`];
        if (new Date(`${date}T12:00:00Z`).getUTCDay() === 1) expected.push(`gsc/${date}-weekly.json`, `gsc/${date}-weekly.md`);
      }
      let missing = expected.filter(file => !files.has(file));
      if (spec.key === 'audit') {
        const complete = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(date) + i * DAY).toISOString().slice(0, 10)).some(day =>
          ['db-audit.json', 'db-audit.md', 'url-check.json'].every(name => files.has(`audit/${day}-${name}`)));
        if (!complete) missing = [`complete audit file set for one date ${date} through ${new Date(Date.parse(date) + 6 * DAY).toISOString().slice(0, 10)}`];
      }
      // Offer files are overwritten every run, so the dated evidence is the manifest record of the last offer state commit.
      if (spec.key === 'offer' && (!record || record.pt_date < date)) missing.push(`MANIFEST.json runs.offer.pt_date >= ${date}`);
      window.push({ date, deadline, success, missing });
      if (missing.length) lines.push(`- ${spec.label}: slot ${date}, deadline ${deadline}; missing: ${missing.join(', ')}; ${success ? 'a successful run exists but outputs are missing' : 'no successful run found for slot'}.`);
    }
    result.slots[spec.key] = window;
    result[spec.key] = window.some(slot => slot.missing.length) ? 'missed' : 'ok';
  }
  result.text = lines.length ? `[MISSED] OpenCard ops watchdog ${ptDate}\n${lines.join('\n')}\nNo automatic catch-up was started. See the run link.\n` : 'NO_REPLY';
  return result;
}
export function main(argv = process.argv.slice(2)) {
  try {
    const a = args(argv);
    const read = name => JSON.parse(fs.readFileSync(a[name], 'utf8'));
    const result = evaluate({ offerRuns: read('offer-runs'), auditRuns: read('audit-runs'), gscRuns: read('gsc-runs'), state: read('state-tree'), manifest: read('manifest'), now: a.now });
    fs.mkdirSync(a['out-dir'], { recursive: true });
    fs.writeFileSync(path.join(a['out-dir'], 'watchdog.txt'), result.text);
    fs.writeFileSync(path.join(a['out-dir'], 'watchdog.json'), `${JSON.stringify(result, null, 2)}\n`);
    outputs({ pt_date: result.pt_date });
    return 0;
  } catch { console.error('ops-watchdog: malformed input or unable to write output'); return 2; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
