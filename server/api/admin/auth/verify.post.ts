import { createError, defineEventHandler, readBody } from "h3";
import { z } from "zod";
import {
  consumeMagicLoginToken,
  enforceAuthRateLimit,
  resolveAdminAuthConfig,
  setAdminSessionCookie,
} from "../../../utils/adminAuth";

const verifySchema = z.object({
  token: z.string().min(32),
});

export default defineEventHandler(async (event) => {
  await enforceAuthRateLimit(event, "verify", 10, 15);

  const config = resolveAdminAuthConfig();
  if (!config.sessionSecret) {
    throw createError({
      statusCode: 503,
      statusMessage: "Istuntoavain (NUXT_SESSION_SECRET) puuttuu palvelinympäristöstä.",
    });
  }

  let rawBody: unknown = await readBody(event);
  if (typeof rawBody === "string") {
    try {
      rawBody = JSON.parse(rawBody);
    } catch {
      // Keep string so safeParse returns clean 400
    }
  }
  const parsed = verifySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Virheellinen vahvistuskoodi" });
  }

  const email = await consumeMagicLoginToken(parsed.data.token);
  if (!email) {
    throw createError({
      statusCode: 401,
      statusMessage: "Kirjautumislinkki on vanhentunut tai jo käytetty",
    });
  }

  setAdminSessionCookie(event, email, config);
  return {
    authenticated: true,
    email,
  };
});
