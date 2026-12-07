import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { CreditCard } from "../lib/cards";
import { buildCardAnalysis, faqJsonLd } from "../lib/card-analysis";
import { getExtraCardFaqs } from "../lib/card-notes";

function card(id: string): CreditCard {
  return JSON.parse(readFileSync(new URL(`../data/cards/${id}.json`, import.meta.url), "utf8"));
}

test("Ink editorial FAQs append to generated answers and reach the same FAQ schema", () => {
  for (const id of ["chase-ink-biz-unlimited", "chase-ink-biz-cash"]) {
    const record = card(id);
    const extras = getExtraCardFaqs(id);
    const analysis = buildCardAnalysis(record, [record]);
    assert.ok(extras.length >= 2 && extras.length <= 4);
    assert.match(analysis.faq[0].question, /annual fee/);
    assert.deepEqual(analysis.faq.slice(-extras.length), extras);
    assert.equal(new Set(analysis.faq.map(item => item.question)).size, analysis.faq.length);
    const schema = faqJsonLd(analysis.faq);
    assert.deepEqual(schema.mainEntity.map(item => ({
      question: item.name,
      answer: item.acceptedAnswer.text,
    })), analysis.faq);
  }
});

test("cards without editorial FAQs retain their generated FAQ list", () => {
  const record = card("boa-biz-advantage-travel");
  assert.deepEqual(getExtraCardFaqs(record.card_id), []);
  const analysis = buildCardAnalysis(record, [record]);
  assert.ok(analysis.faq.length > 0);
  assert.ok(analysis.faq.every(item => !/Ink Business/.test(item.question)));
});
