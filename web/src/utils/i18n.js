/**
 * Lightweight, lossless EN <-> Simplified Chinese (简体中文) localization engine.
 * Keeps financial tickers, numeric telemetry, GAAP ratios (P/E, EPS, DCF, WACC, RSI, MACD,
 * SEC 13F), Wall Street firm names, and live English news articles untouched while translating
 * navigation, actions, KPI labels, tabs, modals, Trade Coach, and Invite Gate copy cleanly.
 */

import { notifyStore, state } from "../store.js";

const STORAGE_KEY = "oxide_lang_v63";

const ZH_EXACT = new Map([
  // Topbar & Shell
  ["Market Pulse", "市场脉搏"],
  ["Research", "个股研报"],
  ["Portfolio", "投资组合"],
  ["Trade Coach", "交易教练"],
  ["Screener", "选股器"],
  ["13F & Factors", "机构13F与因子"],
  ["Ideas", "投资灵感"],
  ["Workspace", "工作台"],
  ["Terminal", "量化终端"],
  ["Walk-Forward", "步进优化"],
  ["Paper Broker", "模拟盘"],
  ["Audit", "引擎校验"],
  ["Quant Lab", "量化实验室"],
  ["Docs", "文档"],
  ["Sign In", "登录"],
  ["Account", "账户"],
  ["Profile", "个人中心"],
  ["Sign Out", "退出登录"],
  ["LOCAL", "本地"],
  ["SYNCED", "已同步"],
  ["LIVE", "运行中"],
  ["IDLE", "空闲"],
  ["SESSION", "交易时段"],
  ["US SESSION", "美股时段"],
  ["REGIME", "市场状态"],
  ["US Market Open", "美股开盘中"],
  ["Pre-Market", "盘前交易"],
  ["After-Hours", "盘后交易"],
  ["Market Closed", "已休市"],
  ["Live Feed", "实时行情"],
  ["LIVE WATCHLIST", "实时自选股"],
  ["Search Live Universe", "搜索全市场标的"],
  ["Discovering live market universe...", "正在加载实时全市场标的..."],
  ["Syncing live market pulse...", "正在同步实时市场脉搏..."],
  ["Initializing OxideQuant modular runtime...", "正在初始化 OxideQuant 实时终端..."],

  // Invite Gate
  ["PRIVATE ACCESS", "受邀专属访问"],
  ["Invitation-Only Terminal", "受邀专属投研与量化终端"],
  [
    "Enter your private invitation code to unlock live market pulse, multi-decade SEC research, Wall Street price targets, AI Trade Coach, and the quantitative backtesting engine.",
    "请输入专属邀请码，解锁实时市场脉搏、20年 SEC 财报与估值区间、华尔街目标价、AI 交易心理教练及量化回测终端。",
  ],
  ["INVITATION CODE", "专属邀请码"],
  ["Enter invitation code...", "请输入邀请码..."],
  ["Unlock Terminal", "验证并进入终端"],
  ["Verifying...", "验证中..."],
  ["Invalid invitation code. Please check your passkey and try again.", "邀请码不正确，请检查后重试。"],
  ["Too many attempts. Please wait a few minutes and try again.", "尝试次数过多，请稍后再试。"],
  ["Market Pulse & 13F", "市场脉搏与机构13F"],
  ["20Y Financials & Targets", "20年财报与目标价"],
  ["AI Trade Coach & Quant", "AI 交易教练与量化"],
  ["Lock Terminal", "锁定终端"],

  // Command Search Modal
  ["Select Security", "选择标的"],
  ["All 12 Categories", "全部 12 个分类"],
  ["Pinned Watchlist", "已固定自选"],
  ["All Listed Equities", "全部上市股票"],
  ["Tech & Semis", "科技与半导体"],
  ["Healthcare & Financials", "医疗与金融"],
  ["Consumer, Energy & REITs", "消费、能源与REITs"],
  ["Equity ETFs", "股票 ETF"],
  ["Bonds & Commodities", "债券与大宗商品"],
  ["Mutual Funds", "共同基金"],
  ["Digital Assets (24/7)", "数字资产 (24/7)"],
  ["Direct live exchange lookup:", "直接按代码查询实时行情："],
  ["Load Typed Symbol", "加载输入代码"],
  ["Enter: inspect · Shift+Enter: +Portfolio · ESC: close", "Enter 查看 · Shift+Enter 加入组合 · ESC 关闭"],
  ["Querying live market registry...", "正在检索全市场证券库..."],

  // Market Pulse Home (/)
  ["MORNING COMMAND CENTER", "晨间宏观与市场指挥台"],
  ["Live Market Pulse & Macro Dashboard", "实时市场脉搏与宏观看板"],
  ["Refresh Pulse", "刷新行情"],
  ["Benchmark Indices & Cross-Asset Tape", "全球基准指数与跨资产行情"],
  ["US Treasury Yield Curve & Recession Spread", "美国国债收益率曲线与利差"],
  ["11-Sector Rotation Heatmap", "美股 11 大板块轮动热力图"],
  ["Your Live Watchlist Matrix", "实时自选股监控矩阵"],
  ["Upcoming Earnings & Ex-Dividend Catalysts", "近期财报与除息日历"],
  ["Open Research", "打开研报"],
  ["Open Screener", "打开选股器"],
  ["Open Portfolio", "打开组合"],
  ["Open Trade Coach", "打开交易教练"],

  // Investor Research Hub (/investor/:symbol)
  ["Overview & Technical Chart", "概览与技术图表"],
  ["Financials, Valuation Bands & DCF", "财报、估值区间与 DCF"],
  ["Analyst Targets & Forecasts", "华尔街目标价与预测"],
  ["Peers & Relative Overlay", "同行对比与相对走势"],
  ["13F, Insiders & SEC Filings", "机构 13F、内部人与公告"],
  ["Pin Watchlist", "加入自选"],
  ["Add to Portfolio", "加入组合"],
  ["+ Alert", "+ 预警"],
  ["+ Thesis", "+ 投资笔记"],
  ["Print", "打印/导出"],
  ["Indicators", "技术指标"],
  ["Fit All", "重置缩放"],
  ["Support, Resistance & Action Zones", "支撑位、阻力位与操作区间"],
  ["Swing-pivot ceilings, demand floors & ATR R-multiple math", "基于波段枢轴与 ATR 波动率计算的关键价位"],
  ["Major 52W / Extension Ceiling", "52周主要上方压力位"],
  ["Upper structural supply target", "中长期结构性阻力目标"],
  ["Immediate Resistance", "近期突破阻力位"],
  ["Breakout trigger ceiling", "向上突破观察位"],
  ["Accumulation Zone", "分批吸筹参考区间"],
  ["Staged pullback entry band", "回调分批关注带"],
  ["Primary Support Floor", "核心支撑位"],
  ["Prior demand / flipped breakout floor", "前期需求区 / 突破回踩支撑"],
  ["Protective Stop", "ATR 保护性止损参考"],
  ["ATR thesis invalidation guardrail", "逻辑失效风控止损线"],
  ["Fundamentals & Key Ratios", "基本面与核心估值比率"],
  ["Live valuation, revenue, EPS, profitability & balance sheet", "实时估值倍数、营收、EPS、盈利能力与资产负债"],
  ["TECHNICAL TREND, VOLUME & SUPPORT / RESISTANCE GUIDE", "技术趋势、成交量与支撑/阻力解读"],
  ["What Volume, MACD, RSI & Price Levels Signal Right Now", "当前成交量、MACD、RSI 与关键价位信号"],
  ["Bull Case & Positive Drivers", "看多逻辑与核心驱动"],
  ["Why fundamentals and price structure support ownership", "基本面与价格结构中的积极因素"],
  ["Key Risks & Watchpoints", "核心风险与关注点"],
  ["Valuation, trend, or volatility risks to monitor", "需要重点跟踪的估值、趋势或波动风险"],
  ["Live News & Catalyst Sentiment", "实时新闻与事件情绪"],
  ["Real-time headlines scored for earnings, growth, upgrade, and regulatory catalysts", "按财报、增长、评级调整与监管催化剂自动评估情绪"],
  ["Read full article", "阅读原文"],

  // Investor Financials, Valuation Bands & DCF
  ["Revenue 5Y CAGR", "营收 5 年复合增速"],
  ["Free Cash Flow (Latest FY)", "自由现金流 (最新财年)"],
  ["Diluted EPS 5Y CAGR", "摊薄 EPS 5 年复合增速"],
  ["Balance Sheet Cash / Debt", "现金 / 总负债"],
  ["SBC % of Free Cash Flow", "股权激励占自由现金流比"],
  ["FCF Dividend Payout", "自由现金流派息率"],
  ["MULTI-DECADE SEC XBRL FINANCIAL BAR CHARTS (UP TO 20Y)", "多十年 SEC XBRL 财务报表柱状图（最长 20 年）"],
  ["Revenue, Cash Flow, Margins, EPS & Capital Allocation", "营收、现金流、利润率、EPS 与资本配置"],
  ["Revenue & Net Income", "营收与净利润"],
  ["Operating & Free Cash Flow", "经营与自由现金流"],
  ["Margins %", "利润率 %"],
  ["Diluted EPS", "摊薄 EPS"],
  ["Cash vs. Total Debt", "现金与总负债"],
  ["Buybacks, Dividends & SBC", "回购、分红与 SBC"],
  ["YoY % Overlay", "同比增速折线"],
  ["Annual (10-K · Full XBRL)", "年度 (10-K · 完整周期)"],
  ["Quarterly (10-Q · 24Q)", "季度 (10-Q · 近24季)"],
  ["HISTORICAL P/E, P/S & P/FCF VALUATION BANDS", "历史 P/E、P/S 与 P/FCF 估值区间"],
  ["Historical Price vs. Multi-Year Cheap / Median / Rich Valuation Bands", "历史股价 vs 多年低估 / 中位 / 高估估值带"],
  ["P/E Multiple", "P/E 市盈率"],
  ["P/S Multiple", "P/S 市销率"],
  ["P/FCF Multiple", "P/FCF 现金流倍数"],
  ["Price Bands", "价格估值带"],
  ["Multiple Ratio", "倍数走势"],
  ["Current Multiple", "当前估值倍数"],
  ["Multi-Year Median (50th)", "历史中位数 (50分位)"],
  ["Cheap Zone (15th Pct)", "低估区间 (15分位)"],
  ["Rich Zone (85th Pct)", "高估区间 (85分位)"],
  ["Historical discount floor", "历史折价底部参考"],
  ["Historical premium ceiling", "历史溢价顶部参考"],
  ["PRIMARY SEC EDGAR XBRL COMPANYFACTS", "SEC EDGAR 官方 XBRL 财报数据"],
  ["Multi-Year GAAP Income Statement, Cash Flow & Balance Sheet", "多年期 GAAP 利润表、现金流量表与资产负债表"],
  ["INTRINSIC VALUATION & REVERSE-DCF LAB", "内在价值与反向 DCF 估值实验室"],
  ["2-Stage Discounted Cash Flow & Market-Implied Growth Solver", "两阶段自由现金流折现 (DCF) 与市场隐含增速求解"],
  ["Save Valuation", "保存估值方案"],
  ["Discount Rate (WACC %)", "折现率 (WACC %)"],
  ["Stage-1 Annual FCF Growth (Y1–Y5)", "第一阶段年化 FCF 增速 (第1–5年)"],
  ["Terminal Perpetuity Growth (g %)", "永续增长率 (g %)"],
  ["Margin of Safety Hurdle (%)", "安全边际要求 (%)"],
  ["Intrinsic Fair Value", "内在公允价值"],
  ["Margin-of-Safety Buy Below", "安全边际参考买点"],
  ["Reverse-DCF Implied Growth", "反向 DCF 隐含年增速"],
  ["Terminal Value Share", "终值占比"],

  // Investor Analyst Targets & Forecasts
  ["Wall St Consensus", "华尔街一致评级"],
  ["Average Price Target", "平均目标价"],
  ["Median Price Target", "中位目标价"],
  ["Street High Target", "最高目标价"],
  ["Street Low Target", "最低目标价"],
  ["Bullish institutional case", "华尔街最乐观预期"],
  ["Bearish institutional case", "华尔街最保守预期"],
  ["12-Month Wall Street Target Spread & Spot Position", "未来 12 个月华尔街目标价区间与现价位置"],
  ["+ Alert Avg Target", "+ 均价预警"],
  ["Current FY Consensus Rev", "本财年一致营收预测"],
  ["Next FY Consensus Rev", "下财年一致营收预测"],
  ["Current FY Adjusted EPS", "本财年调整后 EPS 预测"],
  ["Next FY Adjusted EPS", "下财年调整后 EPS 预测"],
  ["HISTORICAL PRICE VS. 12M TARGET CONE", "历史股价与 12 个月目标价区间锥"],
  ["Historical Trend & Analyst High / Average / Low Targets", "历史走势及华尔街高 / 均 / 低目标价预测"],
  ["HISTORICAL RATING DISTRIBUTION SHIFT", "分析师评级分布月度变化"],
  ["Monthly Buy / Hold / Sell Consensus Trend", "月度买入 / 持有 / 卖出评级演变趋势"],
  ["INDIVIDUAL WALL STREET DESKS & HISTORICAL TARGET REVISIONS", "各大投行与分析师目标价及历史调整记录"],
  ["Named Analyst Price Targets, Target Dispersion & Prior-to-New Changes", "机构分析师目标价分布图与最新上调/下调明细"],
  ["WALL STREET FORWARD CONSENSUS ESTIMATES", "华尔街前瞻一致财务预测"],
  ["Historical & Forward Consensus Revenue, Adjusted EPS, Margin & FCF", "历史实绩与前瞻一致营收、EPS、毛利率与自由现金流预测"],
  ["Annual (FY)", "年度 (FY)"],
  ["Quarterly (FQ)", "季度 (FQ)"],
  ["Date", "日期"],
  ["Firm / Desk", "机构 / 投行"],
  ["Analyst", "分析师"],
  ["Action", "变动"],
  ["Rating", "评级"],
  ["Prior Target", "原目标价"],
  ["New Target", "新目标价"],
  ["vs. Spot", "较现价空间"],
  ["Fiscal Period", "财报周期"],
  ["Status", "状态"],
  ["Revenue", "营收"],
  ["Rev YoY %", "营收同比"],
  ["Adjusted EPS", "调整后 EPS"],
  ["EPS YoY %", "EPS 同比"],
  ["Gross Margin", "毛利率"],
  ["Free Cash Flow", "自由现金流"],
  ["Analysts", "分析师数"],
  ["Actual", "已公布"],
  ["Consensus Est", "一致预期"],

  // Peers & Filings
  ["MULTI-TICKER RELATIVE RETURN OVERLAYS (2 TO 5 ASSETS)", "多标的相对收益叠加对比 (2–5 只标的)"],
  ["Rebased-to-100 Total Return, Relative Strength Ratio & Pairs Z-Score", "归一化收益对比、相对强弱比率与配对 Z-Score"],
  ["Compare", "开始对比"],
  ["Rebased 100", "归一化 100"],
  ["Relative Ratio", "相对强弱比"],
  ["QUICK OVERLAYS:", "快捷对比："],
  ["+ S&P 500 & Nasdaq 100", "+ 标普500 与 纳指100"],
  ["+ Top Live Sector Peers", "+ 同行业龙头对比"],
  ["+ Macro (SPY · Gold · Bonds)", "+ 宏观基准 (SPY·黄金·美债)"],
  ["All Filings", "全部公告"],
  ["10-K / 10-Q", "年报 / 季报"],
  ["8-K Events", "8-K 重大事件"],
  ["Form 4 / 13D", "内部人 / 举牌"],
  ["90-Day Open-Market Insider Flow", "近 90 天高管与董事公开市场买卖"],
  ["Open Live SEC 13F & Factor Hub", "打开机构 13F 与因子中心"],

  // Trade Coach (/coach)
  ["TRADE SYNC & BEHAVIORAL COACHING", "券商账单同步与交易心理教练"],
  ["Trade Coach — Brokerage Sync & AI Trading Psychology Audit", "交易教练 — 券商账单导入与 AI 交易行为心理诊断"],
  ["Canadian ACB", "加拿大 ACB 成本"],
  ["US FIFO", "美国 FIFO 先进先出"],
  ["Sync to Portfolio", "同步至投资组合"],
  ["Import Broker CSV", "导入券商 CSV"],
  ["Psychology Audit & AI Coach", "心理诊断与 AI 教练"],
  ["Audited Trade Ledger & Emotions", "交易审计台账与情绪标签"],
  ["GET STARTED IN 30 SECONDS — ZERO PASSWORDS REQUIRED", "30 秒快速开始 — 无需提供任何券商密码"],
  ["Drop Your Official Wealthsimple or Brokerage Activity CSV", "上传 Wealthsimple 或其他券商官方交易账单 CSV"],
  ["Import Wealthsimple / Broker CSV", "导入 Wealthsimple / 券商 CSV"],
  ["Re-Run Market Candle Audit", "重新执行历史K线回溯审计"],
  ["Closed Trades & Win Rate", "已平仓笔数与胜率"],
  ["Total Net P&L (Realized + Open)", "总净盈亏（已实现 + 浮盈亏）"],
  ["Disposition Hold Ratio", "处置效应持仓比"],
  ["Avg MFE Capture / MAE", "平均最大浮盈捕获 / 回撤"],
  ["Active vs. Zero-Churn Hold", "主动交易 vs 零折腾持有"],
  ["Fees Paid & Dividends", "累计手续费与分红"],
  ["REALIZED P&L CURVE VS. ZERO-CHURN COUNTERFACTUAL", "已实现累计盈亏曲线 vs 零折腾持有基准"],
  ["Behavioral Equity Curve & Pattern Markers", "交易行为资金曲线与心理模式标记"],
  ["MONTHLY CONSISTENCY & STREAK HEATMAP", "月度交易一致性与盈亏热力图"],
  ["Monthly Realized P&L Calendar", "月度已实现盈亏日历"],
  ["QUANTITATIVE BEHAVIORAL BIAS DIAGNOSTICS", "量化交易心理偏差诊断"],
  ["6 Audited Psychological Habits & Estimated Dollar Leakage", "6 大交易心理偏差审计与估算资金漏损"],
  ["Personalized Pre-Trade Guardrail Rules", "个性化盘前交易纪律护栏"],
  ["Thesis-vs-Action Drift Audit", "投资逻辑与实际执行偏离审计"],
  ["Open Journal", "打开投资日志"],
  ["WHERE YOUR REAL EDGE LIVES", "盈利优势归因分析"],
  ["Performance & Expectancy Attribution Matrix", "分维度交易胜率与期望收益矩阵"],
  ["Hold Horizon", "持仓周期"],
  ["Day of Week", "星期分布"],
  ["Account", "账户类型"],
  ["Emotion Tag", "情绪标签"],
  ["By Symbol", "按标的"],
  ["By Broker", "按券商"],
  ["Closed Trades", "平仓笔数"],
  ["Win Rate", "胜率"],
  ["Avg Return", "平均收益率"],
  ["Profit Factor", "盈亏比"],
  ["Avg Hold (Days)", "平均持仓(天)"],
  ["Net P&L", "净盈亏"],
  ["Log Individual Trade Execution", "手动记录单笔成交"],
  ["Save Trade & Re-Analyze", "保存并重新诊断"],
  ["Synced Brokerage Sources", "已同步券商数据源"],
  ["Clear", "清空"],
  ["All", "全部"],
  ["Disciplined", "严格纪律"],
  ["FOMO", "追高 FOMO"],
  ["Tilt", "情绪报复"],
  ["Early Cut", "过早止盈"],
  ["Baghold", "死扛亏损"],
  ["Panic", "恐慌割肉"],

  // Portfolio, Screener, 13F, Workspace, Quant Lab & Auth
  ["My Real Holdings & Tax-Loss", "我的真实持仓与税务优化"],
  ["Optimizer & Crisis Replay", "组合优化与危机回放"],
  ["Dividend Income & Rebalance", "股息收入与调仓清单"],
  ["Run Portfolio Solver", "运行组合优化求解"],
  ["Save Portfolio", "保存组合"],
  ["Run Screener", "运行选股扫描"],
  ["Save Alert", "保存预警"],
  ["Cancel", "取消"],
  ["Save to Decision Journal", "保存至决策日志"],
  ["Run Backtest", "运行回测"],
  ["Run Walk-Forward", "运行步进优化"],
  ["Start", "启动"],
  ["Pause", "暂停"],
  ["Step", "单步推进"],
  ["Flatten", "一键平仓"],
  ["Reset", "重置"],
  ["Sign In / Create Account", "登录 / 注册账户"],
  ["Continue with Google", "使用 Google 一键登录"],
  ["Continue with GitHub", "使用 GitHub 一键登录"],
  ["Save Preferences", "保存偏好设置"],
  ["Export JSON Backup", "导出 JSON 备份"],
  ["Import JSON Backup", "导入 JSON 备份"],
]);

const ZH_PATTERNS = [
  [/^Connect & Import Brokers \((\d+) Fills\)$/, "连接并导入券商账单 ($1 笔成交)"],
  [/^Search ([\d,]+)\+ Live Securities$/, "搜索 $1+ 只实时标的"],
  [/^Industry-Standard Invariant Verification — (\d+\/\d+) Passed$/, "行业标准数学不变量校验 — $1 项通过"],
  [/^Wall St Avg: (\$[\d,.]+)( \([^)]+\))? · (\d+) Analysts$/, "华尔街均价: $1$2 · $3 位分析师"],
  [/^Analyze My (\d+) Portfolio Lots$/, "分析我的 $1 笔持仓记录"],
  [/^ALERT TRIGGERED \((\d+)\)$/, "已触发预警 ($1)"],
  [/^Inspect ([A-Z0-9.\-]+)$/, "查看 $1"],
  [/^Manage Alerts$/, "管理预警"],
  [/^Dismiss$/, "忽略"],
  [/^10 Quantitative Factor Disciplines on (.+)$/, "$1 的 10 大量化因子框架评分"],
  [/^Sector Peer Comparison — (.+)$/, "同行业对比 — $1"],
  [/^Live SEC EDGAR Filings \((.+)\)$/, "SEC EDGAR 实时官方公告 ($1)"],
  [/^Recent Institutional 13F Filers Reporting (.+)$/, "近期 13F 报告中持有 $1 的机构"],
  [/^Wealthsimple · (\d+) fills$/, "Wealthsimple · $1 笔成交"],
  [/^Period (.+) · (.+)$/, "周期 $1 · $2"],
  [/^YoY Growth: (.+)$/, "同比增速: $1"],
  [/^Basis: (ACB|FIFO)$/, "成本核算: $1"],
  [/^OHLCV Verified: (\d+\/\d+) Closed$/, "历史K线校验: $1 笔已平仓"],
];

const originalTextMap = new WeakMap();
let observer = null;
let translating = false;
let pendingFrame = null;

function isSkippedElement(el) {
  if (!el) return true;
  const tag = el.tagName;
  if (
    tag === "SCRIPT" ||
    tag === "STYLE" ||
    tag === "NOSCRIPT" ||
    tag === "SVG" ||
    tag === "CODE" ||
    tag === "CANVAS" ||
    tag === "TEXTAREA" ||
    tag === "OPTION"
  ) {
    return true;
  }
  if (el.closest?.("[data-no-i18n='1']")) return true;
  if (
    el.classList?.contains("news-card-title") ||
    el.classList?.contains("news-card-sum") ||
    el.classList?.contains("trig-sym") ||
    el.classList?.contains("mono-val")
  ) {
    // Allow mono-val only when it starts with a known dynamic pattern (e.g. Wall St Avg / Period / YoY Growth)
    if (el.classList.contains("mono-val")) {
      const txt = (el.textContent || "").trim();
      if (
        !txt.startsWith("Wall St Avg:") &&
        !txt.startsWith("Period ") &&
        !txt.startsWith("YoY Growth:") &&
        !txt.startsWith("Basis:") &&
        !txt.startsWith("OHLCV Verified:")
      ) {
        return true;
      }
    } else {
      return true;
    }
  }
  return false;
}

export function translatePhrase(raw) {
  if (typeof raw !== "string") return raw;
  if (getLang() !== "zh") return raw;
  const lead = raw.match(/^\s*/)?.[0] || "";
  const trail = raw.match(/\s*$/)?.[0] || "";
  const core = raw.trim();
  if (!core) return raw;
  if (ZH_EXACT.has(core)) {
    return `${lead}${ZH_EXACT.get(core)}${trail}`;
  }
  for (const [re, rep] of ZH_PATTERNS) {
    if (re.test(core)) {
      return `${lead}${core.replace(re, rep)}${trail}`;
    }
  }
  return raw;
}

export function t(enText, zhText = null) {
  if (getLang() !== "zh") return enText;
  if (zhText) return zhText;
  return translatePhrase(enText);
}

export function getLang() {
  return state.lang === "zh" ? "zh" : "en";
}

function syncLangToggleButtons() {
  const lang = getLang();
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.documentElement.dataset.lang = lang;
  document.querySelectorAll("[data-lang-toggle]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(lang === "zh"));
    btn.querySelectorAll("[data-lang-opt]").forEach((sp) => {
      sp.classList.toggle("active", sp.dataset.langOpt === lang);
    });
  });
}

export function applyLanguageToSubtree(root = document.body) {
  if (!root || translating) return;
  translating = true;
  try {
    const lang = getLang();

    // 1. Translate/restore Text nodes
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || isSkippedElement(parent)) continue;

      if (lang === "zh") {
        const cur = node.nodeValue || "";
        if (!cur.trim()) continue;
        const orig = originalTextMap.has(node) ? originalTextMap.get(node) : cur;
        const next = translatePhrase(orig);
        if (next !== cur) {
          if (!originalTextMap.has(node)) originalTextMap.set(node, orig);
          node.nodeValue = next;
        }
      } else if (originalTextMap.has(node)) {
        const orig = originalTextMap.get(node);
        if (node.nodeValue !== orig) node.nodeValue = orig;
        originalTextMap.delete(node);
      }
    }

    // 2. Translate/restore input placeholders
    root.querySelectorAll("input[placeholder], textarea[placeholder]").forEach((inp) => {
      if (lang === "zh") {
        const orig = inp.dataset.i18nOrigPh || inp.getAttribute("placeholder") || "";
        const next = translatePhrase(orig);
        if (next !== orig) {
          if (!inp.dataset.i18nOrigPh) inp.dataset.i18nOrigPh = orig;
          inp.setAttribute("placeholder", next);
        }
      } else if (inp.dataset.i18nOrigPh) {
        inp.setAttribute("placeholder", inp.dataset.i18nOrigPh);
        delete inp.dataset.i18nOrigPh;
      }
    });
  } finally {
    translating = false;
  }
}

function scheduleAutoTranslate() {
  if (getLang() !== "zh" || translating) return;
  if (pendingFrame) return;
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = null;
    applyLanguageToSubtree(document.body);
  });
}

function ensureObserver() {
  if (observer || typeof MutationObserver === "undefined") return;
  observer = new MutationObserver(() => {
    if (getLang() === "zh" && !translating) {
      scheduleAutoTranslate();
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

export function setLang(nextLang) {
  const normalized = nextLang === "zh" ? "zh" : "en";
  state.lang = normalized;
  try {
    localStorage.setItem(STORAGE_KEY, normalized);
  } catch (_) {}
  syncLangToggleButtons();
  applyLanguageToSubtree(document.body);
  if (normalized === "zh") ensureObserver();
  notifyStore("lang");
}

export function toggleLang() {
  setLang(getLang() === "zh" ? "en" : "zh");
}

export function initI18n() {
  let saved = "en";
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "zh" || raw === "en") saved = raw;
  } catch (_) {}
  state.lang = saved;
  syncLangToggleButtons();
  document.querySelectorAll("[data-lang-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => toggleLang());
  });
  if (saved === "zh") {
    ensureObserver();
    applyLanguageToSubtree(document.body);
  }
}
