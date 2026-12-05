import fs from "node:fs";
// https://nuxt.com/docs/api/configuration/nuxt-config
import { globSync } from "glob";
import matter from "gray-matter";
const env: Record<string, string | undefined> =
  (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env || {};

const ISR_TTL = Number(env.NUXT_ISR_TTL || (env.NODE_ENV === "production" ? 21600 : 60));
const API_MAX_AGE = Number(env.NUXT_API_MAX_AGE || (env.NODE_ENV === "production" ? 300 : 60));
const API_STALE = Number(env.NUXT_API_STALE || (env.NODE_ENV === "production" ? 21600 : 600));
const DEFAULT_LOCALE = env.NUXT_PUBLIC_DEFAULT_LOCALE || "fi";

// Prerender all content routes for static export
const contentFiles = globSync("content/**/*.{md,mdx,markdown}", { dot: false }).map((f) =>
  f.replace(/\\/g, "/"),
);
const fileToRoute = (file: string) => {
  const rel = file.replace(/^content\//, "").replace(/\.(md|mdx|markdown)$/i, "");
  // Map .../index to its directory root
  let route = `/${rel}`;
  route = route.replace(/\/?index$/i, "");
  // Collapse duplicate slashes and ensure leading slash only
  route = route.replace(/\/+/, "/");
  if (route === "") route = "/";
  return route;
};
// Extract alias routes from front matter
const aliasRoutes = new Set<string>();
for (const file of contentFiles) {
  try {
    const src = fs.readFileSync(file, "utf8");
    const fm = matter(src).data as Record<string, unknown>;
    const aliases: unknown = fm.aliases;
    if (Array.isArray(aliases)) {
      for (const a of aliases) {
        if (typeof a === "string" && a.trim()) {
          const route = a.startsWith("/") ? a : `/${a}`;
          aliasRoutes.add(route);
        }
      }
    } else if (typeof aliases === "string" && aliases.trim()) {
      const route = aliases.startsWith("/") ? aliases : `/${aliases}`;
      aliasRoutes.add(route);
    }

    // Auto-generate canonical date-based routes for news for prerendering
    if ((file.includes("/uutiset/") || file.includes("/news/")) && !file.endsWith("index.md")) {
      const pubDate = fm.datePublished;
      if (pubDate) {
        const d = new Date(pubDate as string);
        if (!Number.isNaN(d.getTime())) {
          const yyyy = d.getUTCFullYear();
          const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
          const dd = String(d.getUTCDate()).padStart(2, "0");
          const slug = file
            .split("/")
            .pop()
            ?.replace(/\.(md|mdx|markdown)$/i, "");
          const lang = file.split("/")[1] || DEFAULT_LOCALE;
          if (slug) {
            aliasRoutes.add(`/${lang}/${yyyy}/${mm}/${dd}/${slug}`);
          }
        }
      }
    }
  } catch {}
}
const contentRoutes = Array.from(
  new Set([
    "/",
    `/${DEFAULT_LOCALE}`,
    "/sitemap.xml",
    "/robots.txt",
    "/llms.txt",
    "/llms-full.txt",
    "/en/rss.xml",
    "/fi/rss.xml",
    ...contentFiles.map(fileToRoute),
    ...aliasRoutes,
  ]),
);
export default {
  components: [{ path: "~/components", pathPrefix: false }],
  modules: ["@nuxt/content"],

  hooks: {
    "pages:extend"(pages: Array<{ name?: string; path: string; file?: string }>) {
      for (let i = pages.length - 1; i >= 0; i--) {
        if (pages[i]?.name === "federation-profile" || pages[i]?.name === "federation-post") {
          pages.splice(i, 1);
        }
      }
      pages.unshift(
        {
          name: "federation-post",
          path: "/@:handle/:postId",
          file: "~/pages/federation-post.vue",
        },
        {
          name: "federation-profile",
          path: "/@:handle",
          file: "~/pages/federation-profile.vue",
        },
      );
    },
  },

  vue: {
    compilerOptions: {
      warnHandler: (msg: string) => {
        // Suppress the NuxtLink slot warning
        if (msg.includes('Slot "default" invoked outside of the render function')) {
          return;
        }
        // Show other warnings
        console.warn(msg);
      },
    },
  },

  experimental: {
    appManifest: false,
  },

  css: [
    "~/assets/styles/tokens.css",
    "~/assets/styles/prose.css",
    "~/assets/styles/components.css",
    "~/assets/styles/product.css",
  ],

  app: {
    head: {
      meta: [
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "theme-color", content: "#405e95" },
        { name: "referrer", content: "origin" },
        {
          name: "google-site-verification",
          content: "gg3Wz2OOtdYQCHFwae6F6PToGHUWQbUWaieUS1SwiI0",
        },
        { name: "msapplication-TileColor", content: "#304e85" },
      ],
      link: [
        { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
        { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32x32.png" },
        { rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16x16.png" },
        { rel: "manifest", href: "/site.webmanifest" },
        { rel: "mask-icon", href: "/safari-pinned-tab.svg", color: "#405e95" },
        {
          rel: "alternate",
          type: "application/rss+xml",
          title: "Gogam News (English)",
          href: "https://gogam.eu/en/rss.xml",
          hreflang: "en",
        },
        {
          rel: "alternate",
          type: "application/rss+xml",
          title: "Gogam Uutiset (Suomi)",
          href: "https://gogam.eu/fi/rss.xml",
          hreflang: "fi",
        },
        { rel: "me", href: "https://gogam.eu/@petri" },
        { rel: "me", href: "https://gogam.eu/@gogam" },
      ],
    },
  },

  typescript: {
    strict: true,
    shim: false,
  },

  nitro: {
    preset: "netlify",
    compatibilityDate: "2025-10-24",
    experimental: {
      websocket: true,
    },
    // When deploying SSR (Netlify functions), don't override output dir
    prerender: {
      crawlLinks: true,
      autoSubfolderIndex: false,
      routes: contentRoutes,
      // Don't fail the whole build on missing content during prerender
      failOnError: false,
      // Avoid trying to prerender Nuxt Content API query endpoints or dynamic Fediverse/Admin routes
      ignore: ["/api", "/ap", "/.well-known", "/admin", "/@"],
    },
    serverAssets: [
      {
        baseName: "content",
        dir: "content",
      },
    ],
  },

  routeRules: {
    // Root should serve canonical homepage at '/' and use ISR like other pages
    "/": { isr: ISR_TTL },
    "/sitemap.xml": { prerender: true },
    "/robots.txt": { prerender: true },
    "/llms.txt": { prerender: true },
    "/llms-full.txt": { prerender: true },
    "/en/rss.xml": { prerender: true },
    "/fi/rss.xml": { prerender: true },
    "/en/**": { isr: ISR_TTL },
    "/fi/**": { isr: ISR_TTL },
    "/sv/**": { isr: ISR_TTL },
    "/**": { isr: ISR_TTL },
    // Disable caching for dynamic binary responses, admin auth, and Fediverse APIs
    "/api/image": { cache: false, isr: false },
    "/api/admin/**": {
      cache: false,
      isr: false,
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    },
    "/api/microblog/**": {
      cache: false,
      isr: false,
    },
    "/api/**": { cache: { swr: API_STALE, maxAge: API_MAX_AGE } },
    "/ws": { cors: true, websocket: true },
    "/api/ws": { cors: true, websocket: true },
    "/ap/**": { cache: false, isr: false, cors: true },
    "/.well-known/**": { cache: false, isr: false, cors: true },
    "/admin": {
      prerender: false,
      cache: false,
      isr: false,
      headers: {
        "X-Robots-Tag": "noindex, nofollow",
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    },
    "/admin/**": {
      prerender: false,
      cache: false,
      isr: false,
      headers: {
        "X-Robots-Tag": "noindex, nofollow",
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    },
    "/@petri": { prerender: false, cache: false, isr: false, headers: { Vary: "Accept" } },
    "/@petri/**": { prerender: false, cache: false, isr: false, headers: { Vary: "Accept" } },
    "/@gogam": { prerender: false, cache: false, isr: false, headers: { Vary: "Accept" } },
    "/@gogam/**": { prerender: false, cache: false, isr: false, headers: { Vary: "Accept" } },
    // "/api/image": { cache: { maxAge: 300, swr: 300 } },
  },

  runtimeConfig: {
    adminEmail: env.NUXT_ADMIN_EMAIL || "",
    adminPassword: env.NUXT_ADMIN_PASSWORD || "",
    sessionSecret: env.NUXT_SESSION_SECRET || "",
    resendApiKey: env.RESEND_API_KEY || "",
    emailFrom: env.NUXT_EMAIL_FROM || "Gogam Admin <no-reply@gogam.eu>",
    databaseUrl: env.NETLIFY_DB_URL || env.DATABASE_URL || "",
    public: {
      siteUrl: env.NUXT_PUBLIC_SITE_URL || "http://localhost:3000",
      buildAt: env.BUILD_AT || new Date().toISOString(),
      redirectContentWS: env.CONTENT_WS_REDIRECT ?? "1",
      defaultLocale: env.NUXT_PUBLIC_DEFAULT_LOCALE || "fi",
      disableFreshness:
        env.NUXT_PUBLIC_DISABLE_FRESHNESS || (env.NUXT_PUBLIC_STATIC_HOSTING ? "1" : "0"),
      staticHosting: env.NUXT_PUBLIC_STATIC_HOSTING || "",
      siteName: env.NUXT_PUBLIC_SITE_NAME || "Gogam",
    },
  },

  // Using custom /api/i endpoint for transforms to avoid native deps
  content: {
    experimental: {
      sqliteConnector: "native",
    },
    highlight: {
      theme: "github-dark",
    },
    ws: false,
  },

  compatibilityDate: "2026-08-10",
} as unknown;
