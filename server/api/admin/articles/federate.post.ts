import { queryCollection } from "@nuxt/content/server";
import { createError, defineEventHandler, readBody } from "h3";
import { z } from "zod";
import { type CanonicalizableDoc, getLocaleFromPath, resolveCanonicalPath } from "~/utils/routing";
import { requireAdminSession } from "../../../utils/adminAuth";
import { federateContentArticle } from "../../../utils/fediversePublish";

const federateBodySchema = z.object({
  articlePath: z.string().min(1),
  customMarkdown: z.string().max(10000).optional(),
  boostByPetri: z.boolean().optional(),
});

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const body = await readBody(event);
  const parsed = federateBodySchema.safeParse(body);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid article federate request" });
  }

  const targetNormalized =
    parsed.data.articlePath === "/" ? "/" : parsed.data.articlePath.replace(/\/+$/, "");
  const defaultLocale = String(useRuntimeConfig(event).public.defaultLocale || "fi");
  const rawDocs = await queryCollection(event, "content").all();

  let matchedDoc: Record<string, unknown> | null = null;
  for (const raw of rawDocs) {
    const rec = raw as unknown as Record<string, unknown>;
    const doc =
      rec.meta && typeof rec.meta === "object"
        ? { ...rec, ...(rec.meta as Record<string, unknown>) }
        : rec;
    const canon = resolveCanonicalPath(doc as CanonicalizableDoc, defaultLocale);
    const rawPath = String(doc.path || doc._path || "");
    if (canon === targetNormalized || rawPath === targetNormalized) {
      matchedDoc = doc;
      break;
    }
  }

  if (!matchedDoc) {
    throw createError({ statusCode: 404, statusMessage: "Article not found" });
  }

  const canonicalPath = resolveCanonicalPath(matchedDoc as CanonicalizableDoc, defaultLocale);
  const rawPath = String(matchedDoc.path || matchedDoc._path || canonicalPath);
  const langRaw = getLocaleFromPath(rawPath, defaultLocale);
  const lang: "fi" | "en" = langRaw === "en" ? "en" : "fi";

  const result = await federateContentArticle({
    articlePath: canonicalPath,
    title: String(matchedDoc.title || canonicalPath),
    summary: typeof matchedDoc.summary === "string" ? matchedDoc.summary : undefined,
    description: typeof matchedDoc.description === "string" ? matchedDoc.description : undefined,
    fediverseNote:
      typeof matchedDoc.fediverseNote === "string" ? matchedDoc.fediverseNote : undefined,
    lang,
    tags: Array.isArray(matchedDoc.tags) ? matchedDoc.tags.map(String) : [],
    customMarkdown: parsed.data.customMarkdown,
    boostByPetri: parsed.data.boostByPetri ?? false,
  });

  return result;
});
