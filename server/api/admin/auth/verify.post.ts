import { createError, defineEventHandler, getRequestHeader, readBody, sendRedirect } from "h3";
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

  const contentType = (getRequestHeader(event, "content-type") || "").toLowerCase();
  const isFormSubmit = contentType.includes("application/x-www-form-urlencoded");

  let rawBody: unknown = await readBody(event);
  if (typeof rawBody === "string") {
    const trimmed = rawBody.trim();
    if (trimmed.startsWith("{")) {
      try {
        rawBody = JSON.parse(trimmed);
      } catch {
        // Keep string so safeParse returns clean 400
      }
    } else if (trimmed.length > 0) {
      rawBody = Object.fromEntries(new URLSearchParams(trimmed));
    }
  }
  const parsed = verifySchema.safeParse(rawBody);
  if (!parsed.success) {
    if (isFormSubmit) {
      return sendRedirect(event, "/admin/verify?error=invalid", 303);
    }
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
    if (isFormSubmit) {
      return sendRedirect(event, "/admin/verify?error=invalid", 303);
    }
    const userMessage = "Kirjautumislinkki on vanhentunut tai jo käytetty.";
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: userMessage,
      data: { userMessage },
    });
  }

  setAdminSessionCookie(event, email, config);
  if (isFormSubmit) {
    return sendRedirect(event, "/admin", 303);
  }
  return {
    authenticated: true,
    email,
  };
});
