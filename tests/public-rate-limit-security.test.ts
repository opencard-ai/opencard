import { test } from "node:test";
import { strict as assert } from "node:assert";
import { getClientIp } from "../lib/rate-limit";
import { publicApiLimit } from "../lib/public-api-rate-limit";

test("ignore client supplied XFF and enforce a shared unknown bucket", async () => {
  delete process.env.UPSTASH_KV_REST_API_URL;
  delete process.env.KV_REST_API_URL;
  const request = new Request("https://example.test", { headers: { "x-forwarded-for": "1.2.3.4" } });
  assert.equal(getClientIp(request), "unknown");
  for (let i = 0; i < 60; i++) assert.equal(await publicApiLimit(request, "mcp"), null);
  assert.notEqual(await publicApiLimit(request, "mcp"), null);
});
