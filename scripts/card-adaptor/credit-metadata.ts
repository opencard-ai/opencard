/** Preserve metadata only for unchanged credits identified by their stable keys.
 * A changed benefit needs independent verification; never carry its old date forward. */
export function preserveCreditMetadata(existing: unknown, replacement: unknown): unknown {
  if (!Array.isArray(existing) || !Array.isArray(replacement)) return replacement;
  return replacement.map(next => {
    if (!next || typeof next !== 'object' || !next.credit_key) return next;
    const matches = existing.filter(item => item && item.credit_key === next.credit_key);
    if (matches.length !== 1 || replacement.filter(item => item && item.credit_key === next.credit_key).length !== 1) return next;
    const old = matches[0];
    const withoutMetadata = (item: Record<string, unknown>) => Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'source' && key !== 'last_verified').sort(([a], [b]) => a.localeCompare(b)));
    if (JSON.stringify(withoutMetadata(old)) !== JSON.stringify(withoutMetadata(next))) return { ...('source' in old ? { source: old.source } : {}), ...next };
    return { ...('source' in old ? { source: old.source } : {}), ...('last_verified' in old ? { last_verified: old.last_verified } : {}), ...next };
  });
}
