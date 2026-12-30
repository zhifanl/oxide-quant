import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after, afterEach } from "node:test";

// Install mock browser window & localStorage BEFORE importing store.js so
// HAS_WINDOW and HAS_STORAGE paths (legacy purge, prefs hydration, desk ID) execute genuinely.
const origWindow = globalThis.window;
const origLocalStorage = globalThis.localStorage;
const origDocument = globalThis.document;
const origFetch = globalThis.fetch;
const origNodeFilter = globalThis.NodeFilter;
const origMutationObserver = globalThis.MutationObserver;
const origRaf = globalThis.requestAnimationFrame;
const origCreateObjectURL = URL.createObjectURL;
const origRevokeObjectURL = URL.revokeObjectURL;

const storageMap = new Map([
  ["oxide_watchlist_v3", "legacy-should-purge"],
  ["oxide_named_watchlists_v3", "legacy-should-purge"],
  ["oxide_watchlist_v4_live", JSON.stringify(["NVDA", "AAPL"])],
  [
    "oxide_named_watchlists_v4_live",
    JSON.stringify([
      { id: "local-core", name: "Legacy Core" },
      { id: "custom-1", name: "My Core", symbols: ["NVDA"] },
    ]),
  ],
  [
    "oxide_prefs_v3",
    JSON.stringify({
      display_name: "Test Analyst",
      default_symbol: "NVDA",
      commission_bps: 5,
      initial_capital: 25000,
      colorblind_safe: false,
      ui_layout: { investorTitle: "Quant Desk" },
    }),
  ],
  ["oxide_exp_mode_v4", "quant"],
  ["oxide_inv_panes_v1", "{bad-json-should-fallback"],
]);

let throwOnStorage = false;
globalThis.localStorage = {
  getItem(k) {
    if (throwOnStorage) throw new Error("storage_blocked");
    return storageMap.has(k) ? storageMap.get(k) : null;
  },
  setItem(k, v) {
    if (throwOnStorage) throw new Error("storage_quota");
    storageMap.set(k, String(v));
  },
  removeItem(k) {
    if (throwOnStorage) throw new Error("storage_blocked");
    storageMap.delete(k);
  },
};
globalThis.window = {
  location: { pathname: "/oxide-quant/research" },
};

const storeMod = await import("../web/src/store.js");
const formatMod = await import("../web/src/utils/format.js");
const i18nMod = await import("../web/src/utils/i18n.js");
const membershipMod = await import("../web/src/services/membership.js");
const liveTickerMod = await import("../web/src/services/liveTicker.js");

const {
  APP_BASE,
  ASSET_PREFIX,
  CLOUDFLARE_EDGE_API_BASE,
  EDGE_INVITE_TOKEN_KEY,
  IS_GH_PAGES,
  buildParamsPayload,
  buildRiskPayload,
  edgeFetch,
  getEdgeAuthHeaders,
  getEdgeInviteToken,
  loadJsonStorage,
  notifyStore,
  saveJsonStorage,
  setEdgeInviteToken,
  state,
  subscribeStore,
} = storeMod;

const {
  $,
  MONTH_NAMES,
  downloadFile,
  escapeHtml,
  fmtCompactUsd,
  fmtIsoDate,
  fmtPct,
  fmtPrice,
  fmtTime,
  fmtUsd,
  fmtVol,
  gradeCssClass,
  isCryptoSymbol,
  negAlpha,
  negHex,
  normalizeCnbcEquitySymbol,
  plainSignalLabel,
  posAlpha,
  posHex,
  registerToastTranslator,
  safeHttpUrl,
  showToast,
} = formatMod;

const { applyLanguageToSubtree, getLang, initI18n, setLang, t, toggleLang, translatePhrase } = i18nMod;
const { MEMBERSHIP_RULES, MEMBERSHIP_RULES_ZH, MEMBERSHIP_TIERS } = membershipMod;
const { isMutualFundSymbol, resolvePollIntervalMs } = liveTickerMod;

afterEach(() => {
  throwOnStorage = false;
  globalThis.fetch = origFetch;
  globalThis.document = origDocument;
  globalThis.NodeFilter = origNodeFilter;
  globalThis.MutationObserver = origMutationObserver;
  globalThis.requestAnimationFrame = origRaf;
  URL.createObjectURL = origCreateObjectURL;
  URL.revokeObjectURL = origRevokeObjectURL;
  state.theme = "dark";
  state.colorblindSafe = false;
  state.lang = "en";
  if (state.toastTimer) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
});

after(() => {
  globalThis.window = origWindow;
  globalThis.localStorage = origLocalStorage;
});

function createMinimalDom() {
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      contains: (c) => set.has(c),
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) set.delete(c);
          else set.add(c);
        } else if (force) {
          set.add(c);
        } else {
          set.delete(c);
        }
      },
      toArray: () => Array.from(set),
    };
  };

  const makeEl = (tagName, { classes = [], attrs = {}, dataset = {}, closestMatches = {} } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const clickListeners = [];
    const el = {
      tagName: tagName.toUpperCase(),
      classList: makeClassList(classes),
      dataset: { ...dataset },
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      closest: (sel) => (closestMatches[sel] ? el : null),
      addEventListener: (ev, fn) => {
        if (ev === "click") clickListeners.push(fn);
      },
      click: () => clickListeners.forEach((fn) => fn()),
      querySelectorAll: () => [],
    };
    return el;
  };

  const divEl = makeEl("DIV");
  const scriptEl = makeEl("SCRIPT");
  const noI18nEl = makeEl("SPAN", { closestMatches: { "[data-no-i18n='1']": true } });
  const newsEl = makeEl("H3", { classes: ["news-card-title"] });

  const textNodes = [
    { nodeValue: "Market Pulse", parentElement: divEl },
    { nodeValue: "   ", parentElement: divEl },
    { nodeValue: "Market Pulse", parentElement: scriptEl },
    { nodeValue: "Market Pulse", parentElement: noI18nEl },
    { nodeValue: "Market Pulse", parentElement: newsEl },
    { nodeValue: "Orphan", parentElement: null },
  ];

  const inputEl = makeEl("INPUT", { attrs: { placeholder: "Enter invitation code..." } });
  const optEn = makeEl("SPAN", { dataset: { langOpt: "en" } });
  const optZh = makeEl("SPAN", { dataset: { langOpt: "zh" } });
  const toggleBtn = makeEl("BUTTON");
  toggleBtn.querySelectorAll = (sel) => (sel === "[data-lang-opt]" ? [optEn, optZh] : []);

  const toastEl = {
    textContent: "",
    hidden: true,
    dataset: {},
    classList: makeClassList(),
    children: [],
    offsetWidth: 100,
    replaceChildren(...nodes) {
      this.children = nodes;
      this.textContent = nodes.map((n) => n.textContent || "").join(" ").trim();
    },
  };
  let clickedDownload = null;

  const body = {
    querySelectorAll: (sel) => (sel.includes("placeholder") ? [inputEl] : []),
  };

  const doc = {
    documentElement: { lang: "en", dataset: {} },
    body,
    getElementById: (id) => (id === "app-toast" ? toastEl : null),
    querySelectorAll: (sel) => (sel === "[data-lang-toggle]" ? [toggleBtn] : []),
    createTreeWalker: () => {
      let i = 0;
      return {
        nextNode: () => (i < textNodes.length ? textNodes[i++] : null),
      };
    },
    createElement: (tag) => {
      if (tag === "a") {
        const anchor = {
          href: "",
          download: "",
          click() {
            clickedDownload = { href: this.href, download: this.download };
          },
        };
        return anchor;
      }
      return makeEl(tag);
    },
  };

  return {
    doc,
    textNodes,
    inputEl,
    toggleBtn,
    optEn,
    optZh,
    toastEl,
    getClickedDownload: () => clickedDownload,
  };
}

test("store.js hydrates GH Pages paths, purges legacy v3 keys, manages invite tokens, edgeFetch, and payloads", async () => {
  assert.equal(IS_GH_PAGES, true);
  assert.equal(APP_BASE, "/oxide-quant");
  assert.equal(ASSET_PREFIX, "/oxide-quant/");
  assert.equal(storageMap.has("oxide_watchlist_v3"), false);
  assert.equal(storageMap.has("oxide_named_watchlists_v3"), false);
  assert.equal(state.savedWatchlists.length, 1);
  assert.equal(state.savedWatchlists[0].id, "custom-1");
  assert.equal(state.displayName, "Test Analyst");
  assert.equal(state.experienceMode, "quant");
  assert.match(state.brokerDeskId, /^desk_[a-zA-Z0-9_-]{16,64}$/);

  // JSON storage helpers (normal, missing, malformed, storage throw)
  saveJsonStorage("unit_test_obj", { ok: true, count: 3 });
  assert.deepEqual(loadJsonStorage("unit_test_obj", null), { ok: true, count: 3 });
  assert.deepEqual(loadJsonStorage("unit_test_missing", { fallback: 1 }), { fallback: 1 });
  storageMap.set("unit_test_broken", "{bad");
  assert.equal(loadJsonStorage("unit_test_broken", "fb"), "fb");

  throwOnStorage = true;
  saveJsonStorage("unit_test_throw", { a: 1 });
  assert.equal(loadJsonStorage("unit_test_obj", "fb"), "fb");
  setEdgeInviteToken("should-swallow-throw");
  throwOnStorage = false;

  // Edge invite token and auth headers
  setEdgeInviteToken("  unit-test-invite-token  ");
  assert.equal(getEdgeInviteToken(), "unit-test-invite-token");
  assert.equal(storageMap.get(EDGE_INVITE_TOKEN_KEY), "unit-test-invite-token");
  assert.deepEqual(getEdgeAuthHeaders(`${CLOUDFLARE_EDGE_API_BASE}/api/quote?symbol=NVDA`), {
    "X-Oxide-Invite-Token": "unit-test-invite-token",
  });
  assert.deepEqual(getEdgeAuthHeaders("/api/quote?symbol=NVDA"), {});

  // edgeFetch merges invite header on cross-origin worker calls and omits credentials cross-origin
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response("{}", { status: 200 });
  };
  await edgeFetch(`${CLOUDFLARE_EDGE_API_BASE}/api/backtest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(calls[0].init.headers["X-Oxide-Invite-Token"], "unit-test-invite-token");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");

  await edgeFetch("/api/health");
  assert.equal(calls[1].init.credentials, "same-origin");
  assert.equal(calls[1].init.headers, undefined);

  setEdgeInviteToken("");
  assert.equal(getEdgeInviteToken(), "");
  assert.deepEqual(getEdgeAuthHeaders(`${CLOUDFLARE_EDGE_API_BASE}/api/quote`), {});

  // subscribeStore & notifyStore (isolates throwing subscriber and supports unsubscribe)
  const topics = [];
  const unsub1 = subscribeStore((topic) => topics.push(topic));
  const unsub2 = subscribeStore(() => {
    throw new Error("subscriber_boom");
  });
  notifyStore("portfolio");
  assert.deepEqual(topics, ["portfolio"]);
  unsub1();
  unsub2();
  notifyStore("ignored");
  assert.deepEqual(topics, ["portfolio"]);

  // buildRiskPayload (fee > 0 vs fee === 0, non-finite liveRiskFreeRatePct fallback)
  const origFee = state.risk.commission_bps;
  const origRf = state.liveRiskFreeRatePct;
  try {
    state.risk.commission_bps = 4;
    state.liveRiskFreeRatePct = 4.5;
    const paidRisk = buildRiskPayload();
    assert.equal(paidRisk.risk_free_rate_pct, 4.5);
    assert.equal(paidRisk.spread_bps, 1.5);
    assert.equal(paidRisk.market_impact_coeff, 12.0);

    state.risk.commission_bps = 0;
    state.liveRiskFreeRatePct = NaN;
    const zeroFeeRisk = buildRiskPayload();
    assert.equal(zeroFeeRisk.spread_bps, 0.0);
    assert.equal(zeroFeeRisk.slippage_bps, 0.0);
    assert.equal(zeroFeeRisk.market_impact_coeff, 0.0);
    assert.equal(zeroFeeRisk.risk_free_rate_pct, state.risk.risk_free_rate_pct);
  } finally {
    state.risk.commission_bps = origFee;
    state.liveRiskFreeRatePct = origRf;
  }

  // buildParamsPayload enforces slow_ema_period >= fast_ema_period + 5
  const origFast = state.params.fast_ema_period;
  const origSlow = state.params.slow_ema_period;
  try {
    state.params.fast_ema_period = 30;
    state.params.slow_ema_period = 20;
    const p = buildParamsPayload();
    assert.equal(p.fast_ema_period, 30);
    assert.equal(p.slow_ema_period, 35);
  } finally {
    state.params.fast_ema_period = origFast;
    state.params.slow_ema_period = origSlow;
  }
});

test("format helpers cover palette modes, formatters, time/date, symbols, grades, signals, toast, and downloadFile", () => {
  assert.equal(MONTH_NAMES.length, 12);

  // Palette switching: dark/light x normal/colorblindSafe
  state.theme = "dark";
  state.colorblindSafe = false;
  assert.equal(posHex(), "#22c55e");
  assert.equal(negHex(), "#f43f5e");
  assert.equal(posAlpha(0.2), "rgba(34, 197, 94, 0.2)");
  assert.equal(negAlpha(0.2), "rgba(244, 63, 94, 0.2)");

  state.theme = "light";
  assert.equal(posHex(), "#15803d");
  assert.equal(negHex(), "#be123c");
  assert.equal(posAlpha(0.5), "rgba(21, 128, 61, 0.5)");
  assert.equal(negAlpha(0.5), "rgba(190, 18, 60, 0.5)");

  state.colorblindSafe = true;
  assert.equal(posHex(), "#0284c7");
  assert.equal(negHex(), "#d97706");
  assert.equal(posAlpha(0.3), "rgba(2, 132, 199, 0.3)");
  assert.equal(negAlpha(0.3), "rgba(217, 119, 6, 0.3)");

  state.theme = "dark";
  assert.equal(posHex(), "#38bdf8");
  assert.equal(negHex(), "#fb923c");
  assert.equal(posAlpha(0.4), "rgba(56, 189, 248, 0.4)");
  assert.equal(negAlpha(0.4), "rgba(251, 146, 60, 0.4)");

  // Number & currency formatters
  assert.equal(fmtCompactUsd(-5_200_000), "-$5.2M");
  assert.equal(fmtCompactUsd(-2_500_000_000), "-$2.50B");
  assert.equal(fmtCompactUsd(1_450_000_000_000), "$1.45T");
  assert.equal(fmtCompactUsd(12_000), "$12K");
  assert.equal(fmtCompactUsd(-420), "-$420");
  assert.equal(fmtCompactUsd(NaN), "—");
  assert.equal(fmtCompactUsd(Infinity), "—");

  assert.equal(fmtUsd(-1234.5), "-$1,234.50");
  assert.equal(fmtUsd(Infinity), "—");
  assert.equal(fmtPrice(1250.5), "$1,250.50");
  assert.equal(fmtPrice(42.5), "$42.50");
  assert.equal(fmtPrice(0.4521), "$0.4521");
  assert.equal(fmtPrice(-1.2345), "-$1.2345");
  assert.equal(fmtPrice(NaN), "—");
  assert.equal(fmtPct(3.456), "+3.46%");
  assert.equal(fmtPct(3.456, false), "3.46%");
  assert.equal(fmtPct(-1.2), "-1.20%");
  assert.equal(fmtPct(Infinity), "—");
  assert.equal(fmtVol(2_500_000_000), "2.50B");
  assert.equal(fmtVol(2_500_000), "2.50M");
  assert.equal(fmtVol(15_400), "15.4K");
  assert.equal(fmtVol(512), "512");
  assert.equal(fmtVol(0), "—");

  // Date & time formatters
  const ts = Date.UTC(2026, 2, 10, 14, 30, 0) / 1000;
  assert.equal(fmtIsoDate(ts), "2026-03-10");
  assert.equal(fmtIsoDate(0), "");
  assert.equal(fmtTime(0, "1d"), "—");
  assert.equal(fmtTime(ts, "1d"), "2026-03-10");
  assert.equal(fmtTime(ts, "1w"), "2026-03-10");
  assert.ok(fmtTime(ts, "1h").includes("Mar"));

  // HTML escape, URL sanitization, symbol normalization, grades, signals
  assert.equal(escapeHtml(`<a title="x'y">&`), "&lt;a title=&quot;x&#39;y&quot;&gt;&amp;");
  assert.equal(safeHttpUrl("https://www.sec.gov/edgar"), "https://www.sec.gov/edgar");
  assert.equal(safeHttpUrl("http://example.com/a"), "http://example.com/a");
  assert.equal(safeHttpUrl("javascript:alert(1)"), "#");
  assert.equal(safeHttpUrl("data:text/html,<script>"), "#");
  assert.equal(safeHttpUrl(""), "#");
  assert.equal(safeHttpUrl("not a url"), "#");

  assert.equal(isCryptoSymbol("BTC-USD"), true);
  assert.equal(isCryptoSymbol("SOLUSDT"), true);
  assert.equal(isCryptoSymbol("AAPL"), false);
  assert.equal(normalizeCnbcEquitySymbol("BTC-USD"), "BTC-USD");
  assert.equal(normalizeCnbcEquitySymbol("STRESS-1"), "STRESS-1");
  assert.equal(normalizeCnbcEquitySymbol("RY.TO"), "RY-CA");
  assert.equal(normalizeCnbcEquitySymbol("ABC.V"), "ABC-V");
  assert.equal(normalizeCnbcEquitySymbol("RY-CA"), "RY-CA");
  assert.equal(normalizeCnbcEquitySymbol("BRK-B"), "BRK.B");

  assert.equal(gradeCssClass("A+"), "grade-a");
  assert.equal(gradeCssClass("B"), "grade-b");
  assert.equal(gradeCssClass("C-"), "grade-c");
  assert.equal(gradeCssClass("D"), "grade-df");
  assert.equal(gradeCssClass(null), "grade-c");

  assert.equal(plainSignalLabel({ signal_badge: "ENTRY_SIGNAL" }).text, "Strong Uptrend");
  assert.equal(plainSignalLabel({ signal_badge: "SQUEEZE_COIL" }).text, "Breakout Coil");
  assert.equal(plainSignalLabel({ signal_badge: "OVERSOLD_SETUP" }).text, "Oversold Value");
  assert.equal(plainSignalLabel({ signal_badge: "HOLD", return_60d_pct: 5 }).text, "Steady Compounder");
  assert.equal(plainSignalLabel({ signal_badge: "HOLD", return_60d_pct: -2 }).text, "Consolidating");

  // DOM helpers: $, showToast, downloadFile
  const dom = createMinimalDom();
  globalThis.document = dom.doc;
  assert.equal($("app-toast"), dom.toastEl);
  assert.equal($("missing-id"), null);

  const scheduled = [];
  const origST = globalThis.setTimeout;
  const origCT = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => {
    const id = scheduled.length + 1;
    scheduled.push({ id, fn, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduled.find((s) => s.id === id);
    if (entry) entry.cleared = true;
  };
  try {
    showToast("First notice");
    assert.equal(dom.toastEl.textContent, "First notice");
    assert.equal(dom.toastEl.dataset.tone, "info");
    assert.equal(dom.toastEl.hidden, false);
    assert.equal(dom.toastEl.classList.contains("toast-pop"), true);

    // Rich toast with translator, auto-tone inference, inline CTA button, and tap-to-dismiss
    registerToastTranslator((s) => (s === "View Portfolio" ? "查看组合" : `ZH:${s}`));
    let ctaClicked = 0;
    showToast("Added NVDA to Portfolio Studio", {
      actionLabel: "View Portfolio",
      onAction: () => {
        ctaClicked += 1;
      },
    });
    assert.equal(dom.toastEl.dataset.tone, "success");
    assert.equal(scheduled[0].cleared, true);
    assert.equal(dom.toastEl.children.length, 3);
    assert.equal(dom.toastEl.children[1].textContent, "ZH:Added NVDA to Portfolio Studio");
    assert.equal(dom.toastEl.children[2].textContent, "查看组合");
    dom.toastEl.children[2].click();
    assert.equal(ctaClicked, 1);
    assert.equal(dom.toastEl.hidden, true);

    // Warn auto-tone & tap-to-dismiss onclick
    registerToastTranslator(null);
    showToast("Invalid threshold value", { duration: 1500 });
    assert.equal(dom.toastEl.dataset.tone, "warn");
    assert.equal(dom.toastEl.hidden, false);
    dom.toastEl.onclick();
    assert.equal(dom.toastEl.hidden, true);

    // Fallback path when element has no replaceChildren (minimal DOM stub)
    const plainToast = { textContent: "", hidden: true };
    globalThis.document = { ...dom.doc, getElementById: (id) => (id === "app-toast" ? plainToast : null) };
    showToast("Second notice", { actionLabel: "Open", onAction: () => {} });
    assert.equal(plainToast.textContent, "Second notice");
    scheduled[scheduled.length - 1].fn();
    assert.equal(plainToast.hidden, true);

    // No-op when toast element absent
    globalThis.document = { ...dom.doc, getElementById: () => null };
    showToast("Ignored");
  } finally {
    registerToastTranslator(null);
    globalThis.setTimeout = origST;
    globalThis.clearTimeout = origCT;
  }

  // downloadFile creates and revokes object URL
  globalThis.document = dom.doc;
  let revokedUrl = "";
  URL.createObjectURL = () => "blob:unit-test-download";
  URL.revokeObjectURL = (u) => {
    revokedUrl = u;
  };
  downloadFile("audit.json", "application/json", '{"ok":true}');
  assert.deepEqual(dom.getClickedDownload(), {
    href: "blob:unit-test-download",
    download: "audit.json",
  });
  assert.equal(revokedUrl, "blob:unit-test-download");
});

test("i18n ZH_EXACT dictionary contains zero duplicate keys", () => {
  const src = fs.readFileSync(path.resolve("web/src/utils/i18n.js"), "utf8");
  const seen = new Map();
  const dups = [];
  src.split("\n").forEach((line, idx) => {
    const m = line.match(/^\s*\[\s*"([^"]+)"\s*,\s*"([^"]*)"\s*\]/);
    if (!m) return;
    const key = m[1];
    if (seen.has(key)) {
      dups.push(`${key} (lines ${seen.get(key)} & ${idx + 1})`);
    } else {
      seen.set(key, idx + 1);
    }
  });
  assert.deepEqual(dups, [], `Duplicate ZH_EXACT keys detected: ${dups.join(", ")}`);
});

test("i18n translates exact phrases, dynamic callback patterns, t(), and lossless DOM subtrees", () => {
  state.lang = "en";
  assert.equal(getLang(), "en");
  assert.equal(translatePhrase("Account"), "Account");
  assert.equal(translatePhrase(123), 123);
  assert.equal(t("Account", "定制"), "Account");

  state.lang = "zh";
  assert.equal(getLang(), "zh");
  assert.equal(t("Account", "定制"), "定制");
  assert.equal(t("Account"), "账户");
  assert.equal(translatePhrase("   "), "   ");
  assert.equal(translatePhrase("  Account  "), "  账户  ");
  assert.equal(translatePhrase("By Account"), "按账户");
  assert.equal(translatePhrase("NEW BUY ↑"), "新建仓 ↑");
  assert.equal(translatePhrase("NEW BUY ↓"), "新建仓 ↓");
  assert.equal(translatePhrase("CustomMetric ↑"), "CustomMetric ↑");
  assert.equal(translatePhrase("Manage Alerts"), "管理预警");
  assert.equal(translatePhrase("Dismiss"), "忽略");
  assert.equal(translatePhrase("Runtime & Service Guardrails"), "运行状态与免费额度护栏");
  assert.equal(translatePhrase("32 Sectors · 18 Up / 14 Down (5D)"), "32 个板块 · 18 涨 / 14 跌 (5D)");
  assert.equal(translatePhrase("11 Sectors · 6 Up / 5 Down"), "11 个板块 · 6 涨 / 5 跌");
  assert.equal(translatePhrase("ALERT TRIGGERED (3)"), "已触发预警 (3)");
  assert.equal(
    translatePhrase("Page 1 · Showing 48 filers (15,811+ indexed filings)"),
    "第 1 页 · 当前显示 48 家机构（已索引 15,811+ 份报告）"
  );
  assert.equal(translatePhrase("Smart Money 13F"), "机构 13F 持仓");
  assert.equal(translatePhrase("Style Check"), "风格体检");
  assert.equal(translatePhrase("High Conviction"), "高度集中");
  assert.equal(translatePhrase("+14.2% Added"), "+14.2% 增持");
  assert.equal(translatePhrase("-8.5% Trimmed"), "-8.5% 减持");
  assert.equal(translatePhrase("All Holdings (25)"), "全部持仓 (25)");
  assert.equal(translatePhrase("Holds AAPL (26.2%)"), "持有 AAPL (26.2%)");
  assert.equal(translatePhrase("+2 New · -1 Exited"), "+2 新建 · -1 清仓");
  assert.equal(translatePhrase("Live · 09:34:10"), "实时 · 09:34:10");
  assert.equal(translatePhrase("24/7 Live · 12:00:00"), "24/7 实时 · 12:00:00");
  assert.equal(translatePhrase("US Market Open · S&P 500 +0.42%"), "美股开盘中 · S&P 500 +0.42%");
  assert.equal(translatePhrase("Day Range"), "日内区间");
  assert.equal(translatePhrase("Open TD Direct Investing"), "打开 TD Direct Investing");
  assert.equal(translatePhrase("Open Trade Coach Something"), "Open Trade Coach Something");
  assert.equal(
    translatePhrase(
      "Your newest trade is 120 days old. Re-export from your broker and drop the CSV here to refresh Trade Coach — duplicates are skipped automatically."
    ),
    "你最新的一笔交易已经是 120 天前。请从券商重新导出 CSV 并拖到这里刷新交易教练，重复成交会自动跳过。"
  );
  assert.equal(
    translatePhrase("Last trade on file is 45 days old. A fresh monthly export keeps your ACB and bias audits current."),
    "已导入的最新交易是 45 天前。每月导出一次，可以让 ACB 成本和行为审计保持最新。"
  );
  assert.equal(translatePhrase("Tax Report (ACB & Superficial Loss)"), "税务报告（ACB 与表面亏损）");
  assert.equal(translatePhrase("NVDA"), "NVDA");
  assert.equal(translatePhrase("BRK.B"), "BRK.B");

  // Quick Alert drawer condition labels, saved-alert toasts, and mobile action feedback toasts
  assert.equal(
    translatePhrase("Alert saved: NVDA · Price Drops Below $120.00"),
    "已保存预警：NVDA · 价格跌破 $120.00"
  );
  assert.equal(translatePhrase("Alert saved: NVDA · 20D Resistance Breakout"), "已保存预警：NVDA · 突破 20 日阻力位");
  assert.equal(translatePhrase("Alert saved: NVDA · Custom Rule"), "已保存预警：NVDA · Custom Rule");
  assert.equal(translatePhrase("RSI(14) Below 30"), "RSI(14) 低于 30");
  assert.equal(translatePhrase("Forward P/E Below 22.0x · cheap"), "远期市盈率低于 22.0x · cheap");
  assert.equal(translatePhrase("20D Support Breakdown"), "跌破 20 日支撑位");
  assert.equal(translatePhrase("Removed NVDA thesis note"), "已删除 NVDA 的投资逻辑笔记");
  assert.equal(translatePhrase("Removed NVDA from Portfolio Studio"), "已将 NVDA 移出组合工作室");
  assert.equal(translatePhrase("Removed NVDA tax lot"), "已删除 NVDA 的持仓批次");
  assert.equal(translatePhrase("Removed NVDA execution"), "已删除 NVDA 的成交记录");
  assert.equal(translatePhrase("Loaded Account basket (4 tickers)"), "已载入 账户 组合（4 只标的）");
  assert.equal(translatePhrase("Opened Core Growth in Portfolio Studio"), "已在组合工作室打开 Core Growth");
  assert.equal(translatePhrase("Exported 42 screened rows to CSV"), "已导出 42 行筛选结果至 CSV");
  assert.equal(translatePhrase("AI filter error: timeout"), "AI 筛选出错：timeout");
  assert.equal(translatePhrase("Could not save alert: offline"), "预警保存失败：offline");
  assert.equal(translatePhrase("Could not remove alert: offline"), "预警移除失败：offline");
  assert.equal(translatePhrase("Could not remove lot: offline"), "持仓批次删除失败：offline");
  assert.equal(translatePhrase("Could not remove execution: offline"), "成交记录删除失败：offline");
  assert.equal(translatePhrase("Could not update emotion tag: offline"), "情绪标签更新失败：offline");
  assert.equal(translatePhrase("Delete failed: denied"), "删除失败：denied");
  assert.equal(translatePhrase("Save error: denied"), "保存失败：denied");
  assert.equal(
    translatePhrase("Analyst consensus target not available yet for NVDA"),
    "NVDA 的分析师一致目标价暂未就绪"
  );
  assert.equal(translatePhrase("Removing..."), "移除中...");
  assert.equal(translatePhrase("Updated portfolio solver (8 assets)"), "已完成 8 个资产的组合优化求解");

  // Exercise all dynamic callback patterns in ZH_PATTERNS
  assert.equal(translatePhrase("HEALTHY · 88"), "健康 · 88");
  assert.equal(translatePhrase("HIGH LEAK · 28"), "高漏损 · 28");
  assert.equal(translatePhrase("WATCH · 60"), "需关注 · 60");
  assert.ok(
    translatePhrase(
      "Discipline Score 82/100 (B+) across 14 closed round-trips (64.3% win rate, 1.8x PF). Primary psychological leak: Disposition Effect — Losers held 18.0d vs Winners 6.0d (3.0x ratio)."
    ).includes("交易纪律评分 82/100 (B+)")
  );
  assert.equal(translatePhrase("10Y–2Y: -25 bps (Inverted)"), "10Y–2Y 利差: -25 bps (倒挂)");
  assert.equal(translatePhrase("10Y–2Y: +40 bps (Normal)"), "10Y–2Y 利差: +40 bps (正常)");
  assert.equal(translatePhrase("A- · Account"), "A- · 账户");
  assert.ok(
    translatePhrase("Account — 85/100 Discipline Score (12 closed round-trips audited)").includes("纪律评分 85/100")
  );
  assert.equal(translatePhrase("Next Earnings: 2026-04-28 (Today)"), "下次财报: 2026-04-28 (今日)");
  assert.equal(translatePhrase("Next Earnings: 2026-05-01 (in 5d)"), "下次财报: 2026-05-01 (5天后)");
  assert.equal(translatePhrase("Ex-Div: 2026-04-28 (Today)"), "除息日: 2026-04-28 (今日)");
  assert.equal(translatePhrase("Ex-Div: 2026-05-01 (in 3d)"), "除息日: 2026-05-01 (3天后)");
  assert.equal(translatePhrase("18 analysts · Score 4.4/5"), "18 位分析师 · 综合分 4.4/5");
  assert.equal(translatePhrase("18 analysts"), "18 位分析师");
  assert.equal(translatePhrase("12 active targets · Upd Mar 10"), "12 份有效目标价 · 更新 Mar 10");
  assert.equal(translatePhrase("12 active targets"), "12 份有效目标价");
  assert.ok(
    translatePhrase(
      "NVDA trades at 25.0x P/E (18th pct vs 10Y median 34.0x) — Historically Discounted Zone"
    ).includes("处于历史低估折价区")
  );
  assert.ok(
    translatePhrase(
      "NVDA trades at 55.0x P/E (92nd pct vs 10Y median 34.0x) — Historically Rich Premium"
    ).includes("NVDA")
  );
  assert.ok(
    translatePhrase(
      "NVDA trades at 55.0x P/E (92th pct vs 10Y median 34.0x) — Historically Rich Premium"
    ).includes("处于历史高估溢价区")
  );
  assert.ok(
    translatePhrase(
      "NVDA trades at 34.0x P/E (50th pct vs 10Y median 34.0x) — Mid-Cycle Fair Valuation Band"
    ).includes("处于历史合理估值中枢")
  );
  assert.ok(
    translatePhrase("Cleared prior 60-day resistance at $150.00 (+3.2% breakout)").includes("前60日阻力位")
  );
  assert.ok(
    translatePhrase("Cleared prior 20-day resistance at $150.00 (+3.2% breakout)").includes("前20日阻力位")
  );
  assert.ok(
    translatePhrase("Slipped -2.4% below prior 60-day support floor ($120.00)").includes("前60日支撑位")
  );
  assert.ok(
    translatePhrase("Slipped -2.4% below prior 20-day support floor ($120.00)").includes("前20日支撑位")
  );
  assert.equal(translatePhrase("Account · 2026-02-14"), "账户 · 2026-02-14");
  assert.equal(translatePhrase("Account · Filed Recent"), "账户 · 披露 近期");
  assert.equal(translatePhrase("Account · Filed 2026-02-14"), "账户 · 披露 2026-02-14");
  assert.equal(
    translatePhrase("Scanning 10/50 live securities for Tech & Semis..."),
    "正在扫描 科技与半导体 (10/50)..."
  );

  // Full DOM lifecycle: initI18n, setLang, toggleLang, MutationObserver + RAF auto-translate
  const dom = createMinimalDom();
  globalThis.document = dom.doc;
  globalThis.NodeFilter = { SHOW_TEXT: 4 };

  let observerCb = null;
  globalThis.MutationObserver = class {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
  };
  const rafQueue = [];
  globalThis.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };

  storageMap.set("oxide_lang_v63", "zh");
  initI18n();
  assert.equal(dom.doc.documentElement.lang, "zh-CN");
  assert.equal(dom.textNodes[0].nodeValue, "市场脉搏");
  // Skipped elements remain untouched in English
  assert.equal(dom.textNodes[2].nodeValue, "Market Pulse");
  assert.equal(dom.textNodes[3].nodeValue, "Market Pulse");
  assert.equal(dom.textNodes[4].nodeValue, "Market Pulse");
  assert.equal(dom.inputEl.getAttribute("placeholder"), "请输入邀请码...");
  assert.equal(dom.optZh.classList.contains("active"), true);

  // Trigger MutationObserver -> schedules RAF -> translates newly mutated text
  dom.textNodes[0].nodeValue = "Account";
  observerCb?.();
  observerCb?.(); // Second mutation while pendingFrame set is coalesced
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(dom.textNodes[0].nodeValue, "市场脉搏");

  // Click toggle button switches back to English losslessly
  dom.toggleBtn.click();
  assert.equal(getLang(), "en");
  assert.equal(dom.doc.documentElement.lang, "en");
  assert.equal(dom.textNodes[0].nodeValue, "Market Pulse");
  assert.equal(dom.inputEl.getAttribute("placeholder"), "Enter invitation code...");
  assert.equal(dom.optEn.classList.contains("active"), true);

  // Explicit setLang / toggleLang / null root safety
  toggleLang();
  assert.equal(getLang(), "zh");
  setLang("en");
  assert.equal(getLang(), "en");
  applyLanguageToSubtree(null);
});

test("membership.js defines complete bilingual tiers and audit-first rules", () => {
  assert.deepEqual(
    MEMBERSHIP_TIERS.map((tier) => tier.id),
    ["guest", "member", "founding"]
  );
  for (const tier of MEMBERSHIP_TIERS) {
    assert.ok(tier.name && tier.nameZh);
    assert.ok(tier.priceLabel && tier.priceLabelZh);
    assert.ok(tier.tagline && tier.taglineZh);
    assert.equal(tier.features.length, tier.featuresZh.length);
    assert.ok(tier.features.length >= 3);
  }
  assert.equal(MEMBERSHIP_RULES.length, MEMBERSHIP_RULES_ZH.length);
  assert.ok(MEMBERSHIP_RULES.some((r) => r.includes("never signals")));
});

test("liveTicker cadence pauses on closed markets and mutual funds to preserve $0 free tier", () => {
  assert.equal(isMutualFundSymbol("FXAIX"), true);
  assert.equal(isMutualFundSymbol("NVDA"), false);
  assert.equal(resolvePollIntervalMs("NVDA", "REG_MKT"), 8_000);
  assert.equal(resolvePollIntervalMs("NVDA", "PRE_MKT"), 15_000);
  assert.equal(resolvePollIntervalMs("NVDA", "POST_MKT"), 15_000);
  assert.equal(resolvePollIntervalMs("NVDA", "CLOSED"), null);
  assert.equal(resolvePollIntervalMs("FXAIX", "REG_MKT"), null);
  assert.equal(resolvePollIntervalMs("STRESS-REGIME", "REG_MKT"), null);
});
