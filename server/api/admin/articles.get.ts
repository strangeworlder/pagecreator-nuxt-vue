import { queryCollection } from "@nuxt/content/server";
import { defineEventHandler } from "h3";
import { type CanonicalizableDoc, getLocaleFromPath, resolveCanonicalPath } from "~/utils/routing";
import { requireAdminSession } from "../../utils/adminAuth";
import { buildArticleFediverseMarkdown } from "../../utils/fediversePublish";
import { getFediverseStore } from "../../utils/fediverseStore";

interface NormalizedDoc {
  path?: string;
  _path?: string;
  canonical?: string;
  title?: string;
  description?: string;
  summary?: string;
  fediverseNote?: string;
  template?: string;
  datePublished?: string | Date;
  tags?: string[];
  federate?: boolean;
  noindex?: boolean;
  meta?: Record<string, unknown>;
}

function unwrapMeta(raw: unknown): NormalizedDoc {
  const rec = (raw ?? {}) as NormalizedDoc;
  if (rec.meta && typeof rec.meta === "object") {
    return { ...rec, ...(rec.meta as Partial<NormalizedDoc>) };
  }
  return rec;
}

function isPublishableArticle(doc: NormalizedDoc): boolean {
  const rawPath = doc.path || doc._path || "";
  if (!rawPath || doc.noindex) return false;
  if (doc.template === "news-list" || doc.template === "article-list") return false;
  if (
    rawPath.endsWith("/news") ||
    rawPath.endsWith("/uutiset") ||
    rawPath.endsWith("/artikkelit")
  ) {
    return false;
  }
  return (
    doc.template === "article" ||
    rawPath.includes("/news/") ||
    rawPath.includes("/uutiset/") ||
    rawPath.includes("/artikkelit/")
  );
}

export default defineEventHandler(async (event) => {
  requireAdminSession(event);

  const rawDocs = await queryCollection(event, "content").all();
  const store = getFediverseStore();
  const federatedPaths = new Set(await store.listFederatedArticlePaths());
  const defaultLocale = String(useRuntimeConfig(event).public.defaultLocale || "fi");

  const articles = rawDocs
    .map(unwrapMeta)
    .filter(isPublishableArticle)
    .map((doc) => {
      const canonicalPath = resolveCanonicalPath(doc as CanonicalizableDoc, defaultLocale);
      const rawPath = doc.path || doc._path || canonicalPath;
      const langRaw = getLocaleFromPath(rawPath, defaultLocale);
      const lang: "fi" | "en" = langRaw === "en" ? "en" : "fi";
      const tags = Array.isArray(doc.tags) ? doc.tags.map(String) : [];

      return {
        canonicalPath,
        rawPath,
        title: String(doc.title || canonicalPath),
        description: String(doc.description || ""),
        summary: doc.summary ? String(doc.summary) : undefined,
        fediverseNote: doc.fediverseNote ? String(doc.fediverseNote) : undefined,
        lang,
        tags,
        datePublished: doc.datePublished ? new Date(doc.datePublished).toISOString() : null,
        federateFlag: Boolean(doc.federate),
        federated: federatedPaths.has(canonicalPath),
        suggestedMarkdown: buildArticleFediverseMarkdown({
          articlePath: canonicalPath,
          title: String(doc.title || ""),
          summary: doc.summary ? String(doc.summary) : undefined,
          description: doc.description ? String(doc.description) : undefined,
          fediverseNote: doc.fediverseNote ? String(doc.fediverseNote) : undefined,
          lang,
          tags,
        }),
      };
    })
    .sort((a, b) => {
      const ta = a.datePublished ? new Date(a.datePublished).getTime() : 0;
      const tb = b.datePublished ? new Date(b.datePublished).getTime() : 0;
      return tb - ta;
    });

  return { articles };
});
