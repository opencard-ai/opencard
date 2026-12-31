/** Read-time projection of legacy uses. Raw entries remain in storage. */
export type CreditUse = { used_amount: number; used_at: string };
const EDIT_CARDS = new Set(["chase-sapphire-reserve", "jpmorgan-reserve"]);
const EDIT_CREDIT = "the-edit-hotel-credit";

export function isMigratedEditCredit(cardId: string, creditKey?: string): boolean {
  return EDIT_CARDS.has(cardId) && creditKey === EDIT_CREDIT;
}

/** An explicit zero overrides projected legacy halves when undoing this credit. */
export function creditToggleAction(cardId: string, creditKey: string, wasUsed: boolean, amount: number) {
  const writeZero = wasUsed && isMigratedEditCredit(cardId, creditKey);
  return { method: wasUsed && !writeZero ? "DELETE" as const : "POST" as const,
    usedAmount: wasUsed ? 0 : amount };
}
export function normalizeCreditUses(
  uses: ReadonlyMap<string, CreditUse>,
  instances: ReadonlyArray<{ instance_id: string; card_id: string }>,
): Map<string, CreditUse> {
  const result = new Map(uses);
  for (const instance of instances) {
    if (!isMigratedEditCredit(instance.card_id, EDIT_CREDIT)) continue;
    const prefix = `${instance.instance_id}:${EDIT_CREDIT}:`;
    const years = new Map<string, CreditUse[]>();
    for (const [key, value] of uses) {
      if (!key.startsWith(prefix)) continue;
      const match = /^(\d{4})-H[12]$/.exec(key.slice(prefix.length));
      if (!match) continue;
      const group = years.get(match[1]) || [];
      group.push(value);
      years.set(match[1], group);
    }
    for (const [year, halves] of years) {
      const annualKey = prefix + year;
      // An explicit annual record, including a zero undo, always wins.
      if (result.has(annualKey)) continue;
      result.set(annualKey, {
        used_amount: Math.min(500, halves.reduce((sum, item) => sum + (Number.isFinite(item.used_amount) ? Math.max(0, item.used_amount) : 0), 0)),
        used_at: halves.map(item => item.used_at).sort().at(-1) || "",
      });
    }
  }
  // Annual Lyft and AA totals contain only the last write time, not dates for
  // each use. Retain them as history; assigning them to a shorter period would
  // guess at the allocation and can over-count.
  return result;
}
