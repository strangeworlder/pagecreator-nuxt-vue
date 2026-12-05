import { defineEventHandler } from "h3";
import { requireAdminSession } from "../../utils/adminAuth";
import { getFediverseStore } from "../../utils/fediverseStore";

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const store = getFediverseStore();
  const [actors, petriFollowers, gogamFollowers, posts] = await Promise.all([
    store.listActors(),
    store.listFollowers("petri", 50, 0),
    store.listFollowers("gogam", 50, 0),
    store.listAllPosts(30),
  ]);

  return {
    actors,
    followers: {
      petri: petriFollowers,
      gogam: gogamFollowers,
    },
    posts,
  };
});
