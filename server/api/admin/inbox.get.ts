import { defineEventHandler, getQuery } from "h3";
import { requireAdminSession } from "../../utils/adminAuth";
import { type ReplyStatus, getFediverseStore } from "../../utils/fediverseStore";

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const query = getQuery(event);
  const rawStatus = typeof query.status === "string" ? query.status : undefined;
  const status: ReplyStatus | undefined =
    rawStatus === "pending" || rawStatus === "approved" || rawStatus === "hidden"
      ? rawStatus
      : undefined;

  const store = getFediverseStore();
  const replies = await store.listInboxReplies(status, 100);
  return { replies };
});
