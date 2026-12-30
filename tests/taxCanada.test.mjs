import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCOUNT_KIND_OPTIONS,
  buildTaxCsv,
  cad,
  reviewReasonText,
} from "../web/src/pages/coachTaxPanel.js";
import {
  buildTaxReportFills,
  fetchUsdCadRates,
} from "../web/src/services/engine.js";
import { state } from "../web/src/store.js";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    _map: map,
  };
}

test("fetchUsdCadRates fetches Bank of Canada observations, caches past years, and falls back on errors", async () => {
  const storage = makeMemoryStorage();
  const calls = [];
  const mockFetch = async (url) => {
    calls.push(url);
    if (url.includes("start_date=2024-01-01")) {
      return {
        ok: true,
        async json() {
          return {
            observations: [
              { d: "2024-01-02", FXUSDCAD: { v: "1.3312" } },
              { d: "2024-01-03", FXUSDCAD: { v: "bad" } },
              { d: "2024-06-15", FXUSDCAD: { v: "1.3745" } },
            ],
          };
        },
      };
    }
    if (url.includes("start_date=2025-01-01")) {
      return {
        ok: true,
        async json() {
          return {
            observations: [{ d: "2025-03-01", FXUSDCAD: { v: "1.4210" } }],
          };
        },
      };
    }
    return { ok: false, status: 503 };
  };

  // Invalid / reversed ranges return empty without hitting network
  assert.deepEqual(await fetchUsdCadRates("", "2024-06-01", { fetchImpl: mockFetch, storage }), {});
  assert.deepEqual(await fetchUsdCadRates("2025-01-01", "2024-01-01", { fetchImpl: mockFetch, storage }), {});
  assert.equal(calls.length, 0);

  // Multi-year range fetches both 2024 and 2025
  const rates = await fetchUsdCadRates("2024-01-02", "2025-03-01", { fetchImpl: mockFetch, storage });
  assert.equal(rates["2024-01-02"], 1.3312);
  assert.equal(rates["2024-06-15"], 1.3745);
  assert.equal(rates["2024-01-03"], undefined);
  assert.equal(rates["2025-03-01"], 1.421);
  assert.equal(calls.length, 2);

  // Second call for past years hits localStorage cache with zero network requests
  const cached = await fetchUsdCadRates("2024-01-02", "2025-03-01", {
    fetchImpl: async () => {
      throw new Error("should not fetch cached past years");
    },
    storage,
  });
  assert.deepEqual(cached, rates);

  // Current year keeps stale cache if Bank of Canada is unreachable
  const currentYear = new Date().getUTCFullYear();
  storage.setItem(
    `oxide_boc_usdcad_v1_${currentYear}`,
    JSON.stringify({ fetched_at: 0, rates: { [`${currentYear}-01-02`]: 1.39 } })
  );
  const stale = await fetchUsdCadRates(`${currentYear}-01-02`, `${currentYear}-01-10`, {
    fetchImpl: async () => ({ ok: false, status: 500 }),
    storage,
  });
  assert.equal(stale[`${currentYear}-01-02`], 1.39);
});

test("buildTaxReportFills normalizes broker fills for the Canadian tax engine", () => {
  assert.deepEqual(buildTaxReportFills(null), []);
  const out = buildTaxReportFills([
    {
      id: "f1",
      broker: "Wealthsimple",
      account_label: "Personal",
      symbol: "ry.to",
      side: "SELL",
      quantity: "10",
      price: "125.5",
      fee: "1.25",
      currency: "cad",
      executed_at: "2026-03-10",
    },
    { symbol: "nvda" },
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    id: "f1",
    broker: "Wealthsimple",
    account_label: "Personal",
    symbol: "RY.TO",
    side: "sell",
    quantity: 10,
    price: 125.5,
    fee: 1.25,
    currency: "CAD",
    executed_at: "2026-03-10",
    emotion_tag: null,
    notes: "",
  });
  assert.equal(out[1].account_label, "Personal");
  assert.equal(out[1].side, "buy");
  assert.equal(out[1].currency, "CAD");
  assert.equal(out[1].symbol, "NVDA");
});

test("coachTaxPanel formatters and Schedule 3 CSV export trace exact report numbers", () => {
  assert.equal(ACCOUNT_KIND_OPTIONS.length, 6);
  assert.equal(cad(1234.5), "C$1,234.50");
  assert.equal(cad(-200), "-C$200.00");
  assert.equal(cad(Number.NaN), "—");

  const prevLang = state.lang;
  state.lang = "en";
  assert.match(reviewReasonText("missing_fx_rate"), /Bank of Canada/i);
  assert.equal(reviewReasonText("custom_code"), "custom_code");
  state.lang = "zh";
  assert.match(reviewReasonText("missing_fx_rate"), /加拿大央行/);
  state.lang = prevLang;

  const csv = buildTaxCsv({
    dispositions: [
      {
        date: "2026-03-01",
        symbol: "SHOP.TO",
        account_label: 'Personal "Main"',
        quantity: 100,
        currency: "CAD",
        fx_rate: 1,
        proceeds_cad: 800,
        acb_cad: 1000,
        outlays_cad: 5,
        gain_cad: -205,
        superficial_denied_cad: 205,
        allowable_gain_cad: 0,
        needs_review: true,
        review_reasons: ["acb_incomplete", "option_contract_multiplier"],
      },
    ],
  });
  const lines = csv.split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith("date,symbol,account,quantity,currency,boc_fx_rate,proceeds_cad,acb_cad"));
  assert.equal(
    lines[1],
    '2026-03-01,"SHOP.TO","Personal ""Main""",100,CAD,1.0000,800.00,1000.00,5.00,-205.00,205.00,0.00,yes,"acb_incomplete; option_contract_multiplier"'
  );
});
