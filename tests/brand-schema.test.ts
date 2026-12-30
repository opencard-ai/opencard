import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serializeBrandSchema, serializeJsonLd } from "../lib/brand-schema";
import { pageMetadata } from "../lib/seo";

test("brand JSON-LD describes OpenCard and its website", () => {
  const schema = JSON.parse(serializeBrandSchema());
  assert.equal(schema["@context"], "https://schema.org");
  const organization = schema["@graph"].find((item: { "@type": string }) => item["@type"] === "Organization");
  const website = schema["@graph"].find((item: { "@type": string }) => item["@type"] === "WebSite");
  assert.equal(organization["@id"], "https://opencardai.com/#organization");
  assert.equal(organization.name, "OpenCard");
  assert.deepEqual(organization.alternateName, ["OpenCard AI", "OpenCard.AI", "opencardai.com"]);
  assert.equal(organization.url, "https://opencardai.com/");
  assert.deepEqual(organization.logo, { "@type": "ImageObject", url: "https://opencardai.com/brand/icon-512.png", width: 512, height: 512 });
  assert.deepEqual(organization.sameAs, ["https://github.com/opencard-ai/opencard", "https://www.instagram.com/opencard.ai/"]);
  assert.equal(website["@id"], "https://opencardai.com/#website");
  assert.equal(website.name, "OpenCard");
  assert.deepEqual(website.alternateName, organization.alternateName);
  assert.equal(website.url, "https://opencardai.com/");
  assert.deepEqual(website.inLanguage, ["en", "zh-Hant", "zh-Hans", "es"]);
  assert.deepEqual(website.publisher, { "@id": organization["@id"] });
});

test("page metadata uses the OpenCard site name", () => {
  assert.equal(pageMetadata("en", "/about", { title: "About" }).openGraph?.siteName, "OpenCard");
});


test("JSON-LD serialization escapes less-than characters", () => {
  const serialized = serializeJsonLd({ name: "</script>" });
  assert.ok(!serialized.includes("<"));
  assert.equal(JSON.parse(serialized).name, "</script>");
});

test("layouts render brand JSON-LD and root metadata", () => {
  const localizedLayout = readFileSync("app/[lang]/layout.tsx", "utf8");
  const rootLayout = readFileSync("app/layout.tsx", "utf8");
  assert.match(localizedLayout, /<script\s+type="application\/ld\+json"\s+dangerouslySetInnerHTML=\{\{\s*__html:\s*serializeBrandSchema\(\)\s*\}\}\s*\/>/);
  assert.match(rootLayout, /title:\s*"AI-Powered Credit Card Selection \| OpenCard"/);
  assert.match(rootLayout, /siteName:\s*"OpenCard"/);
});
