import { readFileSync } from 'node:fs';

/** Resolve explicitly designated baseline fields; other candidate fields are proposals. */
export function resolveCandidateSource<T extends { cardPath: string; candidate?: Record<string, unknown>; candidate_from_card?: string[]; candidate_card_overrides?: Record<string, Record<string, unknown>> }>(config: T): T {
  if (!config.candidate_from_card?.length) return config;
  const card = JSON.parse(readFileSync(config.cardPath, 'utf8'));
  const candidate = { ...config.candidate };
  for (const field of config.candidate_from_card) {
    if (!(field in card) || field in candidate) throw new Error(`Invalid baseline field ${field} in ${config.cardPath}`);
    const overrides = config.candidate_card_overrides?.[field];
    candidate[field] = overrides ? { ...card[field], ...overrides } : card[field];
  }
  return { ...config, candidate };
}
