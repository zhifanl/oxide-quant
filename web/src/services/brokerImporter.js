/**
 * Universal Multi-Broker Trade History Smart Importer (100% Browser-Side, Zero Credential Sharing).
 * Auto-detects official CSV exports from:
 *   1. Wealthsimple (Custom Activity Statement CSV + Monthly Activity CSV — TFSA/RRSP/FHSA/Personal, CAD/USD, TSX .TO)
 *   2. Questrade (Account Activity CSV)
 *   3. TD Direct Investing (WebBroker / Easy Trade Activity CSV)
 *   4. RBC Direct Investing (Activity CSV)
 *   5. BMO InvestorLine (Transaction History CSV)
 *   6. Interactive Brokers (IBKR Activity Statement & Flex Query CSV)
 *   7. Fidelity (History CSV)
 *   8. Charles Schwab (Transactions CSV)
 *   9. Robinhood (Account Activity CSV)
 *  10. Webull (Orders CSV)
 *  11. Coinbase (Transaction History CSV)
 *  12. Generic Brokerage CSV fallback
 *
 * Computes deterministic SHA-256 deduplication hashes so re-importing a newer monthly export
 * appends only brand-new executions with zero duplicate rows.
 */

export const BROKER_EXPORT_GUIDES = [
  {
    id: "Wealthsimple",
    exportUrl: "https://my.wealthsimple.com/app/documents",
    region: "Canada",
    lotDefault: "acb",
    summary: "TFSA, RRSP, FHSA, Non-Registered & Crypto (CAD / USD / .TO)",
    steps: [
      "Open my.wealthsimple.com in a desktop browser (CSV export is web-only).",
      "Click your Profile icon -> Documents -> Generate document -> Custom activity statement.",
      "Select your investing account(s) and date range, then click Download CSV.",
      "Drop the downloaded CSV here — re-uploading newer months automatically skips already-synced fills.",
    ],
    stepsZh: [
      "在电脑浏览器打开 my.wealthsimple.com（CSV 只能在网页版导出）。",
      "点击头像 -> 文件（Documents）-> 生成文件 -> 自定义交易明细（Custom activity statement）。",
      "选择投资账户和日期范围，点击下载 CSV。",
      "把 CSV 拖到这里；之后再上传新月份会自动跳过已同步的成交。",
    ],
  },
  {
    id: "Questrade",
    exportUrl: "https://my.questrade.com/clients/en/my_accounts/reports/account_activity.aspx",
    region: "Canada",
    lotDefault: "acb",
    summary: "TFSA, RRSP, Margin & FHSA Activity CSV",
    steps: [
      "Sign into my.questrade.com -> Reports -> Account activity.",
      "Choose your date range and select Export to Excel / CSV.",
      "Upload the CSV file directly here (Questrade CAD/USD commissions & TSX .TO tickers supported).",
    ],
    stepsZh: [
      "登录 my.questrade.com -> 报告（Reports）-> 账户活动（Account activity）。",
      "选择日期范围，导出为 Excel / CSV。",
      "直接上传 CSV（支持 Questrade 加元/美元佣金和多伦多 .TO 代码）。",
    ],
  },
  {
    id: "Interactive Brokers",
    exportUrl: "https://www.interactivebrokers.com/portal",
    region: "Global",
    lotDefault: "fifo",
    summary: "IBKR Activity Statement CSV or Trade Flex Query CSV",
    steps: [
      "Sign into IBKR Client Portal -> Performance & Reports -> Statements -> Activity.",
      "Choose Period (e.g., Year-to-Date or Custom) and Format: CSV -> Download.",
      "Drop the Activity Statement or Flex CSV here; Trade & Dividend sections are extracted automatically.",
    ],
    stepsZh: [
      "登录 IBKR Client Portal -> 业绩与报告 -> 结单 -> 活动结单（Activity）。",
      "选择期间（如年初至今或自定义），格式选 CSV 后下载。",
      "把活动结单或 Flex CSV 拖到这里；交易和分红部分会自动提取。",
    ],
  },
  {
    id: "Fidelity",
    exportUrl: "https://www.fidelity.com/accounts-trade/activity-orders",
    region: "US",
    lotDefault: "fifo",
    summary: "Brokerage, IRA & Roth IRA Accounts_History CSV",
    steps: [
      "Sign into Fidelity.com -> Accounts & Trade -> Portfolio -> Activity & Orders.",
      "Select History, pick your timeframe, and click the Download icon (CSV).",
    ],
    stepsZh: [
      "登录 Fidelity.com -> Accounts & Trade -> Portfolio -> Activity & Orders。",
      "选择 History 和时间范围，点击下载图标（CSV）。",
    ],
  },
  {
    id: "Charles Schwab",
    exportUrl: "https://www.schwab.com/client-home",
    region: "US",
    lotDefault: "fifo",
    summary: "Schwab Brokerage & IRA Transactions CSV",
    steps: [
      "Sign into Schwab.com -> Accounts -> History -> Select timeframe -> Export (CSV).",
    ],
    stepsZh: [
      "登录 Schwab.com -> Accounts -> History -> 选择时间范围 -> Export（CSV）。",
    ],
  },
  {
    id: "Robinhood",
    exportUrl: "https://robinhood.com/account/reports",
    region: "US",
    lotDefault: "fifo",
    summary: "Robinhood Account Activity CSV Report",
    steps: [
      "Open Robinhood -> Account -> Reports and Statements -> Generate New Report (CSV).",
    ],
    stepsZh: [
      "打开 Robinhood -> Account -> Reports and Statements -> 生成新报告（CSV）。",
    ],
  },
  {
    id: "Webull",
    exportUrl: "https://app.webull.com/orders",
    region: "US / Canada",
    lotDefault: "fifo",
    summary: "Webull Filled Orders History CSV",
    steps: [
      "Open Webull Desktop/Web -> Orders -> Order History -> Export CSV (only Filled orders are imported).",
    ],
    stepsZh: [
      "打开 Webull 桌面版或网页版 -> 订单 -> 历史订单 -> 导出 CSV（只导入已成交订单）。",
    ],
  },
  {
    id: "Coinbase",
    exportUrl: "https://www.coinbase.com/statements",
    region: "Global (24/7)",
    lotDefault: "fifo",
    summary: "Coinbase Spot Crypto Transaction History CSV",
    steps: [
      "Open Coinbase.com -> Taxes / Statements -> Generate Custom CSV report.",
    ],
    stepsZh: [
      "打开 Coinbase.com -> Taxes / Statements -> 生成自定义 CSV 报告。",
    ],
  },
  {
    id: "TD Direct Investing",
    exportUrl: "https://www.td.com/ca/en/investing/direct-investing",
    region: "Canada",
    lotDefault: "acb",
    summary: "TD Direct Investing / Easy Trade activity CSV",
    steps: [
      "Sign into TD Direct Investing (WebBroker) -> Accounts -> Activity.",
      "Pick the account and date range, then Download / Export to CSV (Excel).",
      "Drop the CSV here — columns are auto-mapped; re-importing skips duplicates.",
    ],
    stepsZh: [
      "登录 TD Direct Investing（WebBroker）-> Accounts -> Activity。",
      "选择账户和日期范围，下载 / 导出为 CSV（Excel）。",
      "把 CSV 拖到这里；列会自动匹配，重复导入会自动跳过已有成交。",
    ],
  },
  {
    id: "RBC Direct Investing",
    exportUrl: "https://www.rbcdirectinvesting.com",
    region: "Canada",
    lotDefault: "acb",
    summary: "RBC Direct Investing activity CSV",
    steps: [
      "Sign into RBC Direct Investing -> My Portfolio -> Activity.",
      "Choose account and period, then Export / Download CSV.",
      "Drop the CSV here — columns are auto-mapped; re-importing skips duplicates.",
    ],
    stepsZh: [
      "登录 RBC Direct Investing -> My Portfolio -> Activity。",
      "选择账户和期间，导出 / 下载 CSV。",
      "把 CSV 拖到这里；列会自动匹配，重复导入会自动跳过已有成交。",
    ],
  },
  {
    id: "BMO InvestorLine",
    exportUrl: "https://www.bmoinvestorline.com",
    region: "Canada",
    lotDefault: "acb",
    summary: "BMO InvestorLine / BMO Invest activity CSV",
    steps: [
      "Sign into BMO InvestorLine -> Accounts -> Transaction History.",
      "Select account and date range, then Download CSV.",
      "Drop the CSV here — columns are auto-mapped; re-importing skips duplicates.",
    ],
    stepsZh: [
      "登录 BMO InvestorLine -> Accounts -> Transaction History。",
      "选择账户和日期范围，下载 CSV。",
      "把 CSV 拖到这里；列会自动匹配，重复导入会自动跳过已有成交。",
    ],
  },
];

export const EMOTION_TAGS = [
  "Untagged",
  "Calm / Planned",
  "FOMO / Chasing",
  "Anxious / Fear",
  "Revenge / Tilt",
  "Impatient / Bored",
  "Overconfident",
];

/** RFC-4180 compliant CSV parser handling quoted commas, escaped quotes, CRLF & UTF-8 BOM. */
export function parseCsvMatrix(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

export function cleanNum(raw) {
  if (raw == null) return NaN;
  const s = String(raw).trim();
  if (!s || s === "--" || s === "N/A") return NaN;
  const noCurrency = s.replace(/\b(?:CAD|USD|EUR|GBP|CHF|JPY|AUD|HKD)\b/gi, "").trim();
  const negParen = noCurrency.startsWith("(") && noCurrency.endsWith(")");
  const stripped = noCurrency.replace(/[$,\s()]/g, "");
  if (!stripped) return NaN;
  const n = Number(stripped);
  if (!Number.isFinite(n)) return NaN;
  return negParen ? -Math.abs(n) : n;
}

const MONTH_MAP = {
  JAN: "01",
  FEB: "02",
  MAR: "03",
  APR: "04",
  MAY: "05",
  JUN: "06",
  JUL: "07",
  AUG: "08",
  SEP: "09",
  OCT: "10",
  NOV: "11",
  DEC: "12",
};

function normalizeIsoTimestamp(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  // ISO already: YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS or YYYY-MM-DD HH:MM:SS
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, "0");
    const d = isoMatch[3].padStart(2, "0");
    if (isoMatch[4]) {
      const hh = isoMatch[4].padStart(2, "0");
      const mm = isoMatch[5].padStart(2, "0");
      const ss = (isoMatch[6] || "00").padStart(2, "0");
      return `${y}-${m}-${d}T${hh}:${mm}:${ss}Z`;
    }
    return `${y}-${m}-${d}T16:00:00Z`;
  }
  // US MM/DD/YYYY (with optional time)
  const usMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
  if (usMatch) {
    const m = usMatch[1].padStart(2, "0");
    const d = usMatch[2].padStart(2, "0");
    const y = usMatch[3];
    if (usMatch[4]) {
      let hh = Number(usMatch[4]);
      const ap = (usMatch[7] || "").toUpperCase();
      if (ap === "PM" && hh < 12) hh += 12;
      if (ap === "AM" && hh === 12) hh = 0;
      const mm = usMatch[5].padStart(2, "0");
      const ss = (usMatch[6] || "00").padStart(2, "0");
      return `${y}-${m}-${d}T${String(hh).padStart(2, "0")}:${mm}:${ss}Z`;
    }
    return `${y}-${m}-${d}T16:00:00Z`;
  }
  // Named month formats used by Canadian bank CSVs: "15-Jan-2026" or "Jan 15, 2026"
  const dmyNamed = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[a-z]*[-\s,]+\s*(\d{4})$/);
  if (dmyNamed) {
    const mon = MONTH_MAP[dmyNamed[2].toUpperCase()];
    if (mon) return `${dmyNamed[3]}-${mon}-${dmyNamed[1].padStart(2, "0")}T16:00:00Z`;
  }
  const mdyNamed = s.match(/^([A-Za-z]{3})[a-z]*[\s-]+(\d{1,2}),?\s+(\d{4})$/);
  if (mdyNamed) {
    const mon = MONTH_MAP[mdyNamed[1].toUpperCase()];
    if (mon) return `${mdyNamed[3]}-${mon}-${mdyNamed[2].padStart(2, "0")}T16:00:00Z`;
  }
  // Fallback Date.parse
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString();
  }
  return "";
}

const CANADIAN_BROKERS = new Set([
  "Wealthsimple",
  "Questrade",
  "TD Direct Investing",
  "RBC Direct Investing",
  "BMO InvestorLine",
]);

function normalizeSymbol(rawSym, broker = "", currency = "USD", exchangeHint = "") {
  let sym = String(rawSym || "")
    .trim()
    .toUpperCase()
    .replace(/^\$/, "")
    .replace(/^TSX:/, "")
    .replace(/^XTSE:/, "")
    .replace(/^NASDAQ:/, "")
    .replace(/^NYSE:/, "");
  if (!sym) return "";
  // Canadian exchange suffixes used by Wealthsimple, Questrade, TD, RBC, BMO
  if (sym.endsWith("-CA") || sym.endsWith(":CA")) sym = `${sym.slice(0, -3)}.TO`;
  if (sym.endsWith("-T")) sym = `${sym.slice(0, -2)}.TO`;
  if (sym.endsWith(".TSX")) sym = `${sym.slice(0, -4)}.TO`;
  if (
    (exchangeHint.toUpperCase().includes("TSX") || exchangeHint.toUpperCase().includes("TSE")) &&
    !sym.includes(".") &&
    !sym.endsWith("-USD")
  ) {
    sym = `${sym}.TO`;
  }
  if (broker === "Coinbase" && !sym.includes("-") && sym !== "USD" && sym !== "USDC" && sym !== "CAD") {
    sym = `${sym}-USD`;
  }
  if (CANADIAN_BROKERS.has(broker) && currency === "CAD") {
    // Keep explicit .TO / .V / -USD intact; clean stray spaces
    sym = sym.replace(/\s+/g, "");
  }
  return sym.replace(/[^A-Z0-9.\-]/g, "").slice(0, 20);
}

function classifySideText(txt) {
  if (!txt) return "";
  if (/\b(DRIP|REINVEST(?:MENT)?|DIVIDEND REINVEST(?:MENT)?)\b/.test(txt)) return "drip";
  if (
    /\b(DIV|DIVIDENDS?|CDIV|TXPDDV|DIST|DISTRIBUTIONS?)\b/.test(txt) &&
    !/\b(BUY|SELL|BOUGHT|SOLD)\b/.test(txt)
  ) {
    return "dividend";
  }
  if (/\b(SELL|SOLD|SLD|STC|STO|SELL TO CLOSE|SELL TO OPEN|YOU SOLD)\b/.test(txt)) return "sell";
  if (/\b(BUY|BOUGHT|BOT|BTO|BTC|BUY TO OPEN|BUY TO CLOSE|YOU BOUGHT|CONVERT|PURCHASE)\b/.test(txt)) {
    return "buy";
  }
  return "";
}

export function mapActionToSide(rawAction, rawDescription = "") {
  const fromAction = classifySideText(String(rawAction || "").toUpperCase());
  if (fromAction) return fromAction;
  return classifySideText(String(rawDescription || "").toUpperCase());
}

function extractWealthsimpleFromDescription(desc) {
  const s = String(desc || "");
  // Pattern 1: "AAPL - Apple Inc.: Bought 2.5000 shares @ $225.10" or "VFV.TO - Vanguard..."
  // Pattern 2: "Vanguard S&P 500 (VFV.TO)"
  const mSym = s.match(/^([A-Z0-9.\-]{1,10})\s*[-–:]/) || s.match(/\(([A-Z0-9.\-]{1,10})\)/);
  const mQty = s.match(/(?:bought|sold|reinvested)\s+([\d,.]+)\s*(?:shares?|units?)/i);
  const mPx = s.match(/@\s*\$?([\d,.]+)/);
  return {
    symbol: mSym ? mSym[1] : "",
    quantity: mQty ? cleanNum(mQty[1]) : NaN,
    price: mPx ? cleanNum(mPx[1]) : NaN,
  };
}

function detectPreambleBroker(matrix, limit) {
  for (let i = 0; i < Math.min(matrix.length, limit); i++) {
    const line = matrix[i].join(" ").toLowerCase();
    if (line.includes("td direct investing") || line.includes("webbroker") || line.includes("td easy trade")) {
      return "TD Direct Investing";
    }
    if (line.includes("rbc direct investing")) {
      return "RBC Direct Investing";
    }
    if (line.includes("bmo investorline") || line.includes("bmo invest")) {
      return "BMO InvestorLine";
    }
  }
  return "";
}

function extractPreambleMetadata(matrix, headerIndex) {
  let account = "";
  let currency = "";
  if (headerIndex <= 0) return { account, currency };
  for (let i = 0; i < headerIndex; i++) {
    const row = matrix[i];
    const line = row.join(" ").trim();
    if (!account) {
      if (/^account(?:\s*(?:name|type|number|#))?\s*:?\s*$/i.test(row[0] || "") && row[1]) {
        account = row[1].trim();
      } else {
        const mAcct = line.match(/\baccount(?:\s*(?:name|type|number|#))?\s*:\s*([^,]+)/i);
        if (mAcct) account = mAcct[1].trim();
      }
    }
    if (!currency) {
      if (/^currency\s*:?\s*$/i.test(row[0] || "") && row[1]) {
        const c = row[1].trim().toUpperCase().slice(0, 6);
        if (/^[A-Z]{3}$/.test(c)) currency = c;
      } else {
        const mCurr = line.match(/\bcurrency\s*:\s*([A-Z]{3})\b/i);
        if (mCurr) currency = mCurr[1].toUpperCase();
      }
    }
  }
  return { account, currency };
}

export function findHeaderRow(matrix) {
  // Check for IBKR multi-section Activity Statement first
  const isIbkrMulti = matrix.some(
    (r) =>
      r.length >= 6 &&
      r[0].toLowerCase() === "trades" &&
      r[1].toLowerCase() === "header"
  );
  if (isIbkrMulti) return { format: "Interactive Brokers", headerIndex: -1 };

  const preambleBroker = detectPreambleBroker(matrix, 10);

  for (let idx = 0; idx < Math.min(matrix.length, 20); idx++) {
    const lower = matrix[idx].map((c) => c.toLowerCase().trim());
    const joined = lower.join("|");
    if (lower.length < 4) continue;

    // Specific high-signal broker signatures first
    if (joined.includes("fees & comm")) {
      return { format: "Charles Schwab", headerIndex: idx };
    }
    if (
      (joined.includes("spot price at transaction") || joined.includes("price at transaction")) &&
      (joined.includes("quantity transacted") || joined.includes("asset"))
    ) {
      return { format: "Coinbase", headerIndex: idx };
    }
    if (joined.includes("run date") && (joined.includes("commission") || joined.includes("action"))) {
      return { format: "Fidelity", headerIndex: idx };
    }
    if (joined.includes("trans code") && joined.includes("instrument")) {
      return { format: "Robinhood", headerIndex: idx };
    }
    if (joined.includes("account #") && joined.includes("net amount")) {
      return { format: "Questrade", headerIndex: idx };
    }
    if (joined.includes("filled time") && joined.includes("avg price")) {
      return { format: "Webull", headerIndex: idx };
    }
    if (joined.includes("ibcommission") || joined.includes("tradeprice")) {
      return { format: "Interactive Brokers", headerIndex: idx };
    }

    // Canadian Big-3 bank brokerages: TD Direct Investing, RBC Direct Investing, BMO InvestorLine
    if (
      joined.includes("trade date") &&
      joined.includes("settle date") &&
      joined.includes("net amount") &&
      joined.includes("commission")
    ) {
      return { format: preambleBroker || "TD Direct Investing", headerIndex: idx };
    }
    if (
      joined.includes("activity") &&
      (joined.includes("symbol description") ||
        (joined.includes("settlement date") && joined.includes("value") && joined.includes("currency")))
    ) {
      return { format: preambleBroker || "RBC Direct Investing", headerIndex: idx };
    }
    if (
      (joined.includes("transaction date") && joined.includes("settlement date") && joined.includes("commission")) ||
      (joined.includes("trade date") &&
        joined.includes("settlement date") &&
        joined.includes("transaction type") &&
        joined.includes("commission"))
    ) {
      return { format: preambleBroker || "BMO InvestorLine", headerIndex: idx };
    }

    // Wealthsimple & standard transaction tables
    if (
      (joined.includes("transaction") || joined.includes("type") || joined.includes("action") || joined.includes("activity")) &&
      (joined.includes("account") || joined.includes("description") || joined.includes("symbol")) &&
      (joined.includes("date") || joined.includes("transaction_date")) &&
      (joined.includes("amount") || joined.includes("quantity") || joined.includes("balance") || joined.includes("value"))
    ) {
      if (preambleBroker) {
        return { format: preambleBroker, headerIndex: idx };
      }
      if (
        joined.includes("transaction_date") ||
        (joined.includes("transaction") && joined.includes("description") && joined.includes("balance")) ||
        (joined.includes("account") && joined.includes("currency") && joined.includes("symbol"))
      ) {
        return { format: "Wealthsimple", headerIndex: idx };
      }
      return { format: "Generic CSV", headerIndex: idx };
    }

    if (
      (joined.includes("symbol") || joined.includes("ticker")) &&
      (joined.includes("date") || joined.includes("time")) &&
      (joined.includes("qty") || joined.includes("quantity") || joined.includes("shares"))
    ) {
      return { format: preambleBroker || "Generic CSV", headerIndex: idx };
    }
  }
  return { format: preambleBroker || "Generic CSV", headerIndex: 0 };
}

async function computeDedupeHash(str) {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 40);
    }
  } catch (_) {}
  // Deterministic 64-bit FNV-1a fallback
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `fnv_${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

function parseIbkrMultiSection(matrix) {
  const fills = [];
  let tradeCols = null;
  let skipped = 0;

  for (const r of matrix) {
    if (r.length < 6) continue;
    const sec = r[0].toLowerCase();
    const kind = r[1].toLowerCase();
    if (sec === "trades" && kind === "header") {
      tradeCols = {};
      r.forEach((col, i) => {
        tradeCols[col.toLowerCase().trim()] = i;
      });
      continue;
    }
    if (sec === "trades" && kind === "data" && tradeCols) {
      const disc = (r[tradeCols["datadiscriminator"]] || "").toLowerCase();
      if (disc && disc !== "order") {
        skipped++;
        continue;
      }
      const rawSym = r[tradeCols["symbol"]] || "";
      const rawDate = r[tradeCols["date/time"]] || r[tradeCols["datetime"]] || "";
      const rawQty = cleanNum(r[tradeCols["quantity"]]);
      const rawPx = cleanNum(r[tradeCols["t. price"]] ?? r[tradeCols["tradeprice"]]);
      const rawComm = Math.abs(
        cleanNum(r[tradeCols["comm/fee"]] ?? r[tradeCols["comm in usd"]] ?? "0") || 0
      );
      const curr = (r[tradeCols["currency"]] || "USD").toUpperCase();
      const iso = normalizeIsoTimestamp(rawDate);
      const sym = normalizeSymbol(rawSym, "Interactive Brokers", curr);
      if (!sym || !iso || !Number.isFinite(rawQty) || rawQty === 0 || !Number.isFinite(rawPx)) {
        skipped++;
        continue;
      }
      fills.push({
        broker: "Interactive Brokers",
        account_label: "IBKR",
        symbol: sym,
        side: rawQty > 0 ? "buy" : "sell",
        quantity: Math.abs(rawQty),
        price: Math.abs(rawPx),
        fee: rawComm,
        currency: curr,
        executed_at: iso,
        emotion_tag: null,
        notes: "",
      });
    }
  }
  return { fills, skipped };
}

/**
 * Parse a brokerage CSV file into normalized, deduplication-hashed trade fills.
 * @param {string} rawCsvText
 * @param {{ brokerOverride?: string, defaultAccount?: string }} options
 */
export async function parseBrokerageCsv(rawCsvText, options = {}) {
  const matrix = parseCsvMatrix(rawCsvText);
  if (matrix.length < 2) {
    throw new Error("CSV file has fewer than 2 rows. Export an Activity or Trades CSV from your broker.");
  }

  const detected = findHeaderRow(matrix);
  const broker =
    options.brokerOverride && options.brokerOverride !== "auto"
      ? options.brokerOverride
      : detected.format;

  let rawFills = [];
  let skippedRows = 0;

  if (detected.format === "Interactive Brokers" && detected.headerIndex === -1) {
    const res = parseIbkrMultiSection(matrix);
    rawFills = res.fills;
    skippedRows = res.skipped;
  } else {
    const preamble = extractPreambleMetadata(matrix, detected.headerIndex);
    const header = matrix[detected.headerIndex].map((h) => h.toLowerCase().trim());
    const colIndex = (...aliases) => {
      for (const a of aliases) {
        const exact = header.indexOf(a);
        if (exact >= 0) return exact;
      }
      for (const a of aliases) {
        const partial = header.findIndex((h) => h.includes(a));
        if (partial >= 0) return partial;
      }
      return -1;
    };

    const iDate = colIndex(
      "transaction_date",
      "transaction date",
      "executed_at",
      "trade date",
      "activity date",
      "run date",
      "filled time",
      "date/time",
      "datetime",
      "timestamp",
      "date"
    );
    const iSym = colIndex("symbol", "ticker", "instrument", "asset", "security");
    const iAction = colIndex(
      "transaction",
      "transaction type",
      "type",
      "action",
      "activity",
      "side",
      "trans code",
      "buy/sell"
    );
    const iDesc = colIndex("description", "symbol description", "notes", "name", "memo");
    const iQty = colIndex("quantity transacted", "quantity", "shares", "filled", "qty", "units");
    const iPrice = (() => {
      const priceAliases = [
        "spot price at transaction",
        "price at transaction",
        "avg price",
        "unit_price",
        "unit price",
        "tradeprice",
        "t. price",
        "price ($)",
        "price",
      ];
      for (const a of priceAliases) {
        const exact = header.indexOf(a);
        if (exact >= 0) return exact;
      }
      for (const a of priceAliases) {
        const partial = header.findIndex((h) => h.includes(a) && !h.includes("currency"));
        if (partial >= 0) return partial;
      }
      return -1;
    })();
    const iAmount = colIndex(
      "net amount",
      "total (inclusive of fees",
      "subtotal",
      "amount ($)",
      "amount",
      "value",
      "proceeds"
    );
    const iFee = colIndex(
      "fees & comm",
      "fees and/or spread",
      "commission ($)",
      "commission",
      "ibcommission",
      "fees ($)",
      "fee"
    );
    const iAcct = colIndex("account", "account #", "account type", "account_label");
    const iCurr = colIndex("currency", "currencyprimary", "spot price currency", "price currency");
    const iExch = colIndex("exchange", "market");
    const iStatus = colIndex("status");

    for (let rIdx = detected.headerIndex + 1; rIdx < matrix.length; rIdx++) {
      const r = matrix[rIdx];
      if (r.length < 3) continue;

      if (iStatus >= 0) {
        const st = (r[iStatus] || "").toLowerCase();
        if (st && (st.includes("cancel") || st.includes("reject") || st.includes("expired") || st.includes("fail"))) {
          skippedRows++;
          continue;
        }
      }

      const rawDate = iDate >= 0 ? r[iDate] : "";
      const iso = normalizeIsoTimestamp(rawDate);
      if (!iso) {
        skippedRows++;
        continue;
      }

      const rawAction = iAction >= 0 ? r[iAction] : "";
      const rawDesc = iDesc >= 0 ? r[iDesc] : "";
      let side = mapActionToSide(rawAction, rawDesc);

      let rawSym = iSym >= 0 ? r[iSym] : "";
      let qty = iQty >= 0 ? cleanNum(r[iQty]) : NaN;
      let price = iPrice >= 0 ? cleanNum(r[iPrice]) : NaN;
      const amount = iAmount >= 0 ? cleanNum(r[iAmount]) : NaN;
      const fee = iFee >= 0 ? Math.abs(cleanNum(r[iFee]) || 0) : 0;
      const currency = ((iCurr >= 0 ? r[iCurr] : "") || preamble.currency || "USD").toUpperCase().slice(0, 6) || "USD";
      const exchHint = iExch >= 0 ? r[iExch] : "";
      const acctRaw = (iAcct >= 0 ? r[iAcct] : "") || preamble.account || options.defaultAccount || "Primary";

      // Wealthsimple monthly statements often pack symbol / shares / unit price into Description
      if ((!rawSym || !Number.isFinite(qty) || !Number.isFinite(price)) && rawDesc) {
        const wsEx = extractWealthsimpleFromDescription(rawDesc);
        if (!rawSym && wsEx.symbol) rawSym = wsEx.symbol;
        if (!Number.isFinite(qty) && Number.isFinite(wsEx.quantity)) qty = wsEx.quantity;
        if (!Number.isFinite(price) && Number.isFinite(wsEx.price)) price = wsEx.price;
      }

      // Infer side from signed quantity when action column is missing
      if (!side && Number.isFinite(qty) && qty !== 0) {
        side = qty > 0 ? "buy" : "sell";
      }
      if (!side) {
        skippedRows++;
        continue;
      }

      const sym = normalizeSymbol(rawSym, broker, currency, exchHint);
      if (!sym) {
        skippedRows++;
        continue;
      }

      if (side === "dividend") {
        const divTotal = Number.isFinite(amount)
          ? Math.abs(amount)
          : Number.isFinite(qty) && Number.isFinite(price)
          ? Math.abs(qty * price)
          : NaN;
        if (!Number.isFinite(divTotal) || divTotal <= 0) {
          skippedRows++;
          continue;
        }
        rawFills.push({
          broker,
          account_label: acctRaw.slice(0, 64),
          symbol: sym,
          side: "dividend",
          quantity: 1,
          price: Number(divTotal.toFixed(6)),
          fee: 0,
          currency,
          executed_at: iso,
          emotion_tag: null,
          notes: rawDesc.slice(0, 180),
        });
        continue;
      }

      const absQty = Math.abs(qty);
      let unitPx = Math.abs(price);
      if ((!Number.isFinite(unitPx) || unitPx <= 0) && Number.isFinite(amount) && absQty > 0) {
        unitPx = Math.abs(amount) / absQty;
      }
      if (!Number.isFinite(absQty) || absQty <= 0 || !Number.isFinite(unitPx) || unitPx < 0) {
        skippedRows++;
        continue;
      }

      rawFills.push({
        broker,
        account_label: acctRaw.slice(0, 64),
        symbol: sym,
        side,
        quantity: Number(absQty.toFixed(6)),
        price: Number(unitPx.toFixed(6)),
        fee: Number(fee.toFixed(6)),
        currency,
        executed_at: iso,
        emotion_tag: null,
        notes: rawDesc.slice(0, 180),
      });
    }
  }

  // Assign deterministic dedupe_hash (with per-file occurrence index so twin same-day fills stay unique)
  const occCounts = new Map();
  const normalizedFills = [];
  for (const f of rawFills) {
    const baseSig = `${f.broker}|${f.account_label}|${f.executed_at}|${f.symbol}|${f.side}|${f.quantity.toFixed(
      6
    )}|${f.price.toFixed(4)}|${f.fee.toFixed(2)}|${f.currency}`;
    const ord = occCounts.get(baseSig) || 0;
    occCounts.set(baseSig, ord + 1);
    const dedupe_hash = await computeDedupeHash(`${baseSig}#${ord}`);
    normalizedFills.push({
      id: crypto.randomUUID(),
      dedupe_hash,
      ...f,
    });
  }

  return {
    detectedBroker: broker,
    totalParsedRows:
      detected.headerIndex >= 0
        ? Math.max(0, matrix.length - detected.headerIndex - 1)
        : rawFills.length + skippedRows,
    skippedRows,
    fills: normalizedFills,
  };
}
