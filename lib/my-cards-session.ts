import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE = "opencard_session";
const MAX_AGE = 30 * 24 * 60 * 60;

export function createSession(hash: string, now = Date.now()): string | null {
  const secret = process.env.MY_CARDS_SESSION_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/.test(hash)) return null;
  const payload = Buffer.from(JSON.stringify({ hash, exp: Math.floor(now / 1000) + MAX_AGE })).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

export function sessionHash(req: NextRequest, now = Date.now()): string | null {
  const secret = process.env.MY_CARDS_SESSION_SECRET;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!secret || !token || token.length > 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  const expected = createHmac("sha256", secret).update(parts[0]).digest();
  const signature = Buffer.from(parts[1], "base64url");
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    return /^[a-f0-9]{64}$/.test(data.hash) && Number.isSafeInteger(data.exp) && data.exp > Math.floor(now / 1000) && data.exp <= Math.floor(now / 1000) + MAX_AGE ? data.hash : null;
  } catch { return null; }
}

export function setSession(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: MAX_AGE });
}
