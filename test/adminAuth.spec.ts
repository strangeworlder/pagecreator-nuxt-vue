import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  consumeMagicLoginToken,
  createMagicLoginToken,
  signSessionPayload,
  verifyAdminCredentials,
  verifySessionCookieValue,
} from "../server/utils/adminAuth";
import {
  createSqliteFediverseStore,
  getFediverseStore,
  setFediverseStoreForTesting,
} from "../server/utils/fediverseStore";

describe("adminAuth", () => {
  beforeEach(async () => {
    const store = createSqliteFediverseStore(":memory:");
    await store.init();
    setFediverseStoreForTesting(store);
  });

  afterEach(() => {
    setFediverseStoreForTesting(null);
  });

  it("verifies credentials using constant-time comparison", () => {
    const cfg = {
      adminEmail: "petri@gogam.eu",
      adminPassword: "correct-horse-battery-staple",
      sessionSecret: "0123456789abcdef0123456789abcdef",
      siteUrl: "https://gogam.eu",
    };

    expect(verifyAdminCredentials("Petri@gogam.eu", "correct-horse-battery-staple", cfg)).toBe(
      true,
    );
    expect(verifyAdminCredentials("petri@gogam.eu", "wrong-password", cfg)).toBe(false);
    expect(verifyAdminCredentials("other@gogam.eu", "correct-horse-battery-staple", cfg)).toBe(
      false,
    );
  });

  it("consumes magic link tokens only once", async () => {
    const { rawToken } = await createMagicLoginToken("petri@gogam.eu", "127.0.0.1");
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/);

    const first = await consumeMagicLoginToken(rawToken);
    expect(first).toBe("petri@gogam.eu");

    const second = await consumeMagicLoginToken(rawToken);
    expect(second).toBeNull();
  });

  it("signs and verifies session cookies and rejects tampered values", () => {
    const secret = "super-secret-session-signing-key-32chars";
    const value = signSessionPayload({ email: "petri@gogam.eu", exp: Date.now() + 60_000 }, secret);

    const parsed = verifySessionCookieValue(value, secret);
    expect(parsed?.email).toBe("petri@gogam.eu");

    expect(verifySessionCookieValue(`${value}tampered`, secret)).toBeNull();
    expect(verifySessionCookieValue(value, "different-secret-value-12345678")).toBeNull();

    const expired = signSessionPayload({ email: "petri@gogam.eu", exp: Date.now() - 1000 }, secret);
    expect(verifySessionCookieValue(expired, secret)).toBeNull();
  });

  it("enforces rate limiting per key within the configured window", async () => {
    const store = getFediverseStore();
    expect((await store.checkAndIncrementRateLimit("auth:test:1.2.3.4", 2, 15)).allowed).toBe(true);
    expect((await store.checkAndIncrementRateLimit("auth:test:1.2.3.4", 2, 15)).allowed).toBe(true);
    const third = await store.checkAndIncrementRateLimit("auth:test:1.2.3.4", 2, 15);
    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
  });
});
