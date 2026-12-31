


import fs from "fs";
import path from "path";
import { resolveCardId } from "./card-aliases";

const CARDS_DIR = path.join(process.cwd(), "data/cards");

export interface EarningRate {
  category: string;
  rate: number;
  program?: string;
  notes?: string;
  /** Temporary promo rate (e.g. Ink Unlimited's Lyft 5% through 2027-09-30): shown, never used as the card's headline "up to" rate. */
  limited_time?: boolean;
  ends?: string;
}

export interface SelectableRewards {
  activation_required: boolean;
  selection_frequency?: "quarterly" | "annual" | "monthly" | string;
  cap?: string;
  selection_type?: "category" | "merchant" | "merchant_and_category" | string;
  five_percent_categories?: string[];
  two_percent_categories?: string[];
}

export interface RelationshipBonusTier {
  tier_name?: string;
  qualifying_balance_min: number;
  qualifying_balance_max?: number | null;
  earning_bonus_pct?: number;
  total_cash_back_rate?: number;
}

export interface RelationshipBonus {
  issuer: string;
  program: string;
  requirements?: string;
  tiers: RelationshipBonusTier[];
}

export interface RotatingCategoryQuarter {
  quarter: string;
  start_date?: string;
  end_date?: string;
  categories: string[];
  source_note?: string;
}

export interface RotatingCategories {
  activation_required: boolean;
  cap?: string;
  quarters_2026?: RotatingCategoryQuarter[];
  reminder_recommendation?: string;
}

export interface RecurringCredit {
  /** Stable id for per-user check-off state. Set once via scripts/add-credit-keys.ts; never overwrite. */
  credit_key?: string;
  name: string;
  amount: number;
  frequency: "monthly" | "quarterly" | "semi_annual" | "annual" | "per_stay" | "cardmember_year" | "every_4_years" | string;
  category: string;
  description: string;
  /** Inclusive date through which this recurring benefit is available (YYYY-MM-DD). */
  expires_at?: string;
  reset_type?: "calendar_year" | "cardmember_year" | "every_4_years" | "anniversary" | "monthly" | "calendar_quarter" | "calendar_half" | string;
  /** Official source for this credit. */
  source?: string;
  /** Date this specific credit was verified (YYYY-MM-DD). */
  last_verified?: string;
  /** True for Free Night Awards (FNA) — amount=0 by convention; downstream UI should show "Free Night Award" instead of "$0". */
  is_free_night?: boolean;
}

export interface HotelStatus {
  program: string;
  tier: string;
  complimentary: boolean;
}

export interface LoungeAccess {
  name: string;
  type: string;
  /** Limited entry passes per quarter (e.g. Alaska Lounge: 2/quarter on Summit). */
  passes_per_quarter?: number;
  /** Limited entry passes per cardmember year. */
  passes_per_year?: number;
  /** Free-text discount/perk note (e.g. "$100 off annual membership"). */
  discount?: string;
}

export type OtherBenefit = string | { name?: string; benefit?: string; description?: string } | null;

export interface TravelBenefits {
  lounge_access?: LoungeAccess[];
  hotel_status?: HotelStatus[];
  other_benefits?: OtherBenefit[];
}

export interface Insurance {
  trip_cancellation?: boolean;
  trip_delay?: boolean;
  rental_insurance?: string;
  purchase_protection?: boolean;
  return_protection?: boolean;
  extended_warranty?: boolean;
}

export interface HotelProgram {
  program: string;
  tier: string;
  elite_night_credits?: number;
  fhr_eligible?: boolean;
  thc_eligible?: boolean;
}

export interface WelcomeOffer {
  offer_status?: string;
  last_verified?: string;
  expires_at?: string;
  statement_credit?: number;
  spending_requirement?: number;
  time_period_months?: number;
  bonus_points?: number;
  /** For "as high as" / varies-by-applicant offers (offer_status
   *  "as_high_as_ymmv"): the advertised maximum. Display only; bonus_points
   *  stays 0 so sorting and scoring treat the offer as unknown. */
  bonus_points_max?: number;
  /** How bonus_points should be read. Omitted = inferred (see lib/welcome-offer.ts):
   *  "cash" means bonus_points is a dollar amount; "percent_discount" uses discount_percent. */
  bonus_type?: "points" | "cash" | "percent_discount";
  /** For bonus_type "percent_discount", e.g. 30 for "30% off your first purchase". */
  discount_percent?: number;
  estimated_value?: number;
  point_program?: string;
  description?: string;
  bonus_value?: string;
  /** Hand-curated: this offer is above the card's normal/standard bonus right now. */
  is_elevated?: boolean;
  /** The card's standard/non-elevated bonus, for comparison badges. */
  normal_bonus_points?: number;
  /** ISO date the elevated offer is expected to expire (informational only). */
  elevated_until?: string;
  /** Hotel co-brand cards (Marriott, Hilton, IHG, Hyatt, etc.) sometimes
   * issue Free Night Awards (FNAs) as the welcome bonus instead of (or
   * alongside) transferable points. Counted, not summed into bonus_points. */
  free_nights?: number;
  /** Points cap per FNA (e.g. 50,000 for Marriott Bonvoy Biz). Renders as
   * "up to {cap} pts each" in the UI. */
  free_night_value_cap?: number;
}

export interface Source {
  url: string;
  /** Display title (a few legacy records use `name`). */
  title?: string;
  name?: string;
  /** Internal editorial note: never served publicly. */
  notes?: string;
}

/** One-time or annual statement credit listed separately from recurring_credits (legacy shape). */
export interface AnnualCredit {
  name?: string;
  amount?: number;
  description?: string;
  [key: string]: unknown;
}

export interface CreditCard {
  card_id: string;
  name: string;
  issuer: string;
  network: string;
  annual_fee: number;
  annual_fee_description?: string;
  foreign_transaction_fee: number;
  credit_required: string;
  welcome_offer?: WelcomeOffer;
  earning_rates: EarningRate[];
  travel_benefits: TravelBenefits;
  insurance: Insurance;
  hotel_program?: HotelProgram;
  application_rules?: {
    rules: Array<{ rule: string; description: string }>;
    notes?: string;
  };
  last_updated: string;
  sources: Source[];
  tags: string[];
  /** "active" | "discontinued" (closed to new applicants) | "transferred" | "invitation_only". */
  status?: string;
  /** Legacy closed-to-new-applicants flag; prefer status: "discontinued". */
  discontinued?: boolean;
  /** Why/when the card closed to new applicants (shown on the card page). */
  discontinued_notes?: string;
  /** YYYY-MM-DD the card stopped accepting new applications, when known. */
  discontinued_date?: string;
  recurring_credits?: RecurringCredit[];
  /** User-selected reward structures such as U.S. Bank Cash+ / Shopper categories. */
  selectable_rewards?: SelectableRewards;
  /** Relationship-based earning boosts such as U.S. Bank Smartly or BofA Rewards. */
  relationship_bonus?: RelationshipBonus;
  /** Quarter-by-quarter rotating-category calendar such as Discover it Cash Back. */
  rotating_categories?: RotatingCategories;
  /** Hand-picked "popular" flag — pinned to the top of its tier in the
   *  cards-section default browse view. Optional; when absent, popularity
   *  falls back to welcome_offer.estimated_value then alphabetical. */
  featured?: boolean;
  /** Optional affiliate application URL (https only; validated in
   *  scripts/validate-all.ts). DORMANT: only rendered when
   *  NEXT_PUBLIC_AFFILIATE_LINKS_ENABLED=true — see lib/affiliate.ts. */
  affiliate_url?: string;
  /** Legacy list of annual statement credits (most cards use recurring_credits). */
  annual_credits?: AnnualCredit[];
  /** When the card record was last checked against official sources (ISO date or datetime). */
  last_verified?: string;
  /** Cash advance fee: flat $ amount, percent of the advance, and $ minimum. */
  cash_advance_fee_flat?: number;
  cash_advance_fee_pct?: number;
  cash_advance_fee_min?: number;
  /** Late payment fee in $ ("up to" amount), and maximum where tiered. */
  late_fee?: number;
  late_fee_max?: number;
  /** Balance transfer fee: percent of the transfer and $ minimum. */
  balance_transfer_fee_pct?: number;
  balance_transfer_fee_min?: number;
  /** Annual fee per additional authorized user, in $. */
  authorized_user_fee?: number;
}

export function getAllCards(): CreditCard[] {
  try {
    const files = fs.readdirSync(CARDS_DIR).filter(f => f.endsWith('.json'));
  return files
    .map((file) => {
      const content = fs.readFileSync(path.join(CARDS_DIR, file), "utf-8");
      return JSON.parse(content) as CreditCard;
    })
    .filter((card) => 
      card.card_id && 
      card.name && 
      card.annual_fee !== undefined && 
      Array.isArray(card.earning_rates)
    ) // Filter out non-card entries (articles, guides, etc.)
    .sort((a, b) => a.name.localeCompare(b.name));
  } catch (e) {
    console.error("getAllCards error:", e);
    return [];
  }
}

/** Closed to new applicants (status "discontinued" or legacy discontinued: true). Existing cardholders may still use it. */
export function isClosedToNewApplicants(card: Pick<CreditCard, "status" | "discontinued">): boolean {
  return card.status === "discontinued" || card.discontinued === true;
}

/** Cards that can still be applied for: use for browse, ranking, offers and recommendations. */
export function getOpenCards(): CreditCard[] {
  return getAllCards().filter(card => !isClosedToNewApplicants(card));
}

export function getCardById(cardId: string): CreditCard | null {
  // Look up by card_id field (not filename) to handle mismatches gracefully.
  // Retired ids (merged duplicates) resolve to their canonical card.
  const id = resolveCardId(cardId);
  const cards = getAllCards();
  return cards.find((c) => c.card_id === id) || null;
}

export function getAllIssuers(): string[] {
  const cards = getAllCards();
  return [...new Set(cards.map((c) => c.issuer))].sort();
}

export function getAllTags(): string[] {
  const cards = getAllCards();
  const tags = cards.flatMap((c) => c.tags || []);
  return [...new Set(tags)].sort();
}
