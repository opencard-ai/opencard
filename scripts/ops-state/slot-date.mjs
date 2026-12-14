import { pathToFileURL } from 'node:url';
import { validDate } from './core.mjs';

export function slotDate(createdAt) {
  if (typeof createdAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(createdAt) || !validDate(createdAt.slice(0, 10))) throw new Error('invalid run created_at');
  const time = Date.parse(createdAt);
  if (!Number.isFinite(time)) throw new Error('invalid run created_at');
  const date = new Date(time);
  let slot = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 17, 30);
  if (slot > time) slot -= 86400000;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(slot);
}
export function previousDate(date) {
  if (!validDate(date)) throw new Error('invalid date');
  return new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, value] = process.argv.slice(2);
    if (mode === 'slot') console.log(slotDate(value));
    else if (mode === 'validate' && validDate(value)) console.log(value);
    else if (mode === 'weekday' && validDate(value)) console.log(new Date(`${value}T12:00:00Z`).getUTCDay() || 7);
    else throw new Error('invalid mode or date');
  } catch (e) { console.error(`slot-date: ${e.message}`); process.exitCode = 2; }
}
