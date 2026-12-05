import { defineEventHandler } from "h3";
import { clearAdminSessionCookie } from "../../../utils/adminAuth";

export default defineEventHandler((event) => {
  clearAdminSessionCookie(event);
  return { authenticated: false };
});
