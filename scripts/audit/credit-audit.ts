import { isValidCreditExpiry } from '../../lib/credit-periods';

// Issuer and co-brand official sites represented in the credit catalog. This is
// deliberately independent of the broader card-level source allowlist.
export const CREDIT_DOMAINS = ['americanexpress.com', 'chase.com', 'citi.com', 'capitalone.com', 'bankofamerica.com', 'usbank.com', 'wellsfargo.com', 'barclaycardus.com', 'barclays.com', 'discover.com', 'bilt.com', 'biltrewards.com', 'morganstanley.com', 'aa.com', 'united.com', 'southwest.com', 'delta.com', 'hilton.com', 'marriott.com', 'hyatt.com', 'ihg.com', 'jetblue.com', 'alaskaair.com', 'synchrony.com', 'mysynchrony.com', 'breadfinancial.com', 'comenity.net', 'navyfederal.org', 'penfed.org', 'usaa.com', 'pnc.com', 'td.com', 'tdbank.com', 'truist.com', 'sofi.com', 'fnbo.com', 'firstbankcard.com', 'cardless.com', 'imprint.co', 'robinhood.com', 'citicards.com', 'jpmorgan.com', 'wyndhamhotels.com', 'choicehotels.com', 'hsbc.com', 'luxurycard.com'];
// Explicit priorities, including a place to add card IDs selected outside user data.
export const PRIORITY_CARD_IDS = ['amex-platinum', 'amex-gold', 'amex-biz-platinum', 'chase-sapphire-reserve', 'chase-sapphire-preferred', 'capital-one-venture-x', 'citi-strata-elite'];
export const HELD_CARD_IDS: string[] = [];
export function validHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.trim() !== value || !/^https?:\/\//i.test(value)) return false;
  try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && !!u.hostname && !u.username && !u.password; } catch { return false; }
}
export function officialCreditSource(value: unknown): boolean {
  if (!validHttpUrl(value)) return false;
  const host = new URL(value as string).hostname.toLowerCase();
  if (CREDIT_DOMAINS.some(d => host === d || host.endsWith(`.${d}`))) return true;
  const url = new URL(value as string);
  return (host === 'www.apple.com' && /^\/apple-card(?:\/|$)/.test(url.pathname)) ||
    (host === 'www.costco.com' && /^\/f\/-\/credit-card(?:\/|$)/.test(url.pathname)) ||
    (host === 'www.amazon.com' && /^\/Synchrony-Bank-Amazon-com-Store-Card\/dp\/B008A0GNA8(?:\/|$)/.test(url.pathname)) ||
    (host === 'www.expedia.com' && /^\/one-key-cards(?:\/|$)/.test(url.pathname));
}
type CreditFinding = { card_id: string; credit_key: string; field: string; type: string; severity: 'high' | 'medium' | 'low'; detail: string };
type Credit = { credit_key?: string; last_verified?: string; source?: string; expires_at?: string };
type Card = { card_id: string; status?: string; discontinued?: boolean; issuer?: string; annual_fee?: number; recurring_credits?: Credit[] };
export function auditCredits(cards: Card[], today: string) {
  const findings: CreditFinding[] = [];
  for (const card of cards) {
    // Match the existing audit's closed-card predicate.
    if (card.status === 'discontinued' || card.status === 'transferred' || card.discontinued === true) continue;
    const priority = PRIORITY_CARD_IDS.includes(card.card_id) || HELD_CARD_IDS.includes(card.card_id) || (Number(card.annual_fee) >= 95 && /\b(?:american express|amex|chase|capital one|citi(?:bank)?)\b/i.test(String(card.issuer)));
    const limit = priority ? 90 : 180;
    (Array.isArray(card.recurring_credits) ? card.recurring_credits : []).forEach((credit: Credit, i: number) => {
      const field = `recurring_credits[${i}]`;
      const add = (type: string, severity: CreditFinding['severity'], detail: string) => findings.push({card_id: card.card_id, credit_key: credit.credit_key || `index:${i}`, field, type, severity, detail});
      if (!isValidCreditExpiry(credit.last_verified) || credit.last_verified! > today) add('verification_unknown', priority ? 'medium' : 'low', 'No valid per-credit verification date');
      else if ((Date.parse(today) - Date.parse(credit.last_verified)) / 86400000 > limit) add('verification_stale', priority ? 'medium' : 'low', `Verification older than ${limit} days`);
      if (!credit.source) add('source_missing', 'low', 'No per-credit source');
      else if (!officialCreditSource(credit.source)) add('source_unofficial', 'medium', 'Source is not an allowed official URL');
      if (isValidCreditExpiry(credit.expires_at)) {
        const days = (Date.parse(credit.expires_at) - Date.parse(today)) / 86400000;
        if (days <= 30) add('expiry', days < 0 ? 'high' : 'medium', `Expires ${credit.expires_at}`);
      }
    });
  }
  const bySeverity = {high: 0, medium: 0, low: 0};
  const byType: Record<string, number> = {};
  for (const f of findings) { bySeverity[f.severity]++; byType[f.type] = (byType[f.type] || 0) + 1; }
  return { unit: 'findings', unique_credits: new Set(findings.map(f => `${f.card_id}:${f.field}`)).size, by_severity: bySeverity, by_type: byType, findings };
}
