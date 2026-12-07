/** Display names only: removed product details must not be republished. */
export const removedCards: readonly {
  id: string;
  name: string;
  removedOn: string;
  alternatives: readonly string[];
}[] = [
  {
    id: "robinhood-gold",
    name: "Robinhood Gold Card",
    removedOn: "2026-11-05",
    alternatives: [
      "citi-double-cash",
      "wells-fargo-active-cash",
      "fidelity-rewards-visa-signature",
      "chase-freedom-unlimited",
    ],
  },
  {
    id: "barclays-uber",
    name: "Uber Visa Card (Legacy)",
    removedOn: "2026-11-23",
    alternatives: [
      "citi-double-cash",
      "wells-fargo-active-cash",
      "fidelity-rewards-visa-signature",
      "chase-freedom-unlimited",
    ],
  },
  {
    id: "barclays-ubereats",
    name: "Uber Visa Card",
    removedOn: "2026-11-23",
    alternatives: [
      "citi-double-cash",
      "wells-fargo-active-cash",
      "fidelity-rewards-visa-signature",
      "chase-freedom-unlimited",
    ],
  },
  {
    id: "barclays-royal-caribbean-visa-signature",
    name: "Royal Caribbean Visa Signature® Card (Transferred)",
    removedOn: "2026-11-30",
    alternatives: [
      "boa-royal-one",
      "citi-double-cash",
      "wells-fargo-active-cash",
    ],
  },
  {
    id: "amex-amazon-biz",
    name: "Amazon Business American Express Card (Transferred)",
    removedOn: "2026-12-07",
    alternatives: [
      "us-bank-amazon-business",
      "citi-double-cash",
      "wells-fargo-active-cash",
    ],
  },
  {
    id: "us-bank-biz-leverage-visa",
    name: "U.S. Bank Business Leverage® Visa Signature® Card (Discontinued)",
    removedOn: "2026-12-07",
    alternatives: [
      "citi-double-cash",
      "wells-fargo-active-cash",
      "fidelity-rewards-visa-signature",
    ],
  },
  {
    id: "us-bank-visa-platinum",
    name: "U.S. Bank Visa® Platinum Card (Discontinued)",
    removedOn: "2026-12-07",
    alternatives: [
      "citi-double-cash",
      "wells-fargo-active-cash",
      "fidelity-rewards-visa-signature",
    ],
  },
  {
    id: "amex-amazon-biz-prime",
    name: "Amazon Business Prime Card (Transferred)",
    removedOn: "2026-12-07",
    alternatives: [
      "us-bank-prime-business",
      "citi-double-cash",
      "wells-fargo-active-cash",
    ],
  },
  {
    id: "citi-rewards-plus",
    name: "Citi Rewards+® Card (Discontinued)",
    removedOn: "2026-12-07",
    alternatives: [
      "citi-strata",
      "citi-double-cash",
      "wells-fargo-active-cash",
    ],
  },
];

export function getRemovedCard(id: string) {
  return removedCards.find((card) => card.id === id);
}
