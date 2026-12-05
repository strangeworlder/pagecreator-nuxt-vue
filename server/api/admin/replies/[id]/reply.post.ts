import { createError, defineEventHandler, getRouterParam, readBody } from "h3";
import { z } from "zod";
import { requireAdminSession } from "../../../../utils/adminAuth";
import { publishMicroblogPost } from "../../../../utils/fediversePublish";
import { getFediverseStore } from "../../../../utils/fediverseStore";

const replySchema = z.object({
  actorHandle: z.enum(["petri", "gogam"]).default("petri"),
  contentMarkdown: z.string().min(1).max(10000),
  lang: z.enum(["fi", "en"]).default("fi"),
  summaryCw: z.string().max(240).optional().nullable(),
});

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing reply id" });
  }

  const body = await readBody(event);
  const parsed = replySchema.safeParse(body);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid reply payload" });
  }

  const store = getFediverseStore();
  const target = await store.getReplyById(id);
  if (!target) {
    throw createError({ statusCode: 404, statusMessage: "Target reply not found" });
  }

  // Ensure the mention of the replied-to author is included if not already written
  const mentionPrefix = parsed.data.contentMarkdown.includes(target.authorHandle)
    ? ""
    : `${target.authorHandle} `;

  const post = await publishMicroblogPost({
    actorHandle: parsed.data.actorHandle,
    contentMarkdown: `${mentionPrefix}${parsed.data.contentMarkdown}`,
    summaryCw: parsed.data.summaryCw ?? null,
    lang: parsed.data.lang,
    replyToReplyId: target.id,
  });

  return { post };
});
