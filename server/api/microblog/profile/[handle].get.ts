import { createError, defineEventHandler, getQuery, getRouterParam } from "h3";
import { type ActorHandle, getFediverseStore } from "../../../utils/fediverseStore";

export default defineEventHandler(async (event) => {
  const rawHandle = (getRouterParam(event, "handle") || "").toLowerCase();
  if (rawHandle !== "petri" && rawHandle !== "gogam") {
    throw createError({ statusCode: 404, statusMessage: "Profile not found" });
  }

  const handle: ActorHandle = rawHandle;
  const query = getQuery(event);
  const lang = typeof query.lang === "string" ? query.lang : undefined;
  const tag = typeof query.tag === "string" ? query.tag : undefined;
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
  const offset = Math.max(0, Number(query.offset) || 0);

  const store = getFediverseStore();
  const [actor, followerCount, posts] = await Promise.all([
    store.getActor(handle),
    store.countFollowers(handle),
    store.listPostsByActor(handle, { lang, tag, limit, offset }),
  ]);

  if (!actor) {
    throw createError({ statusCode: 404, statusMessage: "Profile not found" });
  }

  return {
    actor,
    followerCount,
    posts,
  };
});
