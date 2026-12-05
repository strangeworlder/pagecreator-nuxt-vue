import { defineEventHandler, getQuery } from "h3";
import { getFediverseStore } from "../../utils/fediverseStore";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const rawPath = typeof query.path === "string" ? query.path.trim() : "";
  if (!rawPath) {
    return { post: null, replies: [] };
  }

  const normalized = rawPath === "/" ? "/" : rawPath.replace(/\/+$/, "");
  const store = getFediverseStore();
  const post = await store.getPostByArticlePath(normalized);
  if (!post) {
    return { post: null, replies: [] };
  }

  const replies = await store.listRepliesForPost(post.id, {
    includePending: false,
    includeHidden: false,
  });

  return {
    post,
    replies,
  };
});
