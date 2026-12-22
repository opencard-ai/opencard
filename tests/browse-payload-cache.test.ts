import { strict as assert } from "node:assert";
import { test } from "node:test";
import fs from "node:fs";
import { getOpenCards } from "../lib/cards";
import { toBrowseCard } from "../lib/client-card-fields";
import { formatVariableOffer, formatWelcomeBonus, welcomeBonusKind } from "../lib/welcome-offer";
import { GET as catalog } from "../app/api/cards/route";
import { GET as publicCards } from "../app/api/public/cards/route";
import { GET as digest } from "../app/[lang]/api/daily-digest/route";

test("browse projections preserve grid and row inputs across the catalog", () => {
  for (const card of getOpenCards()) {
    const browse = toBrowseCard(card);
    for (const key of ["card_id", "name", "issuer", "annual_fee", "featured", "tags"] as const) assert.deepEqual(browse[key], card[key]);
    assert.deepEqual(browse.earning_rates, card.earning_rates.slice(0, 3).map(({ category, rate }) => ({ category, rate })));
    for (const lang of ["en", "zh", "zh-cn", "es"]) {
      assert.equal(formatWelcomeBonus(browse.welcome_offer), formatWelcomeBonus(card.welcome_offer));
      assert.equal(formatVariableOffer(browse.welcome_offer, lang), formatVariableOffer(card.welcome_offer, lang));
      assert.equal(welcomeBonusKind(browse.welcome_offer), welcomeBonusKind(card.welcome_offer));
    }
    assert.equal(browse.welcome_offer?.estimated_value, card.welcome_offer?.estimated_value);
    assert.equal(browse.welcome_offer?.bonus_value, card.welcome_offer?.bonus_value);
  }
});

test("public responses cache successes but not validation errors", async () => {
  for (const response of [await catalog(new Request("http://localhost/api/cards")), await publicCards(new Request("http://localhost/api/public/cards")), await digest(new Request("http://localhost/en/api/daily-digest"))]) {
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") || "", /public, s-maxage=3600/);
  }
  for (const response of [await catalog(new Request("http://localhost/api/cards")), await digest(new Request("http://localhost/en/api/daily-digest"))]) {
    assert.equal(response.headers.get("cache-control"), "public, s-maxage=3600, stale-while-revalidate=3600");
  }
  for (const response of [await catalog(new Request("http://localhost/api/cards?card_id=BAD")), await publicCards(new Request("http://localhost/api/public/cards?limit=0"))]) {
    assert.equal(response.status, 400);
    assert.doesNotMatch(response.headers.get("cache-control") || "", /public|s-maxage/);
  }
});

test("catalog errors are no-store", async (t) => {
  const cases = [
    ["card_id=BAD", 400],
    ["summary=bad", 400],
    ["ids=BAD", 400],
    [`ids=${Array.from({ length: 101 }, (_, i) => `card-${i}`).join(",")}`, 400],
    ["card_id=nonexistent-card-for-cache-test", 404],
  ] as const;
  for (const [query, status] of cases) {
    const response = await catalog(new Request(`http://localhost/api/cards?${query}`));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  t.mock.method(fs, "readdirSync", (() => []) as typeof fs.readdirSync);
  const unavailable = await catalog(new Request("http://localhost/api/cards"));
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("cache-control"), "no-store");
});

test("digest errors are no-store", async (t) => {
  t.mock.method(fs, "readFileSync", (() => { throw new Error("unavailable"); }) as typeof fs.readFileSync);
  t.mock.method(console, "error", () => {});
  const response = await digest(new Request("http://localhost/en/api/daily-digest"));
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("cache-control"), "no-store");
});
