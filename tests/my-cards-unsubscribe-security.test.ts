import { test } from "node:test";
import { strict as assert } from "node:assert";
import { unsubscribeSignature, validUnsubscribeLink } from "../lib/my-cards-unsubscribe";

test("signed unsubscribe links and bounded legacy links", () => {
  process.env.MY_CARDS_SESSION_SECRET = "test-only-secret";
  const hash = "a".repeat(64);
  const signature = unsubscribeSignature(hash);
  assert.equal(validUnsubscribeLink(hash, signature), true);
  assert.equal(validUnsubscribeLink("b".repeat(64), signature), false);
  assert.equal(validUnsubscribeLink(hash, null, Date.parse("2027-06-30T23:59:59Z")), true);
  assert.equal(validUnsubscribeLink(hash, null, Date.parse("2027-07-01T00:00:00Z")), false);
});
