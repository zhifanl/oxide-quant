// Single source of truth for membership tiers. Prices are display/config
// only until payment + server entitlement land; never gate paid features
// on client state alone. All prices USD.
export const PAID_MEMBERSHIP_TIERS = new Set(["member", "founding", "pro"]);

export function getUserMembershipTier(user) {
  if (!user || typeof user !== "object") return "guest";
  const raw = String(
    user?.app_metadata?.membership_tier ??
      user?.user_metadata?.membership_tier ??
      ""
  )
    .trim()
    .toLowerCase();
  if (PAID_MEMBERSHIP_TIERS.has(raw)) return raw;
  return "guest";
}

export function hasPaidMembership(user) {
  return PAID_MEMBERSHIP_TIERS.has(getUserMembershipTier(user));
}

export function canAccessWheelLab(user, optedIn) {
  return hasPaidMembership(user) && Boolean(optedIn);
}

export const MEMBERSHIP_TIERS = [
  {
    id: "guest",
    name: "Guest",
    nameZh: "访客",
    priceLabel: "Free",
    priceLabelZh: "免费",
    tagline: "Public proof, no terminal",
    taglineZh: "只看公开证据，不进终端",
    features: [
      "Validation Badge samples and audit write-ups",
      "13F lag explainers and free calculators",
      "Request a private access code",
    ],
    featuresZh: ["Validation Badge 样例与审计文章", "13F 滞后讲解与免费计算器", "申请私人 access code"],
  },
  {
    id: "member",
    name: "Member",
    nameZh: "会员",
    priceLabel: "US$15/mo billed annually",
    priceLabelZh: "US$15/月（年付）",
    altPriceLabel: "US$19/mo monthly",
    altPriceLabelZh: "月付 US$19/月",
    tagline: "The full private terminal",
    taglineZh: "完整私人终端",
    features: [
      "Trade Coach: Canada ACB / US FIFO cost basis + psychological bias audits",
      "Stock dossier, backtest with Validation Badge, walk-forward optimizer",
      "Live SEC 13F explorer and sector rotation heatmap",
      "Paper trading desk, web and mobile, one membership",
      "Non-expiring alerts & Members-only opt-in Wheel Income & Risk-Reward Lab",
    ],
    featuresZh: [
      "Trade Coach：加拿大 ACB / 美国 FIFO 成本 + 心理偏差审计",
      "个股 dossier、带 Validation Badge 的回测、walk-forward 优化",
      "实时 SEC 13F 探索与板块轮动热力图",
      "Paper 交易台，网页与移动端一个会员",
      "永不过期预警 & 会员专属 Opt-in：Wheel 收租与风险回报实验室",
    ],
  },
  {
    id: "founding",
    name: "Founding Member",
    nameZh: "创始会员",
    priceLabel: "US$299 one-time",
    priceLabelZh: "US$299 一次性",
    altPriceLabel: "First 50 seats only",
    altPriceLabelZh: "仅限前 50 席",
    tagline: "Member forever",
    taglineZh: "终身会员",
    features: [
      "Everything in Member, for life",
      "Founding badge and club ledger listing",
      "Direct feedback channel and 2 invite codes to give away",
    ],
    featuresZh: ["会员全部权益，终身有效", "创始徽章与俱乐部名册", "直达反馈通道 + 2 个可赠送的邀请码"],
  },
];

export const MEMBERSHIP_RULES = [
  "Access code is the front door; membership keeps the desk.",
  "14-day trial for access-code cohorts before the paywall.",
  "14-day refund, no questions. Annual-first pricing, no fake anchors. All prices USD.",
  "We sell the audit, never signals or promised returns.",
  "Mobile app is sign-in only and reads server entitlement; checkout happens on the web.",
];

export const MEMBERSHIP_RULES_ZH = [
  "Access code 是大门，会员费是房子。",
  "Access code 用户先享 14 天 trial，再进付费墙。",
  "14 天无理由退款。年付优先，不玩假锚点。价格均为美元。",
  "我们卖审计，不卖信号、不承诺收益。",
  "移动端只登录、读服务端会员状态；结账在网页完成。",
];
