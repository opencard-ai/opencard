import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardSeoMeta } from "../lib/card-seo";
import { knownNoForeignFee } from "../lib/foreign-fee";
import { t } from "../lib/i18n";
import { getGuide, getLocalizedGuide } from "../lib/guides";
import { getAllCards, isClosedToNewApplicants, type CreditCard } from "../lib/cards";

const ids = ["comenity-ulta-beauty-mastercard", "barclays-old-navy-navyist-rewards-mastercard", "chase-ink-biz-unlimited", "capital-one-quicksilver", "chase-ink-biz-cash", "capital-one-spark-cash", "chase-united-club-infinite", "barclays-banana-republic-rewards-mastercard", "capital-one-savor", "barclays-gap-good-rewards-mastercard", "southwest-rapid-rewards-premier", "boa-biz-advantage-customized-cash", "boa-biz-advantage-travel", "boa-biz-advantage-unlimited-cash", "barclays-athleta-rewards-mastercard"];
function card(id: string): CreditCard { return JSON.parse(readFileSync(new URL(`../data/cards/${id}.json`, import.meta.url), "utf8")); }
function check(meta: { title: string; description: string }) {
  assert.ok(meta.title.length <= 60, `${meta.title.length}: ${meta.title}`);
  assert.ok(meta.description.length <= 155, `${meta.description.length}: ${meta.description}`);
  assert.match(meta.title, /2026/);
}
test("all CTR card targets fit the full rendered snippet budget", () => {
  for (const id of ids) check(cardSeoMeta(card(id), "en"));
  assert.match(cardSeoMeta(card(ids[1]), "en").title, /^Old Navy Credit Card/);
  assert.match(cardSeoMeta(card(ids[0]), "en").title, /^Ulta Credit Card/);
  for (const id of ids.filter(id => /barclays/.test(id))) {
    const meta = cardSeoMeta(card(id), "en");
    assert.doesNotMatch(meta.title, /5%|5x/i);
    assert.match(meta.description, /store credit/);
  }
});
test("Growth CTR snippets distinguish cash products and respect the no-FX evidence rule", () => {
  const quicksilver = cardSeoMeta(card("capital-one-quicksilver"), "en");
  assert.match(quicksilver.title, /Quicksilver Cash Rewards/);
  assert.doesNotMatch(quicksilver.title, /capital 1/i);
  assert.match(quicksilver.description, /cash-back card/);
  const customized = cardSeoMeta(card("boa-biz-advantage-customized-cash"), "en");
  assert.equal(customized.title, "BofA Business Customized Cash Rewards: No Annual Fee (2026)");
  assert.match(customized.description, /Business Advantage Customized Cash Rewards/);
  const travel = cardSeoMeta(card("boa-biz-advantage-travel"), "en");
  assert.equal(travel.title, "Bank of America Business Travel: No Annual Fee (2026)");
  assert.match(travel.description, /Business Advantage Travel Rewards/);
  // The record does not capture the issuer's combined choice/dining cap.
  assert.doesNotMatch(customized.description, /3%|2%|50,000/);
  const unlimited = cardSeoMeta(card("boa-biz-advantage-unlimited-cash"), "en");
  assert.match(unlimited.title, /Business Unlimited Cash/);
  assert.doesNotMatch(unlimited.title, /Cash Rewards/);
  assert.match(unlimited.description, /unlimited 1\.5%/);
  assert.doesNotMatch(unlimited.description, /1\.87|2\.62/);
  for (const id of ["capital-one-quicksilver", "boa-biz-advantage-customized-cash", "boa-biz-advantage-travel", "boa-biz-advantage-unlimited-cash"]) {
    const record = card(id);
    const meta = cardSeoMeta(record, "en");
    assert.match(meta.title, /No Annual Fee|\$0 Annual Fee/);
    assert.doesNotMatch(meta.description, /bonus|welcome|best ever/i);
    if (!knownNoForeignFee(record)) {
      assert.doesNotMatch(meta.description, /no (?:foreign|international) transaction fees?/i);
    }
  }
});

test("default template keeps fee and year, with no invented or expired offer", () => {
  const base = card("citi-double-cash");
  for (const lang of ["en", "zh"] as const) {
    const meta = cardSeoMeta(base, lang);
    check(meta);
    assert.match(meta.title, /No Annual Fee|免年費/);
  }
  const expired = { ...base, welcome_offer: { ...base.welcome_offer, bonus_points: 999999, elevated_until: "2020-01-01" } };
  assert.deepEqual(cardSeoMeta(expired, "en"), cardSeoMeta(base, "en"), "fee-led template does not promote expired welcome offers");
  const store = { ...base, card_id: "fixture-store", deprecated_bucket: "B_store_card" };
  assert.doesNotMatch(JSON.stringify(cardSeoMeta(store, "en")), /\d[%x]/);
});
test("homepage and guide budgets include their actual HTML title suffixes", () => {
  for (const lang of ["en", "zh"] as const) {
    check({ title: t("site.metaTitle", lang), description: t("site.metaDescription", lang) });
    for (const slug of ["old-navy-vs-banana-republic-credit-card", "delta-amex-cards-compared"]) {
      const text = readFileSync(new URL(`../content/guides/${lang === "en" ? "" : "zh/"}${slug}.mdx`, import.meta.url), "utf8");
      const title = text.match(/title: "([^"]+)"/)![1] + " — OpenCard";
      const description = text.match(/summary: "([^"]+)"/)![1];
      check({ title, description });
      if (slug === "old-navy-vs-banana-republic-credit-card") {
        const rendered = getLocalizedGuide(getGuide(slug)!, lang);
        assert.equal(`${rendered.title} — OpenCard`, title);
        assert.equal(rendered.summary, description);
      }
    }
  }
  assert.match(t("site.metaTitle", "en"), /^Credit Cards/);
});

test("default template also bounds long issuer and network names without truncation", () => {
  for (const record of getAllCards()) {
    if (isClosedToNewApplicants(record) || record.status === "transferred") continue;
    for (const lang of ["en", "zh", "zh-cn", "es"]) {
      const meta = cardSeoMeta({ ...record, card_id: "fixture-template-length" }, lang);
      assert.ok(meta.title.length <= 70, `${lang}: ${meta.title.length}: ${meta.title}`);
      assert.ok(meta.description.length <= 155, `${lang}: ${meta.description.length}: ${meta.description}`);
    }
  }
});
