import { createHmac, timingSafeEqual } from "node:crypto";

const HASH = /^[a-f0-9]{64}$/;
export function unsubscribeSignature(hash: string): string {
  const secret = process.env.MY_CARDS_SESSION_SECRET;
  if (!secret || !HASH.test(hash)) throw new Error("Unsubscribe signing unavailable");
  return createHmac("sha256", secret).update(`my-cards-unsubscribe:${hash}`).digest("hex");
}
export function validUnsubscribeLink(hash: string | null, signature: string | null, now = Date.now()): boolean {
  if (!hash || !HASH.test(hash)) return false;
  if (signature) {
    if (!/^[a-f0-9]{64}$/.test(signature) || !process.env.MY_CARDS_SESSION_SECRET) return false;
    return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(unsubscribeSignature(hash), "hex"));
  }
  const cutoff = Date.parse(process.env.MY_CARDS_LEGACY_UNSUBSCRIBE_CUTOFF || "2027-07-01T00:00:00Z");
  return Number.isFinite(cutoff) && now < cutoff;
}
