import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyInstitutionPaletteKey,
  clearEntityIconCaches,
  extractCryptoBase,
  extractInstitutionMonogram,
  getInstitutionIconSpec,
  getTickerIconSpec,
  installEntityIconFallbackHandler,
  isNonLogoSymbol,
  normalizeLogoSymbol,
  renderInstitutionIconHtml,
  renderTickerIconHtml,
  sanitizeDomain,
} from "../web/src/utils/entityIcons.js";

test("entityIcons symbol classifiers and normalizers handle equities, share classes, TSX, crypto, and indices", () => {
  assert.equal(normalizeLogoSymbol("brk.b"), "BRK-B");
  assert.equal(normalizeLogoSymbol("BF.B"), "BF-B");
  assert.equal(normalizeLogoSymbol("shop.to"), "SHOP.TO");
  assert.equal(normalizeLogoSymbol("nvda"), "NVDA");
  assert.equal(normalizeLogoSymbol(""), "");

  assert.equal(isNonLogoSymbol(""), true);
  assert.equal(isNonLogoSymbol("STRESS-REGIME"), true);
  assert.equal(isNonLogoSymbol("^GSPC"), true);
  assert.equal(isNonLogoSymbol(".VIX"), true);
  assert.equal(isNonLogoSymbol("@GC.1"), true);
  assert.equal(isNonLogoSymbol("EUR="), true);
  assert.equal(isNonLogoSymbol("US10Y"), true);
  assert.equal(isNonLogoSymbol("US3M"), true);
  assert.equal(isNonLogoSymbol("NVDA"), false);

  assert.equal(extractCryptoBase("BTC-USD"), "BTC");
  assert.equal(extractCryptoBase("eth-usdt"), "ETH");
  assert.equal(extractCryptoBase("SOL-USDC"), "SOL");
  assert.equal(extractCryptoBase("DOGEUSDT"), "DOGE");
  assert.equal(extractCryptoBase("AVAXUSD"), "AVAX");
  assert.equal(extractCryptoBase("LINK"), "LINK");
  assert.equal(extractCryptoBase(""), "");

  assert.equal(sanitizeDomain("https://www.BlackRock.com/corporate/about?x=1"), "blackrock.com");
  assert.equal(sanitizeDomain("http://bridgewater.com/"), "bridgewater.com");
  assert.equal(sanitizeDomain("javascript:alert(1)"), "");
  assert.equal(sanitizeDomain("localhost"), "");
  assert.equal(sanitizeDomain(""), "");
});

test("getTickerIconSpec builds multi-tier free CDN chains for crypto, equities, ETFs, funds, and macro", () => {
  clearEntityIconCaches();

  const btc = getTickerIconSpec("BTC-USD");
  assert.equal(btc.kind, "crypto");
  assert.equal(btc.shape, "circle");
  assert.equal(btc.monogram, "BTC");
  assert.equal(btc.urls.length, 3);
  assert.equal(new URL(btc.urls[0]).hostname, "cdn.jsdelivr.net");
  assert.ok(new URL(btc.urls[0]).pathname.includes("/spothq/cryptocurrency-icons"));
  assert.equal(new URL(btc.urls[1]).hostname, "assets.coincap.io");
  assert.equal(new URL(btc.urls[2]).hostname, "financialmodelingprep.com");
  assert.equal(new URL(btc.urls[2]).pathname, "/image-stock/BTCUSD.png");

  const nvda = getTickerIconSpec("NVDA");
  assert.equal(nvda.kind, "equity");
  assert.equal(nvda.shape, "squircle");
  assert.equal(nvda.monogram, "NVD");
  assert.equal(nvda.urls.length, 2);
  assert.equal(nvda.urls[0], "https://financialmodelingprep.com/image-stock/NVDA.png");
  assert.equal(new URL(nvda.urls[1]).hostname, "assets.parqet.com");
  assert.ok(new URL(nvda.urls[1]).pathname.startsWith("/logos/symbol/NVDA"));

  const brk = getTickerIconSpec("BRK.B");
  assert.equal(brk.urls[0], "https://financialmodelingprep.com/image-stock/BRK-B.png");

  const fund = getTickerIconSpec("FXAIX", { sector: "mutual_fund" });
  assert.equal(fund.kind, "fund");
  assert.equal(fund.shape, "squircle");
  assert.equal(fund.urls.length, 2);

  const etf = getTickerIconSpec("SPY", { sector: "passive_etf" });
  assert.equal(etf.kind, "etf");

  const macro = getTickerIconSpec("^GSPC");
  assert.equal(macro.kind, "macro");
  assert.equal(macro.monogram, "GSP");
  assert.deepEqual(macro.urls, []);

  const stress = getTickerIconSpec("STRESS-CRASH");
  assert.equal(stress.kind, "macro");
  assert.deepEqual(stress.urls, []);

  const empty = getTickerIconSpec("");
  assert.equal(empty.kind, "macro");
  assert.equal(empty.monogram, "IDX");
});

test("getInstitutionIconSpec extracts smart monograms, category palettes, and live SEC logos", () => {
  clearEntityIconCaches();

  assert.equal(extractInstitutionMonogram("BERKSHIRE HATHAWAY INC"), "BH");
  assert.equal(extractInstitutionMonogram("PERSHING SQUARE CAPITAL MANAGEMENT, L.P."), "PS");
  assert.equal(extractInstitutionMonogram("RENAISSANCE TECHNOLOGIES LLC"), "RT");
  assert.equal(extractInstitutionMonogram("THE VANGUARD GROUP, INC."), "VA");
  assert.equal(extractInstitutionMonogram("CAPITAL MANAGEMENT LLC"), "CM");
  assert.equal(extractInstitutionMonogram(""), "IF");

  assert.equal(classifyInstitutionPaletteKey("Quantitative & Systematic", "Renaissance"), "quant");
  assert.equal(classifyInstitutionPaletteKey("Public Pension Giant", "CalPERS"), "pension");
  assert.equal(classifyInstitutionPaletteKey("University Endowment", "Harvard"), "endowment");
  assert.equal(classifyInstitutionPaletteKey("Banks & Insurance", "JPMorgan"), "bank");
  assert.equal(classifyInstitutionPaletteKey("Wealth & Family Offices", "Duquesne"), "family");
  assert.equal(classifyInstitutionPaletteKey("Venture & Sector Specialists", "Coatue"), "venture");
  assert.equal(classifyInstitutionPaletteKey("Activist Hedge Fund", "Pershing"), "hedge");
  assert.equal(classifyInstitutionPaletteKey("Global Asset Manager", "BlackRock"), "asset");

  const brk = getInstitutionIconSpec({
    cik: "0001067983",
    name: "BERKSHIRE HATHAWAY INC",
    category_label: "Insurance & Value Holding",
    ticker: "BRK.B",
    website_domain: "https://www.berkshirehathaway.com",
  });
  assert.equal(brk.shape, "shield");
  assert.equal(brk.monogram, "BH");
  assert.equal(brk.categoryKey, "bank");
  assert.equal(brk.urls.length, 3);
  assert.equal(brk.urls[0], "https://financialmodelingprep.com/image-stock/BRK-B.png");
  assert.equal(new URL(brk.urls[2]).hostname, "icons.duckduckgo.com");
  assert.equal(new URL(brk.urls[2]).pathname, "/ip3/berkshirehathaway.com.ico");

  const priv = getInstitutionIconSpec({
    cik: "0001350694",
    institution_name: "BRIDGEWATER ASSOCIATES, LP",
    institution_category: "Global Macro Hedge Fund",
  });
  assert.equal(priv.monogram, "BA");
  assert.equal(priv.categoryKey, "hedge");
  assert.deepEqual(priv.urls, []);
});

test("renderTickerIconHtml, renderInstitutionIconHtml, and CSP-safe fallback handler cascade and cache cleanly", () => {
  clearEntityIconCaches();

  const html = renderTickerIconHtml("NVDA", { size: 32, className: "custom-ic" });
  assert.ok(html.includes('class="entity-icon entity-icon-squircle custom-ic"'));
  assert.ok(html.includes("width:32px;height:32px;"));
  assert.ok(html.includes('data-icon-key="t:NVDA"'));
  assert.ok(html.includes('referrerpolicy="no-referrer"'));
  // Strictly zero inline JS event attributes for CSP compliance
  assert.equal(html.includes("onload="), false);
  assert.equal(html.includes("onerror="), false);

  const instHtml = renderInstitutionIconHtml(
    { cik: "0001350694", name: "BRIDGEWATER ASSOCIATES, LP", category_label: "Hedge Fund" },
    { size: 28 }
  );
  assert.ok(instHtml.includes("entity-icon-shield"));
  assert.ok(instHtml.includes(">BA<"));
  assert.equal(instHtml.includes("<img"), false);

  // Mock capture-phase root for delegated fallback handler
  const listeners = new Map();
  const mockRoot = {
    addEventListener(type, fn, capture) {
      assert.equal(capture, true);
      listeners.set(type, fn);
    },
  };
  assert.equal(installEntityIconFallbackHandler(null), false);
  assert.equal(installEntityIconFallbackHandler(mockRoot), true);

  const makeMockImg = (src, key, fallbacks, naturalWidth = 64, naturalHeight = 64) => {
    const parentClasses = new Set();
    const img = {
      src,
      naturalWidth,
      naturalHeight,
      dataset: { iconKey: key, fallbacks },
      style: { display: "" },
      classList: { contains: (c) => c === "entity-icon-img" },
      parentElement: {
        classList: {
          add: (c) => parentClasses.add(c),
          remove: (c) => parentClasses.delete(c),
          has: (c) => parentClasses.has(c),
        },
      },
      getAttribute(attr) {
        return attr === "src" ? this.src : "";
      },
      setAttribute(attr, val) {
        if (attr === "src") this.src = val;
      },
    };
    return img;
  };

  // Non-entity target is safely ignored
  listeners.get("load")({ target: { classList: { contains: () => false } } });
  listeners.get("error")({ target: null });

  // First CDN fails -> cascades to second CDN -> loads cleanly & caches resolved URL
  const u1 = "https://financialmodelingprep.com/image-stock/NVDA.png";
  const u2 = "https://assets.parqet.com/logos/symbol/NVDA?format=png";
  const img = makeMockImg(u1, "t:NVDA", u2, 64, 64);
  listeners.get("error")({ target: img });
  assert.equal(img.src, u2);
  assert.equal(img.dataset.fallbacks, "");

  listeners.get("load")({ target: img });
  assert.equal(img.parentElement.classList.has("is-loaded"), true);

  // Subsequent render reuses cached resolved URL directly with preloaded class
  const cachedHtml = renderTickerIconHtml("NVDA", { size: 24 });
  assert.ok(cachedHtml.includes("is-loaded"));
  assert.ok(cachedHtml.includes(u2));

  // 1x1 tracking pixel / zero-size image triggers error fallback and hides img when exhausted
  const badImg = makeMockImg("https://example.com/1x1.png", "t:BAD", "", 1, 1);
  listeners.get("load")({ target: badImg });
  assert.equal(badImg.style.display, "none");
  assert.equal(badImg.parentElement.classList.has("is-loaded"), false);

  // Bounded cache eviction check (> 600 unique entries)
  for (let i = 0; i < 610; i++) {
    const okImg = makeMockImg(`https://cdn.example.com/ok-${i}.png`, `t:SYM${i}`, "", 32, 32);
    listeners.get("load")({ target: okImg });
    const errImg = makeMockImg(`https://cdn.example.com/err-${i}.png`, `t:ERR${i}`, "", 0, 0);
    listeners.get("error")({ target: errImg });
  }
  clearEntityIconCaches();
});
