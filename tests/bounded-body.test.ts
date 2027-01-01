import { test } from "node:test";
import assert from "node:assert/strict";
import { readBoundedBody } from "../lib/bounded-body";

test("bounded body stops reading and cancels when streaming limit is exceeded", async () => {
  let cancelled = false;
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { pulls++; controller.enqueue(new Uint8Array(8)); },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const request = new Request("http://localhost", { method: "POST", body: stream, duplex: "half" } as RequestInit);
  await assert.rejects(readBoundedBody(request, 10), /size/);
  assert.equal(pulls, 2);
  assert.equal(cancelled, true);
});

test("bounded body counts UTF-8 bytes and returns valid payload", async () => {
  const request = new Request("http://localhost", { method: "POST", body: "é" });
  assert.equal(await readBoundedBody(request, 2), "é");
});
