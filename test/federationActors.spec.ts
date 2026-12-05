import { InProcessMessageQueue, MemoryKvStore } from "@fedify/fedify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAppFederation } from "../server/federation";
import {
  createSqliteFediverseStore,
  setFediverseStoreForTesting,
} from "../server/utils/fediverseStore";
import { resolveNetlifyWorkloadBaseUrl } from "../server/utils/netlifyAsyncWorkloads";

describe("ActivityPub Federation endpoints", () => {
  let federation: ReturnType<typeof createAppFederation>;

  beforeEach(async () => {
    const store = createSqliteFediverseStore(":memory:");
    await store.init();
    setFediverseStoreForTesting(store);

    federation = createAppFederation({
      kv: new MemoryKvStore(),
      queue: new InProcessMessageQueue(),
      origin: "https://gogam.eu",
      manuallyStartQueue: false,
    });
  });

  afterEach(() => {
    setFediverseStoreForTesting(null);
  });

  it("resolves WebFinger for both @petri@gogam.eu and @gogam@gogam.eu", async () => {
    const resPetri = await federation.fetch(
      new Request("https://gogam.eu/.well-known/webfinger?resource=acct:petri@gogam.eu"),
      { contextData: undefined },
    );
    expect(resPetri.status).toBe(200);
    const jrdPetri = (await resPetri.json()) as {
      subject: string;
      links: Array<{ rel: string; href?: string }>;
    };
    expect(jrdPetri.subject).toBe("acct:petri@gogam.eu");
    expect(jrdPetri.links.some((l) => l.href === "https://gogam.eu/ap/users/petri")).toBe(true);

    const resGogam = await federation.fetch(
      new Request("https://gogam.eu/.well-known/webfinger?resource=acct:gogam@gogam.eu"),
      { contextData: undefined },
    );
    expect(resGogam.status).toBe(200);
    const jrdGogam = (await resGogam.json()) as {
      subject: string;
      links: Array<{ rel: string; href?: string }>;
    };
    expect(jrdGogam.subject).toBe("acct:gogam@gogam.eu");
    expect(jrdGogam.links.some((l) => l.href === "https://gogam.eu/ap/users/gogam")).toBe(true);
  });

  it("serves Person and Organization ActivityPub actor documents with keys", async () => {
    const resPetri = await federation.fetch(
      new Request("https://gogam.eu/ap/users/petri", {
        headers: { Accept: "application/activity+json" },
      }),
      { contextData: undefined },
    );
    expect(resPetri.status).toBe(200);
    const petriDoc = (await resPetri.json()) as Record<string, unknown>;
    expect(petriDoc.type).toBe("Person");
    expect(petriDoc.preferredUsername).toBe("petri");
    expect(petriDoc.url).toBe("https://gogam.eu/@petri");
    expect(petriDoc.publicKey).toBeDefined();

    const resGogam = await federation.fetch(
      new Request("https://gogam.eu/ap/users/gogam", {
        headers: { Accept: "application/activity+json" },
      }),
      { contextData: undefined },
    );
    expect(resGogam.status).toBe(200);
    const gogamDoc = (await resGogam.json()) as Record<string, unknown>;
    expect(gogamDoc.type).toBe("Organization");
    expect(gogamDoc.preferredUsername).toBe("gogam");
    expect(gogamDoc.url).toBe("https://gogam.eu/@gogam");
  });

  it("serves published Note objects and excludes blocked domains", async () => {
    const store = (await import("../server/utils/fediverseStore")).getFediverseStore();
    await store.createPost({
      id: "post123",
      actorHandle: "petri",
      contentMarkdown: "Hei #Eevenkoto!",
      contentHtml: "<p>Hei #Eevenkoto!</p>",
      lang: "fi",
      tags: ["Eevenkoto"],
      mentions: [],
    });

    const noteRes = await federation.fetch(
      new Request("https://gogam.eu/ap/posts/post123", {
        headers: { Accept: "application/activity+json" },
      }),
      { contextData: undefined },
    );
    expect(noteRes.status).toBe(200);
    const noteDoc = (await noteRes.json()) as Record<string, unknown>;
    expect(noteDoc.type).toBe("Note");
    expect(noteDoc.url).toBe("https://gogam.eu/@petri/post123");

    await store.addBlock("blk1", "domain", "spam.example", "Spam");
    expect(await store.isBlocked("https://spam.example/users/bot")).toBe(true);
    expect(await store.isBlocked("https://mastodontti.fi/users/petri")).toBe(false);
  });

  it("initializes cleanly when NETLIFY=true without Netlify.context.url (prerender and cold start)", () => {
    const keys = [
      "NETLIFY",
      "NITRO_PRERENDER",
      "CONTEXT",
      "URL",
      "DEPLOY_PRIME_URL",
      "NUXT_PUBLIC_SITE_URL",
    ] as const;
    const saved = new Map<string, string | undefined>(keys.map((k) => [k, process.env[k]]));

    try {
      process.env.NETLIFY = "true";
      process.env.NITRO_PRERENDER = "true";
      expect(() => createAppFederation()).not.toThrow();

      process.env.NITRO_PRERENDER = "false";
      process.env.CONTEXT = "production";
      process.env.URL = "https://gogam.eu/some-path";
      expect(() => createAppFederation()).not.toThrow();
      expect(resolveNetlifyWorkloadBaseUrl()).toBe("https://gogam.eu");

      process.env.CONTEXT = "deploy-preview";
      process.env.DEPLOY_PRIME_URL = "https://deploy-preview-42--gogam.netlify.app/foo";
      expect(resolveNetlifyWorkloadBaseUrl()).toBe("https://deploy-preview-42--gogam.netlify.app");

      Reflect.deleteProperty(process.env, "URL");
      Reflect.deleteProperty(process.env, "DEPLOY_PRIME_URL");
      Reflect.deleteProperty(process.env, "CONTEXT");
      process.env.NUXT_PUBLIC_SITE_URL = "https://gogam.eu";
      expect(resolveNetlifyWorkloadBaseUrl()).toBe("https://gogam.eu");
    } finally {
      for (const [key, value] of saved.entries()) {
        if (value === undefined) Reflect.deleteProperty(process.env, key);
        else process.env[key] = value;
      }
    }
  });
});
