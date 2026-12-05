import { defineEventHandler } from "h3";
import { requireAdminSession } from "../../utils/adminAuth";
import { getFediverseStore } from "../../utils/fediverseStore";

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const store = getFediverseStore();
  const blocks = await store.listBlocks();
  return { blocks };
});
