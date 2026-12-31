/**
 * Bilingual (EN / 简体中文) Legal Hub Content & Regulatory Disclosures.
 * Covers: Terms of Service, Privacy Policy (PIPEDA & BC PIPA),
 * 14-Day Refund & Auto-Renewal Policy, Hypothetical-Performance Disclosure
 * for Backtests, Not-Financial-Advice & Licensed-Advisor Separation Disclaimers,
 * and CASL Express Email Consent.
 *
 * Pure, deterministic, zero-DOM module (100% unit-testable).
 */

export const LEGAL_VERSION = "2026-12-31";
export const LEGAL_LAST_UPDATED = "2026-12-31";
export const LEGAL_CONTACT_EMAIL = "privacy@oxidequant.com";
export const LEGAL_JURISDICTION = "British Columbia, Canada";

export const LEGAL_TABS = ["terms", "privacy", "refund", "disclaimers"];

export const LEGAL_TAB_META = [
  {
    id: "terms",
    route: "terms",
    labelEn: "Terms of Service",
    labelZh: "服务条款",
    shortEn: "Terms",
    shortZh: "条款",
  },
  {
    id: "privacy",
    route: "privacy",
    labelEn: "Privacy Policy (PIPEDA / BC PIPA)",
    labelZh: "隐私政策（PIPEDA / BC PIPA）",
    shortEn: "Privacy",
    shortZh: "隐私",
  },
  {
    id: "refund",
    route: "refund",
    labelEn: "14-Day Refund & Auto-Renewal",
    labelZh: "14天退款与自动续费",
    shortEn: "Refund & Renewal",
    shortZh: "退款与续费",
  },
  {
    id: "disclaimers",
    route: "disclaimers",
    labelEn: "Disclaimers, Backtests & CASL",
    labelZh: "免责声明、回测披露与邮件同意",
    shortEn: "Disclaimers",
    shortZh: "免责声明",
  },
];

export const LEGAL_REVIEW_BANNER = {
  en: "Pre-Launch Compliance Notice: Because the operator is a licensed financial advisor in British Columbia, Canada, these policies are drafted as a structured baseline and should be reviewed by qualified Canadian legal and compliance counsel before accepting the first live paid subscription.",
  zh: "上线前合规提示：鉴于本平台运营者为加拿大不列颠哥伦比亚省持牌财务顾问，以下法律文本为结构化合规基线；在正式收取首笔会员费用前，建议交由加拿大执业律师及合规顾问完成最终审核。",
};

export const CHECKOUT_DISCLOSURE = {
  en: {
    heading: "Billing, Auto-Renewal & 14-Day Refund Disclosure",
    body: "Member Annual (US$180/yr) and Member Monthly (US$19/mo) subscriptions renew automatically at the end of each billing cycle unless cancelled beforehand via Manage Subscription & Invoices. Founding Member (US$299) is a one-time payment with no recurring renewal. All initial paid purchases include a 14-day, no-questions-asked full refund (a full refund revokes paid access). OxideQuant is a self-directed research and calculation tool — not personalized financial, investment, tax, or legal advice.",
  },
  zh: {
    heading: "计费、自动续费与 14 天退款披露",
    body: "年付会员（US$180/年）与月付会员（US$19/月）将在每个账单周期结束时自动续费，除非你在续费前通过「管理订阅与发票」取消。创始会员（US$299）为一次性买断付款，无任何周期性扣款。所有首次付费购买均享有 14 天无理由全额退款保障（全额退款后将自动回收付费会员权限）。OxideQuant 仅为自助投研与计算工具，不构成个性化投资、财务、税务或法律建议。",
  },
};

export const CASL_CONSENT_COPY = {
  en: {
    checkboxLabel:
      "Optional (CASL Express Consent): Send me OxideQuant product updates, research methodology notes, and member announcements by email.",
    checkboxHint:
      "Unchecked by default. Account verification, security notices, and billing receipts are transactional and sent separately. You may withdraw consent and unsubscribe at any time.",
    termsAckPrefix: "By creating an account, you acknowledge our ",
    termsAckSuffix: " and understand OxideQuant provides software tools only, not financial advice.",
  },
  zh: {
    checkboxLabel:
      "可选（CASL 明示邮件同意）：通过电子邮件向我发送 OxideQuant 产品更新、研究方法说明与会员公告。",
    checkboxHint:
      "默认不勾选。账号验证、安全通知与账单收据属于交易类必要邮件，不受此选项影响。你可随时通过邮件退订链接或联系运营方撤回同意。",
    termsAckPrefix: "创建账号即表示你已阅读并理解我们的",
    termsAckSuffix: "，并知悉 OxideQuant 仅提供软件工具，不构成财务或投资建议。",
  },
};

export const BACKTEST_HYPOTHETICAL_DISCLOSURE = {
  en: "Hypothetical Performance Disclosure: Backtest tear sheets, walk-forward grids, and paper-trading simulations are hypothetical and do not represent actual trading or account results. Simulated returns benefit from hindsight and may not reflect real-world liquidity, slippage, taxes, or execution constraints. Past performance (actual or hypothetical) is not indicative of future results. Not financial advice.",
  zh: "假设性绩效披露：回测报告、样本外滚动优化与模拟盘结果均属于假设性模拟绩效，不代表真实交易或实盘账户收益。模拟结果存在事后视角局限，可能无法完全反映真实市场的流动性、滑点、税费与成交约束。历史表现（无论实盘或模拟）均不代表未来收益，本工具不构成任何投资建议。",
};

export const LEGAL_DOCUMENTS = {
  terms: {
    en: {
      title: "Terms of Service",
      subtitle: "Governing your access to OxideQuant research tools, workspace sync, and private membership.",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "OxideQuant is an independent market-research, trade-journaling, and quantitative calculation platform. It does not provide personalized investment advice, brokerage execution, or an advisor-client relationship.",
      sections: [
        {
          heading: "1. Acceptance & Eligibility",
          paragraphs: [
            "By accessing OxideQuant, redeeming an access code, creating an account, or purchasing a membership, you agree to these Terms of Service and our Privacy Policy, Refund & Auto-Renewal Policy, and Disclaimers.",
            "You must be at least the age of majority in your province, territory, state, or country of residence (at least 19 in British Columbia, Canada) and legally capable of entering into a binding agreement.",
          ],
          bullets: [],
        },
        {
          heading: "2. Software-Only Scope (Not Financial Advice)",
          paragraphs: [
            "OxideQuant provides self-directed analytical software, public-filing visualizers, portfolio math calculators, trade-journal behavioral diagnostics, and historical backtesting tools.",
          ],
          bullets: [
            "OxideQuant never issues buy, sell, or hold recommendations, personalized portfolio allocations, or trade signals tailored to your personal financial circumstances.",
            "You are solely responsible for verifying all data, tax calculations, and investment decisions before acting in any brokerage account.",
          ],
        },
        {
          heading: "3. Licensed Advisor Separation Notice",
          paragraphs: [
            "The founder and operator of OxideQuant is a licensed financial advisor. However, OxideQuant is operated strictly as an independent, general-purpose software and educational analytics tool.",
            "Your use of OxideQuant, creation of an account, or payment of a membership fee does NOT establish an advisor-client, fiduciary, discretionary, or dealer-client relationship. We do not collect Know-Your-Client (KYC) profiles or perform suitability assessments through this software. Personalized financial advice is available only through a separate, formally documented engagement outside OxideQuant.",
          ],
          bullets: [],
        },
        {
          heading: "4. Accounts, Private Access Codes & Acceptable Use",
          paragraphs: [
            "Access to the private terminal is seat-limited and controlled via individual accounts and per-member access codes.",
          ],
          bullets: [
            "Keep your credentials and access codes confidential. Each membership is licensed for single-user, personal, non-commercial use.",
            "You may not scrape, systematically redistribute, resell, or reverse-engineer our services, bypass rate limits, or upload unlawful or malicious files.",
            "We reserve the right to suspend or revoke access codes or accounts that violate these Terms or abuse platform infrastructure.",
          ],
        },
        {
          heading: "5. Membership Plans, Pricing & Billing",
          paragraphs: [
            "Paid memberships are billed in U.S. dollars through our payment processor (Stripe). Applicable sales taxes (such as GST/PST/HST where required) are calculated at checkout.",
          ],
          bullets: [
            "Member Annual: US$180 per year (auto-renewing annually until cancelled).",
            "Member Monthly: US$19 per month (auto-renewing monthly until cancelled).",
            "Founding Member: US$299 one-time payment, limited to the first 50 seats, granting lifetime Member-tier access with no recurring renewal fees.",
            "14-Day Trial: Eligible per-member access codes include a 14-day trial period with no automatic billing unless you choose to subscribe.",
          ],
        },
        {
          heading: "6. User Data & Intellectual Property",
          paragraphs: [
            "You retain full ownership of all trade CSVs, portfolio lots, watchlists, and journal entries you import or create in OxideQuant. You grant us a limited license solely to store, process, and display that data back to you across your devices.",
            "All OxideQuant software, visual designs, quantitative engines, and original editorial text remain the intellectual property of OxideQuant and its licensors.",
          ],
          bullets: [],
        },
        {
          heading: "7. Market Data & Warranty Disclaimer",
          paragraphs: [
            "Market quotes, SEC EDGAR filings, and fundamental metrics originate from public and third-party data feeds that may be delayed, incomplete, or restated. OxideQuant is provided on an 'AS IS' and 'AS AVAILABLE' basis without warranties of merchantability, fitness for a particular purpose, uninterrupted uptime, or data accuracy.",
          ],
          bullets: [],
        },
        {
          heading: "8. Limitation of Liability",
          paragraphs: [
            "To the fullest extent permitted by applicable law, OxideQuant and its operator shall not be liable for any trading losses, lost profits, tax penalties, or indirect, incidental, special, or consequential damages arising from your use of the software. Our aggregate liability for any claim relating to the service is limited to the total membership fees you paid to OxideQuant in the twelve (12) months preceding the claim.",
          ],
          bullets: [],
        },
        {
          heading: "9. Governing Law & Changes",
          paragraphs: [
            "These Terms are governed by the laws of the Province of British Columbia and the federal laws of Canada applicable therein, without regard to conflict-of-law principles. Any dispute shall be brought before the courts of British Columbia, subject to mandatory consumer-protection laws in your jurisdiction.",
            "We may update these Terms from time to time and will post the updated effective date on this page. Material changes affecting active paid members will be communicated by email or in-app notice.",
          ],
          bullets: [],
        },
      ],
    },
    zh: {
      title: "服务条款",
      subtitle: "适用于你对 OxideQuant 投研工具、跨设备同步及私密会员服务的使用。",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "OxideQuant 是独立的市场研究、交易复盘与量化计算软件工具，不提供个性化投资建议、券商交易执行或顾问-客户受托关系。",
      sections: [
        {
          heading: "1. 条款接受与使用资格",
          paragraphs: [
            "当你访问 OxideQuant、兑换专属准入码、注册账号或购买会员时，即表示你同意遵守本《服务条款》以及我们的《隐私政策》《14天退款与自动续费政策》和《免责声明》。",
            "你必须达到所在司法管辖区的法定成年年龄（加拿大不列颠哥伦比亚省为 19 周岁），并具备订立具有法律约束力协议的民事行为能力。",
          ],
          bullets: [],
        },
        {
          heading: "2. 仅限软件工具定位（不构成财务或投资建议）",
          paragraphs: [
            "OxideQuant 提供自助式市场分析软件、公开财报与 13F 可视化工具、组合数学计算器、交易日志行为诊断以及历史策略回测引擎。",
          ],
          bullets: [
            "OxideQuant 从不提供针对个人财务状况的买入、卖出或持有建议、个性化资产配置方案或实盘交易信号。",
            "你在任何券商账户中执行交易或税务申报前，须自行核验所有数据、税务计算及投资决策。",
          ],
        },
        {
          heading: "3. 持牌财务顾问身份隔离声明",
          paragraphs: [
            "OxideQuant 的创始人兼运营者系加拿大持牌财务顾问，但 OxideQuant 严格作为独立、通用的自助投研与教育分析软件运行。",
            "使用本软件、注册账号或支付会员费用，均不构成你与运营者之间的顾问-客户关系、受托（Fiduciary）关系、全权委托关系或券商客户关系。本平台不采集了解你的客户（KYC）资料，也不进行适当性评估。如需个性化财务规划或投资建议，必须在本平台之外另行签署正式书面服务协议。",
          ],
          bullets: [],
        },
        {
          heading: "4. 账号、专属准入码与合规使用",
          paragraphs: [
            "私密终端实行席位限制，并通过个人账号与专属准入码管理访问权限。",
          ],
          bullets: [
            "请妥善保管账号凭据与准入码。每个会员资格仅限本人非商业用途使用，不得共享或转售。",
            "禁止对本平台进行批量抓取、二次分发、逆向工程、绕过速率限制或上传恶意文件。",
            "对于违反本条款或滥用系统资源的行为，我们保留暂停或撤销准入码与会员权限的权利。",
          ],
        },
        {
          heading: "5. 会员方案、定价与计费",
          paragraphs: [
            "付费会员以美元（USD）通过我们的支付服务商（Stripe）结算，适用税费（如 GST/PST/HST）将在结账时依法计算。",
          ],
          bullets: [
            "年付会员：US$180/年（按年自动续费，可随时取消）。",
            "月付会员：US$19/月（按月自动续费，可随时取消）。",
            "创始会员：US$299 一次性买断，限量前 50 席，享有正式会员终身权限且无周期性续费。",
            "14 天试用：凭有效专属准入码可获 14 天试用期；除非你主动结账订阅，否则试用期满不会自动扣款。",
          ],
        },
        {
          heading: "6. 用户数据所有权与知识产权",
          paragraphs: [
            "你导入或创建的交易 CSV、持仓记录、自选股与投资日志完全归你所有。你仅授予我们在提供跨设备同步与计算展示所必需范围内的有限处理许可。",
            "OxideQuant 的软件代码、界面设计、量化引擎与原创说明文本的知识产权归 OxideQuant 及其许可方所有。",
          ],
          bullets: [],
        },
        {
          heading: "7. 市场数据与无担保声明",
          paragraphs: [
            "行情报价、SEC EDGAR 披露文件及财务指标来自公开及第三方数据源，可能存在延迟、缺失或事后修正。本服务按「现状（AS IS）」与「可用（AS AVAILABLE）」提供，不就适销性、特定用途适用性、不间断运行或数据绝对准确性作出任何明示或默示担保。",
          ],
          bullets: [],
        },
        {
          heading: "8. 责任限制",
          paragraphs: [
            "在适用法律允许的最大范围内，OxideQuant 及其运营者不对因使用本软件而产生的任何交易亏损、利润损失、税务罚款或任何间接、附带、特殊或后果性损害承担责任。我们对与本服务相关的全部索赔所承担的累计责任上限，不超过你在索赔发生前十二（12）个月内向 OxideQuant 实际支付的会员费用总额。",
          ],
          bullets: [],
        },
        {
          heading: "9. 适用法律与条款更新",
          paragraphs: [
            "本条款受加拿大不列颠哥伦比亚省法律及适用于该省的加拿大联邦法律管辖（不适用冲突法原则）。在不影响你所在地区强制性消费者保护法的前提下，相关争议由不列颠哥伦比亚省有管辖权的法院处理。",
            "我们可能不时更新本条款并在本页注明生效日期；如涉及对有效付费会员权益的重大变更，我们将通过电子邮件或站内通知提前告知。",
          ],
          bullets: [],
        },
      ],
    },
  },

  privacy: {
    en: {
      title: "Privacy Policy (PIPEDA & BC PIPA)",
      subtitle: "How OxideQuant collects, uses, safeguards, and deletes personal information under Canadian and British Columbia privacy law.",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "We collect only what is needed to run your workspace and membership. We never sell your personal information and never use member trade logs for marketing without your explicit written consent.",
      sections: [
        {
          heading: "1. Privacy Framework & Accountability",
          paragraphs: [
            "OxideQuant operates from British Columbia, Canada, and handles personal information in accordance with Canada's Personal Information Protection and Electronic Documents Act (PIPEDA) and British Columbia's Personal Information Protection Act (BC PIPA), as applicable.",
            `We have designated a Privacy Officer responsible for compliance with this Policy. Privacy inquiries, access requests, or deletion requests may be directed to ${LEGAL_CONTACT_EMAIL}.`,
          ],
          bullets: [],
        },
        {
          heading: "2. Personal Information We Collect",
          paragraphs: [
            "We limit collection to information reasonably necessary to deliver the platform and manage memberships:",
          ],
          bullets: [
            "Account & Identity Data: Email address, display name, sign-in provider identifier, and optional CASL email consent preference and timestamp.",
            "User-Submitted Workspace Data: Watchlists, pinned 13F institutions, saved portfolios, portfolio lots, imported broker trade CSVs, investment journal notes, and tax-room inputs that you choose to store or sync.",
            "Billing Metadata: Subscription tier, billing status, renewal date, and customer/invoice identifiers provided by our payment processor (Stripe). OxideQuant never sees or stores raw payment card numbers.",
            "Operational & Security Telemetry: IP-based rate-limiting counters, bot-verification tokens, and basic error diagnostics used strictly to protect service availability and prevent abuse.",
          ],
        },
        {
          heading: "3. Purposes of Collection & Strict Red Lines",
          paragraphs: [
            "We use personal information solely to authenticate your account, synchronize your workspace across devices, manage membership entitlements and refunds, secure our endpoints, and send transactional notices (plus optional product updates only when you expressly opt in under CASL).",
          ],
          bullets: [
            "We NEVER sell, rent, or broker your personal information or portfolio holdings.",
            "Member trade logs, tax estimates, and performance figures are NEVER used for marketing, testimonials, or public case studies without your separate, explicit written consent.",
          ],
        },
        {
          heading: "4. Service Providers & Cross-Border Processing",
          paragraphs: [
            "To operate reliably, OxideQuant relies on vetted third-party infrastructure providers for payment processing, cloud authentication and encrypted workspace storage, global web hosting, and optional on-demand AI brief generation.",
            "Cross-Border Notice (BC PIPA / PIPEDA): Some service providers process or store data on servers located outside Canada, including in the United States. While outside Canada, your information is protected by contractual and technical safeguards but may be accessible to foreign courts, law enforcement, or national security authorities under applicable local laws.",
          ],
          bullets: [],
        },
        {
          heading: "5. Retention, Backups & Safeguards",
          paragraphs: [
            "We protect personal information using TLS encryption in transit, per-user access isolation, hashed access-code verification, and least-privilege controls.",
            "Workspace data is retained while your account remains active. You may export a portable JSON backup of your workspace at any time from the Account page. Upon verified account deletion, we delete your synced workspace and profile records within 30 days, except billing and tax records that Canadian law requires us to retain for statutory audit periods.",
          ],
          bullets: [],
        },
        {
          heading: "6. Your Privacy Rights",
          paragraphs: [
            "Under PIPEDA and BC PIPA, you have the right to:",
          ],
          bullets: [
            "Request access to the personal information we hold about you and how it has been used or disclosed.",
            "Request correction of inaccurate or incomplete personal information.",
            "Withdraw consent for optional communications (CASL) or request deletion of your account and synced workspace data.",
            "Lodge a complaint with the Office of the Information and Privacy Commissioner for British Columbia (OIPC BC) or the Office of the Privacy Commissioner of Canada (OPC) if you believe your privacy rights have not been respected.",
          ],
        },
        {
          heading: "7. Contacting Our Privacy Officer",
          paragraphs: [
            `To exercise any privacy right, email ${LEGAL_CONTACT_EMAIL} from your account email address. We respond to verified requests within 30 calendar days as required under BC PIPA and PIPEDA.`,
          ],
          bullets: [],
        },
      ],
    },
    zh: {
      title: "隐私政策（PIPEDA / BC PIPA）",
      subtitle: "说明 OxideQuant 如何依据加拿大联邦《个人信息保护与电子文件法》（PIPEDA）及不列颠哥伦比亚省《个人信息保护法》（BC PIPA）收集、使用、保护与删除你的个人信息。",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "我们仅收集运行工作区与会员服务所必需的信息。我们绝不出售你的个人信息，未经你另行书面同意，绝不将你的交易日志用于任何营销宣传。",
      sections: [
        {
          heading: "1. 适用隐私法律与问责机制",
          paragraphs: [
            "OxideQuant 运营于加拿大不列颠哥伦比亚省，依据加拿大联邦《个人信息保护与电子文件法》（PIPEDA）及不列颠哥伦比亚省《个人信息保护法》（BC PIPA）处理个人信息。",
            `我们已指定专责隐私官（Privacy Officer）负责本政策的合规执行。如有任何隐私咨询、数据查阅或删除请求，请联系：${LEGAL_CONTACT_EMAIL}。`,
          ],
          bullets: [],
        },
        {
          heading: "2. 我们收集的个人信息类别",
          paragraphs: [
            "我们仅在提供平台功能与管理会员所必需的最小范围内收集以下信息：",
          ],
          bullets: [
            "账号与身份信息：电子邮箱地址、显示名称、登录方式标识，以及可选的 CASL 邮件同意状态与时间戳。",
            "用户主动提交的工作区数据：你选择保存或跨设备同步的自选股、关注的 13F 机构、组合配置、持仓批次、导入的券商交易 CSV、投资日志及税务额度输入。",
            "计费元数据：由支付服务商（Stripe）返回的订阅等级、付款状态、续费日期及账单编号。OxideQuant 绝不接触或存储你的完整银行卡号。",
            "安全与运行日志：用于防滥用限流、人机验证与故障排查的基础技术日志。",
          ],
        },
        {
          heading: "3. 使用目的与数据红线",
          paragraphs: [
            "我们仅将个人信息用于账号认证、跨设备同步你的工作区、管理会员权限与退款、保障接口安全，以及发送必要交易通知（仅在你依 CASL 明示勾选同意后，才会发送产品更新类商业邮件）。",
          ],
          bullets: [
            "我们绝不出售、出租或向第三方数据经纪商提供你的个人信息或持仓记录。",
            "未经你另行明示书面授权，你的交易记录、税务估算与盈亏数据绝不用于公开案例、宣传或营销。",
          ],
        },
        {
          heading: "4. 第三方基础设施与跨境处理告知",
          paragraphs: [
            "为确保服务稳定运行，OxideQuant 使用经审核的第三方基础设施服务商处理支付结算、云端认证与加密存储、全球内容分发以及按需生成的 AI 摘要。",
            "跨境处理告知（BC PIPA / PIPEDA）：部分基础设施服务商可能将服务器部署在加拿大境外（包括美国）。数据在境外处理期间受合同与技术安全措施保护，但可能依法受当地法院、执法或国家安全机构的合法调取约束。",
          ],
          bullets: [],
        },
        {
          heading: "5. 数据保留、导出与安全措施",
          paragraphs: [
            "我们采用全链路 TLS 加密、用户级访问隔离、单向哈希准入码校验及最小权限原则保护你的数据。",
            "工作区数据将在你的账号存续期间保留。你可随时在「账号」页面一键导出便携式 JSON 备份。收到经核验的注销请求后，我们将在 30 天内删除你的同步工作区与个人资料记录（加拿大税法要求保留的账单与税务凭证除外）。",
          ],
          bullets: [],
        },
        {
          heading: "6. 你在 PIPEDA 与 BC PIPA 下的法定权利",
          paragraphs: [
            "依据加拿大及不列颠哥伦比亚省隐私法，你有权：",
          ],
          bullets: [
            "申请查阅我们持有的关于你的个人信息及其使用与披露情况。",
            "要求更正不准确或不完整的个人信息。",
            "随时撤回商业邮件同意（CASL）或申请删除你的账号与云端同步工作区数据。",
            "如认为你的隐私权益未获妥善保障，向不列颠哥伦比亚省信息与隐私专员公署（OIPC BC）或加拿大联邦隐私专员公署（OPC）提出申诉。",
          ],
        },
        {
          heading: "7. 联系隐私官",
          paragraphs: [
            `如需行使上述任何权利，请使用你注册的电子邮箱致信 ${LEGAL_CONTACT_EMAIL}。我们将依法在 30 个自然日内响应你的核验请求。`,
          ],
          bullets: [],
        },
      ],
    },
  },

  refund: {
    en: {
      title: "14-Day Refund & Auto-Renewal Policy",
      subtitle: "Clear, upfront terms for recurring subscriptions, one-time Founding seats, cancellation, and refunds.",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "Every initial paid membership is backed by a 14-day, no-questions-asked full refund. Recurring plans can be cancelled anytime in one click via the billing portal before the next renewal date.",
      sections: [
        {
          heading: "1. 14-Day No-Questions-Asked Refund Guarantee",
          paragraphs: [
            "If OxideQuant is not the right fit for your workflow, you may request a full 100% refund within fourteen (14) calendar days of your initial paid purchase — covering Member Annual (US$180/yr), Member Monthly (US$19/mo), and Founding Member (US$299 one-time) plans.",
          ],
          bullets: [
            `How to request: Email ${LEGAL_CONTACT_EMAIL} with your account email and Stripe receipt or invoice number within 14 calendar days of the charge.`,
            "Processing time: Approved refunds are issued back to your original payment method promptly; card issuers typically take 5–10 business days to post the credit.",
            "Entitlement effect: A full refund automatically revokes your paid membership entitlement (and returns any Founding seat to the available cohort). Partial billing adjustments or courtesy credits preserve active access.",
          ],
        },
        {
          heading: "2. Clear Auto-Renewal Disclosure",
          paragraphs: [
            "Recurring memberships renew automatically unless you cancel before the end of your current billing cycle:",
          ],
          bullets: [
            "Member Annual (US$180/year): Billed US$180 upfront and automatically renews every 12 months at the then-current annual rate unless cancelled prior to the renewal date.",
            "Member Monthly (US$19/month): Billed US$19 upfront and automatically renews every month at the then-current monthly rate unless cancelled prior to the renewal date.",
            "Founding Member (US$299 one-time): Single one-time payment for lifetime Member-tier access. No recurring charges and no auto-renewal.",
            "Price changes: If recurring subscription pricing ever changes, existing subscribers will receive advance email notice prior to their next renewal date.",
          ],
        },
        {
          heading: "3. How to Cancel Anytime",
          paragraphs: [
            "You can cancel a recurring subscription at any time with zero cancellation fees:",
          ],
          bullets: [
            "Open the Membership page while signed in and click 'Manage Subscription & Invoices' to open the self-serve Stripe Customer Portal.",
            "Cancelling stops all future renewal charges while preserving full Member access through the end of your already-paid billing period.",
            "We do not prorate unused days after the 14-day initial refund window unless required by applicable consumer-protection law.",
          ],
        },
        {
          heading: "4. 14-Day Member Access-Code Trial",
          paragraphs: [
            "Users redeeming a 14-day trial access code are NOT automatically billed when the trial ends. To continue after the 14-day trial, you must actively select a plan and complete Stripe Checkout.",
          ],
          bullets: [],
        },
        {
          heading: "5. Failed Renewals & Past-Due Accounts",
          paragraphs: [
            "If an automatic renewal payment fails, your account enters a 'Payment Past Due' state and displays a prompt on the Membership page so you can update your payment method in the billing portal without losing your saved workspace.",
          ],
          bullets: [],
        },
      ],
    },
    zh: {
      title: "14 天退款与自动续费政策",
      subtitle: "明确说明周期性订阅自动续费规则、一次性创始会员买断、随时取消方式及 14 天退款保障。",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "所有首次付费会员均享有 14 天无理由全额退款保障。周期性订阅可在下次续费前随时通过账单门户一键取消，绝无隐藏违约金。",
      sections: [
        {
          heading: "1. 14 天无理由全额退款保障",
          paragraphs: [
            "如果 OxideQuant 不符合你的投研工作流，你可在首次付费扣款后的十四（14）个自然日内申请 100% 全额退款，涵盖年付会员（US$180/年）、月付会员（US$19/月）及创始会员（US$299 一次性买断）。",
          ],
          bullets: [
            `申请方式：在扣款日起 14 个自然日内，使用注册邮箱发送邮件至 ${LEGAL_CONTACT_EMAIL}，附上账号邮箱及 Stripe 账单/发票编号。`,
            "到账周期：退款将原路退回至原支付方式；发卡行通常需 5–10 个工作日完成入账。",
            "权限影响：全额退款生效后，系统将自动回收对应的付费会员权限（创始会员席位同步释放回名额池）；部分退款或账单折让不影响现有有效权限。",
          ],
        },
        {
          heading: "2. 自动续费清晰披露",
          paragraphs: [
            "周期性会员方案将在当前账单周期结束时自动续费，除非你在续费日前主动取消：",
          ],
          bullets: [
            "年付会员（US$180/年）：首期支付 US$180，此后每 12 个月按届时年付价格自动续费，直至取消。",
            "月付会员（US$19/月）：首期支付 US$19，此后每月按届时月付价格自动续费，直至取消。",
            "创始会员（US$299 买断）：一次性支付，终身享有正式会员权限，不涉及任何自动续费或后续周期扣款。",
            "价格调整告知：如未来调整周期性订阅价格，我们将在下次续费日前通过电子邮件提前通知现有订阅会员。",
          ],
        },
        {
          heading: "3. 随时取消订阅",
          paragraphs: [
            "你可随时取消自动续费，无任何取消费用：",
          ],
          bullets: [
            "登录后前往「会员体系（Membership）」页面，点击「管理订阅与发票」即可进入 Stripe 自助账单门户一键取消。",
            "取消后不会再产生后续续费扣款，你在当前已付费周期结束前仍可继续完整使用会员权限。",
            "超过首次购买 14 天退款窗口后，除非当地强制性消费者保护法另有规定，已付费周期内未使用的天数不按日折算退款。",
          ],
        },
        {
          heading: "4. 14 天专属准入码试用",
          paragraphs: [
            "通过专属准入码开启 14 天试用的用户，在试用期满时不会自动扣款。如需继续使用，须由你本人主动选择会员方案并完成在线结账。",
          ],
          bullets: [],
        },
        {
          heading: "5. 续费扣款失败处理",
          paragraphs: [
            "若周期性续费扣款失败，账号将进入「续费扣款失败（Past Due）」提示状态，你可在会员页点击「更新支付方式」完成补缴，已保存的本地与云端工作区数据不会丢失。",
          ],
          bullets: [],
        },
      ],
    },
  },

  disclaimers: {
    en: {
      title: "Disclaimers, Hypothetical Backtests & CASL Consent",
      subtitle: "Mandatory risk disclosures, backtest limitations, licensed-advisor separation, and Canadian email consent rules.",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "All outputs — including backtests, walk-forward grids, AI briefs, and tax-room math — are for informational and educational software use only. Past or hypothetical performance never guarantees future results.",
      sections: [
        {
          heading: "1. Not Financial, Investment, Tax, or Legal Advice",
          paragraphs: [
            "Nothing on OxideQuant — including Morning Pulse briefs, Ticker Research dossiers, SEC 13F trackers, Trade Coach psychology audits, AI-generated summaries, or Canadian ACB / TFSA / RRSP / FHSA contribution-room estimators — constitutes personalized financial, investment, tax, accounting, or legal advice.",
            "Canadian tax-room and Adjusted Cost Base (ACB) calculations are simplified self-help estimates. Always confirm official contribution room via CRA My Account and consult a qualified CPA, tax specialist, or licensed advisor before making investment or tax decisions.",
          ],
          bullets: [],
        },
        {
          heading: "2. Licensed Advisor Separation & No Fiduciary Relationship",
          paragraphs: [
            "Although the owner of OxideQuant is a licensed financial advisor, OxideQuant is an independent software product and NOT a registered advisory or brokerage service.",
            "No fiduciary duty, suitability review, Know-Your-Client (KYC) evaluation, or personalized recommendation is created by using OxideQuant or paying for a membership. All investment decisions remain 100% self-directed.",
          ],
          bullets: [],
        },
        {
          heading: "3. Hypothetical-Performance Disclosure (Backtests & Simulations)",
          paragraphs: [
            "Backtest tear sheets, walk-forward optimization matrices, portfolio efficient-frontier simulations, Wheel Lab scenario tables, and Forward Paper Broker results displayed in OxideQuant represent HYPOTHETICAL OR SIMULATED PERFORMANCE RESULTS and have inherent limitations:",
          ],
          bullets: [
            "Simulated results do not represent actual trading and do not reflect the impact of real-world financial risk, emotional discipline, or actual capital deployment.",
            "Because simulated trades are not executed in live markets, results may under- or over-compensate for market factors such as lack of liquidity, bid-ask spreads, slippage, borrowing/margin costs, dividend withholding, and taxes.",
            "Simulated strategies are designed with the benefit of hindsight and historical data; live market regimes frequently diverge from historical backtests.",
            "PAST PERFORMANCE — WHETHER ACTUAL OR HYPOTHETICAL — IS NOT INDICATIVE OF FUTURE RESULTS. No representation is made that any account will or is likely to achieve profits or losses similar to those shown.",
          ],
        },
        {
          heading: "4. Options & Derivatives Risk Notice",
          paragraphs: [
            "Options workflows (such as the opt-in Wheel Income & Risk-Reward Lab for Cash-Secured Puts and Covered Calls) involve substantial risk and are not suitable for all investors. Selling puts carries significant downside assignment risk; selling covered calls caps upside participation. You are solely responsible for understanding options risks and brokerage margin requirements.",
          ],
          bullets: [],
        },
        {
          heading: "5. CASL Email Consent (Canada's Anti-Spam Legislation)",
          paragraphs: [
            "OxideQuant complies with Canada's Anti-Spam Legislation (CASL) for all electronic messages:",
          ],
          bullets: [
            "Express Opt-In Only: Commercial electronic messages (such as product updates, new research modules, or member announcements) are sent ONLY if you actively check the optional, unchecked-by-default consent box at account creation or subscribe explicitly.",
            "Transactional Messages: Account verification links, magic sign-in codes, password resets, security alerts, and Stripe billing/refund receipts are non-commercial transactional messages required to operate your account.",
            `Withdraw Consent Anytime: Every commercial email includes a working unsubscribe link, or you may withdraw consent anytime by emailing ${LEGAL_CONTACT_EMAIL}. Unsubscribe requests are processed promptly and always within 10 business days as required by CASL.`,
          ],
        },
      ],
    },
    zh: {
      title: "免责声明、回测假设绩效披露与 CASL 邮件同意",
      subtitle: "包含非投资建议声明、持牌顾问身份隔离、历史回测局限披露及加拿大反垃圾邮件法（CASL）说明。",
      effectiveDate: LEGAL_LAST_UPDATED,
      summaryCallout:
        "本平台所有输出（包括回测曲线、样本外网格、AI 摘要与税务额度计算）仅供信息参考与自主研究使用。历史或模拟表现绝不保证未来收益。",
      sections: [
        {
          heading: "1. 非财务、投资、税务或法律建议",
          paragraphs: [
            "OxideQuant 上展示的任何内容——包括盘前脉搏简报、个股研究档案、SEC 13F 机构追踪、交易教练心理审计、AI 摘要以及加拿大调整后成本基础（ACB）与 TFSA/RRSP/FHSA 供款额度估算——均不构成个性化财务、投资、税务、会计或法律建议。",
            "加拿大税务与供款额度计算仅为辅助估算工具；请务必以加拿大税务局（CRA My Account）官方记录为准，并在做出投资或税务决策前咨询注册会计师（CPA）或持牌专业人士。",
          ],
          bullets: [],
        },
        {
          heading: "2. 持牌顾问身份隔离与无受托关系",
          paragraphs: [
            "尽管 OxideQuant 运营者为持牌财务顾问，但本平台仅为独立自助软件工具，不提供受监管的投资咨询或券商经纪服务。",
            "使用本软件或成为付费会员不会在双方之间建立任何受托（Fiduciary）义务、适当性审查、KYC 评估或个性化投资建议关系。所有交易决策均完全由你自行独立作出并承担后果。",
          ],
          bullets: [],
        },
        {
          heading: "3. 假设性绩效披露（历史回测与模拟盘）",
          paragraphs: [
            "OxideQuant 展示的回测报告、样本外滚动优化矩阵、组合有效前沿模拟、Wheel 情景表及模拟盘（Paper Broker）结果均属于「假设性或模拟绩效结果」，具有以下固有局限性：",
          ],
          bullets: [
            "模拟结果不代表真实资金交易，也未反映真实市场风险、心理纪律与实际资金调度的影响。",
            "由于模拟交易并未在真实市场撮合成交，其结果可能低估或高估流动性不足、买卖价差、滑点、融资融券成本、股息预扣税与交易税费等因素的影响。",
            "历史策略回测具有事后视角（Hindsight）特征，未来市场结构与波动机制可能与历史样本显著不同。",
            "过往表现（无论真实交易还是假设模拟）均不代表未来结果。本平台不作任何关于账户能够或可能实现类似收益或亏损的陈述或保证。",
          ],
        },
        {
          heading: "4. 期权与衍生品风险提示",
          paragraphs: [
            "期权相关模块（例如默认隐藏、需主动开启的 Wheel 现金担保卖 Put / 备兑卖 Call 实验室）涉及较高风险，并不适合所有投资者。卖出看跌期权面临标的大幅下跌与行权接盘风险；卖出备兑看涨期权会限制上涨收益上限。你须自行了解期权风险及券商保证金规则。",
          ],
          bullets: [],
        },
        {
          heading: "5. 加拿大反垃圾邮件法（CASL）邮件同意规则",
          paragraphs: [
            "OxideQuant 严格遵循加拿大《反垃圾邮件法》（CASL）发送电子邮件：",
          ],
          bullets: [
            "仅限明示同意（Express Opt-In）：产品更新、新研究模块通知与会员公告等商业电子信息，仅在你注册时主动勾选默认未勾选的同意框后才会发送。",
            "必要交易类邮件：账号验证链接、一次性登录验证码、密码重置、安全预警以及支付/退款账单收据属于运行账号所必需的交易类邮件。",
            `随时撤回同意：每封商业邮件均附带有效退订链接，你也可随时发邮件至 ${LEGAL_CONTACT_EMAIL} 撤回同意。我们将迅速处理，并严格在 CASL 规定的 10 个工作日内完成退订生效。`,
          ],
        },
      ],
    },
  },
};

export function normalizeLegalTab(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  if (LEGAL_TABS.includes(clean)) return clean;
  if (clean === "tos" || clean === "service") return "terms";
  if (clean === "pipeda" || clean === "pipa") return "privacy";
  if (clean === "renewal" || clean === "billing" || clean === "cancellation") return "refund";
  if (clean === "disclaimer" || clean === "casl" || clean === "backtest" || clean === "risk") {
    return "disclaimers";
  }
  return "terms";
}

export function getLegalTabMeta(tab) {
  const key = normalizeLegalTab(tab);
  return LEGAL_TAB_META.find((m) => m.id === key) || LEGAL_TAB_META[0];
}

export function getLegalDocument(tab, lang = "en") {
  const key = normalizeLegalTab(tab);
  const locale = String(lang || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
  const bucket = LEGAL_DOCUMENTS[key] || LEGAL_DOCUMENTS.terms;
  return {
    id: key,
    lang: locale,
    version: LEGAL_VERSION,
    lastUpdated: LEGAL_LAST_UPDATED,
    contactEmail: LEGAL_CONTACT_EMAIL,
    jurisdiction: LEGAL_JURISDICTION,
    ...bucket[locale],
  };
}
