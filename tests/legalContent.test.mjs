import test from "node:test";
import assert from "node:assert/strict";

import {
  BACKTEST_HYPOTHETICAL_DISCLOSURE,
  CASL_CONSENT_COPY,
  CHECKOUT_DISCLOSURE,
  getLegalDocument,
  getLegalTabMeta,
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOCUMENTS,
  LEGAL_JURISDICTION,
  LEGAL_LAST_UPDATED,
  LEGAL_REVIEW_BANNER,
  LEGAL_TAB_META,
  LEGAL_TABS,
  LEGAL_VERSION,
  normalizeLegalTab,
} from "../web/src/services/legalContent.js";

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function flattenDocText(doc) {
  const parts = [doc.title, doc.subtitle, doc.summaryCallout];
  for (const sec of doc.sections || []) {
    parts.push(sec.heading, ...(sec.paragraphs || []), ...(sec.bullets || []));
  }
  return parts.join("\n");
}

test("legalContent: metadata constants and tab registry are complete", () => {
  assert.match(LEGAL_VERSION, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(LEGAL_LAST_UPDATED, LEGAL_VERSION);
  assert.match(LEGAL_CONTACT_EMAIL, /^[^@\s]+@[^@\s]+\.[^@\s]+$/);
  assert.match(LEGAL_JURISDICTION, /British Columbia, Canada/);
  assert.deepEqual(LEGAL_TABS, ["terms", "privacy", "refund", "disclaimers"]);
  assert.equal(LEGAL_TAB_META.length, 4);

  for (const meta of LEGAL_TAB_META) {
    assert.ok(meta.id && meta.route && meta.labelEn && meta.labelZh);
    assert.deepEqual(getLegalTabMeta(meta.id), meta);
  }
  assert.equal(getLegalTabMeta("unknown").id, "terms");
});

test("legalContent: normalizeLegalTab maps canonical tabs and aliases safely", () => {
  assert.equal(normalizeLegalTab("terms"), "terms");
  assert.equal(normalizeLegalTab("tos"), "terms");
  assert.equal(normalizeLegalTab("service"), "terms");
  assert.equal(normalizeLegalTab("privacy"), "privacy");
  assert.equal(normalizeLegalTab("PIPEDA"), "privacy");
  assert.equal(normalizeLegalTab("pipa"), "privacy");
  assert.equal(normalizeLegalTab("refund"), "refund");
  assert.equal(normalizeLegalTab("renewal"), "refund");
  assert.equal(normalizeLegalTab("billing"), "refund");
  assert.equal(normalizeLegalTab("cancellation"), "refund");
  assert.equal(normalizeLegalTab("disclaimers"), "disclaimers");
  assert.equal(normalizeLegalTab("disclaimer"), "disclaimers");
  assert.equal(normalizeLegalTab("casl"), "disclaimers");
  assert.equal(normalizeLegalTab("backtest"), "disclaimers");
  assert.equal(normalizeLegalTab("risk"), "disclaimers");
  assert.equal(normalizeLegalTab(""), "terms");
  assert.equal(normalizeLegalTab(null), "terms");
  assert.equal(normalizeLegalTab("nonexistent"), "terms");
});

test("legalContent: all 4 documents exist in EN and zh with zero Unicode emojis", () => {
  for (const tab of LEGAL_TABS) {
    assert.ok(LEGAL_DOCUMENTS[tab], `Missing document bucket for ${tab}`);
    for (const lang of ["en", "zh"]) {
      const doc = getLegalDocument(tab, lang);
      assert.equal(doc.id, tab);
      assert.equal(doc.lang, lang);
      assert.equal(doc.version, LEGAL_VERSION);
      assert.ok(doc.title.length > 3);
      assert.ok(doc.subtitle.length > 10);
      assert.ok(doc.summaryCallout.length > 20);
      assert.ok(Array.isArray(doc.sections) && doc.sections.length >= 5);

      const text = flattenDocText(doc);
      assert.equal(EMOJI_RE.test(text), false, `Found Unicode emoji in ${tab} (${lang})`);
    }
  }
  assert.equal(getLegalDocument("privacy", "zh-CN").lang, "zh");
  assert.equal(getLegalDocument("privacy", undefined).lang, "en");
});

test("legalContent: required regulatory clauses are present in EN and zh", () => {
  const termsEn = flattenDocText(getLegalDocument("terms", "en"));
  const termsZh = flattenDocText(getLegalDocument("terms", "zh"));
  assert.match(termsEn, /British Columbia/i);
  assert.match(termsEn, /licensed financial advisor/i);
  assert.match(termsEn, /NOT establish an advisor-client/i);
  assert.match(termsEn, /US\$180/);
  assert.match(termsEn, /US\$19/);
  assert.match(termsEn, /US\$299/);
  assert.match(termsZh, /不列颠哥伦比亚省/);
  assert.match(termsZh, /持牌财务顾问/);

  const privacyEn = flattenDocText(getLegalDocument("privacy", "en"));
  const privacyZh = flattenDocText(getLegalDocument("privacy", "zh"));
  assert.match(privacyEn, /PIPEDA/);
  assert.match(privacyEn, /BC PIPA/);
  assert.match(privacyEn, /Privacy Officer/i);
  assert.match(privacyEn, /OIPC BC/);
  assert.match(privacyEn, /outside Canada/i);
  assert.match(privacyZh, /PIPEDA/);
  assert.match(privacyZh, /BC PIPA/);
  assert.match(privacyZh, /隐私官/);

  const refundEn = flattenDocText(getLegalDocument("refund", "en"));
  const refundZh = flattenDocText(getLegalDocument("refund", "zh"));
  assert.match(refundEn, /14/);
  assert.match(refundEn, /no-questions-asked/i);
  assert.match(refundEn, /automatically renews/i);
  assert.match(refundEn, /US\$180/);
  assert.match(refundEn, /US\$19/);
  assert.match(refundEn, /US\$299/);
  assert.match(refundZh, /14 天/);
  assert.match(refundZh, /自动续费/);

  const discEn = flattenDocText(getLegalDocument("disclaimers", "en"));
  const discZh = flattenDocText(getLegalDocument("disclaimers", "zh"));
  assert.match(discEn, /HYPOTHETICAL OR SIMULATED PERFORMANCE/i);
  assert.match(discEn, /NOT INDICATIVE OF FUTURE RESULTS/i);
  assert.match(discEn, /CASL/);
  assert.match(discEn, /unchecked-by-default/i);
  assert.match(discEn, /10 business days/i);
  assert.match(discZh, /假设性或模拟绩效/);
  assert.match(discZh, /CASL/);
  assert.match(discZh, /10 个工作日/);
});

test("legalContent: checkout, CASL, backtest, and legal-review banners are bilingual and emoji-free", () => {
  const strings = [
    LEGAL_REVIEW_BANNER.en,
    LEGAL_REVIEW_BANNER.zh,
    CHECKOUT_DISCLOSURE.en.heading,
    CHECKOUT_DISCLOSURE.en.body,
    CHECKOUT_DISCLOSURE.zh.heading,
    CHECKOUT_DISCLOSURE.zh.body,
    CASL_CONSENT_COPY.en.checkboxLabel,
    CASL_CONSENT_COPY.en.checkboxHint,
    CASL_CONSENT_COPY.zh.checkboxLabel,
    CASL_CONSENT_COPY.zh.checkboxHint,
    BACKTEST_HYPOTHETICAL_DISCLOSURE.en,
    BACKTEST_HYPOTHETICAL_DISCLOSURE.zh,
  ];
  for (const s of strings) {
    assert.ok(typeof s === "string" && s.length > 12);
    assert.equal(EMOJI_RE.test(s), false);
  }
  assert.match(CHECKOUT_DISCLOSURE.en.body, /14-day/i);
  assert.match(CHECKOUT_DISCLOSURE.en.body, /renew automatically/i);
  assert.match(CASL_CONSENT_COPY.en.checkboxLabel, /CASL/);
  assert.match(BACKTEST_HYPOTHETICAL_DISCLOSURE.en, /Hypothetical Performance Disclosure/i);
});
