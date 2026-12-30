/**
 * Complete, lossless EN <-> Simplified Chinese (简体中文) localization engine.
 * Translates navigation, hero copy, sub-tabs, buttons, KPIs, <select> options,
 * behavioral psychology diagnostics, technical guides, DCF/analyst tables, and
 * AI Co-Analyst cards while preserving tickers, numbers, GAAP abbreviations
 * (P/E, P/FCF, EPS, RSI, MACD, ATR, DCF, WACC, SEC 13F), Wall Street firm names,
 * and live English news articles cleanly.
 */

import { notifyStore, state } from "../store.js";

const STORAGE_KEY = "oxide_lang_v63";

const ZH_EXACT = new Map([
  // ==================== TOPBAR, SHELL & MODALS ====================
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
  ["Market Open", "交易中"],
  ["Pre-Market", "盘前交易"],
  ["After-Hours", "盘后交易"],
  ["Market Closed", "已休市"],
  ["Live Feed", "实时行情"],
  ["LIVE WATCHLIST", "实时自选股"],
  ["Search Live Universe", "搜索全市场标的"],
  ["Discovering live market universe...", "正在加载实时全市场标的..."],
  ["Syncing live market pulse...", "正在同步实时市场脉搏..."],
  ["Initializing OxideQuant modular runtime...", "正在初始化 OxideQuant 实时终端..."],
  ["SIMULATED REGIME DATA", "模拟状态数据"],
  ["Lock Terminal", "锁定终端"],

  // ==================== INVITE GATE ====================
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

  // ==================== COMMAND SEARCH MODAL ====================
  ["Select Security", "选择标的"],
  ["All 12 Categories", "全部 12 个分类"],
  ["Pinned Watchlist", "已固定自选"],
  ["All Listed Equities", "全部上市股票"],
  ["All Equities", "全部股票"],
  ["Tech & Semis", "科技与半导体"],
  ["Healthcare & Financials", "医疗与金融"],
  ["Consumer, Energy & REITs", "消费、能源与REITs"],
  ["Equity ETFs", "股票 ETF"],
  ["Bonds & Commodities", "债券与大宗商品"],
  ["Mutual Funds", "共同基金"],
  ["Digital Assets (24/7)", "数字资产 (24/7)"],
  ["Digital Assets", "数字资产"],
  ["Direct live exchange lookup:", "直接按代码查询实时行情："],
  ["Load Typed Symbol", "加载输入代码"],
  ["Up/Down to select · Enter to open · Shift+Enter to +Basket · Star to pin", "上下选择 · Enter 查看 · Shift+Enter 加入组合 · 星标收藏"],
  ["Enter: inspect · Shift+Enter: +Portfolio · ESC: close", "Enter 查看 · Shift+Enter 加入组合 · ESC 关闭"],
  ["Querying live market registry...", "正在检索全市场证券库..."],
  [
    "Search 10,000+ live SEC equities, open-end mutual funds, ETFs, or 24/7 digital assets...",
    "搜索 10,000+ 实时美股/加股、共同基金、ETF 或 24/7 数字资产...",
  ],

  // ==================== AI CO-ANALYST BRIEF CARD ====================
  ["AI CO-ANALYST", "AI 联合分析师"],
  ["ANALYZING", "分析中"],
  ["Evaluating...", "评估中..."],
  ["Synthesizing...", "正在综合分析..."],
  ["Grounded Telemetry", "实盘数据核验"],
  ["Synthesizing live telemetry...", "正在汇总实时行情与量化指标..."],
  ["Expand Brief & Ask AI", "展开简报并向 AI 提问"],
  ["Collapse Brief", "收起简报"],
  ["Gemini Key", "配置 Gemini"],
  ["Connect Free Gemini Key", "连接免费 Gemini 密钥"],
  ["Gemini Connected", "Gemini 已连接"],
  ["Quant Synthesis · $0 Gemini Ready", "量化引擎综合 · 支持免费 Gemini"],
  ["Free Google AI Studio Key ($0.00 Free Tier · Stored in Browser Only)", "免费 Google AI Studio 密钥（$0 免费额度 · 仅存于本地浏览器）"],
  ["Paste AIza... free key from aistudio.google.com/apikey", "粘贴从 aistudio.google.com/apikey 获取的免费 AIza... 密钥"],
  ["Live Discovered Gemini Model", "实时发现的 Gemini 模型"],
  ["Auto (Best Free Flash Model)", "自动选择（最优免费 Flash 模型）"],
  ["Verify & Connect", "验证并连接"],
  ["Disconnect", "断开连接"],
  ["Get a free Google AI Studio key", "获取免费 Google AI Studio 密钥"],
  ["Reading verified numbers from the quantitative engine...", "正在读取量化引擎核验数据..."],
  ["UPSIDE DRIVERS & STRENGTHS", "核心看多驱动与优势"],
  ["RISK WATCHPOINTS & CONSTRAINTS", "风险关注点与约束"],
  ["Ask a follow-up question grounded in live data...", "基于当前实盘数据继续向 AI 提问..."],
  ["Ask AI", "向 AI 提问"],
  ["Reset", "重置"],
  ["Models are discovered dynamically from Google AI Studio ", "模型实时发现自 Google AI Studio "],
  [" — zero hardcoded stale model IDs and $0.00 cost.", " — 零硬编码过期模型且完全免费。"],
  ["Diagnose My Revenge & Tilt Trades", "诊断我的报复性/情绪化交易"],
  ["Did I Cut Winners Too Early (MFE)?", "我是否过早止盈错失利润 (MFE)？"],
  ["FOMO Chasing vs. Pullback Win Rate", "追高 FOMO 与回调买入胜率对比"],
  ["Build My 5-Rule Pre-Trade Checklist", "生成我的 5 条盘前交易纪律清单"],
  ["Valuation vs. Sector Peers", "对比同行业估值水平"],
  ["Support, Stop & R:R Entry Plan", "支撑位、止损与盈亏比入场计划"],
  ["Key Earnings & Downside Risks", "核心财报与下行风险提示"],
  ["Capital Weight vs. Risk Contribution", "资金权重与边际风险贡献对比"],
  ["Correlation Clusters & Tail CVaR", "相关性聚集与尾部 CVaR 风险"],
  ["Crisis Stress Scenarios (-20% & 0.85 Corr)", "危机压力情景（-20% 与 0.85 相关性）"],
  ["Top-5 Concentration & HHI Risk", "前五大持仓集中度与 HHI 风险"],
  ["QoQ New Buys vs. Exited Positions", "季度新建仓与清仓变动分析"],
  ["Factor Tilt (ROE, Fwd P/E & Beta)", "组合因子偏向（ROE、预期 P/E 与 Beta）"],
  ["Why Did Strategy Beat or Lag Buy & Hold?", "为何策略跑赢或跑输买入持有？"],
  ["Tail Risk, CVaR & Max Drawdown", "尾部风险、CVaR 与最大回撤分析"],
  ["Win Rate vs. Payoff Ratio Asymmetry", "胜率与盈亏比不对称性诊断"],
  ["Is This Strategy Overfit Out-of-Sample?", "该策略是否存在样本外过拟合？"],
  ["Best Strategy Among All 8 Models", "8 大策略中的最优模型对比"],
  ["Friction Drag & Parameter Plateau", "交易摩擦损耗与参数高原稳健性"],

  // ==================== MARKET PULSE HOME (/) ====================
  ["ONE-STOP MARKET COMMAND CENTER", "一站式晨间宏观与市场指挥台"],
  ["Morning Market Pulse, Watchlist Radar & Catalyst Calendar", "晨间市场脉搏、自选股雷达与事件日历"],
  [
    "Live cross-asset benchmarks, U.S. Treasury par yield curve, dynamically discovered 11-sector rotation heatmap, live sparkline watchlist, real portfolio P&L, and upcoming earnings & ex-dividend catalysts.",
    "聚合全球跨资产基准行情、美国国债收益率曲线、11 大行业板块轮动热力图、实时自选股走势、真实持仓盈亏及近期财报/除息日历。",
  ],
  ["Refresh Pulse", "刷新行情"],
  ["Search Ticker", "搜索标的"],
  ["Portfolio Hub", "投资组合中心"],
  ["Open Factor Screener", "打开多因子选股器"],
  ["Manage Lists", "管理分组"],
  ["Manage Holdings", "管理持仓"],
  ["Explore All 13F", "浏览全部 13F"],
  ["Dossier", "研报"],
  ["+ Basket", "+ 组合"],
  ["Add First Holding Lot", "添加首笔持仓记录"],
  ["Run Markowitz Optimizer", "运行组合优化"],
  ["Live S&P Sector Rotation Heatmap", "标普 11 大板块实时轮动热力图"],
  ["Dynamically discovered Select Sector ETFs ranked by today's session move — click any sector to inspect", "按当日涨跌幅实时排序的行业 ETF — 点击任意板块查看详情"],
  ["U.S. Treasury Yield Curve (1M → 30Y)", "美国国债收益率曲线 (1M → 30Y)"],
  ["Live par yields · Auto-feeds Risk-Free Rate into Sharpe & DCF", "实时国债名义收益率 · 自动注入夏普比率与 DCF 折现模型"],
  ["Live 3M Risk-Free Rate (Rf):", "实时 3 个月无风险利率 (Rf)："],
  ["Live Watchlist Matrix & 20-Day Sparklines", "实时自选股矩阵与 20 日迷你走势"],
  ["Real-time quotes, extended hours, forward multiples & 52-week range — click any ticker for full dossier", "实时报价、盘前盘后、预期估值与 52 周区间 — 点击任意标的进入完整研报"],
  ["My Portfolio Snapshot", "我的真实持仓概览"],
  ["Real cost-basis holdings & forward annual dividend estimate", "真实成本持仓盈亏与预期年度股息收入"],
  ["Upcoming Earnings & Ex-Dividend Catalysts", "近期财报与除息日历"],
  ["Live event calendar across your Watchlist & Portfolio", "覆盖自选股与持仓的实时业绩发布与分红日程"],
  ["Latest Live SEC EDGAR 13F Filers", "最新 SEC EDGAR 机构 13F 报告"],
  ["Recent institutional Form 13F-HR quarterly disclosures", "机构最新季度 Form 13F-HR 持仓披露"],
  ["Portfolio Market Value", "组合总市值"],
  ["Today's Live P&L", "今日实时盈亏"],
  ["Total Unrealized Gain", "累计未实现盈亏"],
  ["Est. Annual Dividends", "预计年股息收入"],
  [
    "Track your real buy/sell/DRIP lots to see live daily P&L, unrealized capital gains (ST vs. LT), Tax-Loss Harvesting opportunities, and projected dividend income right here.",
    "录入真实买卖或股息再投记录，即可实时追踪每日盈亏、长短期资本利得、税务亏损收割机会及年度股息现金流。",
  ],
  ["Active Watchlist", "当前自选列表"],
  ["Earnings", "财报日"],
  ["Ex-Div", "除息日"],
  ["Loading live sector rotation...", "正在加载实时板块轮动..."],
  ["Loading live watchlist quotes & 20-day sparklines...", "正在加载实时自选报价与 20 日走势..."],
  ["Scanning live earnings & ex-dividend dates...", "正在扫描近期财报与除息日历..."],
  ["Discovering latest SEC 13F-HR filings...", "正在检索最新 SEC 13F-HR 机构报告..."],
  ["Loading recent SEC EDGAR Form 13F-HR filers...", "正在加载近期 SEC 13F-HR 机构名单..."],
  ["Sector ETF quotes update automatically when market feed connects.", "行情连接后行业 ETF 数据将自动更新。"],
  ["No pinned symbols yet — press Cmd+K to add securities.", "尚未固定自选标的 — 按 Cmd+K 搜索并添加。"],
  ["No scheduled earnings or ex-dividend dates within 120 days for current watchlist tickers.", "当前自选标的未来 120 天内暂无已公布的财报或除息日程。"],

  // ==================== SHARED TABLE HEADERS & STATUS BADGES ====================
  ["Symbol", "代码"],
  ["Security", "名称"],
  ["Last", "最新价"],
  ["Last Price", "最新价"],
  ["Live Price", "实时价格"],
  ["Price", "价格"],
  ["20D Trend", "20日走势"],
  ["Yield", "股息率"],
  ["Div Yield", "股息率"],
  ["Market Cap", "总市值"],
  ["Net Margin", "净利率"],
  ["52W Pos", "52周位置"],
  ["Rank / Symbol", "排名 / 代码"],
  ["Security & Universe", "名称与分类"],
  ["Regime", "趋势状态"],
  ["Signal State", "信号状态"],
  ["Alpha Score", "综合评分"],
  ["Actions", "操作"],
  ["Action", "操作/变动"],
  ["Shares", "股数"],
  ["Value", "金额"],
  ["Weight", "权重"],
  ["Side", "方向"],
  ["Date", "日期"],
  ["Status", "状态"],
  ["Plan", "计划"],
  ["Audit Finding", "审计结论"],
  ["Segment", "细分维度"],
  ["Category", "分类"],
  ["Filed", "披露日期"],
  ["Domain", "校验域"],
  ["PASSED", "通过"],
  ["FAILED", "未通过"],
  ["ALIGNED", "知行合一"],
  ["DRIFT", "执行偏离"],
  ["UNACTED", "尚未执行"],
  ["ACTIVE", "当前标的"],
  ["SCANNING", "扫描中"],
  ["NEUTRAL", "中性"],
  ["EVALUATING", "评估中"],
  ["EVALUATED", "已评估"],
  ["STRONG BUY", "强力买入"],
  ["BUY / ACCUMULATE", "买入 / 分批建仓"],
  ["HOLD", "持有观望"],
  ["CAUTIOUS", "谨慎观察"],
  ["AVOID", "规避"],
  ["INSUFFICIENT DATA", "数据不足"],
  ["HIGH CONVICTION", "高确信度"],
  ["CONSTRUCTIVE", "积极关注"],
  ["WATCHLIST ONLY", "仅限观察"],
  ["PASS / AVOID", "暂不考虑"],
  ["BUY", "买入"],
  ["SELL", "卖出"],
  ["DRIP", "股息再投"],
  ["DIVIDEND", "分红"],
  ["Trending Bull", "多头趋势"],
  ["Trending Bear", "空头趋势"],
  ["Ranging / Mean-Reverting", "区间震荡 / 均值回归"],
  ["Volatility Squeeze (Coiling)", "波动率压缩蓄势"],
  ["High-Volatility Shock", "高波动冲击"],
  ["Bullish Catalyst", "利好催化"],
  ["Risk / Headwind", "风险 / 利空"],
  ["Neutral Update", "中性动态"],
  ["Positive Catalyst Tape", "消息面偏多"],
  ["Cautious / Headwind Tape", "消息面承压"],
  ["Balanced Headline Tape", "消息面中性"],
  ["Balanced Tape", "消息面中性"],
  ["Recent", "近期"],
  ["Cancel", "取消"],
  ["Save", "保存"],
  ["Clear", "清空"],
  ["Edit", "编辑"],
  ["Confirm?", "确认？"],
  ["Confirm Clear?", "确认清空？"],
  ["Inspect", "查看"],
  ["Pin", "收藏"],
  ["Pinned", "已收藏"],
  ["All", "全部"],

  // ==================== INVESTOR RESEARCH HUB (/investor/:symbol) ====================
  ["Overview & Technical Chart", "概览与技术图表"],
  ["Financials, Valuation Bands & DCF", "财报、估值区间与 DCF"],
  ["Analyst Targets & Forecasts", "华尔街目标价与预测"],
  ["Peers & Relative Overlay", "同行对比与相对走势"],
  ["13F, Insiders & SEC Filings", "机构 13F、内部人与公告"],
  ["Live Security", "实时标的"],
  ["Live Exchange", "实时交易所"],
  ["Listed Equity", "上市股票"],
  ["Mutual Fund", "共同基金"],
  ["Exchange-Traded Fund", "交易所交易基金 (ETF)"],
  ["Digital Asset", "数字资产"],
  ["COMPOSITE RESEARCH RATING", "综合多维研究评级"],
  ["Loading live fundamentals, technical structure, and news catalyst tape...", "正在加载实时基本面、技术形态与新闻情绪..."],
  ["Pin Watchlist", "加入自选"],
  ["Add to Portfolio", "加入组合"],
  ["+ Portfolio", "+ 加入组合"],
  ["+ Alert", "+ 预警"],
  ["+ Thesis", "+ 投资笔记"],
  ["Print", "打印/导出"],
  ["Backtest", "去回测"],
  ["Indicators", "技术指标"],
  ["Reset Zoom", "重置缩放"],
  ["Fit All", "重置缩放"],
  ["Chart Overlays & Panes", "图表叠加层与副图"],
  ["Toggle technical layers cleanly", "自由开关主图均线与副图技术指标"],
  ["Moving Averages (20 / 50 / 120)", "移动均线 (20 / 50 / 120日)"],
  ["Bollinger Bands (20, 2σ)", "布林带 (20日, 2倍标准差)"],
  ["Volume + 20D Average", "成交量 + 20日均量"],
  ["Wilder RSI (14) Pane", "Wilder RSI (14) 强弱副图"],
  ["MACD (12, 26, 9) Pane", "MACD (12, 26, 9) 动能副图"],
  ["MOUSE DRAG GESTURE", "鼠标拖拽交互"],
  ["Drag: Zoom", "拖拽：框选放大"],
  ["Drag: Pan", "拖拽：平移图表"],
  ["Price Action, Support/Resistance & Multi-Indicator Panes", "K线走势、支撑阻力与多指标副图"],
  ["Loading full multi-decade historical series...", "正在加载完整历史行情序列..."],
  ["Hover any candle to inspect OHLC, Volume vs. 20D Average, Wilder RSI (14), and MACD (12, 26, 9).", "悬停任意 K 线即可查看开高低收、量能比、RSI(14) 与 MACD 实时数值。"],
  ["Full IPO-to-present history preloaded · Drag to zoom · Shift+drag to pan · Double-click for MAX", "已预载上市至今完整历史 · 拖拽放大 · Shift+拖拽平移 · 双击还原全部周期"],
  ["52W Low: ", "52周低点: "],
  ["52-Week Range", "52周价格区间"],
  ["52W High: ", "52周高点: "],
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
  ["Valuation", "估值水平"],
  ["Growth", "成长动能"],
  ["Profitability & Moat", "盈利与护城河"],
  ["Technical Health", "技术面健康度"],
  ["News & Catalysts", "新闻与催化"],
  ["Revenue (TTM)", "近12月营收 (TTM)"],
  ["Trailing / Fwd P/E", "滚动 / 预期 P/E"],
  ["EPS (Trail -> Fwd)", "每股收益 (滚动 -> 预期)"],
  ["Implied Fwd EPS Growth", "隐含预期 EPS 增速"],
  ["GARP PEG Ratio", "GARP PEG 比率"],
  ["Gross / Net Margin", "毛利率 / 净利率"],
  ["ROE / ROA", "净资产 / 总资产收益率"],
  ["Debt / Equity & P/B", "资产负债比 & 市净率 P/B"],
  ["Dividend Yield & Beta", "股息率与 Beta"],
  ["Annualized Vol", "年化波动率"],
  ["52W High", "52周最高"],
  ["52W Low", "52周最低"],
  ["60-Day Trend", "60日走势"],
  ["1-Year Return", "近1年收益"],
  ["TECHNICAL TREND, VOLUME & SUPPORT / RESISTANCE GUIDE", "技术趋势、成交量与支撑/阻力解读"],
  ["What Volume, MACD, RSI & Price Levels Signal Right Now", "当前成交量、MACD、RSI 与关键价位信号"],
  ["Evaluating multi-indicator trend direction and prior support/resistance breakouts...", "正在综合评估多指标趋势方向及前期支撑/阻力突破情况..."],
  ["EVALUATING TREND", "评估趋势中"],
  ["STRUCTURE CHECK", "结构检查"],
  ["Checking prior 20-day & 60-day support and resistance pivots...", "正在检查前期 20 日与 60 日支撑阻力枢轴..."],
  ["VOLATILITY SQUEEZE COIL", "波动率压缩蓄势"],
  ["CONFIRMED UPWARD TREND", "确认上升趋势"],
  ["DOWNWARD TREND PRESSURE", "下行趋势承压"],
  ["MIXED / CONSOLIDATING TREND", "震荡整理态势"],
  ["PRIOR RESISTANCE BROKEN", "已突破前期阻力位"],
  ["PRIOR SUPPORT BROKEN", "已跌破前期支撑位"],
  ["TESTING RESISTANCE CEILING", "正在测试上方阻力位"],
  ["TESTING SUPPORT FLOOR", "正在测试下方支撑位"],
  ["BETWEEN SUPPORT & RESISTANCE", "运行于支撑与阻力区间内"],
  ["Volume Participation (20D)", "成交量参与度 (20日)"],
  ["MACD (12, 26, 9) Momentum", "MACD (12, 26, 9) 趋势动能"],
  ["Wilder RSI (14) Strength", "Wilder RSI (14) 相对强弱"],
  ["Trend Stack (20D · 50D · 120D)", "均线排列结构 (20 · 50 · 120日)"],
  ["UPWARD ACCUMULATION", "放量多头吸筹"],
  ["CONSTRUCTIVE DEMAND", "买盘温和占优"],
  ["DOWNWARD DISTRIBUTION", "放量派发承压"],
  ["SELLING PRESSURE", "卖压占优"],
  ["BALANCED VOLUME", "量能多空平衡"],
  ["BULLISH CROSSOVER (UPWARD)", "金叉转强（看多）"],
  ["UPWARD ACCELERATION", "多头动能加速"],
  ["UPTREND COOLING", "升势放缓整理"],
  ["BEARISH CROSSOVER (DOWNWARD)", "死叉转弱（看空）"],
  ["DOWNWARD MOMENTUM", "空头动能延续"],
  ["DOWNSIDE DECELERATING", "跌势动能减弱"],
  ["OVERBOUGHT STRETCH", "短期超买偏离"],
  ["UPWARD BULLISH ZONE", "多头强势区间"],
  ["NEUTRAL MIDLINE (45–53)", "多空中轴均衡 (45–53)"],
  ["OVERSOLD BOUNCE WATCH", "超卖关注企稳反弹"],
  ["DOWNWARD BEARISH ZONE", "空头弱势区间"],
  ["FULL UPWARD ALIGNMENT", "均线全面多头排列"],
  ["PULLBACK IN UPTREND", "上升趋势中的回调"],
  ["FULL DOWNWARD STACK", "均线全面空头排列"],
  ["TRANSITIONAL / INFLECTION", "均线交织拐点期"],
  ["Bull Case & Positive Drivers", "看多逻辑与核心驱动"],
  ["Why fundamentals and price structure support ownership", "基本面与价格结构中的积极因素"],
  ["Key Risks & Watchpoints", "核心风险与关注点"],
  ["Valuation, trend, or volatility risks to monitor", "需要重点跟踪的估值、趋势或波动风险"],
  ["Monitor broader macro interest-rate sensitivity and upcoming earnings catalysts.", "关注宏观利率变动敏感度及即将到来的财报催化。"],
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
  ["GAAP SEC 10-K filings", "SEC 10-K 经审计财报"],
  ["Compounded GAAP EPS", "复利摊薄每股收益"],
  ["Latest SEC 10-K balance", "最新 10-K 资产负债表"],
  ["Real dilution burden", "真实股权稀释负担"],
  ["Cash dividend safety", "现金分红覆盖安全度"],
  ["MULTI-DECADE SEC XBRL FINANCIAL BAR CHARTS (UP TO 20Y)", "多十年 SEC XBRL 财务报表柱状图（最长 20 年）"],
  ["Revenue, Cash Flow, Margins, EPS & Capital Allocation", "营收、现金流、利润率、EPS 与资本配置"],
  ["Hover any bar to inspect exact period figures & YoY growth", "悬停任意柱体查看当期精确数据与同比增速"],
  ["Revenue & Net Income", "营收与净利润"],
  ["Operating & Free Cash Flow", "经营与自由现金流"],
  ["Margins %", "利润率 %"],
  ["Diluted EPS", "摊薄 EPS"],
  ["Cash vs. Total Debt", "现金与总负债"],
  ["Buybacks, Dividends & SBC", "回购、分红与 SBC"],
  ["YoY % Overlay", "同比增速折线"],
  ["YoY Growth % (Right Axis)", "同比增速 %（右轴）"],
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
  ["Direct from SEC EDGAR XBRL primary filings — zero imputed numbers", "直连 SEC EDGAR 官方 XBRL 原始申报 — 零估算填充"],
  ["Line Item (GAAP)", "财务科目 (GAAP)"],
  ["Gross Profit", "毛利润"],
  ["Gross Margin %", "毛利率 %"],
  ["Operating Income", "营业利润"],
  ["Operating Margin %", "营业利润率 %"],
  ["Net Income", "净利润"],
  ["Net Margin %", "净利率 %"],
  ["Operating Cash Flow", "经营活动现金流"],
  ["Capital Expenditure", "资本开支 (CapEx)"],
  ["FCF Margin %", "自由现金流率 %"],
  ["Stock-Based Comp", "股权激励费用 (SBC)"],
  ["Share Buybacks", "股票回购"],
  ["Dividends Paid", "现金分红支出"],
  ["Cash & Equivalents", "现金及等价物"],
  ["Total Debt", "总负债"],
  ["ROIC Proxy %", "投入资本回报率估算 %"],
  ["INTRINSIC VALUATION & REVERSE-DCF LAB", "内在价值与反向 DCF 估值实验室"],
  ["2-Stage Discounted Cash Flow & Market-Implied Growth Solver", "两阶段自由现金流折现 (DCF) 与市场隐含增速求解"],
  ["Save Valuation", "保存估值方案"],
  ["Discount Rate (WACC %)", "折现率 (WACC %)"],
  ["Stage-1 Annual FCF Growth (Y1–Y5)", "第一阶段年化 FCF 增速 (第1–5年)"],
  ["Terminal Perpetuity Growth (g %)", "永续增长率 (g %)"],
  ["Margin of Safety Hurdle (%)", "安全边际要求 (%)"],
  ["Intrinsic Fair Value", "内在公允价值"],
  ["Margin-of-Safety Buy Below", "安全边际参考买点"],
  ["Discounted entry guardrail", "折价安全入场线"],
  ["Reverse-DCF Implied Growth", "反向 DCF 隐含年增速"],
  ["10Y FCF CAGR baked into price", "当前股价隐含的 10 年 FCF 增速"],
  ["Terminal Value Share", "终值占比"],
  ["5×5 VALUATION SENSITIVITY MATRIX (WACC ROWS × TERMINAL GROWTH COLUMNS)", "5×5 估值敏感性矩阵（WACC 行 × 永续增速 g 列）"],
  ["NO GAAP FCF DATA", "无 GAAP 自由现金流数据"],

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
  ["Live monthly price history projecting into Wall Street 12-month consensus cone", "历史月线走势无缝衔接华尔街未来 12 个月目标价区间"],
  ["HISTORICAL RATING DISTRIBUTION SHIFT", "分析师评级分布月度变化"],
  ["Monthly Buy / Hold / Sell Consensus Trend", "月度买入 / 持有 / 卖出评级演变趋势"],
  ["Strong Buy · Buy · Hold · Sell · Strong Sell breakdown", "强力买入 · 买入 · 持有 · 卖出 · 强力卖出分布"],
  ["INDIVIDUAL WALL STREET DESKS & HISTORICAL TARGET REVISIONS", "各大投行与分析师目标价及历史调整记录"],
  ["Named Analyst Price Targets, Target Dispersion & Prior-to-New Changes", "机构分析师目标价分布图与最新上调/下调明细"],
  ["Visual firm-by-firm dispersion vs. Spot (dashed amber) and Street Average (solid cyan), plus revision trail", "直观对比各投行目标价与现价（琥珀虚线）/ 华尔街均价（青色实线）及调整轨迹"],
  ["WALL STREET FORWARD CONSENSUS ESTIMATES", "华尔街前瞻一致财务预测"],
  ["Historical & Forward Consensus Revenue, Adjusted EPS, Margin & FCF", "历史实绩与前瞻一致营收、EPS、毛利率与自由现金流预测"],
  ["Annual (FY)", "年度 (FY)"],
  ["Quarterly (FQ)", "季度 (FQ)"],
  ["Firm / Desk", "机构 / 投行"],
  ["Analyst", "分析师"],
  ["Rating", "评级"],
  ["Prior Target", "原目标价"],
  ["New Target", "新目标价"],
  ["vs. Spot", "较现价空间"],
  ["Fiscal Period", "财报周期"],
  ["Revenue", "营收"],
  ["Rev YoY %", "营收同比"],
  ["Adjusted EPS", "调整后 EPS"],
  ["EPS YoY %", "EPS 同比"],
  ["Gross Margin", "毛利率"],
  ["Free Cash Flow", "自由现金流"],
  ["Analysts", "分析师数"],
  ["Actual", "已公布"],
  ["Consensus Est", "一致预期"],
  ["Maintains", "维持"],
  ["Reiterates", "重申"],
  ["Initiates", "首次覆盖"],
  ["Upgrades", "上调评级"],
  ["Downgrades", "下调评级"],
  ["Raises", "上调目标价"],
  ["Lowers", "下调目标价"],

  // Peers & Filings (including split text nodes before <span>!)
  ["MULTI-TICKER RELATIVE RETURN OVERLAYS (2 TO 5 ASSETS)", "多标的相对收益叠加对比 (2–5 只标的)"],
  ["Rebased-to-100 Total Return, Relative Strength Ratio & Pairs Z-Score", "归一化收益对比、相对强弱比率与配对 Z-Score"],
  ["Compare the active security against benchmarks, sector peers, ETFs, mutual funds, or crypto over an identical overlapping date window", "在统一重叠交易窗口内对比标的与基准指数、同行龙头、ETF、基金或数字资产"],
  ["Add tickers (e.g. SPY, QQQ, MSFT)...", "输入代码对比（如 SPY, QQQ, MSFT）..."],
  ["Compare", "开始对比"],
  ["Rebased 100", "归一化 100"],
  ["Relative Ratio", "相对强弱比"],
  ["QUICK OVERLAYS:", "快捷对比："],
  ["+ S&P 500 & Nasdaq 100", "+ 标普500 与 纳指100"],
  ["+ Top Live Sector Peers", "+ 同行业龙头对比"],
  ["+ Macro (SPY · Gold · Bonds)", "+ 宏观基准 (SPY·黄金·美债)"],
  ["Aligned Return", "同窗口收益"],
  ["Corr vs Primary", "与主标的相关性"],
  ["Beta vs Primary", "相对 Beta"],
  ["LIVE RELATIVE VALUATION & OPERATING BENCHMARK", "同行实时估值与经营对标"],
  ["Sector Peer Comparison — ", "同行业对比 — "],
  ["Live Peers", "实时同行"],
  ["Dynamically discovered same-sector securities — click headers to sort, click any row to inspect", "动态匹配同行业可比标的 — 点击表头排序，点击任意行进入研报"],
  ["10 Quantitative Factor Disciplines on ", "10 大量化因子框架评分 — "],
  ["Evaluated across 10 pure mathematical factor frameworks", "基于 10 套纯数学量化因子体系综合评估"],
  ["Open Live SEC 13F & Factor Hub", "打开机构 13F 与因子中心"],
  ["SEC FORM 4 EXECUTIVE & DIRECTOR TRANSACTIONS", "SEC Form 4 高管与董事内部人交易"],
  ["90-Day Open-Market Insider Flow", "近 90 天高管与董事公开市场买卖"],
  ["Parsing latest SEC Form 4 XML filings...", "正在解析最新 SEC Form 4 XML 申报..."],
  ["Insider & Role", "内部人及职务"],
  ["REVERSE SEC FORM 13F-HR INSTITUTIONAL HOLDERS", "SEC Form 13F-HR 反向机构持仓查询"],
  ["Recent Institutional 13F Filers Reporting ", "近期 13F 报告中持有该标的的机构 — "],
  ["Click any institution to open its full live SEC 13F-HR portfolio", "点击任意机构查看其完整实时 13F 持仓组合"],
  ["Institutional Manager", "机构管理人"],
  ["PRIMARY REGULATORY DISCLOSURES & DECODED 8-K ITEMS", "官方监管公告与 8-K 重大事件解码"],
  ["Live SEC EDGAR Filings (", "SEC EDGAR 实时官方公告 ("],
  ["All Filings", "全部公告"],
  ["10-K / 10-Q", "年报 / 季报"],
  ["8-K Events", "8-K 重大事件"],
  ["Form 4 / 13D", "内部人 / 举牌"],
  ["Form", "表格类型"],
  ["Filing Date", "披露日期"],
  ["Report Period", "报告期"],
  ["Decoded Disclosure Category & 8-K Items", "公告分类与 8-K 事件解码"],
  ["EDGAR Document", "官方原文"],
  ["Open Filing", "查看原文"],
  ["Price Drops Below ($)", "价格跌破 ($)"],
  ["Price Rises Above ($)", "价格突破 ($)"],
  ["RSI(14) Oversold Below", "RSI(14) 超卖低于"],
  ["RSI(14) Overbought Above", "RSI(14) 超买高于"],
  ["Forward P/E Below (x)", "预期 P/E 低于 (倍)"],
  ["20D Resistance Breakout", "突破 20 日阻力位"],
  ["20D Support Breakdown", "跌破 20 日支撑位"],
  ["Buy / Accumulate Thesis", "买入 / 建仓逻辑"],
  ["Hold / Quarterly Review", "持有 / 季度复盘"],
  ["Trim / Exit Rationale", "减仓 / 止盈止损理由"],
  ["Watchlist Research Note", "自选研究笔记"],
  ["THRESHOLD", "触发阈值"],
  ["NOTE (OPTIONAL)", "备注（可选）"],
  ["TARGET FAIR VALUE ($)", "目标公允价 ($)"],
  ["THESIS HEADLINE", "投资逻辑标题"],
  ["Save Alert", "保存预警"],
  ["Save to Decision Journal", "保存至投资日志"],

  // ==================== TRADE COACH (/coach) & PSYCHOLOGY.RS ====================
  ["TRADE SYNC & BEHAVIORAL COACHING", "券商账单同步与交易心理教练"],
  ["Trade Coach — Brokerage Sync & AI Trading Psychology Audit", "交易教练 — 券商账单导入与 AI 交易行为心理诊断"],
  // Split hero <p> fragments (trimmed — translatePhrase trims before lookup!)
  ["Import official trade history CSVs from", "支持直接导入"],
  ["(TFSA/RRSP/FHSA, CAD/USD, TSX", "（支持 TFSA/RRSP/FHSA、加元/美元及 TSX"],
  ["),", "）、"],
  ["Questrade, IBKR, Fidelity, Schwab, Robinhood, Webull & Coinbase", "Questrade、IBKR、Fidelity、Schwab、Robinhood、Webull 与 Coinbase"],
  ["with automatic deduplication. Measure your exact", "官方交易记录 CSV 并自动去重，结合真实历史 K 线精准量化你的"],
  ["Disposition Effect, Revenge Tilt, FOMO Chasing, MAE/MFE Capture, and Post-Exit Regret", "处置效应、报复性交易、追高 FOMO、浮盈捕获率 (MFE) 及卖出后悔度"],
  ["against real historical market candles.", "。"],
  ["Supports fractional shares, TFSA/RRSP/FHSA, CAD/USD, TSX", "支持碎股、TFSA/RRSP/FHSA、加元/美元、TSX"],
  ["tickers, buys, sells & dividends", "标的、买卖及股息记录"],
  ["Track real tax-lot holdings with", "追踪真实税务批次持仓，计算"],
  ["cost basis, ST/LT capital gains & Tax-Loss Harvesting", "成本价、长短期资本利得与税务亏损收割"],
  [", optimize baskets on the", "，在"],
  ["Ledoit-Wolf Efficient Frontier", "Ledoit-Wolf 有效前沿"],
  [", replay", "上优化资产权重，回放"],
  ["actual 2000/2008/2020/2022 crises", "真实 2000/2008/2020/2022 金融危机"],
  [", and model", "并模拟"],
  ["5–30Y DRIP income", "5–30 年 DRIP 股息复利"],
  ["Batch-scans live-discovered", "实时批量扫描全市场"],
  ["SEC-listed equities, open-end mutual funds, exchange-traded funds, and high-volume digital assets", "美股上市股票、共同基金、ETF 与高流动性数字资产"],
  ["on risk-adjusted momentum, Wilder RSI/ADX, Anis-Lloyd Hurst, Bollinger Squeeze, and valuation multiples.", "，综合评估风险调整动量、Wilder RSI/ADX、Hurst 指数、布林带压缩及估值倍数。"],
  ["AI Trading Psychology Coach — Grounded strictly in your audited Disposition Ratio, Tilt Clusters, FOMO RSI entries & MAE/MFE metrics", "AI 交易心理教练 — 严格基于您实测的处置效应比、报复性交易集群、追高 RSI 及 MAE/MFE 指标"],
  ["Grounded Equity & Fund Research Synthesis — Verified directly against live OHLCV technicals, observed fundamentals, and news catalysts", "个股与基金综合研报 — 严格核验实时 K 线技术面、实测基本面与新闻催化"],
  ["Portfolio Risk Budget, MCTR & Crisis Stress Co-Analyst — Audits Capital Weight % vs. Marginal Risk Contribution %, correlation reduction, and crisis stress scenarios", "组合风险预算与压力测试分析 — 对比资金权重与边际风险贡献 (MCTR)、相关性降波及危机情景"],
  ["No Investment Journal entries yet. Click \"+ Thesis\" on any Ticker Dossier to track thesis-vs-execution discipline.", "暂未记录投资日志。在任意个股研报页点击「+ 投资笔记」，即可追踪投资逻辑与实际执行的一致性。"],
  ["Log thesis notes on any Ticker Dossier to track thesis-vs-execution alignment.", "在任意个股研报页记录投资逻辑，即可自动核对知行合一情况。"],
  ["Discipline Score", "纪律评分"],
  ["Win Rate / Profit Factor", "胜率 / 盈亏比"],
  ["Revenge / Tilt Trades", "报复 / 情绪交易"],
  ["FOMO Chased Entries", "高位追涨 (FOMO)"],
  ["Active vs Zero-Churn Hold", "主动交易 vs 零折腾持有"],
  ["Disposition Ratio", "处置效应比"],
  ["Equities, Mutual Funds, ETFs & Crypto", "股票、共同基金、ETF 与数字资产"],
  ["ADX trend floor + positive macro alignment", "ADX 趋势达标且站稳长期均线"],
  ["Bollinger Bandwidth compression coils", "布林带宽度收窄蓄势待突破"],
  ["Active entry, squeeze, or oversold triggers", "处于入场、压缩蓄势或超卖触发区"],
  ["LIVE UNIVERSE COHORT (STRATIFIED ACROSS 650+ EQUITIES, ETFS, FUNDS & DIGITAL ASSETS)", "实时全市场分组（覆盖 650+ 股票、ETF、基金与数字资产）"],
  ["Squeeze Coils", "波动率压缩"],
  ["Oversold Z <= -1.3", "超卖 Z <= -1.3"],
  ["Persistent H >= 0.56", "强趋势 H >= 0.56"],
  ["GARP (PEG <= 1.6, ROE >= 12%)", "成长价值 GARP (PEG<=1.6, ROE>=12%)"],
  ["Income Yield >= 2.0%", "高股息 >= 2.0%"],
  ["Filter symbol/name...", "按代码或名称筛选..."],
  ["Sector Peer Comparison —", "同行业对比 —"],
  ["10 Quantitative Factor Disciplines on", "10 大量化因子框架评分 —"],
  ["Recent Institutional 13F Filers Reporting", "近期 13F 报告中持有该标的的机构 —"],
  ["Live SEC EDGAR Filings (", "SEC EDGAR 实时官方公告 ("],
  ["52W Low:", "52周低点:"],
  ["52W High:", "52周高点:"],
  ["Models are discovered dynamically from Google AI Studio", "模型实时发现自 Google AI Studio"],
  ["— zero hardcoded stale model IDs and $0.00 cost.", "— 零硬编码过期模型且完全免费。"],
  ["Canadian ACB", "加拿大 ACB 成本"],
  ["US FIFO", "美国 FIFO 先进先出"],
  ["Sync to Portfolio", "同步至投资组合"],
  ["Import Broker CSV", "导入券商 CSV"],
  ["Psychology Audit & AI Coach", "心理诊断与 AI 教练"],
  ["Audited Trade Ledger & Emotions", "交易审计台账与情绪标签"],
  ["GET STARTED IN 30 SECONDS — ZERO PASSWORDS REQUIRED", "30 秒快速开始 — 无需提供任何券商密码"],
  ["Drop Your Official Wealthsimple or Brokerage Activity CSV", "上传 Wealthsimple 或其他券商官方交易账单 CSV"],
  [
    "Your trade history is parsed directly in your browser with automatic duplicate detection and synced securely to your account when signed in. Every buy and sell is cross-checked against real historical OHLCV market candles to compute exact RSI(14) entry chasing, intra-trade MAE/MFE, and 30-day post-exit regret.",
    "交易账单直接在本地浏览器解析并自动去重，登录后加密同步至您的账户。每笔买卖均与真实历史 K 线比对，精确测算追高 RSI(14)、持仓期间最大浮盈/回撤 (MFE/MAE) 及平仓后 30 日走势。",
  ],
  ["Import Wealthsimple / Broker CSV", "导入 Wealthsimple / 券商 CSV"],
  ["Behavioral Archetype", "交易心理画像"],
  ["Auditing trade history against live historical OHLCV candles...", "正在结合历史 K 线审计您的全部成交记录..."],
  ["Ready", "就绪"],
  ["Re-Run Market Candle Audit", "重新执行历史K线回溯审计"],
  ["Closed Trades & Win Rate", "已平仓笔数与胜率"],
  ["Total Net P&L (Realized + Open)", "总净盈亏（已实现 + 浮盈亏）"],
  ["Disposition Hold Ratio", "处置效应持仓比"],
  ["Avg MFE Capture / MAE", "平均最大浮盈捕获 / 回撤"],
  ["Active vs. Zero-Churn Hold", "主动交易 vs 零折腾持有"],
  ["Fees Paid & Dividends", "累计手续费与分红"],
  ["Losers vs Winners hold days", "亏损单 vs 盈利单平均持仓天数"],
  ["Intra-trade path efficiency", "持仓路径利润捕获效率"],
  ["Counterfactual buy-and-hold", "零折腾买入持有对照收益"],
  ["REALIZED P&L CURVE VS. ZERO-CHURN COUNTERFACTUAL", "已实现累计盈亏曲线 vs 零折腾持有基准"],
  ["Behavioral Equity Curve & Pattern Markers", "交易行为资金曲线与心理模式标记"],
  ["Green = Disciplined · Amber = Early Cut / FOMO · Red = Tilt / Baghold / Panic", "绿色 = 严格纪律 · 琥珀 = 过早止盈/追高 · 红色 = 报复/死扛/恐慌"],
  ["Hover any trade dot to inspect cumulative realized P&L & behavioral pattern", "悬停任意成交圆点，查看累计已实现盈亏与心理模式标签"],
  ["MONTHLY CONSISTENCY & STREAK HEATMAP", "月度交易一致性与盈亏热力图"],
  ["Monthly Realized P&L Calendar", "月度已实现盈亏日历"],
  ["Track consistency, win rate, and top contributor across each active trading month", "按月追踪盈亏稳定性、胜率与当月最大贡献标的"],
  ["QUANTITATIVE BEHAVIORAL BIAS DIAGNOSTICS", "量化交易心理偏差诊断"],
  ["6 Audited Psychological Habits & Estimated Dollar Leakage", "6 大交易心理偏差审计与估算资金漏损"],
  ["Each bias is computed deterministically from your exact fills, holding periods, and historical RSI / SMA / MAE / MFE market bars", "每项偏差均基于您的精确成交价、持仓天数及历史 RSI / 均线 / MAE / MFE 实盘 K 线确定性计算"],
  ["Personalized Pre-Trade Guardrail Rules", "个性化盘前交易纪律护栏"],
  ["Actionable discipline rules tailored to your measured behavioral leaks", "针对您实测心理漏洞量身定制的可执行交易纪律"],
  ["Thesis-vs-Action Drift Audit", "投资逻辑与实际执行偏离审计"],
  ["Cross-checking your written Investment Journal plans against real synced executions", "将您写下的投资日志计划与真实券商成交记录逐笔核对"],
  ["Open Journal", "打开投资日志"],
  ["WHERE YOUR REAL EDGE LIVES", "盈利优势归因分析"],
  ["Performance & Expectancy Attribution Matrix", "分维度交易胜率与期望收益矩阵"],
  ["Isolate which holding horizons, weekdays, tax accounts, and emotional states make or lose money", "精准拆解不同持仓周期、星期、账户类型与情绪状态下的真实盈利能力"],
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

  // 8 Trader Archetypes (psychology.rs)
  ["Long-Term Accumulator (Zero Closed Churn)", "长期定投积累型（零频繁卖出）"],
  ["Disciplined Process Executor", "高纪律系统执行型"],
  ["Premature Profit-Taker / Loss Holder", "过早止盈 / 死扛亏损型"],
  ["Post-Loss Tilt Re-Entrant", "亏损后情绪追单型 (Tilt)"],
  ["Breakout FOMO Chaser", "突破追高型 (FOMO)"],
  ["Volatility-Sensitive Capitulator", "波动敏感恐慌割肉型"],
  ["High-Churn Active Rotator", "高频过度轮动交易型"],
  ["Developing Systematic Investor", "成长中的系统化投资者"],

  // 6 Behavioral Bias Titles (psychology.rs)
  ["Disposition Effect (Cut Winners / Hold Losers)", "处置效应（过早止盈 / 死扛亏损）"],
  ["Revenge Trading & Post-Loss Tilt", "报复性交易与亏损后情绪失控 (Tilt)"],
  ["FOMO & Chasing Overextended Rallies", "FOMO 情绪与高位追涨"],
  ["Panic Selling & Post-Exit Regret", "恐慌割肉与平仓后踏空遗憾"],
  ["Overtrading vs. Zero-Churn Buy & Hold", "过度交易 vs 零折腾买入持有"],
  ["Position Sizing & Falling-Knife Discipline", "仓位一致性与逆势摊平纪律"],

  // Coaching Rules & Guardrails (psychology.rs)
  [
    "Healthy asymmetry — winners are allowed sufficient room relative to losing exits.",
    "盈亏持仓结构健康 — 盈利单获得了充足的利润奔跑空间。",
  ],
  [
    "Enforce a mandatory 48-hour cooling-off rule after any closed loss and cap next-trade size at 75% of baseline notional.",
    "任何亏损平仓后强制执行 48 小时冷静期，并将下一笔交易仓位上限压缩至常规仓位的 75%。",
  ],
  [
    "No statistically harmful post-loss revenge clustering detected.",
    "未检测到显著的亏损后报复性连续下单集群。",
  ],
  [
    "Stage limit alerts inside the Researcher Accumulation Band instead of market-buying when RSI(14) >= 68 or >12% above 50D SMA.",
    "在研报“分批吸筹区间”提前设置限价预警，避免在 RSI(14) >= 68 或高于 50 日均线 12% 以上时市价追高。",
  ],
  [
    "Entry timing shows disciplined restraint against chasing parabolic spikes.",
    "入场时机保持良好克制，未盲目追涨暴涨脉冲。",
  ],
  [
    "Pre-define thesis invalidation stops BEFORE entering; avoid panic liquidating at RSI <= 35 unless fundamentals broke.",
    "入场前预先设定逻辑失效止损线；除非基本面恶化，否则避免在 RSI <= 35 极度超卖区恐慌清仓。",
  ],
  [
    "Exits rarely occur at panic-oversold capitulation troughs.",
    "极少在超卖恐慌底部情绪化割肉离场。",
  ],
  [
    "Active churn lagged simply holding your own original buys — separate a Core Long-Term sleeve (no short-term selling) from a capped <=15% Tactical sleeve.",
    "频繁交易收益落后于原地持有原始仓位 — 建议拆分“长期核心仓”（禁止短线卖出）与不超过 15% 的“战术机动仓”。",
  ],
  [
    "Active timing & risk exits added value or tracked efficiently against zero-churn holding.",
    "主动择时与风险止损创造了正超额收益，或与零折腾持有相比保持了高效率。",
  ],
  [
    "Standardize initial position sizing via ATR Risk Parity (equal dollar risk per stop) and forbid averaging down below the 120-day moving average.",
    "使用 ATR 风险平价统一初始仓位（单笔止损等额风险），严禁在股价跌破 120 日均线下方逆势加仓摊平。",
  ],
  [
    "Position sizing remains consistent without reckless martingale escalation.",
    "仓位管理保持一致，未出现失控的亏损加倍补仓行为。",
  ],
  [
    "Maintain pre-trade thesis notes in your Investment Journal before every new entry and review monthly MFE capture.",
    "每次新开仓前在投资日志中写明买入与止损逻辑，并按月复盘最大浮盈捕获率 (MFE)。",
  ],

  // Hold Horizons & Weekdays (psychology.rs)
  ["Swing (< 5D)", "短线波段 (< 5天)"],
  ["Short-Term (5–30D)", "短期持有 (5–30天)"],
  ["Intermediate (30–180D)", "中期波段 (30–180天)"],
  ["Core Long-Term (> 180D)", "长期核心 (> 180天)"],
  ["Mon", "周一"],
  ["Tue", "周二"],
  ["Wed", "周三"],
  ["Thu", "周四"],
  ["Fri", "周五"],
  ["Sat", "周六"],
  ["Sun", "周日"],

  // Behavior Tag Badges & Emotion Tags (coachPage.js / brokerImporter.js)
  ["FOMO Chase", "高位追涨"],
  ["Revenge / Tilt", "情绪/报复交易"],
  ["Early Profit Cut", "过早止盈"],
  ["Loss Baghold", "死扛亏损"],
  ["Panic Exit", "恐慌割肉"],
  ["Falling Knife Add", "逆势接飞刀加仓"],
  ["Disciplined", "严格纪律"],
  ["Untagged", "未标记"],
  ["Calm / Planned", "冷静 / 按计划执行"],
  ["FOMO / Chasing", "追高 / 怕踏空 (FOMO)"],
  ["Anxious / Fear", "焦虑 / 恐慌"],
  ["Impatient / Bored", "缺乏耐心 / 手痒"],
  ["Overconfident", "过度自信"],
  ["FOMO", "追高"],
  ["Tilt", "报复单"],
  ["Early Cut", "早止盈"],
  ["Baghold", "死扛"],
  ["Panic", "恐慌"],

  // Trade Coach Tab 2 & Tab 3
  ["SAFE OFFICIAL EXPORTS — ZERO BROKER PASSWORDS SHARED", "官方账单安全导入 — 绝不索取任何券商密码"],
  ["Supported Brokerage Connectors (Auto-Detect)", "支持的券商格式（自动识别）"],
  ["Click a broker to view exact export instructions — re-importing skips duplicates automatically", "点击任意券商查看官方导出步骤 — 重复导入将自动跳过已有记录"],
  ["DRAG & DROP OR PASTE CSV", "拖拽上传或直接粘贴 CSV"],
  ["Upload Official Activity / Trade History CSV", "上传官方交易流水 / 历史账单 CSV"],
  ["Supports fractional shares, TFSA/RRSP/FHSA, CAD/USD, TSX ", "支持碎股、TFSA/RRSP/FHSA、加元/美元、TSX "],
  [" tickers, buys, sells & dividends", " 标的、买卖及股息记录"],
  ["Broker Format", "券商账单格式"],
  ["Auto-Detect Broker Format", "自动识别券商格式"],
  ["Generic CSV", "通用 CSV 格式"],
  ["Default Account Label (if blank in CSV)", "默认账户标签（若 CSV 中为空）"],
  ["Click to choose CSV file or drag & drop here", "点击选择 CSV 文件，或直接拖拽到此处"],
  ["Parsed locally in your browser · Automatic SHA-256 duplicate prevention", "全程在浏览器本地解析 · SHA-256 自动防重复导入"],
  ["Or paste CSV text directly", "或直接粘贴 CSV 文本"],
  ["Preview Pasted CSV", "预览粘贴的 CSV"],
  ["Ready to import", "已就绪可导入"],
  ["Confirm & Sync Trades", "确认并同步交易记录"],
  ["Log Individual Trade Execution", "手动记录单笔成交"],
  ["Quickly record a fill with emotional state tag without exporting a full statement", "无需导出完整账单，快速记录单笔交易及当时情绪标签"],
  ["Quantity", "数量"],
  ["Fill Price", "成交价"],
  ["Execution Date", "成交日期"],
  ["Commission / Fee", "佣金 / 手续费"],
  ["Broker", "券商"],
  ["Emotional State at Entry/Exit", "下单时的情绪状态"],
  ["Currency", "币种"],
  ["Buy", "买入"],
  ["Sell", "卖出"],
  ["DRIP Reinvest", "股息再投资 (DRIP)"],
  ["Dividend", "股息分红"],
  ["Save Trade & Re-Analyze", "保存并重新诊断"],
  ["Synced Brokerage Sources", "已同步券商数据源"],
  ["Encrypted & synced across your signed-in devices", "已加密并跨设备同步至您的账户"],
  ["Stored locally on this device — sign in to sync across devices", "当前保存在本机浏览器 — 登录后可跨设备同步"],
  ["CLOSED ROUND-TRIP BEHAVIORAL AUDIT", "已平仓完整交易行为审计"],
  ["Every Closed Trade Scored with Entry RSI, MAE/MFE & +30D Post-Exit Drift", "逐笔评估每笔已平仓交易的入场 RSI、持仓 MAE/MFE 及平仓后 30 日走势"],
  ["Click any ticker to open its full Research Dossier · Filter by automatically detected behavioral tag", "点击任意代码直达个股研报 · 可按自动识别的行为标签筛选"],
  ["Entry -> Exit", "买入 -> 卖出"],
  ["Hold", "持仓"],
  ["Return", "收益率"],
  ["Entry RSI", "入场 RSI"],
  ["MAE / MFE (Cap%)", "回撤 / 浮盈 (捕获%)"],
  ["+30D Post-Exit", "平仓后30日"],
  ["Detected Patterns", "识别到的行为模式"],
  ["RAW SYNCED EXECUTIONS & EMOTIONAL STATE JOURNALING", "原始同步成交记录与情绪复盘标签"],
  ["Tag Your Mental State on Individual Fills", "为单笔成交标记当时心理状态"],
  ["Updating any fill's emotional tag immediately refreshes your Emotion Attribution table and AI Coach diagnosis", "修改任意成交的情绪标签将立即刷新情绪归因矩阵与 AI 教练诊断"],
  ["Broker / Acct", "券商 / 账户"],
  ["Qty", "数量"],

  // ==================== PORTFOLIO (/portfolio) ====================
  ["PORTFOLIO HUB / REAL HOLDINGS, OPTIMIZER & INCOME", "投资组合中心 / 真实持仓、前沿优化与股息复利"],
  ["Portfolio Holdings, Markowitz Frontier, Crisis Replay & DRIP Studio", "真实持仓追踪、马科维茨有效前沿、危机回放与 DRIP 复利实验室"],
  ["Factor Audit", "因子体检"],
  ["Run Solver", "运行优化求解"],
  ["Save Portfolio", "保存组合"],
  ["Optimizer, Frontier & Crisis Replay", "组合优化、有效前沿与危机回放"],
  ["Dividends & DRIP Income Lab", "股息分红与 DRIP 复利实验室"],
  ["+ Add Ticker", "+ 添加标的"],
  ["Hide Basket & Method Builder", "收起标的与算法配置"],
  ["Configure Basket & Methodology", "配置标的篮子与优化算法"],
  ["Live Discovered & SEC 13F Dynamic Basket Templates", "实时全市场与 13F 动态组合模板"],
  ["Selected Portfolio Constituents (2 to 10 Live Securities)", "已选组合成分标的（2 至 10 只实时证券）"],
  ["Add any live symbol...", "输入任意代码添加..."],
  ["Add Security", "添加标的"],
  ["Search Universe", "搜索全市场"],
  ["Equalize", "等权分配"],
  ["Apply Weights", "应用权重"],
  ["Rebalancing Schedule & Turnover Modeling", "再平衡周期与换手成本建模"],
  ["Monthly (21D)", "按月 (21交易日)"],
  ["Quarterly (63D)", "按季 (63交易日)"],
  ["5% Drift Band", "5% 偏离阈值"],
  ["Daily", "每日"],
  ["Optimization & Allocation Methodology", "资产配置与优化方法论"],
  ["Markowitz Max-Sharpe (Tangency)", "马科维茨最大夏普 (切点组合)"],
  ["Global Minimum-Variance", "全局最小方差组合"],
  ["Hierarchical Risk Parity (HRP)", "层次风险平价 (HRP)"],
  ["Inverse-Volatility Risk Parity", "反波动率风险平价"],
  ["Tail-Risk 95% CVaR Parity", "尾部风险 95% CVaR 平价"],
  ["Momentum-Tilted Risk Parity", "动量增强风险平价"],
  ["Equal-Weight Rebalanced (1/N)", "等权重再平衡 (1/N)"],
  ["Custom Target Weights", "自定义目标权重"],
  ["Active Strategy Sleeve Overlay", "叠加当前量化策略模型"],
  ["Portfolio Net Return", "组合净收益率"],
  ["Portfolio Excess Sharpe", "组合超额夏普比率"],
  ["Portfolio Volatility", "组合年化波动率"],
  ["Diversification Benefit", "分散化降波收益"],
  ["Portfolio Max Drawdown", "组合最大回撤"],
  ["Rebalances & Turnover Cost", "再平衡次数与换手成本"],
  ["Portfolio Cumulative Equity vs. 1/N Benchmark & Underwater Drawdown", "组合累计净值 vs 等权基准与水下回撤"],
  ["Markowitz Efficient Frontier & Risk-Return Scatter", "马科维茨有效前沿与风险收益散点"],
  ["Real Historical Crisis Replay & Forward Stress Tests", "真实历史金融危机回放与压力测试"],
  ["ACTIONABLE ORDER GENERATOR", "可执行调仓清单生成器"],
  ["Exact Rebalance Trade Sheet (Target Capital → Exact Shares to Buy / Sell)", "精准调仓买卖清单（目标资金 → 精确买卖股数）"],
  ["TARGET CAPITAL ($)", "目标资金 ($)"],
  ["Weighted Portfolio Fundamentals & Effective Diversification", "组合加权基本面与有效分散度"],
  ["Constituent Capital Weight vs. Marginal Risk Contribution (MCTR)", "成分资金权重 vs 边际风险贡献 (MCTR)"],
  ["Cross-Asset Pearson Correlation Matrix", "跨资产皮尔逊相关性矩阵"],
  ["Total Market Value", "总持仓市值"],
  ["Total Unrealized P&L", "总未实现盈亏"],
  ["Record Buy, Sell, or DRIP Tax Lot", "录入买入 / 卖出 / DRIP 持仓批次"],
  ["Import CSV Lots", "批量导入 CSV"],
  ["Send Real Weights to Optimizer & Crisis Replay", "将真实持仓权重载入优化与危机回放"],
  ["Add Tax Lot", "添加持仓记录"],
  ["Consolidated Holdings, Cost Basis & Capital Gains Tax Status", "汇总持仓、成本价与长短期税务状态"],
  ["Tax-Loss Harvesting Scanner & 30-Day Wash-Sale Guard", "税务亏损收割扫描器与 30 日洗售防线"],
  ["Recorded Tax-Lot Ledger", "已记录持仓批次台账"],
  ["Dividend Reinvestment (DRIP) & Dollar-Cost Averaging Wealth Lab", "股息再投资 (DRIP) 与月度定投复利实验室"],
  ["Starting Capital ($)", "初始本金 ($)"],
  ["Monthly DCA Contribution ($)", "每月定投金额 ($)"],
  ["Starting Dividend Yield (%)", "初始股息率 (%)"],
  ["Annual Dividend Growth (%)", "年度股息增长率 (%)"],
  ["Annual Price Appreciation (%)", "年化股价涨幅 (%)"],
  ["Compounding Horizon (Years)", "复利年限 (年)"],
  ["Dividend Tax Drag (%)", "股息税率 (%)"],
  ["Final Value (With DRIP)", "复利终值（含 DRIP）"],
  ["Final Annual Dividends", "期末年度股息"],
  ["Final Yield-on-Cost", "期末成本股息率 (YoC)"],
  ["Total Contributed", "累计投入本金"],

  // ==================== SCREENER, 13F, IDEAS, WORKSPACE, QUANT & AUTH ====================
  ["ADVANCED & QUANT / LIVE FACTOR SCREENER", "进阶与量化 / 实时多因子选股器"],
  ["Live Cross-Sectional Multi-Factor Screener & AI Rule Query", "全市场实时多因子选股与 AI 自然语言筛选"],
  ["Export CSV", "导出 CSV"],
  ["Scan Live Universe", "扫描全市场标的"],
  ["Apply AI Filter", "执行 AI 筛选"],
  ["Clear All Rules", "清除全部条件"],
  ["Securities Scanned", "已扫描标的数"],
  ["Trending Bull Regimes", "多头趋势标的"],
  ["Volatility Squeeze Setups", "波动率压缩蓄势"],
  ["Actionable Alpha Signals", "可操作信号数"],
  ["AI SCREENER", "AI 智能选股"],
  [
    "Describe any screen in plain English (e.g. 'low volatility tech compounders with ROE > 18% and P/E under 28' or 'oversold dividend stocks')...",
    "用中文或英文直接描述选股条件（例如：“低波动科技股 ROE > 18% 且 P/E 低于 28” 或 “超卖高股息股”）...",
  ],
  ["Broad Multi-Cap (70)", "全市场多市值 (70)"],
  ["Mid-Cap Specialists (No Mega-Caps)", "中盘精选（不含巨头）"],
  ["Emerging Growth", "新兴成长股"],
  ["ETFs, Funds & Bonds", "ETF、基金与债券"],
  ["Active 13F Holdings", "当前 13F 机构持仓"],
  ["Overview", "总览"],
  ["Valuation", "估值"],
  ["Technicals", "技术面"],
  ["All Columns", "全部列"],
  ["All Signals", "全部信号"],
  ["Actionable", "仅看可操作"],

  ["INVESTOR HUB / LIVE SEC EDGAR FORM 13F-HR EXPLORER & 10 FACTOR DISCIPLINES", "投研中心 / SEC EDGAR 13F-HR 机构持仓与 10 大量化因子"],
  ["Live Institutional SEC 13F Filings, QoQ Position Changes & 10 Factor Disciplines", "实时机构 SEC 13F 持仓、季度调仓变动与 10 大因子纪律"],
  ["Change Active Ticker", "切换当前标的"],
  ["10-Discipline Portfolio Audit", "组合 10 大因子审计"],
  ["Search SEC EDGAR", "检索 SEC EDGAR"],
  ["← Prev Page", "← 上一页"],
  ["Next Page →", "下一页 →"],
  ["Pin Institution", "收藏该机构"],
  ["Pinned Institution", "已收藏机构"],
  ["Official SEC Filing", "SEC 官方原文"],
  ["Load Top Holdings into Portfolio", "将重仓股载入组合"],
  ["Rescan", "重新扫描"],
  ["Load Top Matches into Portfolio", "将匹配标的载入组合"],
  ["All Live 13F Filers", "全部最新 13F 机构"],
  ["Global Asset Managers", "全球大型资管"],
  ["Multi-Strategy & Hedge Funds", "多策略与对冲基金"],
  ["Quantitative & Systematic", "量化与系统化基金"],
  ["Pensions & Sovereign Boards", "养老金与主权基金"],
  ["Endowments & Foundations", "大学捐赠与基金会"],
  ["Banks & Insurance", "银行与保险机构"],
  ["Wealth & Family Offices", "财富管理与家族办公室"],
  ["Venture & Sector Specialists", "创投与行业专家"],
  ["13F-HR/A Restatements", "13F-HR/A 修订报告"],
  ["Latest Filed", "最新披露"],
  ["Top Equity Book", "核心股票持仓"],
  ["QoQ New Buys", "季度新建仓"],
  ["Sold Out Exits", "季度已清仓"],
  ["Options Overlay", "期权持仓"],
  ["All QoQ", "全部变动"],
  ["New Buys", "新建仓"],
  ["Added", "增持"],
  ["Trimmed", "减持"],
  ["Unchanged", "持平"],
  ["NEW BUY", "新建仓"],
  ["UNCHANGED", "持平"],
  ["100% SOLD OUT", "已清仓"],

  ["DISCOVER / 12-SECTOR LIVE MARKET IDEAS", "市场发现 / 12 大板块实时机会雷达"],
  ["Live Multi-Asset & Cross-Sector Opportunity Radar", "多资产与跨行业实时投资机会雷达"],
  ["Refresh 12-Sector Scan", "刷新 12 板块扫描"],
  ["All Categories", "全部分类"],
  ["Industrials, Energy & Real Assets", "工业、能源与实物资产"],
  ["Bonds, Commodities & Funds", "债券、商品与基金"],
  ["24/7 Digital Assets", "24/7 数字资产"],

  ["PERSONAL WORKSPACE & WATCHLISTS", "个人工作台与自选管理"],
  ["Watchlists, Saved Portfolios & Investor Preferences", "自选股分组、已保存组合与投资偏好设置"],
  ["AI Trade Coach", "AI 交易教练"],
  ["Export JSON", "导出 JSON"],
  ["Import JSON", "导入 JSON"],
  ["Profile & Security", "账户与安全"],
  ["Sign In to Sync Devices", "登录以跨设备同步"],
  ["Default Experience & Risk Preferences", "默认体验与风控偏好"],
  ["Save Preferences", "保存偏好设置"],
  ["Named Watchlists", "自定义自选分组"],
  ["Copy Active Bar", "复制当前顶栏"],
  ["Save Watchlist", "保存自选列表"],
  ["Price & Technical Alerts", "价格与技术指标预警"],
  ["Add Alert", "添加预警"],
  ["Investment Thesis & Decision Journal", "投资逻辑与决策复盘日志"],
  ["Log Note", "记录笔记"],
  ["Saved DCF Valuation Snapshots", "已保存的 DCF 估值快照"],
  ["Saved Multi-Asset Portfolios", "已保存的多资产组合"],
  ["Open in Studio", "在组合中打开"],
  ["Saved Quant Backtest Snapshots", "已保存的量化回测快照"],
  ["Open in Quant Lab", "在量化终端打开"],

  // Quant Lab (Terminal, Research, Broker, Audit) & Auth
  ["Show Parameters", "展开参数面板"],
  ["Hide Parameters", "隐藏参数面板"],
  ["Investor Dossier", "返回个股研报"],
  ["Save Snapshot", "保存快照"],
  ["Panels & Export", "面板与导出"],
  ["Execute Backtest", "运行量化回测"],
  ["PURE QUANT LAB / WALK-FORWARD & ALPHA", "纯量化实验室 / 步进优化与超额收益"],
  ["Walk-Forward Optimizer, Friction Attribution & 8-Strategy Matrix", "步进优化器、摩擦成本归因与 8 策略矩阵"],
  ["Change Security", "切换标的"],
  ["Run 8-Model Matrix", "运行 8 模型对比"],
  ["Run 54-Grid Optimizer", "运行 54 组网格步进优化"],
  ["Apply & Open Terminal", "应用并在终端打开"],
  ["Open in Terminal", "在终端打开"],
  ["PURE QUANT LAB / FORWARD PAPER EXECUTION DESK", "纯量化实验室 / 前瞻模拟交易台"],
  ["Walk-Forward Paper Execution Desk (Stocks, ETFs, Funds & 24/7 Crypto)", "实时前瞻模拟交易台（美股、ETF、基金与 24/7 加密资产）"],
  ["Why & How Paper Broker Works", "模拟盘原理与使用说明"],
  ["Hide How It Works", "收起说明"],
  ["Pick Any Security", "切换任意标的"],
  ["Start Forward Broker", "启动模拟交易"],
  ["Pause Broker", "暂停模拟交易"],
  ["Step +1 Bar", "单步推进 +1 根K线"],
  ["Flatten", "一键平仓"],
  ["Save Ledger", "保存账本"],
  ["Reset Desk", "重置模拟台"],
  ["Market Buy (Spot)", "市价买入"],
  ["Market Sell / Close", "市价卖出 / 平仓"],
  ["PURE QUANT LAB / ENGINE AUDIT", "纯量化实验室 / 引擎不变量校验"],
  ["Automated Quantitative Engine Invariant Audit", "量化引擎数学不变量自动化校验"],
  ["Export Audit Certificate", "导出校验报告"],
  ["Run Live Invariant Audit", "重新运行实时校验"],
  ["Industry-Standard Invariant Verification", "行业标准数学不变量校验"],
  ["Invariant Specification", "不变量规格说明"],
  ["Measured Proof", "实测验证结果"],
  ["Standard Requirement", "行业标准要求"],
  ["ACCOUNT & DEVICE SYNC", "账户与跨设备同步"],
  ["Sign in to OxideQuant", "登录 OxideQuant"],
  ["Continue with Google", "使用 Google 一键登录"],
  ["Continue with GitHub", "使用 GitHub 一键登录"],
  ["OR CONTINUE WITH EMAIL", "或使用邮箱登录"],
  ["Create Account", "注册新账户"],
  ["Magic Link / Code", "免密邮件链接 / 验证码"],
  ["Email Address", "邮箱地址"],
  ["Password (minimum 6 characters)", "密码（至少 6 位）"],
  ["Sign In to Workspace", "登录并进入工作台"],
  ["Send 1-Click Magic Link & Code", "发送一键登录链接与验证码"],
]);

// Dynamic pattern rules (evaluated in order; supports recursive translation of embedded English phrases)
const ZH_PATTERNS = [
  // Trade Coach & Psychology dynamic strings (from psychology.rs + coachPage.js)
  [/^Connect & Import Brokers \((\d+) Fills\)$/, "连接并导入券商账单 ($1 笔成交)"],
  [/^(HEALTHY|HIGH LEAK|WATCH) · (\d+)$/, (_, sev, sc) => `${sev === "HEALTHY" ? "健康" : sev === "HIGH LEAK" ? "高漏损" : "需关注"} · ${sc}`],
  [/^Method: (ACB|FIFO)$/, "成本核算: $1"],
  [/^Basis: (ACB|FIFO)$/, "成本核算: $1"],
  [/^OHLCV Verified: (\d+\/\d+) Closed$/, "历史K线校验: $1 笔已平仓"],
  [/^Market Candles: (.+)$/, "历史K线校验: $1"],
  [
    /^Discipline Score (\d+)\/100 \(([A-F][+-]?)\) across (\d+) closed round-trips \(([\d.]+)% win rate, ([\d.]+)x PF\)\. Primary psychological leak: (.+) — (.+)\.$/,
    (_, sc, gr, n, wr, pf, leakTitle, leakMetric) =>
      `交易纪律评分 ${sc}/100 (${gr})，共审计 ${n} 笔已平仓交易（胜率 ${wr}%，盈亏比 ${pf}x）。首要心理漏损：${translatePhrase(leakTitle)} — ${translatePhrase(leakMetric)}。`,
  ],
  [
    /^Discipline Score (\d+)\/100 \(([A-F][+-]?)\) across (\d+) closed round-trips\.$/,
    "交易纪律评分 $1/100 ($2)，共审计 $3 笔已平仓交易。",
  ],
  [
    /^Analyzed (\d+) buy fills across (\d+) open positions \(([+-]?\$?[\d,.]+) unrealized P&L\)\. Close trades or import historical sells to unlock full Disposition Effect and MAE\/MFE attribution\.$/,
    "已分析 $1 笔买入成交，覆盖 $2 个当前持仓（未实现盈亏 $3）。导入历史卖出记录后可解锁完整处置效应与 MAE/MFE 归因。",
  ],
  [/^Audited (\d+) fills across (\d+) round-trips \((ACB|FIFO)\)\.$/, "已完成 $1 笔成交 / $2 组完整平仓审计 ($3)。"],
  [/^Verified live candles for (\d+)\/(\d+) symbols\.\.\.$/, "正在校对历史实盘 K 线 ($1/$2 个标的)..."],
  [/^Profit Factor: (∞|[\d.]+x) · Payoff ([\d.]+)x$/, "盈亏比: $1 · 均盈亏比 $2x"],
  [/^Realized (-?\$[\d,.]+) · Open (-?\$[\d,.]+)$/, "已实现 $1 · 持仓浮盈亏 $2"],
  [/^Losers ([\d.]+)d vs Winners ([\d.]+)d$/, "亏损单均值 $1天 vs 盈利单均值 $2天"],
  [/^(\d+)% Cap$/, "捕获 $1%"],
  [/^Avg Intra-Trade MAE: (-?[\d.]+)%$/, "持仓平均最大回撤 (MAE): $1%"],
  [/^Zero-Churn Hold: (-?\$[\d,.]+)$/, "零折腾持有对照: $1"],
  [/^Dividends: (-?\$[\d,.]+) \((\d+) payouts\)$/, "累计分红: $1（$2 次派息）"],
  [/^Estimated Behavioral Leak: (-?\$[\d,.]+)$/, "估算心理偏差资金漏损: $1"],
  [/^Losers held ([\d.]+)d vs Winners ([\d.]+)d \(([\d.]+)x ratio\)$/, "亏损单平均持仓 $1天 vs 盈利单 $2天（比率 $3x）"],
  [/^(\d+) tilt re-entries \((\d+)% win vs (\d+)% calm\)$/, "$1 笔亏损后情绪追单（胜率 $2% vs 冷静交易 $3%）"],
  [/^(\d+) chased buys \(RSI>=68 or >12% above 50D\)$/, "$1 笔高位追涨买入（RSI>=68 或超 50日线 12%）"],
  [/^(\d+) oversold exits · 30D post-loss drift ([+-]?[\d.]+%|N\/A)$/, "$1 笔超卖恐慌离场 · 平仓后 30日均值变动 $2"],
  [/^Active ([+-]\d+) vs Zero-Churn Hold ([+-]\d+) \(([+-]\d+) diff\)$/, "主动交易 $1 vs 零折腾持有 $2（差额 $3）"],
  [/^Size CV (\d+)% · (\d+) falling-knife adds$/, "仓位波动系数 $1% · $2 次破位逆势加仓"],
  [
    /^Avg Win ([+-][\d.]+)% vs Avg Loss (-?[\d.]+)% \(Payoff ([\d.]+)x\) · Captured (\d+)% of intra-trade MFE\.$/,
    "平均盈利 $1% vs 平均亏损 $2%（赔率 $3x）· 捕获持仓期间最大浮盈 (MFE) 的 $4%。",
  ],
  [
    /^Avg Win ([+-][\d.]+)% vs Avg Loss (-?[\d.]+)% \(Payoff ([\d.]+)x\)\.$/,
    "平均盈利 $1% vs 平均亏损 $2%（赔率 $3x）。",
  ],
  [
    /^Rapid <=48h or oversized entries after losses generated ([+-]?[\d.]+) net P&L; post-loss trade size is ([\d.]+)x post-win size\.$/,
    "亏损后 48 小时内急于返场或加码交易累计净盈亏 $1；亏损后平均仓位为盈利后的 $2 倍。",
  ],
  [
    /^FOMO entries won (\d+)% \(([+-]?[\d.]+) P&L\) compared to (\d+)% win rate on non-extended pullback buys\.$/,
    "高位追涨 (FOMO) 胜率仅 $1%（盈亏 $2），而回调非超买区买入胜率达 $3%。",
  ],
  [
    /^Estimated 30-day rebound left behind on oversold capitulation exits: (-?[\d.]+)\.$/,
    "超卖恐慌割肉后 30 天内错失的估算反弹金额：$1。",
  ],
  [/^10Y–2Y: ([+-]?\d+) bps \((Inverted|Normal)\)$/, (_, bps, st) => `10Y–2Y 利差: ${bps} bps (${st === "Inverted" ? "倒挂" : "正常"})`],
  [/^Updated (.+)$/, "更新于 $1"],
  [/^Rebalance: (\w+) · Horizon: (.+)$/, "再平衡: $1 · 周期: $2"],
  [/^Final Equity: (.+)$/, "期末净值: $1"],
  [/^Weighted Asset Vol: (.+)$/, "资产加权波动率: $1"],
  [/^Sortino: (.+) \| Calmar: (.+)$/, "索提诺: $1 | 卡玛: $2"],
  [/^95% Tail CVaR: (.+)$/, "95% 尾部风险 CVaR: $1"],
  [/^Turnover Friction: (.+)$/, "换手摩擦成本: $1"],
  [
    /^(\d+) total fills across (\d+) months incurred ([\d.]+) in commissions\/fees\.$/,
    "近 $2 个月累计 $1 笔成交，产生佣金与手续费合计 $3。",
  ],
  [
    /^Post-loss buy size averaged ([\d.]+)x post-win buy size; (\d+) repeat buys added to underwater losers below 120D SMA\.$/,
    "亏损后单笔买入规模为盈利后的 $1 倍；其中 $2 次在 120 日均线下方对浮亏仓位继续补仓。",
  ],
  [
    /^Use an ATR trailing stop on winners instead of taking fixed early profits, and cap losing holds before (\d+) days\.$/,
    "对盈利单采用 ATR 移动止损让利润奔跑（避免过早固定止盈），并将亏损持仓严格控制在 $1 天以内。",
  ],
  [/^Recorded a Buy thesis on ([A-Z0-9.\-]+) but subsequently sold shares — review whether thesis broke or emotions intervened\.$/, "曾为 $1 写下买入逻辑，但随后却执行了卖出 — 建议复盘是基本面逻辑破灭还是情绪干扰。"],
  [/^Executed buy fill\(s\) on ([A-Z0-9.\-]+) consistent with written buy thesis\.$/, "已按投资日志中的买入逻辑对 $1 执行了买入，知行合一。"],
  [/^Buy thesis logged for ([A-Z0-9.\-]+) with no synced fills yet\.$/, "已为 $1 记录买入逻辑，暂未同步到实际成交。"],
  [/^Executed trim\/sell on ([A-Z0-9.\-]+) matching written exit plan\.$/, "已按计划对 $1 执行减仓/止盈，知行合一。"],
  [/^Logged trim\/exit rationale on ([A-Z0-9.\-]+) but bought more shares instead\.$/, "曾记录 $1 的减仓/离场计划，但实际却反向加仓。"],
  [/^Trim note logged for ([A-Z0-9.\-]+); no synced sell yet\.$/, "已记录 $1 的减仓计划，暂未同步到卖出成交。"],
  [/^(\d+) synced execution\(s\) recorded on ([A-Z0-9.\-]+) around journal review\.$/, "在复盘日志前后，对 $2 共记录了 $1 笔成交。"],
  [/^Monitoring note on ([A-Z0-9.\-]+); no trades executed\.$/, "$1 处于观察笔记状态，暂无成交。"],
  [/^Detected (.+) — (\d+) new fill\(s\) ready to sync$/, "已识别 $1 — 检测到 $2 笔新成交待同步"],
  [/^(\d+) duplicate\(s\) skipped · (\d+) non-trade row\(s\) ignored \(deposits\/transfers\/headers\)$/, "自动跳过 $1 笔重复记录 · 忽略 $2 行非交易流水（出入金/转账/表头）"],
  [/^How to export from (.+) \((.+)\):$/, "如何从 $1 ($2) 导出官方 CSV 账单："],
  [/^(.+) · (\d+) fills$/, "$1 · $2 笔成交"],
  [/^Accounts: (.+) · Latest: (.*)$/, "账户: $1 · 最新: $2"],
  [/^Analyze My (\d+) Portfolio Lots$/, "分析我的 $1 笔持仓记录"],

  // AI Brief dynamic pills & headlines
  [/^Grounded: (\d+) Verified Metrics$/, "实盘核验：$1 项指标"],
  [/^Gemini Live · (.+)$/, "Gemini 实时 · $1"],
  [
    /^([A-F][+-]?) · (.+)$/,
    (_, gr, arch) => `${gr} · ${translatePhrase(arch)}`,
  ],
  [
    /^(.+) — (\d+)\/100 Discipline Score \((\d+) closed round-trips audited\)$/,
    (_, arch, sc, n) => `${translatePhrase(arch)} — 纪律评分 ${sc}/100（已审计 ${n} 笔已平仓交易）`,
  ],

  // Investor Hub & Wall Street Targets dynamic strings
  [/^Search ([\d,]+)\+ Live Securities$/, "搜索 $1+ 只实时标的"],
  [/^Industry-Standard Invariant Verification — (\d+\/\d+) Passed$/, "行业标准数学不变量校验 — $1 项通过"],
  [/^Wall St Avg: (\$[\d,.]+)( \([^)]+\))? · (\d+) Analysts$/, "华尔街均价: $1$2 · $3 位分析师"],
  [/^Next Earnings: (\d{4}-\d{2}-\d{2})(?: \((Today|in \d+d)\))?$/, (_, dt, cd) => `下次财报: ${dt}${cd ? ` (${cd === "Today" ? "今日" : cd.replace("in ", "").replace("d", "天后")})` : ""}`],
  [/^Ex-Div: (\d{4}-\d{2}-\d{2})(?: \((Today|in \d+d)\))?$/, (_, dt, cd) => `除息日: ${dt}${cd ? ` (${cd === "Today" ? "今日" : cd.replace("in ", "").replace("d", "天后")})` : ""}`],
  [/^(\d+) analysts(?: · Score ([\d.]+)\/5)?$/, (_, n, s) => `${n} 位分析师${s ? ` · 综合分 ${s}/5` : ""}`],
  [/^vs\.? Spot (\$[\d,.]+): ([+-]?[\d.]+%)$/, "较现价 $1：$2"],
  [/^(\d+) active targets(?: · Upd (.+))?$/, (_, n, u) => `${n} 份有效目标价${u ? ` · 更新 ${u}` : ""}`],
  [/^Strong Buy (\d+) · Buy (\d+) · Hold (\d+) · Sell (\d+) · Strong Sell (\d+)$/, "强买 $1 · 买入 $2 · 持有 $3 · 卖出 $4 · 强卖 $5"],
  [/^Low: (\$[\d,.]+)$/, "最低: $1"],
  [/^Avg: (\$[\d,.]+) \(Spot: (\$[\d,.]+)\)$/, "均价: $1 (现价: $2)"],
  [/^High: (\$[\d,.]+)$/, "最高: $1"],
  [/^YoY Growth: (.+)$/, "同比增速: $1"],
  [/^Period (.+) · (.+)$/, "周期 $1 · $2"],
  [/^(\d+)th Historical Percentile$/, "处于历史第 $1 百分位"],
  [/^(\d+)Y SEC XBRL anchor$/, "$1 年 SEC XBRL 财报锚定"],
  [
    /^([A-Z0-9.\-]+) trades at ([\d.]+)x (P\/E|P\/S|P\/FCF) \((\d+)th pct vs (\d+)Y median ([\d.]+)x\) — (Historically Discounted Zone|Historically Rich Premium|Mid-Cycle Fair Valuation Band)$/,
    (_, sym, cur, m, pct, yrs, med, zone) => {
      const zZh =
        zone === "Historically Discounted Zone"
          ? "处于历史低估折价区"
          : zone === "Historically Rich Premium"
          ? "处于历史高估溢价区"
          : "处于历史合理估值中枢";
      return `${sym} 当前 ${cur}x ${m}（位于近 ${yrs} 年第 ${pct} 分位，中位数 ${med}x）— ${zZh}`;
    },
  ],
  [/^5Y FCF CAGR: (.+)$/, "5年 FCF 复合增速: $1"],
  [/^Observed ratio coverage: (\d+)% \(strictly zero imputed ratios\)$/, "实测比率覆盖率: $1%（严格零估算填充）"],
  [/^Full History Loaded: (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}) \(([\d.]+) yrs · ([\d,]+) daily bars\)$/, "完整历史已载入: $1 至 $2（$3 年 · $4 根日线）"],
  [/^Prior 20D Support: (\$[\d,.]+) · Prior 20D Resistance: (\$[\d,.]+)$/, "前20日支撑: $1 · 前20日阻力: $2"],
  [/^Cleared prior (60-day|20-day) resistance at (\$[\d.]+) \(\+([\d.]+)% breakout\)$/, (_, w, px, pct) => `已向上突破前${w === "60-day" ? "60日" : "20日"}阻力位 ${px}（突破 +${pct}%）`],
  [/^Slipped -([\d.]+)% below prior (60-day|20-day) support floor \((\$[\d.]+)\)$/, (_, pct, w, px) => `跌破前${w === "60-day" ? "60日" : "20日"}支撑位 ${px}（-${pct}%）`],
  [/^Pressing within ([\d.]+)% of prior 20-day resistance \((\$[\d.]+)\)$/, "距前20日阻力位 $2 仅 $1%，正在测试突破"],
  [/^Holding \+([\d.]+)% above prior 20-day support floor \((\$[\d.]+)\)$/, "守稳于前20日支撑位 $2 上方 +$1%"],
  [/^Trading between (\$[\d.]+) support \(-([\d.]+)%\) and (\$[\d.]+) resistance \(\+([\d.]+)%\)$/, "运行于支撑位 $1 (-$2%) 与阻力位 $3 (+$4%) 之间"],
  [/^My Holdings, P&L & Tax-Loss \((\d+)\)$/, "我的真实持仓、盈亏与税务 ($1)"],
  [/^Top Equity Book \((\d+)\)$/, "核心股票持仓 ($1)"],
  [/^QoQ New Buys \(\+(\d+)\)$/, "季度新建仓 (+$1)"],
  [/^Sold Out Exits \(-(\d+)\)$/, "季度已清仓 (-$1)"],
  [/^Options Book \((\d+)\)$/, "期权持仓 ($1)"],
  [/^(\d+) Active$/, "$1 条生效中"],
  [/^(\d+) Notes$/, "$1 篇笔记"],
  [/^(\d+) Upcoming$/, "$1 项近期日程"],
  [/^ALERT TRIGGERED \((\d+)\)$/, "已触发预警 ($1)"],
  [/^Inspect ([A-Z0-9.\-]+)$/, "查看 $1"],
  [/^Manage Alerts$/, "管理预警"],
  [/^Dismiss$/, "忽略"],
  [/^(\d+) trd$/, "$1 笔"],
  [/^WR (\d+)% · Top (.+)$/, "胜率 $1% · 领涨 $2"],
  // Sortable table headers with trailing arrows
  [
    /^(.+) (↑|↓)$/,
    (_, base, arrow) => (ZH_EXACT.has(base) ? `${ZH_EXACT.get(base)} ${arrow}` : `${base} ${arrow}`),
  ],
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
    tag === "CANVAS" ||
    tag === "TEXTAREA"
  ) {
    return true;
  }
  if (el.closest?.("[data-no-i18n='1']")) return true;
  if (
    el.classList?.contains("news-card-title") ||
    el.classList?.contains("news-card-sum") ||
    el.classList?.contains("trig-sym")
  ) {
    return true;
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
  // Fast skip for pure tickers / numeric telemetry / symbols without lowercase prose
  if (!/[a-z]/.test(core) && !/^(HEALTHY|HIGH LEAK|WATCH|ALERT TRIGGERED|WR )/.test(core)) {
    return raw;
  }
  for (const [re, rep] of ZH_PATTERNS) {
    if (re.test(core)) {
      const out = typeof rep === "function" ? core.replace(re, rep) : core.replace(re, rep);
      return `${lead}${out}${trail}`;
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
