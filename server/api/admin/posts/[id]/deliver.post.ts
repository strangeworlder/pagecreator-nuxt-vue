import { createError, defineEventHandler, getRouterParam } from "h3";
import { requireAdminSession } from "../../../../utils/adminAuth";
import { redeliverMicroblogPost } from "../../../../utils/fediversePublish";

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing post id" });
  }

  try {
    const result = await redeliverMicroblogPost(id);
    if (!result) {
      throw createError({ statusCode: 404, statusMessage: "Post not found" });
    }
    return {
      ok: true,
      followerCount: result.followerCount,
    };
  } catch (err: unknown) {
    if (err && typeof err === "object" && "statusCode" in err) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : String(err);
    const userMessage = `Lähetys seuraajille epäonnistui: ${detail}`;
    throw createError({
      statusCode: 502,
      statusMessage: "Bad Gateway",
      message: userMessage,
      data: { userMessage },
    });
  }
});
