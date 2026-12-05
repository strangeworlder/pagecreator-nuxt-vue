import { InProcessMessageQueue, MemoryKvStore } from "@fedify/fedify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppFederation, resolveCanonicalSiteUrl } from "../server/federation";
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
    vi.unstubAllGlobals();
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

  it("resolveCanonicalSiteUrl falls back to https://gogam.eu on AWS Lambda when URL env vars are unset", () => {
    const keys = ["AWS_LAMBDA_FUNCTION_NAME", "NETLIFY", "URL", "NUXT_PUBLIC_SITE_URL"] as const;
    const saved = new Map<string, string | undefined>(keys.map((k) => [k, process.env[k]]));

    try {
      for (const key of keys) {
        Reflect.deleteProperty(process.env, key);
      }
      expect(resolveCanonicalSiteUrl()).toBe("http://localhost:3000");

      process.env.AWS_LAMBDA_FUNCTION_NAME = "___netlify-server-handler";
      expect(resolveCanonicalSiteUrl()).toBe("https://gogam.eu");
    } finally {
      for (const [key, value] of saved.entries()) {
        if (value === undefined) Reflect.deleteProperty(process.env, key);
        else process.env[key] = value;
      }
    }
  });

  it("accepts Follow sent to shared /ap/inbox and delivers Accept immediately", async () => {
    const store = (await import("../server/utils/fediverseStore")).getFediverseStore();
    const inboxDeliveries: Array<{ url: string; body: string }> = [];

    const remoteActorDoc = {
      "@context": "https://www.w3.org/ns/activitystreams",
      id: "https://mastodon.social/users/alice",
      type: "Person",
      preferredUsername: "alice",
      name: "Alice",
      inbox: "https://mastodon.social/users/alice/inbox",
      endpoints: {
        sharedInbox: "https://mastodon.social/inbox",
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === "https://mastodon.social/users/alice") {
          return new Response(JSON.stringify(remoteActorDoc), {
            status: 200,
            headers: { "Content-Type": "application/activity+json" },
          });
        }
        if (url.startsWith("https://mastodon.social/")) {
          const rawBody =
            typeof init?.body === "string"
              ? init.body
              : input instanceof Request
                ? await input.text()
                : "";
          inboxDeliveries.push({ url, body: rawBody });
          return new Response("", { status: 202 });
        }
        return new Response("Not Found", { status: 404 });
      }),
    );

    const outboundQueue = new InProcessMessageQueue();
    const testFederation = createAppFederation({
      kv: new MemoryKvStore(),
      queue: { outbox: outboundQueue, fanout: outboundQueue },
      origin: "https://gogam.eu",
      manuallyStartQueue: true,
      skipSignatureVerification: true,
      allowPrivateAddress: true,
    });

    const followRes = await testFederation.fetch(
      new Request("https://gogam.eu/ap/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/activity+json" },
        body: JSON.stringify({
          "@context": "https://www.w3.org/ns/activitystreams",
          id: "https://mastodon.social/follows/123",
          type: "Follow",
          actor: "https://mastodon.social/users/alice",
          object: "https://gogam.eu/ap/users/petri",
        }),
      }),
      { contextData: undefined },
    );

    expect(followRes.status).toBe(202);
    const followers = await store.listFollowers("petri", 50, 0);
    expect(followers.some((f) => f.followerUri === "https://mastodon.social/users/alice")).toBe(
      true,
    );
    expect(
      inboxDeliveries.some(
        (d) => d.url === "https://mastodon.social/users/alice/inbox" && d.body.includes('"Accept"'),
      ),
    ).toBe(true);
  });

  it("accepts Create(Note) reply on shared /ap/inbox using signed Authorized Fetch", async () => {
    const store = (await import("../server/utils/fediverseStore")).getFediverseStore();
    await store.createPost({
      id: "postabc",
      actorHandle: "petri",
      contentMarkdown: "Hi",
      contentHtml: "<p>Hi</p>",
      lang: "en",
      tags: [],
      mentions: [],
    });

    const signedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input, init);
        const hasSig = Boolean(req.headers.get("signature") || req.headers.get("signature-input"));
        if (req.url === "https://mastodon.social/users/mainuser") {
          if (!hasSig) {
            return new Response("Unauthorized", { status: 401 });
          }
          signedUrls.push(req.url);
          return new Response(
            JSON.stringify({
              "@context": "https://www.w3.org/ns/activitystreams",
              id: "https://mastodon.social/users/mainuser",
              type: "Person",
              preferredUsername: "mainuser",
              name: "Main User",
              url: "https://mastodon.social/@mainuser",
              inbox: "https://mastodon.social/users/mainuser/inbox",
            }),
            { status: 200, headers: { "content-type": "application/activity+json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }),
    );

    const outboundQueue = new InProcessMessageQueue();
    const testFederation = createAppFederation({
      kv: new MemoryKvStore(),
      queue: { outbox: outboundQueue, fanout: outboundQueue },
      origin: "https://gogam.eu",
      manuallyStartQueue: true,
      skipSignatureVerification: true,
      allowPrivateAddress: true,
    });

    const replyRes = await testFederation.fetch(
      new Request("https://gogam.eu/ap/inbox", {
        method: "POST",
        headers: { "content-type": "application/activity+json" },
        body: JSON.stringify({
          "@context": "https://www.w3.org/ns/activitystreams",
          id: "https://mastodon.social/users/mainuser/statuses/111/activity",
          type: "Create",
          actor: "https://mastodon.social/users/mainuser",
          object: {
            id: "https://mastodon.social/users/mainuser/statuses/111",
            type: "Note",
            inReplyTo: "https://gogam.eu/ap/posts/postabc",
            attributedTo: "https://mastodon.social/users/mainuser",
            url: "https://mastodon.social/@mainuser/111",
            content: "<p>Reply from main account!</p>",
          },
        }),
      }),
      { contextData: undefined },
    );

    expect(replyRes.status).toBe(202);
    expect(signedUrls).toContain("https://mastodon.social/users/mainuser");

    const pending = await store.listInboxReplies("pending");
    expect(pending).toHaveLength(1);
    expect(pending[0]?.authorHandle).toBe("@mainuser@mastodon.social");
    expect(pending[0]?.contentHtml).toContain("Reply from main account!");

    const postAfter = await store.getPostById("postabc");
    expect(postAfter?.totalReplyCount).toBe(1);
  });
});
