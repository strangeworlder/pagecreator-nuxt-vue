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
    const userMessage = "Istuntoavain (NUXT_SESSION_SECRET) puuttuu palvelinympäristöstä.";
    throw createError({
      statusCode: 503,
      statusMessage: "Service Unavailable",
      message: userMessage,
      data: { userMessage },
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
    const userMessage = "Virheellinen vahvistuskoodi.";
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: userMessage,
      data: { userMessage },
    });
  }

  const email = await consumeMagicLoginToken(parsed.data.token);
  if (!email) {
    const userMessage = "Kirjautumislinkki on vanhentunut tai jo käytetty.";
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: userMessage,
      data: { userMessage },
    });
  }

  setAdminSessionCookie(event, email, config);
  return {
    authenticated: true,
    email,
  };
});
