import { createError, defineEventHandler, getRouterParam } from "h3";
import { requireAdminSession } from "../../../utils/adminAuth";
import { deleteMicroblogPost } from "../../../utils/fediversePublish";

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing post id" });
  }

  const deleted = await deleteMicroblogPost(id);
  if (!deleted) {
    throw createError({ statusCode: 404, statusMessage: "Post not found" });
  }

  return { deleted: true, id };
});
