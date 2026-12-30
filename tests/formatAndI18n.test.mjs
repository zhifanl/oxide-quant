import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { state } from "../web/src/store.js";
import {
  escapeHtml,
  fmtCompactUsd,
  fmtPct,
  fmtPrice,
  fmtUsd,
  fmtVol,
  safeHttpUrl,
} from "../web/src/utils/format.js";
import { translatePhrase } from "../web/src/utils/i18n.js";
import { isMutualFundSymbol, resolvePollIntervalMs } from "../web/src/services/liveTicker.js";

test("format helpers handle negative compact USD, NaN/Infinity guards, and apostrophe escaping", () => {
  assert.equal(fmtCompactUsd(-5_200_000), "-$5.2M");
  assert.equal(fmtCompactUsd(-2_500_000_000), "-$2.50B");
  assert.equal(fmtCompactUsd(1_450_000_000_000), "$1.45T");
  assert.equal(fmtCompactUsd(12_000), "$12K");
  assert.equal(fmtCompactUsd(-420), "-$420");
  assert.equal(fmtCompactUsd(NaN), "—");
  assert.equal(fmtCompactUsd(Infinity), "—");

  assert.equal(fmtUsd(-1234.5), "-$1,234.50");
  assert.equal(fmtUsd(Infinity), "—");
  assert.equal(fmtPrice(0.4521), "$0.4521");
  assert.equal(fmtPrice(NaN), "—");
  assert.equal(fmtPct(3.456), "+3.46%");
  assert.equal(fmtPct(-1.2), "-1.20%");
  assert.equal(fmtPct(Infinity), "—");
  assert.equal(fmtVol(2_500_000), "2.50M");
  assert.equal(fmtVol(0), "—");

  assert.equal(
    escapeHtml(`<a title="x'y">&`),
    "&lt;a title=&quot;x&#39;y&quot;&gt;&amp;"
  );
  assert.equal(safeHttpUrl("https://www.sec.gov/edgar"), "https://www.sec.gov/edgar");
  assert.equal(safeHttpUrl("javascript:alert(1)"), "#");
  assert.equal(safeHttpUrl("data:text/html,<script>"), "#");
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

test("i18n translates topbar Account, ALL-CAPS sortable headers, and dynamic patterns accurately", () => {
  const prevLang = state.lang;
  try {
    state.lang = "en";
    assert.equal(translatePhrase("Account"), "Account");

    state.lang = "zh";
    assert.equal(translatePhrase("Account"), "账户");
    assert.equal(translatePhrase("By Account"), "按账户");
    assert.equal(translatePhrase("NEW BUY ↑"), "新建仓 ↑");
    assert.equal(translatePhrase("NEW BUY ↓"), "新建仓 ↓");
    assert.equal(translatePhrase("Manage Alerts"), "管理预警");
    assert.equal(translatePhrase("Dismiss"), "忽略");
    assert.equal(translatePhrase("Runtime & Service Guardrails"), "运行状态与免费额度护栏");
    assert.equal(
      translatePhrase("32 Sectors · 18 Up / 14 Down (5D)"),
      "32 个板块 · 18 涨 / 14 跌 (5D)"
    );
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
    // Pure tickers stay untouched
    assert.equal(translatePhrase("NVDA"), "NVDA");
    assert.equal(translatePhrase("BRK.B"), "BRK.B");
  } finally {
    state.lang = prevLang;
  }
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
