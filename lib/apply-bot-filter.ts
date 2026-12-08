/** User-Agent patterns for common crawlers, automated clients, and monitors. */
export const BOT_USER_AGENT_PATTERNS: readonly RegExp[] = [
  /(?<!cu)bot\b|crawl|spider|slurp/i,
  /headlesschrome|phantomjs|google-inspectiontool|lighthouse|pagespeed/i,
  /facebookexternalhit|meta-externalagent|whatsapp|bingpreview/i,
  /\bcurl\b|\bwget\b|python-requests|python-urllib|aiohttp|httpx|go-http-client|\bjava\/|okhttp/i,
  /apache-httpclient|libwww|scrapy|node-fetch|axios|\bundici\b|\bgot\s*\(|guzzle/i,
  /postmanruntime|insomnia|httpie|check_http|\buptime\b|\bmonitor\b|pingdom|statuscake/i,
];

export function isLikelyBotRequest(headers: Headers): boolean {
  try {
    const userAgent = headers.get("user-agent")?.trim();
    return !userAgent || BOT_USER_AGENT_PATTERNS.some(pattern => pattern.test(userAgent));
  } catch {
    return false;
  }
}
