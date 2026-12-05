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
    throw createError({ statusCode: 503, statusMessage: "Session secret is not configured" });
  }

  const body = await readBody(event);
  const parsed = verifySchema.safeParse(body);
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
