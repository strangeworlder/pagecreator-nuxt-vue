import crypto from "node:crypto";
import { type H3Event, createError, deleteCookie, getCookie, getRequestIP, setCookie } from "h3";
import { getFediverseStore } from "./fediverseStore";

export const ADMIN_SESSION_COOKIE = "gogam_admin_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const MAGIC_LINK_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface AdminAuthConfig {
  adminEmail: string;
  adminPassword: string;
  sessionSecret: string;
  siteUrl: string;
}

export interface AdminSessionPayload {
  email: string;
  exp: number;
}

export function resolveAdminAuthConfig(): AdminAuthConfig {
  const adminEmail = (process.env.NUXT_ADMIN_EMAIL || "").trim().toLowerCase();
  const adminPassword = process.env.NUXT_ADMIN_PASSWORD || "";
  const sessionSecret = process.env.NUXT_SESSION_SECRET || "";
  const siteUrl = (process.env.NUXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
  return {
    adminEmail,
    adminPassword,
    sessionSecret,
    siteUrl,
  };
}

export function timingSafeCompareStrings(a: string, b: string): boolean {
  const salt = crypto.createHash("sha256").update("gogam-admin-compare-salt").digest();
  const hashA = crypto.scryptSync(a, salt, 32);
  const hashB = crypto.scryptSync(b, salt, 32);
  return crypto.timingSafeEqual(hashA, hashB);
}

export function verifyAdminCredentials(
  emailInput: string,
  passwordInput: string,
  config: AdminAuthConfig = resolveAdminAuthConfig(),
): boolean {
  if (!config.adminEmail || !config.adminPassword) {
    return false;
  }
  const normalizedEmail = emailInput.trim().toLowerCase();
  const emailOk = timingSafeCompareStrings(normalizedEmail, config.adminEmail);
  const passwordOk = timingSafeCompareStrings(passwordInput, config.adminPassword);
  return emailOk && passwordOk;
}

export function hashMagicToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function createMagicLoginToken(
  email: string,
  ipAddress?: string | null,
): Promise<{ rawToken: string; expiresAt: string }> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashMagicToken(rawToken);
  const expiresAt = new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString();
  const store = getFediverseStore();
  await store.createAuthToken({
    tokenHash,
    email: email.trim().toLowerCase(),
    expiresAt,
    ipAddress: ipAddress ?? null,
  });
  return { rawToken, expiresAt };
}

export async function consumeMagicLoginToken(rawToken: string): Promise<string | null> {
  if (!rawToken || !/^[a-f0-9]{64}$/i.test(rawToken.trim())) {
    return null;
  }
  const store = getFediverseStore();
  const record = await store.consumeAuthToken(hashMagicToken(rawToken.trim()));
  return record ? record.email : null;
}

export function signSessionPayload(payload: AdminSessionPayload, secret: string): string {
  if (!secret || secret.length < 16) {
    throw new Error("NUXT_SESSION_SECRET must be configured (at least 16 characters)");
  }
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionCookieValue(
  cookieValue: string | undefined,
  secret: string,
): AdminSessionPayload | null {
  if (!cookieValue || !secret || secret.length < 16) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as AdminSessionPayload;
    if (!parsed.email || typeof parsed.exp !== "number") return null;
    if (parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setAdminSessionCookie(
  event: H3Event,
  email: string,
  config: AdminAuthConfig = resolveAdminAuthConfig(),
): void {
  const payload: AdminSessionPayload = {
    email,
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
  };
  const value = signSessionPayload(payload, config.sessionSecret);
  setCookie(event, ADMIN_SESSION_COOKIE, value, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearAdminSessionCookie(event: H3Event): void {
  deleteCookie(event, ADMIN_SESSION_COOKIE, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}

export function getAdminSession(
  event: H3Event,
  config: AdminAuthConfig = resolveAdminAuthConfig(),
): AdminSessionPayload | null {
  const raw = getCookie(event, ADMIN_SESSION_COOKIE);
  const verified = verifySessionCookieValue(raw, config.sessionSecret);
  if (!verified) return null;
  if (config.adminEmail && verified.email.toLowerCase() !== config.adminEmail) {
    return null;
  }
  return verified;
}

export function requireAdminSession(event: H3Event): AdminSessionPayload {
  const session = getAdminSession(event);
  if (!session) {
    throw createError({
      statusCode: 401,
      statusMessage: "Admin authentication required",
    });
  }
  return session;
}

export async function enforceAuthRateLimit(
  event: H3Event,
  scope: string,
  maxAttempts = 5,
  windowMinutes = 15,
): Promise<void> {
  const ip = getRequestIP(event, { xForwardedFor: true }) || "unknown";
  const store = getFediverseStore();
  const result = await store.checkAndIncrementRateLimit(
    `auth:${scope}:${ip}`,
    maxAttempts,
    windowMinutes,
  );
  if (!result.allowed) {
    throw createError({
      statusCode: 429,
      statusMessage: "Too many authentication attempts. Try again later.",
    });
  }
}
