import { createError, defineEventHandler, getRouterParam } from "h3";
import { requireAdminSession } from "../../../utils/adminAuth";
import { getFediverseStore } from "../../../utils/fediverseStore";

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing block id" });
  }

  const store = getFediverseStore();
  const removed = await store.removeBlock(id);
  if (!removed) {
    throw createError({ statusCode: 404, statusMessage: "Block entry not found" });
  }
  return { deleted: true, id };
});
