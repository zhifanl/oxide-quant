/**
 * OxideQuant Unified Entity Icon Engine (Companies, ETFs, Mutual Funds, Crypto & SEC 13F Institutions).
 *
 * Design principles:
 * - Zero hardcoded company/fund rosters: resolves logos dynamically from free public CDNs & live SEC metadata.
 * - Zero layout shift & zero broken images: renders a deterministic monogram/crest underneath and fades in
 *   the real logo on a crisp light plate once loaded (so dark/black marks like Apple or BlackRock stay vivid
 *   in Obsidian Dark mode).
 * - 100% CSP-compliant: uses a single capture-phase delegated load/error handler instead of inline handlers.
 * - Bounded in-memory resolved/failed caches prevent duplicate 404 fetches & flicker during live 15s ticking.
 */

import { escapeHtml, isCryptoSymbol } from "./format.js";

const MAX_CACHE_ENTRIES = 600;
const resolvedUrlCache = new Map(); // cacheKey -> known working URL
const failedUrlSet = new Set(); // failed URLs never retried in session
let fallbackHandlerInstalled = false;

const TICKER_PALETTES = [
  { bg: "rgba(59, 130, 246, 0.16)", fg: "#60a5fa", border: "rgba(59, 130, 246, 0.34)" },
  { bg: "rgba(16, 185, 129, 0.16)", fg: "#34d399", border: "rgba(16, 185, 129, 0.34)" },
  { bg: "rgba(139, 92, 246, 0.16)", fg: "#a78bfa", border: "rgba(139, 92, 246, 0.34)" },
  { bg: "rgba(245, 158, 11, 0.16)", fg: "#fbbf24", border: "rgba(245, 158, 11, 0.34)" },
  { bg: "rgba(6, 182, 212, 0.16)", fg: "#22d3ee", border: "rgba(6, 182, 212, 0.34)" },
  { bg: "rgba(236, 72, 153, 0.16)", fg: "#f472b6", border: "rgba(236, 72, 153, 0.34)" },
  { bg: "rgba(99, 102, 241, 0.16)", fg: "#818cf8", border: "rgba(99, 102, 241, 0.34)" },
  { bg: "rgba(20, 184, 166, 0.16)", fg: "#2dd4bf", border: "rgba(20, 184, 166, 0.34)" },
];

const INSTITUTION_CATEGORY_PALETTES = {
  hedge: { bg: "rgba(139, 92, 246, 0.18)", fg: "#a78bfa", border: "rgba(139, 92, 246, 0.38)" },
  quant: { bg: "rgba(6, 182, 212, 0.18)", fg: "#22d3ee", border: "rgba(6, 182, 212, 0.38)" },
  asset: { bg: "rgba(59, 130, 246, 0.18)", fg: "#60a5fa", border: "rgba(59, 130, 246, 0.38)" },
  pension: { bg: "rgba(16, 185, 129, 0.18)", fg: "#34d399", border: "rgba(16, 185, 129, 0.38)" },
  endowment: { bg: "rgba(245, 158, 11, 0.18)", fg: "#fbbf24", border: "rgba(245, 158, 11, 0.38)" },
  bank: { bg: "rgba(99, 102, 241, 0.18)", fg: "#818cf8", border: "rgba(99, 102, 241, 0.38)" },
  family: { bg: "rgba(236, 72, 153, 0.18)", fg: "#f472b6", border: "rgba(236, 72, 153, 0.38)" },
  venture: { bg: "rgba(20, 184, 166, 0.18)", fg: "#2dd4bf", border: "rgba(20, 184, 166, 0.38)" },
};

const INSTITUTION_STOP_WORDS = new Set([
  "THE",
  "OF",
  "AND",
  "CO",
  "COMPANY",
  "INC",
  "INCORPORATED",
  "CORP",
  "CORPORATION",
  "LLC",
  "LP",
  "LLP",
  "LTD",
  "LIMITED",
  "PLC",
  "SA",
  "AG",
  "NV",
  "NA",
  "CAPITAL",
  "MANAGEMENT",
  "ASSET",
  "ASSETS",
  "ADVISORS",
  "ADVISERS",
  "ADVISORY",
  "PARTNERS",
  "INVESTMENT",
  "INVESTMENTS",
  "FUND",
  "FUNDS",
  "HOLDINGS",
  "HOLDING",
  "GROUP",
  "TRUST",
  "GLOBAL",
  "INTERNATIONAL",
  "FINANCIAL",
  "SERVICES",
  "SECURITIES",
  "WEALTH",
  "PRIVATE",
  "INSTITUTIONAL",
]);

function hashString(input) {
  let h = 2166136261;
  const s = String(input || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function setBoundedResolved(key, url) {
  if (!key || !url) return;
  if (resolvedUrlCache.size >= MAX_CACHE_ENTRIES && !resolvedUrlCache.has(key)) {
    const oldest = resolvedUrlCache.keys().next().value;
    if (oldest !== undefined) resolvedUrlCache.delete(oldest);
  }
  resolvedUrlCache.set(key, url);
}

function markUrlFailed(url) {
  if (!url) return;
  if (failedUrlSet.size >= MAX_CACHE_ENTRIES && !failedUrlSet.has(url)) {
    const oldest = failedUrlSet.values().next().value;
    if (oldest !== undefined) failedUrlSet.delete(oldest);
  }
  failedUrlSet.add(url);
}

export function clearEntityIconCaches() {
  resolvedUrlCache.clear();
  failedUrlSet.clear();
}

export function isNonLogoSymbol(rawSymbol) {
  const s = String(rawSymbol || "").trim().toUpperCase();
  if (!s) return true;
  if (s.startsWith("STRESS-")) return true;
  if (s.startsWith("^") || s.startsWith(".") || s.startsWith("@")) return true;
  if (s.includes("=") || /^US\d+[MY]$/.test(s)) return true;
  return false;
}

/**
 * Normalizes a ticker for public equity/ETF/fund logo CDNs:
 * - Preserves international exchange suffixes like `.TO`, `.V`, `.L`, `.HK`.
 * - Converts U.S. share-class dots like `BRK.B`, `BF.B` to hyphen `BRK-B`, `BF-B`.
 */
export function normalizeLogoSymbol(rawSymbol) {
  const s = String(rawSymbol || "").trim().toUpperCase();
  if (!s) return "";
  if (/^[A-Z]{1,5}\.[A-Z]$/.test(s)) {
    return s.replace(".", "-");
  }
  return s;
}

export function extractCryptoBase(rawSymbol) {
  const s = String(rawSymbol || "").trim().toUpperCase();
  if (!s) return "";
  if (s.endsWith("-USD") || s.endsWith("-USDT") || s.endsWith("-USDC")) {
    return s.split("-")[0];
  }
  if (s.endsWith("USDT") && s.length > 4) return s.slice(0, -4);
  if (s.endsWith("USD") && s.length > 5) return s.slice(0, -3);
  return s;
}

export function extractInstitutionMonogram(name) {
  const clean = String(name || "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .trim();
  if (!clean) return "IF";
  const allWords = clean.split(/\s+/).filter(Boolean);
  const meaningful = allWords.filter((w) => !INSTITUTION_STOP_WORDS.has(w) && w.length >= 2);
  const words = meaningful.length ? meaningful : allWords;
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`;
  }
  const single = words[0] || "IF";
  return single.slice(0, 2);
}

export function classifyInstitutionPaletteKey(categoryLabel = "", name = "") {
  const hay = `${categoryLabel} ${name}`.toLowerCase();
  if (/quant|systematic|algorithm|analytics|market maker|renaissance|citadel|aqr|jane street|two sigma|d\.?\s*e\.?\s*shaw/i.test(hay)) {
    return "quant";
  }
  if (/pension|sovereign|retirement|teachers|calpers|norges/i.test(hay)) {
    return "pension";
  }
  if (/endowment|foundation|university|college|harvard|gates/i.test(hay)) {
    return "endowment";
  }
  if (/bank|insur|custody|bancorp|berkshire|markel|fairfax/i.test(hay)) {
    return "bank";
  }
  if (/family|wealth|private|duquesne|soros|point72/i.test(hay)) {
    return "family";
  }
  if (/venture|growth|biotech|healthcare|tech|tiger|coatue|ark/i.test(hay)) {
    return "venture";
  }
  if (/hedge|activist|long\/short|l\/s|multi-strategy|value|pershing|scion|appaloosa|third point|bridgewater|baupost/i.test(hay)) {
    return "hedge";
  }
  return "asset";
}

export function sanitizeDomain(rawDomain) {
  const raw = String(rawDomain || "").trim().toLowerCase();
  if (!raw) return "";
  const stripped = raw
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0]
    .trim();
  if (!/^[a-z0-9][a-z0-9.-]{2,80}\.[a-z]{2,12}$/.test(stripped)) return "";
  return stripped;
}

/**
 * Computes deterministic icon metadata + ordered free CDN logo candidates for any ticker.
 */
export function getTickerIconSpec(rawSymbol, meta = null) {
  const sym = String(rawSymbol || "").trim().toUpperCase();
  const crypto = isCryptoSymbol(sym) || meta?.sector === "crypto_spot";
  const nonLogo = !crypto && isNonLogoSymbol(sym);

  let urls = [];
  let monogram = "OX";
  let kind = "equity";

  if (crypto) {
    kind = "crypto";
    const base = extractCryptoBase(sym);
    const lower = base.toLowerCase();
    monogram = base.slice(0, 3) || "CRY";
    if (/^[a-z0-9]{2,10}$/.test(lower)) {
      urls = [
        `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${encodeURIComponent(lower)}.png`,
        `https://assets.coincap.io/assets/icons/${encodeURIComponent(lower)}@2x.png`,
        `https://financialmodelingprep.com/image-stock/${encodeURIComponent(base)}USD.png`,
      ];
    }
  } else if (nonLogo) {
    kind = "macro";
    const cleaned = sym.replace(/^[^A-Z0-9]+/, "");
    monogram = cleaned.slice(0, 3) || "IDX";
  } else {
    const sector = String(meta?.sector || "");
    kind =
      sector === "mutual_fund"
        ? "fund"
        : sector === "passive_etf" || sector === "fixed_income_commodity"
        ? "etf"
        : "equity";
    const logoSym = normalizeLogoSymbol(sym);
    const basePart = logoSym.split(".")[0];
    monogram = basePart.replace(/[^A-Z0-9]/g, "").slice(0, 3) || "EQ";
    if (/^[A-Z0-9.\-]{1,12}$/.test(logoSym)) {
      urls = [
        `https://financialmodelingprep.com/image-stock/${encodeURIComponent(logoSym)}.png`,
        `https://assets.parqet.com/logos/symbol/${encodeURIComponent(logoSym)}?format=png`,
      ];
    }
  }

  const palette = TICKER_PALETTES[hashString(sym || "OX") % TICKER_PALETTES.length];
  return {
    cacheKey: `t:${sym}`,
    symbol: sym,
    kind,
    shape: kind === "crypto" ? "circle" : "squircle",
    monogram,
    palette,
    urls,
  };
}

/**
 * Computes deterministic institutional crest + optional live SEC corporate logo/favicon candidates.
 */
export function getInstitutionIconSpec(inst = {}) {
  const cik = String(inst?.cik || "").trim();
  const name = String(inst?.name || inst?.institution_name || "").trim();
  const categoryLabel = String(inst?.category_label || inst?.institution_category || "").trim();
  const ticker = normalizeLogoSymbol(inst?.ticker || inst?.symbol || "");
  const domain = sanitizeDomain(inst?.website_domain || inst?.website || "");

  const urls = [];
  if (ticker && /^[A-Z0-9.\-]{1,10}$/.test(ticker) && !isNonLogoSymbol(ticker)) {
    urls.push(
      `https://financialmodelingprep.com/image-stock/${encodeURIComponent(ticker)}.png`,
      `https://assets.parqet.com/logos/symbol/${encodeURIComponent(ticker)}?format=png`
    );
  }
  if (domain) {
    urls.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`);
  }

  const catKey = classifyInstitutionPaletteKey(categoryLabel, name);
  const palette =
    INSTITUTION_CATEGORY_PALETTES[catKey] ||
    TICKER_PALETTES[hashString(cik || name || "INST") % TICKER_PALETTES.length];

  return {
    cacheKey: `i:${cik || name.toUpperCase()}`,
    kind: "institution",
    shape: "shield",
    categoryKey: catKey,
    monogram: extractInstitutionMonogram(name),
    palette,
    urls,
  };
}

function renderEntityIconFromSpec(spec, { size = 24, className = "", alt = "" } = {}) {
  const px = Math.max(14, Math.min(56, Number(size) || 24));
  const fontPx = Math.max(
    8,
    Math.round(px * (spec.monogram.length >= 3 ? 0.31 : spec.monogram.length === 2 ? 0.38 : 0.44))
  );
  const cached = resolvedUrlCache.get(spec.cacheKey);
  const candidates = cached
    ? [cached]
    : (spec.urls || []).filter((u) => u && !failedUrlSet.has(u));

  const primaryUrl = candidates[0] || "";
  const remaining = candidates.slice(1).join("|");
  const isPreloaded = Boolean(cached && !failedUrlSet.has(cached));
  const shapeCls = `entity-icon-${spec.shape}`;
  const loadedCls = isPreloaded ? " is-loaded" : "";
  const extraCls = className ? ` ${escapeHtml(className)}` : "";
  const styleStr = `width:${px}px;height:${px}px;--ei-bg:${spec.palette.bg};--ei-fg:${spec.palette.fg};--ei-border:${spec.palette.border};--ei-font:${fontPx}px;`;

  const imgHtml = primaryUrl
    ? `<img class="entity-icon-img" src="${escapeHtml(primaryUrl)}" alt="${escapeHtml(
        alt || spec.monogram
      )}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-icon-key="${escapeHtml(
        spec.cacheKey
      )}" data-fallbacks="${escapeHtml(remaining)}" />`
    : "";

  return `<span class="entity-icon ${shapeCls}${loadedCls}${extraCls}" data-kind="${escapeHtml(
    spec.kind
  )}" style="${styleStr}" aria-hidden="true" data-no-i18n="1"><span class="entity-icon-mono">${escapeHtml(
    spec.monogram
  )}</span>${imgHtml}</span>`;
}

export function renderTickerIconHtml(symbol, opts = {}) {
  const spec = getTickerIconSpec(symbol, opts.meta || null);
  return renderEntityIconFromSpec(spec, {
    size: opts.size ?? 24,
    className: opts.className || "",
    alt: `${spec.symbol || "Security"} logo`,
  });
}

export function renderInstitutionIconHtml(inst, opts = {}) {
  const spec = getInstitutionIconSpec(inst);
  return renderEntityIconFromSpec(spec, {
    size: opts.size ?? 28,
    className: opts.className || "",
    alt: `${String(inst?.name || inst?.institution_name || "Institution")} emblem`,
  });
}

/**
 * Installs a single capture-phase delegated load/error listener on `root` (typically `document`)
 * so every `.entity-icon-img` cascades cleanly through free CDN fallbacks and smoothly fades in
 * without any inline HTML event attributes (strict CSP safe).
 */
export function installEntityIconFallbackHandler(root = typeof document !== "undefined" ? document : null) {
  if (!root || typeof root.addEventListener !== "function") return false;
  if (root === (typeof document !== "undefined" ? document : null) && fallbackHandlerInstalled) {
    return true;
  }

  const onImgLoad = (ev) => {
    const img = ev?.target;
    if (!img || !img.classList?.contains?.("entity-icon-img")) return;
    const w = Number(img.naturalWidth || 0);
    const h = Number(img.naturalHeight || 0);
    if (w > 1 && h > 1) {
      const key = img.dataset?.iconKey || "";
      const src = img.getAttribute?.("src") || img.src || "";
      if (key && src) setBoundedResolved(key, src);
      img.parentElement?.classList?.add?.("is-loaded");
    } else {
      handleImgError(img);
    }
  };

  const handleImgError = (img) => {
    if (!img || !img.classList?.contains?.("entity-icon-img")) return;
    const failedSrc = img.getAttribute?.("src") || img.src || "";
    if (failedSrc) markUrlFailed(failedSrc);

    const rawList = String(img.dataset?.fallbacks || "");
    const nextList = rawList
      .split("|")
      .map((s) => s.trim())
      .filter((u) => u && !failedUrlSet.has(u));

    if (nextList.length > 0) {
      const [nextUrl, ...rest] = nextList;
      if (img.dataset) img.dataset.fallbacks = rest.join("|");
      img.setAttribute?.("src", nextUrl);
    } else {
      img.parentElement?.classList?.remove?.("is-loaded");
      img.style.display = "none";
    }
  };

  const onImgError = (ev) => {
    handleImgError(ev?.target);
  };

  root.addEventListener("load", onImgLoad, true);
  root.addEventListener("error", onImgError, true);
  if (root === (typeof document !== "undefined" ? document : null)) {
    fallbackHandlerInstalled = true;
  }
  return true;
}
