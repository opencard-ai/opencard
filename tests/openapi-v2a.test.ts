import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { openApiSpec } from "../lib/openapi-spec";
import { GET } from "../app/openapi.json/route";
import { RESPONSE_SCHEMAS, INSTRUCTIONS } from "../lib/v1/tasks";
import { v1CardView } from "../lib/v1/card-view";
import type { CreditCard } from "../lib/cards";

type Obj = Record<string, unknown>;
const spec = JSON.parse(JSON.stringify(openApiSpec));
function visit(value: unknown, check: (node: Obj) => void) {
  if (!value || typeof value !== "object") return;
  if (!Array.isArray(value)) check(value as Obj);
  for (const child of Object.values(value)) visit(child, check);
}
const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "trace"]);

test("served OpenAPI 3.1 is one document with resolving refs, unique operations and valid security", async () => {
  assert.deepEqual(await GET().json(), spec);
  assert.equal(spec.openapi, "3.1.0");
  assert.ok(spec.servers.some((s: { url: string }) => s.url === "https://opencardai.com"));
  visit(spec, (node) => {
    if ("$ref" in node) {
      assert.equal(typeof node.$ref, "string");
      const ref = node.$ref as string;
      assert.ok(ref.startsWith("#/"), ref);
      let target: unknown = spec;
      for (const segment of ref.slice(2).split("/")) {
        target = (target as Obj)?.[segment.replaceAll("~1", "/").replaceAll("~0", "~")];
      }
      assert.notEqual(target, undefined, ref);
    }
    if ("security" in node) {
      for (const requirement of node.security as Obj[]) {
        for (const name of Object.keys(requirement)) assert.ok(name in spec.components.securitySchemes, name);
      }
    }
    if ("examples" in node) {
      // Check every example string, including nested evidence and response bodies.
      assert.doesNotMatch(JSON.stringify(node.examples), /v_live_|ocv_live_[A-Za-z0-9]/);
    }
  });
  const ids = new Set<string>();
  for (const [url, item] of Object.entries(spec.paths)) {
    // Public spec uses card_id while the existing public route names it [id].
    const normalized = url.replace(/\{[^}]+\}/g, "[]");
    const file = fs.readdirSync("app/api", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith("/route.ts"))
      .map((f) => `app/api/${f}`)
      .find((f) => f.replace(/^app/, "").replace(/\/route\.ts$/, "").replace(/\[[^\]]+\]/g, "[]") === normalized);
    assert.ok(file, url);
    const source = fs.readFileSync(file, "utf8");
    let operations = 0;
    for (const [method, operation] of Object.entries(item as Obj)) {
      if (!methods.has(method)) continue;
      operations++;
      const op = operation as { operationId: string; responses: Obj };
      assert.ok(op.operationId, `${method} ${url}`);
      assert.ok(!ids.has(op.operationId), op.operationId);
      ids.add(op.operationId);
      assert.match(source, new RegExp(`export (?:async )?function ${method.toUpperCase()}\\(`));
      assert.ok(Object.keys(op.responses).some((status) => /^2\d\d$/.test(status)));
    }
    assert.ok(operations, url);
  }
});

test("V2A documented paths match all real V2A handlers, with explicit authentication and no tasks path", () => {
  const real = fs.readdirSync("app/api/v1", { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith("route.ts"))
    .map((f) => `/api/v1/${f.replace(/\/route\.ts$/, "").replace(/\[([^\]]+)\]/g, "{$1}")}`).sort();
  assert.deepEqual(Object.keys(spec.paths).filter((p) => p.startsWith("/api/v1/")).sort(), real);
  const scheme = spec.components.securitySchemes.AgentApiKey;
  assert.equal(scheme.type, "http");
  assert.equal(scheme.scheme, "bearer");
  assert.match(scheme.description, /returned only once/);
  for (const url of real) {
    for (const op of Object.values(spec.paths[url]) as { security: unknown; responses: Record<string, { headers: Obj }> }[]) {
      assert.deepEqual(op.security, url === "/api/v1/agents" ? [] : [{ AgentApiKey: [] }]);
      for (const response of Object.values(op.responses)) {
        assert.deepEqual(response.headers["Cache-Control"], { description: "V2A responses are never cached.", schema: { type: "string", const: "no-store" } });
        assert.ok("X-Credits-Balance" in response.headers);
        assert.ok("X-RateLimit-Reset" in response.headers);
      }
      assert.equal("Retry-After" in op.responses["429"].headers, url === "/api/v1/agents");
    }
  }
});

test("V2A schema reflects dispatched tasks and the separate raw card projection", () => {
  const schemas = spec.components.schemas;
  assert.deepEqual(schemas.V2ATask.properties.type.enum, Object.keys(RESPONSE_SCHEMAS));
  assert.deepEqual(schemas.V2ATask.properties.response_schema.enum, Object.values(RESPONSE_SCHEMAS));
  assert.deepEqual(schemas.V2ATask.properties.instructions_code.enum, Object.values(INSTRUCTIONS));
  assert.deepEqual(schemas.V2ATask.properties.evidence_required.const, Object.keys(schemas.V2AEvidence.properties));
  const properties = schemas.V2ACard.properties;
  const input = Object.fromEntries(Object.keys(properties).map((key) => [key, "placeholder"]));
  assert.deepEqual(Object.keys(v1CardView(input as unknown as CreditCard)).sort(), Object.keys(properties).sort());
  assert.equal("url" in properties, false);
  for (const type of Object.keys(RESPONSE_SCHEMAS) as (keyof typeof RESPONSE_SCHEMAS)[]) {
    const result = schemas.V2AResult.anyOf.find((s: { title: string }) => s.title === type);
    assert.deepEqual(Object.keys(result.properties), Object.keys(RESPONSE_SCHEMAS[type]));
    assert.equal(result.additionalProperties, false);
  }
  const responses = spec.paths["/api/v1/cards/{card_id}"].get.responses;
  assert.ok(responses["402"] && responses["403"]);
  assert.equal(schemas.V2AInsufficientCredits.properties.required_credits.const, 1);
  assert.equal(schemas.V2AInsufficientCredits.properties.alternatives.properties.free_quota_reset_at.type, "null");
});

test("literal V2A handler errors retain their real status and error names", () => {
  for (const [url, item] of Object.entries(spec.paths)) {
    if (!url.startsWith("/api/v1/")) continue;
    const file = `app${url.replace(/\{([^}]+)\}/g, "[$1]")}/route.ts`;
    const source = fs.readFileSync(file, "utf8");
    const op = Object.values(item as Obj)[0] as { responses: Obj };
    for (const match of source.matchAll(/(?:v1Error|new Reject)\((\d+), "([a-z_]+)"/g)) {
      const [, status, error] = match;
      const response = op.responses[status];
      assert.ok(response, `${file}: ${status}`);
      const names = new Set<string>();
      visit(response, (node) => {
        if (Array.isArray(node.enum)) for (const value of node.enum) names.add(value);
        if (typeof node.const === "string") names.add(node.const);
      });
      assert.ok(names.has(error), `${file}: ${status} ${error}`);
    }
  }
});
