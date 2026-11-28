import { createHash } from "node:crypto";
import { isIP } from "node:net";

/** First four expanded IPv6 groups, suitable for a /64 bucket. Expects valid IPv6. */
export function ipv6Prefix(ip: string): string {
  const normalized = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const [left, right = ""] = normalized.split("::");
  const a = left ? left.split(":") : [], b = right ? right.split(":") : [];
  return [...a, ...Array(8 - a.length - b.length).fill("0"), ...b]
    .slice(0, 4).map((p) => p.padStart(4, "0")).join(":");
}

/** Hash a coarse IPv4 /24 or IPv6 /64; never persist the raw client address.
 * Trust forwarded headers only behind an ingress that overwrites client-supplied values.
 */
export function networkGroup(ip: string): string | null {
  let group: string;
  if (isIP(ip) === 4) group = ip.split(".").slice(0, 3).join(".");
  else if (isIP(ip) === 6) group = ipv6Prefix(ip);
  else return null;
  return createHash("sha256").update(group).digest("hex");
}
