import fs from "node:fs/promises";
import { glob } from "glob";
import matter from "gray-matter";
import { type CanonicalizableDoc, getLocaleFromPath, resolveCanonicalPath } from "~/utils/routing";
import { resolvePostgresUrl } from "../utils/db";
import { federateContentArticle } from "../utils/fediversePublish";
import { getFediverseStore } from "../utils/fediverseStore";

interface MarkdownEntry {
  label: string;
  relPath: string;
  content: string;
}

function toRelPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/").replace(/:/g, "/").replace(/^\/+/, "");
  const trimmed = normalized
    .replace(/^content\//, "")
    .replace(/\.md$/i, "")
    .replace(/\/?index$/i, "");
  return trimmed ? `/${trimmed}` : "/";
}

function decodeRawAsset(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw instanceof Uint8Array || Buffer.isBuffer(raw)) {
    return Buffer.from(raw).toString("utf8");
  }
  return "";
}

async function loadMarkdownEntries(): Promise<MarkdownEntry[]> {
  try {
    const storage = useStorage("assets:content");
    const keys = (await storage.getKeys()).filter((k) => k.toLowerCase().endsWith(".md"));
    if (keys.length > 0) {
      const entries: MarkdownEntry[] = [];
      for (const key of keys) {
        const content = decodeRawAsset(await storage.getItemRaw(key));
        if (content) {
          entries.push({ label: key, relPath: toRelPath(key), content });
        }
      }
      if (entries.length > 0) return entries;
    }
  } catch {
    // Fall back to filesystem glob when bundled assets storage is unavailable
  }

  const files = await glob("content/**/*.md", { dot: false });
  const entries: MarkdownEntry[] = [];
  for (const rawFile of files) {
    const file = rawFile.replace(/\\/g, "/");
    try {
      const content = await fs.readFile(file, "utf8");
      entries.push({ label: file, relPath: toRelPath(file), content });
    } catch (err) {
      console.warn(`[federateArticles] Failed to read ${file}:`, err);
    }
  }
  return entries;
}

async function syncAutoFederatedArticles(): Promise<void> {
  const entries = await loadMarkdownEntries();
  if (entries.length === 0) return;

  const store = getFediverseStore();
  const alreadyFederated = new Set(await store.listFederatedArticlePaths());
  const defaultLocale = process.env.NUXT_PUBLIC_DEFAULT_LOCALE || "fi";

  for (const entry of entries) {
    try {
      const { data } = matter(entry.content);
      if (data.federate !== true || data.noindex === true) continue;

      const docForPath: CanonicalizableDoc = {
        path: entry.relPath,
        canonical: typeof data.canonical === "string" ? data.canonical : undefined,
        datePublished: data.datePublished as string | Date | undefined,
        template: typeof data.template === "string" ? data.template : undefined,
      };
      const canonicalPath = resolveCanonicalPath(docForPath, defaultLocale);
      if (alreadyFederated.has(canonicalPath)) continue;

      const langRaw = getLocaleFromPath(entry.relPath, defaultLocale);
      const lang: "fi" | "en" = langRaw === "en" ? "en" : "fi";

      await federateContentArticle({
        articlePath: canonicalPath,
        title: String(data.title || canonicalPath),
        summary: typeof data.summary === "string" ? data.summary : undefined,
        description: typeof data.description === "string" ? data.description : undefined,
        fediverseNote: typeof data.fediverseNote === "string" ? data.fediverseNote : undefined,
        lang,
        tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
      });
    } catch (err) {
      console.warn(`[federateArticles] Failed to auto-federate ${entry.label}:`, err);
    }
  }
}

export default defineNitroPlugin(() => {
  // Never run during static prerender, dev, or without a real Postgres DB in production
  if (
    process.env.NITRO_PRERENDER === "true" ||
    process.env.NODE_ENV !== "production" ||
    !resolvePostgresUrl()
  ) {
    return;
  }

  void syncAutoFederatedArticles().catch((err) => {
    console.warn("[federateArticles] Background sync failed:", err);
  });
});
