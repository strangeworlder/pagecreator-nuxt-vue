import { createError, defineEventHandler, getRouterParam } from "h3";
import { getFediverseStore } from "../../../utils/fediverseStore";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing post id" });
  }

  const store = getFediverseStore();
  const post = await store.getPostById(id);
  if (!post) {
    throw createError({ statusCode: 404, statusMessage: "Post not found" });
  }

  const [actor, replies] = await Promise.all([
    store.getActor(post.actorHandle),
    store.listRepliesForPost(post.id, { includePending: false, includeHidden: false }),
  ]);

  return {
    actor,
    post,
    replies,
  };
});
