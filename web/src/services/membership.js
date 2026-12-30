// Single source of truth for membership tiers. Prices are display/config
// only until payment + server entitlement land; never gate paid features
// on client state alone.
export const MEMBERSHIP_TIERS = [
  {
    id: "guest",
    name: "Guest",
    priceLabel: "Free",
    tagline: "Public proof, no terminal",
    features: [
      "Validation Badge samples and audit write-ups",
      "13F lag explainers and free calculators",
      "Request a private access code",
    ],
  },
  {
    id: "member",
    name: "Member",
    priceLabel: "$15/mo billed annually",
    altPriceLabel: "$19/mo monthly",
    tagline: "The full private terminal",
    features: [
      "Stock dossier, backtest with Validation Badge, optimizer",
      "Paper trading desk and non-expiring alerts",
      "Wheel / cash-secured-put cash-flow tools with Canadian account awareness",
      "Web and mobile app, one membership",
    ],
  },
  {
    id: "founding",
    name: "Founding Member",
    priceLabel: "$299 one-time",
    altPriceLabel: "First 100 seats only",
    tagline: "Member forever",
    features: [
      "Everything in Member, for life",
      "Founding badge and club ledger listing",
      "Direct feedback channel and 2 invite codes to give away",
    ],
  },
];

export const MEMBERSHIP_RULES = [
  "Access code is the front door; membership keeps the desk.",
  "14-day trial for access-code cohorts before the paywall.",
  "14-day refund, no questions. Annual-first pricing, no fake anchors.",
  "We sell the audit, never signals or promised returns.",
];
