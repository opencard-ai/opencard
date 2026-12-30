const alternateNames = ["OpenCard AI", "OpenCard.AI", "opencardai.com"];

const organizationId = "https://opencardai.com/#organization";

export const brandSchema = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": organizationId,
      name: "OpenCard",
      alternateName: alternateNames,
      url: "https://opencardai.com/",
      logo: { "@type": "ImageObject", url: "https://opencardai.com/brand/icon-512.png", width: 512, height: 512 },
      sameAs: ["https://github.com/opencard-ai/opencard", "https://www.instagram.com/opencard.ai/"],
    },
    {
      "@type": "WebSite",
      "@id": "https://opencardai.com/#website",
      name: "OpenCard",
      alternateName: alternateNames,
      url: "https://opencardai.com/",
      inLanguage: ["en", "zh-Hant", "zh-Hans", "es"],
      publisher: { "@id": organizationId },
    },
  ],
};

export function serializeJsonLd(value: object) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function serializeBrandSchema() {
  return serializeJsonLd(brandSchema);
}
