/**
 * Registry of long-form pillar guides under `content/guides/*.mdx`.
 *
 * Each entry must match an `.mdx` file in `content/guides/` and the file must
 * export a `metadata` object (title, summary, dates, word_count) plus a
 * default React component (auto-emitted by `@next/mdx` from the markdown
 * body).
 *
 * Keeping this list hand-curated rather than auto-globbed because:
 *   1. Order matters for the guides index page (most relevant first).
 *   2. We want PR review to be a clear gate for new guides.
 *   3. Glob + dynamic import lookups make Vercel build trace bigger.
 *
 * If this list grows past ~30 entries the trade-off flips and a generated
 * index from a script becomes worthwhile.
 */

export type GuideSummary = {
  slug: string;
  /** Canonical English title shown on /guides index and as document title. */
  title: string;
  /** One-line meta description for /guides cards + OpenGraph. */
  summary: string;
  /** ISO date the guide was first published. */
  published: string;
  /** ISO date the guide was last meaningfully revised. */
  updated: string;
  /** Approximate word count of the prose body — useful for AdSense review
   * heuristics that prefer ≥1500 words on pillar pages. */
  word_count: number;
  /** Optional tags surfaced on the index page. */
  tags?: string[];
  /** Localized metadata for translated guide index/meta rendering. */
  localized?: Partial<Record<string, Pick<GuideSummary, "title" | "summary" | "tags">>>;
};

type LocalizedGuideFields = Pick<GuideSummary, "title" | "summary" | "tags">;
const GENERATED_LOCALIZATIONS = guideLocalizationData as Record<
  string,
  Partial<Record<string, Partial<LocalizedGuideFields>>>
>;

export function getLocalizedGuide(guide: GuideSummary, lang: string): GuideSummary {
  const localized = guide.localized?.[lang] || GENERATED_LOCALIZATIONS[guide.slug]?.[lang];
  if (!localized) return guide;
  return {
    ...guide,
    title: localized.title || guide.title,
    summary: localized.summary || guide.summary,
    tags: localized.tags || guide.tags,
  };
}

export function getLocalizedGuides(lang: string): GuideSummary[] {
  return getGuidesForLocale(lang).map((guide) => getLocalizedGuide(guide, lang));
}

export function hasLocalizedGuide(guide: GuideSummary, lang: string): boolean {
  return lang === "en" || Boolean(guide.localized?.[lang] || GENERATED_LOCALIZATIONS[guide.slug]?.[lang]);
}

export function getGuidesForLocale(lang: string): GuideSummary[] {
  if (lang === "en") return GUIDES;
  return GUIDES.filter((guide) => hasLocalizedGuide(guide, lang));
}

export const GUIDES: GuideSummary[] = [
  {
    slug: "secured-credit-card-guide",
    title: "Secured Credit Cards: Deposits, Refunds and Upgrades",
    summary: "Learn how secured credit cards work, compare verified Citi, Discover and Capital One examples, and understand deposits, refunds, utilization and upgrade limits.",
    published: "2026-12-02",
    updated: "2026-12-02",
    word_count: 1422,
    tags: ["secured cards", "beginner", "credit building", "security deposits"],
  },
  {
    slug: "amex-blue-business-cash-vs-chase-ink-business-unlimited",
    title: "Amex Blue Business Cash vs. Ink Business Unlimited: 2% or 1.5%?",
    summary: "Blue Business Cash pays 2% on the first $50,000 a year; Ink Business Unlimited pays 1.5% with no cap. See the $100,000 break-even, welcome offers, fees, and who should pick which.",
    published: "2026-10-19",
    updated: "2026-10-19",
    word_count: 1575,
    tags: ["business cards", "cash back", "comparison", "no annual fee"],
    localized: {
      zh: {
        title: "Amex Blue Business Cash 和 Chase Ink Unlimited 怎麼選？免年費商業卡實際算給你看",
        summary: "一張前 5 萬美元回饋 2%，一張 1.5% 不設上限。年刷 10 萬美元是分水嶺，開卡禮、點數和海外手續費也可能讓答案翻盤。",
        tags: ["商業卡", "現金回饋", "比較", "免年費"],
      },
    },
  },
  {
    slug: "us-bank-cash-plus-vs-bank-of-america-customized-cash",
    title: "U.S. Bank Cash+ vs. BofA Customized Cash: which category card fits you?",
    summary: "Cash+ pays 5% on two categories you pick each quarter, including utilities and cell phone bills. Customized Cash pays 3% (6% in year one) on a category you can change monthly. The math, caps, and traps.",
    published: "2026-10-19",
    updated: "2026-10-19",
    word_count: 1412,
    tags: ["cash back", "comparison", "rotating categories", "no annual fee"],
    localized: {
      zh: {
        title: "U.S. Bank Cash+ 和 BofA Customized Cash 怎麼選？自選類別回饋卡實測",
        summary: "Cash+ 每季自選兩個 5% 類別，水電、手機費也有高回饋；Customized Cash 3%（第一年 6%），每月可換類別。上限和陷阱一次算清楚。",
        tags: ["現金回饋", "比較", "自選類別", "免年費"],
      },
    },
  },
  {
    slug: "statement-balance-vs-current-balance",
    title: "Statement Balance vs. Current Balance: what to pay and when",
    summary: "A practical guide to statement balances, current balances, minimums, pending charges, grace periods, autopay, refunds, and when an early payment is actually useful.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1064,
    tags: ["payments", "statement balance", "autopay", "beginner"],
  },
  {
    slug: "old-navy-vs-banana-republic-credit-card",
    title: "Old Navy vs. Banana Republic: Same Rewards (2026)",
    summary: "Compare Old Navy and Banana Republic credit cards: the same Gap Inc. rewards, redeemable as store credit. See how the Encore Mastercards differ.",
    published: "2026-10-19",
    updated: "2026-12-02",
    word_count: 2588,
    tags: ["store cards", "comparison", "no annual fee"],
    localized: {
      zh: {
        title: "Old Navy、Banana Republic 信用卡：回饋相同（2026）",
        summary: "比較 Old Navy 與 Banana Republic Encore Mastercard：兩張卡的 Gap 集團回饋規則相同，點數可換購物金。了解首購折扣差異與兌換限制。",
        tags: ["商店卡", "比較", "免年費"],
      },
    },
  },
  {
    slug: "delta-amex-cards-compared",
    title: "Delta Amex Cards Compared: Blue, Gold, Platinum or Reserve?",
    summary: "Delta SkyMiles Amex cards from $0 to $650 a year. Free bags start at Gold; the Companion Certificate at Platinum; Sky Club at Reserve. Side-by-side fees, credits and when each tier is worth it.",
    published: "2026-10-19",
    updated: "2026-10-19",
    word_count: 1485,
    tags: ["airline cards", "Delta", "comparison"],
    localized: {
      zh: {
        title: "達美 Amex 聯名卡比較：Blue、Gold、Platinum、Reserve 怎麼選？",
        summary: "四張 Delta SkyMiles 個人卡年費從 0 到 650 美元，差在托運行李、同伴票、MQD 和 Sky Club。每一級多付的年費值不值得，商業卡差在哪，一次整理。",
        tags: ["航空聯名卡", "達美", "比較"],
      },
    },
  },
  {
    slug: "boa-business-advantage-travel-vs-unlimited-cash",
    title: "Bank of America Business Travel Rewards vs. Unlimited Cash (WorldPoints Explained)",
    summary: "Bank of America's Business Advantage Travel Rewards card is the one people still search as WorldPoints. It earns 1.5 points per $1 with no annual fee. How it compares to Unlimited Cash — and when either makes sense.",
    published: "2026-10-26",
    updated: "2026-11-23",
    word_count: 1634,
    tags: ["business cards", "comparison", "Bank of America", "no annual fee"],
    localized: {
      zh: {
        title: "BofA 商業 Travel Rewards 和 Unlimited Cash 怎麼選？WorldPoints 是什麼",
        summary: "搜 WorldPoints Travel Rewards for Business 其實就是 Business Advantage Travel Rewards。免年費 1.5 點，跟 Unlimited Cash 的 1.5% 現金差在哪。",
        tags: ["商業卡", "比較", "Bank of America", "免年費"],
      },
    },
  },
  {
    slug: "amex-blue-business-plus-vs-blue-business-cash",
    title: "Amex Blue Business Plus vs Blue Business Cash: Points or 2% Cash?",
    summary: "Both Amex Blue business cards have no annual fee. Plus earns 2x Membership Rewards on the first $50,000 a year; Cash pays 2% cash back on the same cap. Who should pick which.",
    published: "2026-10-26",
    updated: "2026-10-26",
    word_count: 1135,
    tags: ["business cards", "comparison", "American Express", "no annual fee"],
    localized: {
      zh: {
        title: "Amex Blue Business Plus 和 Cash 怎麼選？點數還是 2% 現金",
        summary: "兩張 Amex Blue 商業卡都免年費。Plus 前 5 萬拿 2 倍 Membership Rewards，Cash 前 5 萬拿 2% 現金。點數派和現金派怎麼選。",
        tags: ["商業卡", "比較", "American Express", "免年費"],
      },
    },
  },

  {
    slug: "capital-one-quicksilver-vs-wells-fargo-active-cash",
    title: "Capital One Quicksilver vs Wells Fargo Active Cash: 1.5% or 2%?",
    summary: "Both are $0-annual-fee flat-rate cash back cards. Active Cash pays 2% but charges a 3% foreign transaction fee; Quicksilver pays 1.5% with no foreign fees. The math on which one wins.",
    published: "2026-11-02",
    updated: "2026-11-02",
    word_count: 715,
    tags: ["cash back", "comparison", "Capital One", "Wells Fargo", "no annual fee"],
    localized: {
      zh: {
        title: "Capital One Quicksilver 和 Wells Fargo Active Cash 怎麼選？1.5% 還是 2%",
        summary: "兩張都是免年費、全部消費同一回饋的現金卡。Active Cash 給 2% 但有 3% 海外手續費；Quicksilver 給 1.5% 但完全沒有海外手續費。算給你看哪張比較划算。",
        tags: ["現金回饋", "比較", "Capital One", "Wells Fargo", "免年費"],
      },
    },
  },

  {
    slug: "credit-card-purchase-protection-guide",
    title: "Credit Card Purchase Protection and Extended Warranty: a claims-first guide",
    summary: "How purchase protection, extended warranty, return protection, and price protection differ—and how to preserve receipts, document damage, check exclusions, and file a stronger claim.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1006,
    tags: ["purchase protection", "extended warranty", "claims", "benefits"],
  },
  {
    slug: "credit-card-retention-offer-guide",
    title: "Credit Card Retention Offers: how to evaluate a renewal incentive",
    summary: "A practical framework for reviewing an annual fee, requesting a retention offer, recording the terms, valuing spend requirements, and choosing among keeping, downgrading, or canceling.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1000,
    tags: ["retention offer", "annual fee", "renewal", "downgrade"],
  },
  {
    slug: "airport-lounge-access-guide",
    title: "Credit Card Airport Lounge Access: networks, guests, and real value",
    summary: "A practical guide to lounge networks, enrollment, same-day boarding rules, guests, capacity controls, arrival access, restaurant exclusions, and valuing visits conservatively.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1099,
    tags: ["airport lounge", "travel", "guests", "premium cards"],
  },
  {
    slug: "credit-card-payment-priority-guide",
    title: "Credit Card Payment Priority: what to pay first when cash is tight",
    summary: "A practical framework for protecting minimum payments, stopping new interest, choosing between avalanche and snowball payoff methods, and avoiding reward-driven debt mistakes.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1028,
    tags: ["payments", "interest", "debt payoff", "budget"],
  },
  {
    slug: "balance-transfer-credit-card-guide",
    title: "Balance Transfer Credit Cards: a break-even and payoff planning guide",
    summary: "How to compare transfer fees, promotional APR periods, credit limits, payment allocation, issuer restrictions, and the monthly payment needed to finish on time.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1024,
    tags: ["balance transfer", "interest", "debt payoff", "APR"],
  },
  {
    slug: "credit-card-rental-car-insurance-guide",
    title: "Does Your Credit Card Cover Rental Cars? Primary vs. Secondary CDW",
    summary: "How credit card rental car insurance works: primary vs. secondary collision coverage, common exclusions such as liability, how to pay so you're covered, and what to keep for a claim.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1057,
    tags: ["rental car", "travel protection", "insurance", "claims"],
  },
  {
    slug: "transfer-credit-card-points-guide",
    title: "When to Transfer Credit Card Points: award availability, value, and irreversible decisions",
    summary: "A practical framework for checking award space, transfer ratios, program rules, expiration, surcharges, and backup value before moving flexible points to a loyalty program.",
    published: "2026-08-09",
    updated: "2026-08-09",
    word_count: 1035,
    tags: ["points transfer", "award travel", "redemption", "loyalty programs"],
  },
  {
    slug: "credit-card-application-sequencing",
    title: "Credit Card Application Sequencing: how to plan your next cards without wasting approvals",
    summary: "A practical framework for sequencing credit-card applications around eligibility rules, credit inquiries, minimum spending, annual fees, and long-term portfolio fit.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 1017,
    tags: ["applications", "approval", "issuer rules", "strategy"],
  },
  {
    slug: "credit-card-portfolio-guide",
    title: "How to Build a Credit Card Portfolio: roles, overlap, and a simple wallet structure",
    summary: "A practical guide to assigning each credit card a role, limiting overlap, choosing a default card, managing annual fees, and expanding a wallet only when a real gap exists.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 1001,
    tags: ["portfolio", "wallet", "annual fee", "strategy"],
  },
  {
    slug: "credit-card-benefit-tracking-system",
    title: "A Credit Card Benefit Tracking System: calendars, credits, certificates, and renewal reviews",
    summary: "A practical system for tracking monthly credits, annual benefits, certificates, enrollment requirements, annual fees, and renewal decisions without relying on memory.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 945,
    tags: ["benefits", "tracking", "renewal", "organization"],
  },
  {
    slug: "welcome-bonus-minimum-spend-planning",
    title: "Welcome Bonus Minimum Spend Planning: a safe checklist for meeting the requirement",
    summary: "A practical guide to budgeting organic spending, tracking posted transactions, handling refunds, avoiding cash-like purchases, and deciding when a welcome offer is too demanding.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 1008,
    tags: ["welcome bonus", "minimum spend", "budget", "applications"],
  },
  {
    slug: "credit-utilization-guide",
    title: "Credit Utilization Explained: statement balances, reporting dates, and practical targets",
    summary: "A practical guide to how credit utilization is reported, why it changes scores, when early payments help, and why carrying interest-bearing debt never improves credit.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 995,
    tags: ["credit score", "utilization", "beginner", "payments"],
  },
  {
    slug: "downgrade-vs-cancel-credit-card",
    title: "Downgrade vs. Cancel a Credit Card: a renewal decision checklist",
    summary: "A step-by-step framework for evaluating annual fees, product changes, unused rewards, recurring charges, benefits, credit history, and the safest order of operations.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 1030,
    tags: ["annual fee", "downgrade", "cancel", "renewal"],
  },
  {
    slug: "foreign-transaction-fees-and-dcc",
    title: "Foreign Transaction Fees and Dynamic Currency Conversion: how to avoid expensive checkout mistakes",
    summary: "A traveler's guide to foreign transaction fees, merchant currency conversion, ATM choices, refunds, exchange-rate myths, and choosing the local currency at checkout.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 980,
    tags: ["international travel", "fees", "currency", "DCC"],
  },
  {
    slug: "authorized-user-guide",
    title: "Authorized Users on Credit Cards: benefits, risks, credit reporting, and removal",
    summary: "A practical guide to adding authorized users, controlling spending, credit-report effects, premium-card fees, benefit access, liability, and removing an account safely.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 960,
    tags: ["authorized user", "credit report", "family", "account management"],
  },
  {
    slug: "cash-back-vs-travel-points",
    title: "Cash Back vs. Travel Points: a decision framework for choosing the right rewards",
    summary: "A practical comparison of cash back and travel points using redemption habits, flexibility, annual fees, award availability, and the real cost of complexity.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 1225,
    tags: ["beginner", "cash back", "travel points", "strategy"],
  },
  {
    slug: "first-credit-card-guide",
    title: "How to Choose Your First Credit Card: a safe, practical starting framework",
    summary: "A step-by-step guide to choosing a first US credit card based on approval odds, fees, credit building, autopay, rewards, and a sustainable upgrade path.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 1270,
    tags: ["beginner", "first card", "credit building", "approval"],
  },
  {
    slug: "credit-card-travel-protections-guide",
    title: "Credit Card Travel Protections: what they cover and when they actually help",
    summary: "A plain-language guide to trip cancellation, trip delay, baggage, rental-car, evacuation, and purchase protections—including activation rules and claim preparation.",
    published: "2026-08-08",
    updated: "2026-08-08",
    word_count: 1190,
    tags: ["travel", "insurance", "protections", "claims"],
  },
  {
    slug: "premium-travel-card-comparison-framework",
    title: "Are Premium Travel Cards Worth It? Fees, Lounges & Credits Compared",
    summary: "Do premium cards actually improve travel, dining and shopping — or just the marketing? Compare annual fees, credits you will use, lounge access, earn rates and protections before you pay.",
    published: "2026-08-08",
    updated: "2026-11-09",
    word_count: 1200,
    tags: ["premium cards", "comparison", "annual fee", "travel"],
  },
  {
    slug: "credit-card-benefit-expiration-guide",
    title:
      "Credit Card Benefit Expiration Guide: how to stop losing perks you already paid for",
    summary:
      "A practical guide to calendar-year credits, cardmember-year credits, free-night certificates, lounge passes, points expiration, and the tracking habits that keep credit card benefits from quietly disappearing.",
    published: "2026-05-27",
    updated: "2026-05-27",
    word_count: 2200,
    tags: ["benefits", "expiration", "My Cards", "annual fee"],
    localized: {
      zh: {
        title: "信用卡福利到期指南：別再錯過已經付費取得的權益",
        summary:
          "實用解析日曆年回饋、持卡週年回饋、免費住宿券、貴賓室通行、點數到期，以及如何用追蹤習慣避免信用卡福利悄悄失效。",
        tags: ["福利", "到期", "我的卡片", "年費"],
      },
      "zh-cn": {
        title: "信用卡权益到期指南：别再错过已经付费取得的福利",
        summary:
          "实用解析日历年返现、持卡周年权益、免费住宿券、贵宾室通行、点数到期，以及如何用追踪习惯避免信用卡权益悄悄失效。",
        tags: ["权益", "到期", "我的卡片", "年费"],
      },
      es: {
        title: "Guía de vencimientos de beneficios de tarjetas de crédito",
        summary:
          "Una guía práctica para entender créditos por año calendario, beneficios por aniversario, noches gratis, pases de salas VIP, vencimiento de puntos y hábitos para no perder valor.",
        tags: ["beneficios", "vencimiento", "My Cards", "cuota anual"],
      },
    },
  },
  {
    slug: "credit-card-annual-fee-worth-it",
    title:
      "Is Your Credit Card Annual Fee Worth It? A practical break-even framework",
    summary:
      "A practical framework for deciding whether a credit card annual fee is worth paying, using real used value instead of inflated perk math, with renewal-review steps and downgrade/cancel considerations.",
    published: "2026-05-27",
    updated: "2026-05-27",
    word_count: 2300,
    tags: ["annual fee", "strategy", "My Cards", "renewal"],
    localized: {
      zh: {
        title: "信用卡年費值得嗎？一套實用的損益平衡框架",
        summary:
          "用實際使用價值，而不是被放大的福利總額，判斷信用卡年費是否值得續繳，並整理續卡、降級與取消前的檢查步驟。",
        tags: ["年費", "策略", "我的卡片", "續卡"],
      },
      "zh-cn": {
        title: "信用卡年费值得吗？一套实用的盈亏平衡框架",
        summary:
          "用实际使用价值，而不是被放大的权益总额，判断信用卡年费是否值得续缴，并整理续卡、降级与取消前的检查步骤。",
        tags: ["年费", "策略", "我的卡片", "续卡"],
      },
      es: {
        title: "¿Vale la pena la cuota anual de tu tarjeta? Un marco práctico",
        summary:
          "Un marco para decidir si una cuota anual merece la pena usando valor realmente utilizado, no matemáticas infladas de beneficios, con pasos para renovar, bajar de categoría o cancelar.",
        tags: ["cuota anual", "estrategia", "My Cards", "renovación"],
      },
    },
  },
  {
    slug: "new-credit-card-onboarding-checklist",
    title: "New Credit Card Onboarding Checklist: what to do after approval",
    summary:
      "A practical checklist for the first day, first week, first month, and first renewal after opening a new credit card — including autopay, benefit enrollment, welcome-bonus tracking, and My Cards reminders.",
    published: "2026-05-27",
    updated: "2026-05-27",
    word_count: 2300,
    tags: ["checklist", "new card", "welcome bonus", "My Cards"],
    localized: {
      zh: {
        title: "新信用卡核卡後檢查清單：核准後第一步該做什麼",
        summary:
          "從第一天、第一週、第一個月到第一次續卡，整理自動付款、福利註冊、開卡禮追蹤與 My Cards 提醒的實用清單。",
        tags: ["檢查清單", "新卡", "開卡禮", "我的卡片"],
      },
      "zh-cn": {
        title: "新信用卡核卡后检查清单：获批后第一步该做什么",
        summary:
          "从第一天、第一周、第一个月到第一次续卡，整理自动付款、权益注册、开卡礼追踪与 My Cards 提醒的实用清单。",
        tags: ["检查清单", "新卡", "开卡礼", "我的卡片"],
      },
      es: {
        title: "Checklist para una nueva tarjeta: qué hacer después de la aprobación",
        summary:
          "Una lista práctica para el primer día, la primera semana, el primer mes y la primera renovación: autopago, inscripción de beneficios, bono de bienvenida y recordatorios en My Cards.",
        tags: ["checklist", "nueva tarjeta", "bono de bienvenida", "My Cards"],
      },
    },
  },
  {
    slug: "credit-card-points-valuation-guide",
    title: "Credit Card Points Valuation Guide: what your rewards are actually worth",
    summary:
      "A practical guide to valuing credit card points, comparing cash redemptions, travel portals, transfer partners, award fees, devaluation risk, and personal redemption value.",
    published: "2026-05-27",
    updated: "2026-05-27",
    word_count: 2300,
    tags: ["points", "valuation", "rewards", "strategy"],
    localized: {
      zh: {
        title: "信用卡點數估值指南：你的回饋到底值多少",
        summary:
          "實用解析現金兌換、旅遊入口、轉點夥伴、獎勵票稅費、貶值風險與個人實際兌換價值。",
        tags: ["點數", "估值", "回饋", "策略"],
      },
      "zh-cn": {
        title: "信用卡点数估值指南：你的奖励到底值多少",
        summary:
          "实用解析现金兑换、旅游入口、转点伙伴、奖励票税费、贬值风险与个人实际兑换价值。",
        tags: ["点数", "估值", "奖励", "策略"],
      },
      es: {
        title: "Guía de valoración de puntos de tarjetas de crédito",
        summary:
          "Una guía práctica para valorar puntos comparando efectivo, portales de viaje, socios de transferencia, tasas de premios, riesgo de devaluación y valor personal real.",
        tags: ["puntos", "valoración", "recompensas", "estrategia"],
      },
    },
  },
  {
    slug: "premium-card-overlap-hidden-costs",
    title: "Premium Card Overlap and Hidden Costs: how to audit a high-fee wallet",
    summary:
      "A practical guide to identifying duplicate lounge access, overlapping credits, unused benefits, authorized-user fees, behavior costs, and renewal risks across premium credit cards.",
    published: "2026-05-27",
    updated: "2026-05-27",
    word_count: 2300,
    tags: ["premium cards", "overlap", "annual fee", "My Cards"],
    localized: {
      zh: {
        title: "高年費卡福利重疊與隱藏成本：如何審核你的高費用卡組合",
        summary:
          "實用檢查高年費卡之間的貴賓室重疊、重複報銷、未使用福利、副卡費、行為成本與續卡風險。",
        tags: ["高年費卡", "福利重疊", "年費", "我的卡片"],
      },
      "zh-cn": {
        title: "高年费卡权益重叠与隐藏成本：如何审核你的高费用卡组合",
        summary:
          "实用检查高年费卡之间的贵宾室重叠、重复报销、未使用权益、副卡费、行为成本与续卡风险。",
        tags: ["高年费卡", "权益重叠", "年费", "我的卡片"],
      },
      es: {
        title: "Solapamiento y costos ocultos de tarjetas premium",
        summary:
          "Una guía práctica para detectar accesos duplicados a salas VIP, créditos superpuestos, beneficios no usados, cuotas de usuarios autorizados, costos de comportamiento y riesgos de renovación.",
        tags: ["tarjetas premium", "solapamiento", "cuota anual", "My Cards"],
      },
    },
  },
  {
    slug: "chase-5-24-rule",
    title:
      "Chase 5/24 Rule: what it is, what counts, and how to plan around it",
    summary:
      "A complete guide to Chase's unofficial 5/24 policy — which cards and accounts trigger it, how to audit your own count, and whether to go Chase-first or Chase-last given your current situation.",
    published: "2026-05-26",
    updated: "2026-05-26",
    word_count: 2050,
    tags: ["Chase", "5/24", "strategy", "application"],
  },
  {
    slug: "welcome-offer-strategy",
    title:
      "Welcome Offer Strategy: how to find, evaluate, and actually capture sign-up bonuses",
    summary:
      "A practical framework for valuing any welcome offer, timing your applications around real spend, and avoiding the traps that cause most people to forfeit half the bonus before they ever earn it.",
    published: "2026-05-25",
    updated: "2026-05-25",
    word_count: 2050,
    tags: ["welcome offer", "strategy", "sign-up bonus"],
  },
  {
    slug: "transferable-points-101",
    title: "Transferable Points 101: how Chase UR, Amex MR, Citi TYP, and Capital One Miles actually work",
    summary:
      "A plain-language walkthrough of the four major US transferable-points currencies, why their flexibility outweighs raw earning rates, and when transferring beats redeeming directly.",
    published: "2026-05-24",
    updated: "2026-05-24",
    word_count: 2000,
    tags: ["points", "strategy", "beginner"],
  },
];

export function getGuide(slug: string): GuideSummary | undefined {
  return GUIDES.find((g) => g.slug === slug);
}
import guideLocalizationData from "@/data/guide-localizations.json";
