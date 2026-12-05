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
  if (!config.adminEmail || !config.adminPassword || !config.sessionSecret) {
    throw createError({
      statusCode: 503,
      statusMessage: "Admin credentials or session secret are not configured on the server",
    });
  }

  const body = await readBody(event);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid email or password format" });
  }

  const ok = verifyAdminCredentials(parsed.data.email, parsed.data.password, config);
  if (!ok) {
    throw createError({ statusCode: 401, statusMessage: "Virheellinen sähköposti tai salasana" });
  }

  const ip = getRequestIP(event, { xForwardedFor: true }) || null;
  const { rawToken } = await createMagicLoginToken(config.adminEmail, ip);
  const verifyUrl = `${config.siteUrl}/admin/verify?token=${encodeURIComponent(rawToken)}`;

  await sendMagicLinkEmail(config.adminEmail, verifyUrl);

  return {
    ok: true,
    message: "Kertakäyttöinen kirjautumislinkki lähetetty sähköpostiin.",
  };
});
