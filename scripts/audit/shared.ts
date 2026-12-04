/** Small, synchronous helpers shared by the audit CLIs. No work runs on import. */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

export class AuditError extends Error {}
export class UsageError extends AuditError {}

export function auditArgs(args: string[], strings: string[] = [], booleans: string[] = []): Record<string, string | boolean | undefined> {
  try {
    return parseArgs({ args, strict: true, allowPositionals: false, options: {
      help: { type: 'boolean', short: 'h' },
      ...Object.fromEntries(strings.map(name => [name, { type: 'string' as const }])),
      ...Object.fromEntries(booleans.map(name => [name, { type: 'boolean' as const }])),
    } }).values;
  } catch {
    // Do not echo arbitrary input (which may include credentials).
    throw new UsageError('invalid arguments; use --help for supported flags');
  }
}

export function stringArg(value: string | boolean | undefined, flag: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.startsWith('--')) throw new UsageError(`${flag} requires a nonempty value`);
  return value;
}

export function auditDate(value?: string, now = new Date()): string {
  if (value !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
      throw new UsageError('date must be a valid YYYY-MM-DD');
    }
    return value;
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
}

export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function parseAuditAmount(value: string): number {
  return Number(value.replace(/,/g, '').replace(/k$/i, '')) * (/k$/i.test(value) ? 1000 : 1);
}

export function cliError(script: string, error: unknown): void {
  // Runtime exception messages can contain source URLs or connection strings.
  const code = (error as NodeJS.ErrnoException)?.code;
  const detail = error instanceof AuditError ? error.message : `audit failed${code && /^[A-Z_0-9]+$/.test(code) ? ` (${code})` : ''}; check input files and output permissions`;
  console.error(`${script}: ${detail}`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
