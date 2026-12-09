export interface AllowlistEntry {
  url: string;
  cards: string[];
  verified: string;
  evidence: string;
}

// Matches the normalization used when building the audit's byUrl map.
const normalizeUrl = (url: string) => url.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();

export function parseSharedOfficialPages(value: unknown): AllowlistEntry[] {
  if (!Array.isArray(value) || !value.every(entry =>
    entry && typeof entry === 'object' && typeof entry.url === 'string' && entry.url.trim() &&
    Array.isArray(entry.cards) && entry.cards.length > 0 && entry.cards.every((id: unknown) => typeof id === 'string' && id.trim()) &&
    typeof entry.verified === 'string' && entry.verified.trim() && typeof entry.evidence === 'string' && entry.evidence.trim()
  )) throw new Error('Invalid shared official pages allowlist');
  return value as AllowlistEntry[];
}

export function isExemptSharedOfficialUrl(
  normalizedUrl: string,
  sharingCards: { card_id: string; issuer?: unknown }[],
  opts: { allowlist: AllowlistEntry[]; isOfficial: (url: string) => boolean },
): boolean {
  if (sharingCards.length < 2 || !opts.isOfficial(normalizedUrl)) return false;
  const issuer = sharingCards[0].issuer;
  if (typeof issuer !== 'string' || !issuer.trim()) return false;
  const normalizedIssuer = issuer.trim().toLowerCase();
  if (!sharingCards.every(card => typeof card.issuer === 'string' && card.issuer.trim().toLowerCase() === normalizedIssuer)) return false;
  return opts.allowlist.some(entry => normalizeUrl(entry.url) === normalizedUrl &&
    sharingCards.every(card => entry.cards.includes(card.card_id)));
}
