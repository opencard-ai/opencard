import test from "node:test";
import React from "react";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import sitemap from "../app/sitemap";
import CardAnalysisSection from "../app/components/CardAnalysisSection";
import { buildCardAnalysis } from "../lib/card-analysis";
import { getCardEditorial } from "../lib/card-editorial";
import { getAllCards } from "../lib/cards";
import { getCompareMetadata, getComparePath, getFeaturedComparePairs, getPopularComparisons } from "../lib/compare-suggestions";
import { isIndexableCard } from "../lib/indexable-cards";

const cards = getAllCards();
const ids = (pair: ReturnType<typeof getFeaturedComparePairs>[number]) => pair.map((card) => card.card_id);

test("featured pairs are capped, deterministic, sorted, eligible and include popular pairs", () => {
  const pairs = getFeaturedComparePairs(cards);
  assert.ok(pairs.length <= 12);
  assert.deepEqual(pairs, getFeaturedComparePairs(cards));
  assert.deepEqual(pairs, getFeaturedComparePairs([...cards].reverse()));
  assert.equal(new Set(pairs.map((pair) => ids(pair).join(","))).size, pairs.length);
  const appearances = new Map<string, number>();
  for (const pair of pairs) {
    for (const card of pair) appearances.set(card.card_id, (appearances.get(card.card_id) ?? 0) + 1);
    assert.deepEqual(ids(pair), ids(pair).sort());
    assert.ok(pair.every((card) => isIndexableCard(card)));
  }
  assert.ok([...appearances.values()].every((count) => count <= 2));
  for (const pair of getPopularComparisons(cards)) {
    assert.ok(pairs.some((featured) => ids(featured).join(",") === ids(pair).sort().join(",")));
  }
  assert.equal(getFeaturedComparePairs(cards, 2).length, 2);
  assert.equal(getFeaturedComparePairs(cards, 100).length, 12);
});

test("sitemap compare entries match indexed metadata and omit thin or localized pages", () => {
  const entries = sitemap().filter((entry) => new URL(entry.url).pathname.endsWith("/compare"));
  const urls = entries.map((entry) => entry.url);
  assert.equal(entries.length, getFeaturedComparePairs(cards).length);
  assert.equal(new Set(urls).size, urls.length);
  for (const entry of entries) {
    const url = new URL(entry.url);
    assert.equal(url.pathname, "/en/compare");
    const value = url.searchParams.get("cards")!;
    assert.equal(value.split(",").length, 2);
    const meta = getCompareMetadata("en", value, cards);
    assert.deepEqual(meta.robots, { index: true, follow: true });
    assert.equal(`https://opencardai.com${meta.alternates?.canonical}`, entry.url);
    assert.deepEqual(meta.alternates?.languages, { en: `/en${getComparePath(value.split(","))}`, "x-default": `/en${getComparePath(value.split(","))}` });
    assert.deepEqual(entry.alternates?.languages, { en: entry.url, "x-default": entry.url });
  }
  const pair = ids(getFeaturedComparePairs(cards)[0]);
  for (const [lang, value] of [["en", undefined], ["en", pair[0]], ["en", [...pair, cards.find((card) => !pair.includes(card.card_id))!.card_id].join(",")], ["zh", pair.join(",")]] as const) {
    const meta = getCompareMetadata(lang, value, cards);
    assert.deepEqual(meta.robots, { index: false, follow: true });
    assert.ok(!urls.includes(`https://opencardai.com${meta.alternates?.canonical}`));
  }
});

test("card analysis links to canonical pairs and retains the shortlist link", () => {
  const card = cards.find((item) => item.card_id === "chase-sapphire-preferred")!;
  const editorial = getCardEditorial(card.card_id)!;
  const analysis = buildCardAnalysis(card, cards, editorial.alternatives.map((item) => item.cardId));
  const page = parse(renderToStaticMarkup(React.createElement(CardAnalysisSection, { cardId: card.card_id, cardName: card.name, analysis })));
  const links = page.querySelectorAll("a").filter((link) => link.textContent.startsWith("Compare with "));
  const eligible = analysis.comparisons.slice(0, 3).filter((comparison) => {
    const other = cards.find((item) => item.card_id === comparison.cardId);
    return other && isIndexableCard(other);
  });
  assert.ok(links.length > 0);
  assert.equal(links.length, eligible.length);
  for (const [i, link] of links.entries()) {
    assert.equal(link.getAttribute("href"), `/en${getComparePath([card.card_id, eligible[i].cardId])}`);
    assert.equal(new URL(link.getAttribute("href")!, "https://example.com").searchParams.get("cards")!.split(",").length, 2);
  }
  const shortlist = page.querySelectorAll("a").find((link) => link.textContent === "Compare side by side →")!;
  assert.equal(new URL(shortlist.getAttribute("href")!, "https://example.com").searchParams.get("cards")!.split(",").length, 3);
});
