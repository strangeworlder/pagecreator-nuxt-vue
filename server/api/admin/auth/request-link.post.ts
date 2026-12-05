import { createError, defineEventHandler, getRequestIP, readBody } from "h3";
import { z } from "zod";
import {
  createMagicLoginToken,
  enforceAuthRateLimit,
  resolveAdminAuthConfig,
  verifyAdminCredentials,
} from "../../../utils/adminAuth";
import { sendMagicLinkEmail } from "../../../utils/email";

const requestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export default defineEventHandler(async (event) => {
  await enforceAuthRateLimit(event, "request-link", 5, 15);

  const config = resolveAdminAuthConfig();
  const missing: string[] = [];
  if (!config.adminEmail) missing.push("NUXT_ADMIN_EMAIL");
  if (!config.adminPassword) missing.push("NUXT_ADMIN_PASSWORD");
  if (!config.sessionSecret) missing.push("NUXT_SESSION_SECRET");
  if (missing.length > 0) {
    const userMessage = `Palvelimen kirjautumisasetukset puuttuvat (${missing.join(", ")}). Tarkista Netlifyn Functions-ympäristömuuttujat.`;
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
      // Keep original string so safeParse returns a clean 400
    }
  }
  const parsed = requestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const userMessage = "Tarkista sähköpostiosoitteen ja salasanan muoto.";
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: userMessage,
      data: { userMessage },
    });
  }

  const ok = verifyAdminCredentials(parsed.data.email, parsed.data.password, config);
  if (!ok) {
    const userMessage = "Virheellinen sähköposti tai salasana.";
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: userMessage,
      data: { userMessage },
    });
  }

  const ip = getRequestIP(event, { xForwardedFor: true }) || null;
  const { rawToken } = await createMagicLoginToken(config.adminEmail, ip);
  const verifyUrl = `${config.siteUrl}/admin/verify?token=${encodeURIComponent(rawToken)}`;

  try {
    await sendMagicLinkEmail(config.adminEmail, verifyUrl);
  } catch (err) {
    console.error("[admin:request-link] Failed to send magic link email via Resend:", err);
    const userMessage =
      "Sähköpostin lähetys (Resend) epäonnistui - tarkista RESEND_API_KEY ja että NUXT_EMAIL_FROM-osoitteen verkkotunnus on vahvistettu Resendissä.";
    throw createError({
      statusCode: 502,
      statusMessage: "Bad Gateway",
      message: userMessage,
      data: { userMessage },
    });
  }

  return {
    ok: true,
    message: "Kertakäyttöinen kirjautumislinkki lähetetty sähköpostiin.",
  };
});
