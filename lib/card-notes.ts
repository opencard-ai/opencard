/**
 * Short hand-written editor's notes for high-visibility card pages.
 * Review dates are stored per note. Issuer pages are the authority for new
 * copy; catalog conflicts are tracked separately for Data review.
 */
import type { FaqItem } from "@/lib/card-analysis";

export type EditorNote = { note: string; reviewed: string };

const NOTES: Record<string, EditorNote> = {
  "citi-secured-mastercard": {
    reviewed: "2026-12-02",
    note: "The Citi® Secured Mastercard® is a credit card backed by a security deposit, not a prepaid or debit card. The deposit is collateral; it does not pay your monthly bill. Choose $200–$2,500 in $100 increments, and your credit limit equals the deposit. After online approval, you have 14 days to provide bank-account information for electronic funding before the account opens; Citi may need to verify the bank account.\n\nThe annual fee is $0, and the card does not earn rewards. Citi Merchant Offers is a separate statement-credit program, not a card-level rewards rate. The deposit is generally refundable if you close the account with the balance paid in full and the account in good standing. Keep enough money available for both the deposit and your purchases.\n\nCiti reports to major credit bureaus. Responsible use, including paying at least the minimum due on time, may help build credit, but neither a score increase nor a timeline is guaranteed. Citi does not publish a credit-score cutoff, and approval remains subject to its qualification criteria.\n\nCan it become an unsecured card? Citi begins graduation reviews at 9 months, then reviews on a 12-month basis. Responsible use may make you eligible for Citi® Diamond Preferred®, subject to Citi's graduation criteria and a valid SSN on file. If you do not qualify, you remain on the secured card for another 12 months. A review is not a promise of an upgrade. Confirm current pricing and deposit terms on Citi's official page before applying.",
  },
  "discover-it-student-cash-back": {
    reviewed: "2026-12-02",
    note: "Discover it® Student Cash Back has a $0 annual fee. It earns 5% cash back in rotating quarterly categories up to the quarterly maximum when activated, and 1% on other purchases. Check the current categories and activate before expecting the higher rate; the issuer page reviewed here does not specify the maximum in dollars.\n\nFor new cardholders, Cashback Match automatically matches eligible cash back earned from approval through the first 365 days, dollar for dollar, with no stated match cap. The match is added within two billing periods. It excludes rewards processed after the match period, statement credits, rewards transfers from Discover or Capital One checking or other deposit accounts, and rewards for closed accounts. This offer may not be available in the future.\n\nWhat is the interest rate? The reviewed offer lists 0% intro APR on purchases for 6 months, then 16.74%–25.74% variable APR. Plan for the ongoing rate before carrying a balance. Discover warns that terms, including APR, may differ if you navigate away from the offer page, so confirm the offer you actually apply for.\n\nWho can apply? Discover says no credit score is required to apply, but its footnote says it may use credit scores if available. Its official eligibility article lists age 18 or older, enrollment at a college or community college, and a valid SSN or ITIN. Those requirements do not guarantee approval. Student Chrome is a separate Discover student card with different rewards; check which product you are comparing. Confirm current terms on Discover's official page before applying.",
  },
  "boa-student-travel-rewards": {
    reviewed: "2026-12-02",
    note: "The Bank of America® Travel Rewards Credit Card for Students earns 1.5 points per $1 on purchases. That simple earning structure may be easier to follow than rotating categories, but decide whether you can use its redemption options before choosing points over cash back.\n\nHow can you use the points? Bank of America's student-card brochure describes redeeming points toward travel and dining. Confirm the current redemption options, including whether statement credits are available, on Bank of America's official page.\n\nIs there a welcome bonus? A bonus-points offer may be available. Bank of America's official materials currently disagree on the amount, so check the current offer on its official product page before applying. Read that offer's spending and timing conditions rather than budgeting around an older bonus figure.\n\nBefore you apply, confirm the current APR, annual fee, foreign transaction fees, any intro-APR offer, and any special travel-booking earn rates directly with Bank of America. The official pricing details did not fully render in our review, so this note does not quote those terms or a required credit score. Check the bank's current eligibility guidance for your situation; being a student is not a promise of approval.",
  },
  "comenity-ulta-beauty-mastercard": {
    reviewed: "2026-11-16",
    note: "This is the Ulta Beauty Rewards Mastercard, issued by Comenity Capital Bank (Bread Financial). Correction: our record previously listed 4x at Ulta and 2x on gas and dining; Ulta's official page shows 2 points per $1 at Ulta Beauty and 1 point per $3 everywhere else, so we fixed it. There's no annual fee. Points are redeemed for savings at Ulta Beauty, so it makes sense if you already shop there often — as an everyday card, 1 point per $3 is weak. Apply, log-in and bill-pay links are in the fees section below.",
  },
  "capital-one-quicksilver": {
    reviewed: "2026-11-23",
    note: "Searching for a Capital One cash-back card, sometimes typed as 'capital 1 cash card'? This page covers Quicksilver Rewards: unlimited 1.5% cash back on every purchase, with no annual or foreign transaction fees. That search phrase is not the current product name. QuicksilverOne is a separate fair-credit card with a $39 annual fee; Quicksilver Secured has no annual fee but requires a minimum $200 refundable deposit. For dining, groceries, entertainment and streaming, compare Savor below; for a higher flat rate, read our Quicksilver vs. Wells Fargo Active Cash guide.",
  },
  "capital-one-savor": {
    reviewed: "2026-11-23",
    note: "Searching for SavorOne rewards? Capital One currently offers both Savor Rewards and SavorOne Rewards, so check which product you mean. This is Savor, the $0 annual-fee card. The current SavorOne is a separate fair-credit card with a $39 annual fee, not a discontinued page or an interchangeable name for this card. Savor earns unlimited 3% cash back at grocery stores (excluding superstores like Walmart and Target), on dining, entertainment and popular streaming services, and 1% on other purchases. There are no foreign transaction fees. Compare Quicksilver's flat 1.5% if most of your spending falls outside those categories.",
  },
  "boa-biz-advantage-travel": {
    reviewed: "2026-11-23",
    note: "Bank of America's Business Advantage Travel Rewards World Mastercard earns 1.5 points per $1 on everyday purchases and 3 points per $1 on travel purchases made at BofA Travel. It has no annual fee or international transaction fees. Points can offset travel and dining purchases as statement credits, or be redeemed for travel with no blackout dates at BofA Travel. Only travel booked at BofA Travel earns 3 points per $1. Read our Business Advantage Travel vs. Unlimited Cash guide below to compare redemption options and Preferred Rewards for Business tiers before choosing points over cash.",
  },
  "amex-biz-platinum": {
    reviewed: "2026-10-18",
    note: "The as-high-as welcome offer is the headline, but it requires $20,000 in purchases in three months — a pace only real business spending supports. The 5x rates apply to flights and prepaid hotels booked on AmexTravel.com, and everyday business spending earns 2x only in key business categories or on purchases of $5,000 or more. After year one, the $895 fee rests on credits such as the semiannual hotel credit and the quarterly Indeed credit, which only count if your business already spends there.",
  },
  "amex-platinum": {
    reviewed: "2026-10-18",
    note: "Most of the credits in our record are tied to specific merchants, and several reset monthly (Uber Cash, Walmart+, digital entertainment) or quarterly (Resy, lululemon), so unused periods are simply lost. Treat the $895 fee as the price of airport lounge access — Centurion Lounges and Priority Pass — and value a credit only if you were already that merchant's customer. Outside flights and prepaid hotels, it earns 1x.",
  },
  "amex-gold": {
    reviewed: "2026-10-18",
    note: "Correction: our record previously listed airport lounge access and hotel elite status for this card. The official Amex page shows neither, so we removed them. The Gold's case rests on 4x at restaurants (up to $50,000 a year) and US supermarkets (up to $25,000 a year), plus monthly Uber Cash, Dunkin', and dining credits. If you won't use the monthly credits, judge the $325 fee on the 4x categories alone.",
  },
  "chase-sapphire-preferred": {
    reviewed: "2026-10-18",
    note: "With a 1x base rate, the Preferred earns most of its value in its 3x categories — dining, gas and EV charging, streaming, and online groceries — and 5x on Chase Travel. The $100 hotel credit only applies to hotel stays booked through Chase Travel, so count it only if you'd book there anyway. Correction: our record previously showed Priority Pass for this card; the official Chase page lists no lounge benefit, so we removed it.",
  },
  "chase-sapphire-reserve": {
    reviewed: "2026-12-31",
    note: "At $795, the Reserve's math leans on the $300 Chase Travel credit and the 8x rate on Chase Travel and The Edit. The Edit hotel credit: Starting 1/1/2026 a statement credit of up to $250 will be automatically applied to your account for qualifying purchases with The Edit by Chase Travel, for a total maximum accumulation of $500 in statement credits each calendar year. Calendar year means January 1 through December 31 of that same year. Qualifying purchases are when you or an authorized user of the account use the card for pre-paid “Pay Now” stays of 2 nights or more. The other credits — Exclusive Tables dining, StubHub — are semiannual or monthly and tied to specific merchants. Compare it with the Preferred, not with having no card: the $700 fee difference has to be covered by benefits you'd really use, such as Priority Pass and Sapphire Lounge access.",
  },
  "capital-one-venture-x": {
    reviewed: "2026-10-18",
    note: "The $395 fee is largely offset by the $300 annual Capital One Travel credit — but only if you book through Capital One Travel. Correction: our record previously showed 1x on general purchases; the official Capital One page says 2x miles on every purchase, and we've updated it. That flat 2x, plus Priority Pass and Capital One Lounge access, is what separates it from cheaper travel cards.",
  },
  "citi-strata-elite": {
    reviewed: "2026-10-18",
    note: "Correction: we rebuilt this card's earning table from the official Citi page — 12x on hotels, car rentals, and attractions and 6x on air booked through cititravel.com, 6x at restaurants on Citi Nights (Friday and Saturday, 6 p.m. to 6 a.m. ET), 3x at restaurants otherwise, and 1.5x on everything else. We also added Priority Pass Select and four Admirals Club passes a year. The $595 fee still depends on using the hotel, Splurge, and Blacklane credits.",
  },
  "barclays-old-navy-navyist-rewards-mastercard": {
    reviewed: "2026-10-19",
    note: "This is the Old Navy Encore Mastercard. Barclays' \"5X\" means 25 points per $1 at Old Navy and other Gap Inc. brands (5x the 5 points non-cardholders earn), 15 points per $1 at other eligible apparel stores and 5 points per $1 elsewhere. At 500 points per $1 reward that works out to about 5%, 3% and 1%, but rewards can only be spent at Gap Inc. brands or in the Encore Market. The welcome offer is 30% off a first Old Navy purchase rather than a cash bonus, so it suits regular Gap Inc. shoppers better than it works as a primary card.",
  },
  "boa-student-customized-cash-rewards": {
    reviewed: "2026-10-19",
    note: "The 6% rate is a first-year figure (3% plus a 3% first-year boost) on one category you choose, and it shares a $2,500 quarterly cap with grocery-store and wholesale-club purchases. The $200 bonus needs $1,000 in purchases in the first 90 days — a modest threshold, but not a reason to spend more than you planned.",
  },
  "us-bank-cash-plus": {
    reviewed: "2026-10-18",
    note: "Cash+ pays 5% only after you choose and activate two categories each quarter, and only on the first $2,000 of combined purchases in those categories per quarter. Pick categories where you already have steady bills — the list includes home utilities and cell phone service — and use a different card once you hit the cap. The 2% everyday category is also your choice.",
  },
  "boa-customized-cash-rewards": {
    reviewed: "2026-10-19",
    note: "The 6% rate is first-year only (3% after that) on one category you choose, and it shares a $2,500 quarterly cap with the 2% grocery-store and wholesale-club rate — so heavy grocery spending eats into your 3% room. The category defaults to gas and EV charging, and you can change it once a calendar month, so set it on day one.",
  },
  "spirit-airlines-mastercard": {
    reviewed: "2026-10-19",
    note: "Don't apply for this card. Spirit Airlines stopped flying in May 2026, and Bank of America's page for this card was no longer available when we checked. The miles, companion and fee figures in our record describe the old product and no longer apply. If you already hold it, watch for mail from Bank of America about what your account becomes, and check any autopays or saved card numbers before the account changes.",
  },
  "barclays-banana-republic-rewards-mastercard": {
    reviewed: "2026-11-23",
    note: "This is the Banana Republic Encore Mastercard. It earns 25 points per $1 at Gap Inc. brands, 15 at other eligible apparel stores and 5 elsewhere (Barclays calls these 5X, 3X and 1X). With 500 points per $1 reward, that is about 5%, 3% and 1% back, redeemable only at Gap Inc. brands or in the Encore Market. The welcome offer is 20% off your first purchase at Banana Republic with the new card, not a cash bonus. The 33.49% variable purchase APR makes carrying a balance expensive. It uses the same Encore program as the Old Navy, Gap and Athleta Encore cards; the main difference is the first-purchase discount. Spending $600 a year at Gap Inc. brands earns 15,000 points, or $30 in rewards, versus $12 on a flat 2% cash-back card. Benefits also include free standard shipping on eligible online orders of $35 or more paid with the card. Our Old Navy vs. Banana Republic Credit Card guide below explains the benefits, redemption limits and Mastercard versus store-card versions.",
  },
  "chase-united-explorer": {
    reviewed: "2026-10-19",
    note: "The Explorer earns its $150 fee (waived in year one) mainly through the free first checked bag for you and one companion on your reservation — but only when the ticket is bought with the card. Two United Club passes a year and the long list of credits (United Hotels, rideshare, Avis/Budget, Instacart, JSX) add value only if you already use those merchants. Skip it if you fly United less than twice a year; the 1x rate on everyday spending is weak.",
  },
  "chase-ink-biz-unlimited": {
    reviewed: "2026-12-07",
    note: "Ink Business Unlimited earns unlimited 1.5% cash back on business purchases with a $0 annual fee. Compare it with Ink Business Cash if office supplies, internet, cable or phone services make up much of your spending: Cash has higher category rates with combined spending caps, while Unlimited is simpler for expenses outside those categories.\n\nBoth Ink cards currently offer $750 cash back after $6,000 in purchases in the first 3 months after account opening. Terms apply. Chase says the bonus may not be available if you have ever had this card or another Chase for Business card without an annual fee, and it may consider other business factors. Confirm the offer and your eligibility with Chase before applying; a spending requirement does not guarantee a bonus or approval.\n\nFor a Bank of America alternative, Business Advantage Unlimited Cash Rewards also has no annual fee and a base rate of 1.5% cash back on purchases. Business Advantage Customized Cash Rewards lets you choose a cash-back category, while Business Advantage Travel Rewards earns points rather than cash back. Compare the Ink Cash and BofA card pages linked below using your normal business expenses, and keep welcome offers separate from ongoing rewards.",
  },
  "chase-ink-biz-cash": {
    reviewed: "2026-12-07",
    note: "Ink Business Cash has a $0 annual fee. It earns 5% cash back on the first $25,000 in combined purchases at office supply stores and on internet, cable and phone services each account anniversary year. Gas stations and restaurants share a separate $25,000 combined cap for 2% cash back each account anniversary year. Those categories earn 1% after their respective caps; other purchases earn 1%. The caps are shared within each group, not available separately for each category.\n\nCompare Ink Business Unlimited if most expenses fall outside those categories: its unlimited 1.5% cash back on business purchases may be easier to manage. Both cards currently offer $750 cash back after $6,000 in purchases in the first 3 months after account opening, subject to terms. Chase says the bonus may not be available if you have ever had this card or another Chase for Business card without an annual fee, and it may consider other business factors. Confirm current terms and eligibility before applying.\n\nBank of America Business Advantage Customized Cash Rewards is another no-annual-fee option with a choice of cash-back category. Compare its category definitions directly with the bank before choosing. Business Advantage Unlimited Cash Rewards offers a simpler no-annual-fee alternative with a base 1.5% cash-back rate on purchases. Use the comparison links below to weigh category spending against flat rewards; do not increase spending just to earn a bonus.",
  },
  "amex-delta-reserve": {
    reviewed: "2026-10-19",
    note: "At $650, the Reserve is a Sky Club card: 15 visits per Medallion year, unlimited after $75,000 in annual spending. The yearly Companion Certificate (after renewal, taxes and fees of $22 to $250 extra) and the MQD Headstart help Medallion chasers. The Resy, rideshare and Delta Stays credits are monthly or booking-specific, so count only the ones you'd use. If you don't fly Delta out of a Sky Club airport several times a year, the Gold or Platinum version costs far less.",
  },
  "amex-blue-biz-cash": {
    reviewed: "2026-10-19",
    note: "2% cash back on the first $50,000 of purchases each calendar year, then 1%, credited to your statement automatically — no redemption to manage. That beats a flat 1.5% card until about $100,000 a year in spending; above that, a no-cap card wins. The cap resets on January 1, not your card anniversary. There's a 2.7% foreign transaction fee, so keep overseas supplier payments on another card. Rental car coverage is secondary and excludes Australia, Italy and New Zealand.",
  },
  "us-bank-harley-davidson": {
    reviewed: "2026-10-19",
    note: "A niche card for Harley riders: 3x at Harley-Davidson and gas stations, 2x at restaurants, bars and lodging booked directly, plus a point per mile ridden for H.O.G. members (up to 50,000 a year). Points expire after three years, so redeem regularly. The 5% foreign transaction fee makes it a poor choice for rides abroad, and outside the Harley ecosystem a no-fee 2% card will beat it. The 0% intro APR runs nine billing cycles.",
  },
  "pnc-cash-rewards-visa": {
    reviewed: "2026-10-19",
    note: "The 4% gas, 3% dining and 2% grocery rates share one $8,000 annual cap, after which everything earns 1% — roughly $667 a month of combined gas, dining and grocery spending before the bonus runs out. It's best for PNC customers with moderate spending, or someone using the 15-month 0% balance transfer offer (transfers must be made within 90 days). The current bonus is $250 after $1,000 in purchases in three months. Rewards don't expire.",
  },
  "amex-delta-gold-biz": {
    reviewed: "2026-10-19",
    note: "No fee in year one, then $150. The main value is free first and second checked bags on domestic Delta flights and the $200 Delta flight credit after $10,000 in a calendar year. 2x at restaurants, U.S. shipping and U.S. advertising is fine but capped. There's no lounge access. If your business doesn't fly Delta at least a couple of times a year with checked bags, a 2% flat card will earn more.",
  },
  "amex-delta-skymiles-reserve-biz": {
    reviewed: "2026-10-19",
    note: "The $650 business Reserve mirrors the personal card: 15 Sky Club visits per Medallion year (unlimited after $75,000), a Companion Certificate after renewal, and MQD Headstart and Boost for status. Its business twist is 1.5x on transit, U.S. shipping and office supply, and 1.5x on everything after $150,000 a year. The welcome offer needs very high spending in six months. Worth it only if Sky Club access and Medallion status matter to how you travel for work.",
  },
  "chase-southwest-premier-biz": {
    reviewed: "2026-10-19",
    note: "For a $149 fee you get 6,000 anniversary points, a first checked bag free for you and up to eight companions on your reservation, and Group 5 boarding. 2x at gas stations and restaurants only applies to the first $8,000 combined each anniversary year. Employee cards don't get the free-bag benefit, so it fits owners who fly Southwest themselves.",
  },
  "amex-marriott-bonvoy-biz": {
    reviewed: "2026-10-19",
    note: "The yearly Free Night Award (up to 35,000 points, after renewal) roughly covers the fee if you'd book that stay anyway; a second one comes after $60,000 in a calendar year. You also get automatic Gold Elite status, 15 Elite Night Credits (stackable with one personal Marriott card) and a 7% discount on eligible standard rates. The 4x categories — restaurants worldwide plus U.S. gas, wireless and shipping — help a little, but 2x elsewhere is ordinary.",
  },
  "wells-fargo-one-key": {
    reviewed: "2026-10-19",
    note: "Rewards come as OneKeyCash, usable only on Expedia, Hotels.com and Vrbo — so this suits people who already book there. You earn 3% on those sites and at gas stations, grocery stores and restaurants, and 1.5% on everything else. The welcome offer is $250 OneKeyCash after $2,000 in three months, and the card is a Mastercard with cell phone protection, primary rental car coverage and trip cancellation coverage. No annual fee and no foreign transaction fee.",
  },
  "amex-blue-cash-preferred": {
    reviewed: "2026-10-19",
    note: "6% at U.S. supermarkets (on up to $6,000 a year) and on select U.S. streaming is the reason to pay the $95 fee, which is waived in year one. Against a no-fee card paying 3% at supermarkets, the extra 3% covers the fee at about $3,200 a year in grocery spending. The one statement credit is the Disney Streaming Credit: $10 a month ($120 a year) at Disney+, Hulu or ESPN, with enrollment. Rewards come as Reward Dollars, and there's a 2.7% foreign transaction fee.",
  },
};

export function getEditorNote(cardId: string): EditorNote | undefined {
  return NOTES[cardId];
}

export const EDITOR_NOTE_CARD_IDS = Object.keys(NOTES);

// Optional English editorial FAQs, reviewed with the notes on 2026-12-07.
// Appended to the generated FAQ list so visible answers and JSON-LD stay together.
const EXTRA_FAQS: Partial<Record<string, FaqItem[]>> = {
  "chase-ink-biz-unlimited": [
    {
      question: "How does Ink Business Unlimited compare with Ink Business Cash?",
      answer: "Both have a $0 annual fee. Unlimited earns unlimited 1.5% cash back on business purchases. Cash earns 5% on the first $25,000 in combined office supply store and internet, cable and phone service purchases each account anniversary year; gas stations and restaurants share a separate $25,000 combined limit for 2%. Cash earns 1% after each cap and on other purchases. Compare your category spending with the simplicity of flat rewards.",
    },
    {
      question: "How does Ink Business Unlimited compare with Bank of America Business Advantage cards?",
      answer: "Business Advantage Unlimited Cash Rewards also has no annual fee and a base 1.5% cash-back rate on purchases. Business Advantage Customized Cash Rewards offers a choice of cash-back category, while Business Advantage Travel Rewards earns 1.5 points per $1 on everyday purchases with no annual fee. Compare cash back with points and review each issuer's category and redemption terms before choosing.",
    },
    {
      question: "Is the Ink Business Unlimited welcome offer a cash-back amount or a points valuation?",
      answer: "Chase currently advertises $750 cash back after $6,000 in purchases in the first 3 months after account opening, subject to terms. A points valuation is not the advertised cash-back amount. Chase says the bonus may not be available if you have ever had this card or any other Chase for Business card without an annual fee, and it may consider other business factors. Check the current offer before applying.",
    },
  ],
  "chase-ink-biz-cash": [
    {
      question: "Are Ink Business Cash's category caps separate for each type of purchase?",
      answer: "No. Office supply stores and internet, cable and phone services share one combined $25,000 spending cap for 5% cash back each account anniversary year. Gas stations and restaurants share a separate combined $25,000 cap for 2% each account anniversary year. Purchases above the respective caps earn 1%, as do other purchases. These are account anniversary years, not calendar years.",
    },
    {
      question: "When should I compare Ink Business Cash with Ink Business Unlimited?",
      answer: "Compare them when much of your business spending falls outside Cash's bonus categories or exceeds its caps. Cash earns 1% on other purchases and after the category caps, while Unlimited earns unlimited 1.5% cash back on business purchases. Both have a $0 annual fee. Use your usual expenses to compare ongoing rewards separately from any welcome offer.",
    },
    {
      question: "Which Bank of America Business Advantage cards are alternatives to Ink Business Cash?",
      answer: "Business Advantage Customized Cash Rewards has no annual fee and lets you choose a cash-back category; review its category definitions with Bank of America. Business Advantage Unlimited Cash Rewards also has no annual fee and earns a base 1.5% cash back on purchases. Compare these with Ink Cash's capped office, telecom, gas and restaurant rewards using your actual business spending.",
    },
  ],
};

export function getExtraCardFaqs(cardId: string): FaqItem[] {
  return EXTRA_FAQS[cardId] ?? [];
}
