import { createError, defineEventHandler, readBody } from "h3";
import { z } from "zod";
import { requireAdminSession } from "../../utils/adminAuth";
import { publishMicroblogPost } from "../../utils/fediversePublish";

const createPostSchema = z.object({
  actorHandle: z.enum(["petri", "gogam"]),
  contentMarkdown: z.string().min(1).max(10000),
  summaryCw: z.string().max(240).optional().nullable(),
  lang: z.enum(["fi", "en"]).default("fi"),
  boostByPetri: z.boolean().optional(),
  inReplyToUri: z.string().url().optional().nullable(),
  media: z
    .array(
      z.object({
        blobKey: z.string().min(1),
        url: z.string().min(1),
        mimeType: z.string().min(1),
        altText: z.string().max(1500).default(""),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      }),
    )
    .max(4)
    .optional(),
});

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const body = await readBody(event);
  const parsed = createPostSchema.safeParse(body);
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: parsed.error.issues.map((i) => i.message).join(", "),
    });
  }

  const post = await publishMicroblogPost({
    actorHandle: parsed.data.actorHandle,
    contentMarkdown: parsed.data.contentMarkdown,
    summaryCw: parsed.data.summaryCw ?? null,
    lang: parsed.data.lang,
    boostByPetri: parsed.data.boostByPetri ?? false,
    inReplyToUri: parsed.data.inReplyToUri ?? null,
    media: parsed.data.media,
  });

  return { post };
});
