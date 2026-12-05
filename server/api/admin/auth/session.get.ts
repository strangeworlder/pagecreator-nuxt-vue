import { defineEventHandler } from "h3";
import { getAdminSession, readServerEnv, resolveAdminAuthConfig } from "../../../utils/adminAuth";

export default defineEventHandler((event) => {
  const config = resolveAdminAuthConfig();
  const session = getAdminSession(event, config);
  const missingVars: string[] = [];
  if (!config.adminEmail) missingVars.push("NUXT_ADMIN_EMAIL");
  if (!config.adminPassword) missingVars.push("NUXT_ADMIN_PASSWORD");
  if (!config.sessionSecret) missingVars.push("NUXT_SESSION_SECRET");
  if (!readServerEnv("RESEND_API_KEY").trim()) missingVars.push("RESEND_API_KEY");

  return {
    authenticated: Boolean(session),
    email: session?.email ?? null,
    configured: missingVars.length === 0,
    missingVars,
  };
});
