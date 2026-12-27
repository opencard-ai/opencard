import { strict as assert } from "node:assert";
import { test } from "node:test";
import { isCronAuthorized } from "../lib/cron-auth";

test("cron authentication fails closed and accepts only the configured bearer", () => {
  assert.equal(isCronAuthorized("Bearer undefined", undefined), false);
  assert.equal(isCronAuthorized("Bearer ", ""), false);
  assert.equal(isCronAuthorized(null, "test-secret"), false);
  assert.equal(isCronAuthorized("Bearer wrong", "test-secret"), false);
  assert.equal(isCronAuthorized("Bearer test-secret", "test-secret"), true);
});
