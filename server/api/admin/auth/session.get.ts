import { defineEventHandler } from "h3";
import { getAdminSession, resolveAdminAuthConfig } from "../../../utils/adminAuth";

export default defineEventHandler((event) => {
  const config = resolveAdminAuthConfig();
  const session = getAdminSession(event, config);
  return {
    authenticated: Boolean(session),
    email: session?.email ?? null,
    configured: Boolean(config.adminEmail && config.adminPassword && config.sessionSecret),
  };
});
