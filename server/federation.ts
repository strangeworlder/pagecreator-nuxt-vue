import {
  type ActorKeyPair,
  type Context,
  type Federation,
  type FederationQueueOptions,
  InProcessMessageQueue,
  type KvKey,
  type KvStore,
  type KvStoreListEntry,
  type KvStoreSetOptions,
  MemoryKvStore,
  type MessageQueue,
  createFederation,
  exportJwk,
  generateCryptoKeyPair,
  importJwk,
} from "@fedify/fedify";
import {
  Accept,
  Announce,
  Object as ApObject,
  Create,
  Delete,
  Endpoints,
  Follow,
  Hashtag,
  Image,
  LanguageString,
  Like,
  Mention,
  Note,
  Organization,
  PUBLIC_COLLECTION,
  Person,
  PropertyValue,
  type Recipient,
  Undo,
  Update,
  isActor,
} from "@fedify/fedify/vocab";
import { NetlifyMessageQueue } from "@fedify/netlify";
import { PostgresKvStore } from "@fedify/postgres";
import type { Sql } from "postgres";
import { Temporal } from "temporal-polyfill";
import { readServerEnv } from "./utils/adminAuth";
import { getPostgresSql } from "./utils/db";
import { notifyIncomingReplyIfDue } from "./utils/email";
import {
  type ActorHandle,
  type ActorRecord,
  type KeyAlgorithm,
  type PostWithMeta,
  type ReplyRecord,
  getFediverseStore,
} from "./utils/fediverseStore";
import { sanitizeIncomingHtml } from "./utils/fediverseText";
import { createLazyAsyncWorkloadsClient } from "./utils/netlifyAsyncWorkloads";

function isValidHandle(value: string): value is ActorHandle {
  return value === "petri" || value === "gogam";
}

export function isNetlifyServerlessRuntime(): boolean {
  const g = globalThis as unknown as { Netlify?: unknown };
  return Boolean(
    g.Netlify || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY === "true",
  );
}

export function resolveCanonicalSiteUrl(): string {
  const raw = (
    readServerEnv("NUXT_PUBLIC_SITE_URL") ||
    readServerEnv("URL") ||
    (isNetlifyServerlessRuntime() ? "https://gogam.eu" : "http://localhost:3000")
  )
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/\/$/, "");
  return raw || "https://gogam.eu";
}

function resolveCanonicalOrigin(): string | undefined {
  const configured = resolveCanonicalSiteUrl();
  try {
    const parsed = new URL(configured);
    if (parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // Ignore malformed origin URL
  }
  return undefined;
}

function createDynamicKvStore(): KvStore {
  const memoryFallback = new MemoryKvStore();
  let cachedSql: Sql | null = null;
  let cachedPgStore: PostgresKvStore | null = null;

  const resolveKv = (): KvStore => {
    const sql = getPostgresSql();
    if (!sql) return memoryFallback;
    if (cachedSql !== sql || !cachedPgStore) {
      cachedSql = sql;
      cachedPgStore = new PostgresKvStore(sql);
    }
    return cachedPgStore;
  };

  return {
    get: <T = unknown>(key: KvKey) => resolveKv().get<T>(key),
    set: (key: KvKey, value: unknown, options?: KvStoreSetOptions) =>
      resolveKv().set(key, value, options),
    delete: (key: KvKey) => resolveKv().delete(key),
    cas: async (
      key: KvKey,
      expectedValue: unknown,
      newValue: unknown,
      options?: KvStoreSetOptions,
    ) => {
      const target = resolveKv();
      if (target.cas) {
        return target.cas(key, expectedValue, newValue, options);
      }
      return false;
    },
    async *list(prefix?: KvKey): AsyncIterable<KvStoreListEntry> {
      const target = resolveKv();
      if (target.list) {
        yield* target.list(prefix);
      }
    },
  };
}

function resolveTargetActorFromObjectUri(
  ctx: Context<void>,
  uri: URL | null | undefined,
): ActorHandle | null {
  if (!uri) return null;
  try {
    const parsed = ctx.parseUri(uri);
    if (parsed?.type === "actor" && isValidHandle(parsed.identifier)) {
      return parsed.identifier;
    }
  } catch {
    // Fall back to pathname matching when host or template differs
  }
  const match = uri.pathname.match(/^\/(?:ap\/users\/|@)(petri|gogam)\/?$/i);
  const candidate = match?.[1]?.toLowerCase();
  return candidate && isValidHandle(candidate) ? candidate : null;
}

function toAbsoluteUrl(urlOrPath: string, origin: string): URL {
  if (urlOrPath.startsWith("http://") || urlOrPath.startsWith("https://")) {
    return new URL(urlOrPath);
  }
  const base = origin.endsWith("/") ? origin.slice(0, -1) : origin;
  const path = urlOrPath.startsWith("/") ? urlOrPath : `/${urlOrPath}`;
  return new URL(`${base}${path}`);
}

function extractPostIdFromUri(uri: URL | string | null | undefined): string | null {
  if (!uri) return null;
  const str = typeof uri === "string" ? uri : uri.href;
  const match = str.match(/\/(?:ap\/posts|@(?:petri|gogam))\/([a-zA-Z0-9_-]+)/i);
  return match?.[1] ?? null;
}

function buildFallbackAuthorMeta(authorUri: string): {
  authorUri: string;
  authorHandle: string;
  authorName: string;
  authorUrl: string;
  authorAvatar: string | null;
} {
  let domain = "fediverse";
  let username = "user";
  try {
    const parsed = new URL(authorUri);
    domain = parsed.hostname;
    const seg = parsed.pathname.split("/").filter(Boolean).pop();
    if (seg) username = seg.replace(/^@/, "");
  } catch {
    // Keep defaults
  }
  return {
    authorUri,
    authorHandle: `@${username}@${domain}`,
    authorName: username,
    authorUrl: authorUri,
    authorAvatar: null,
  };
}

async function extractReplyAuthorMeta(
  ctx: Context<void>,
  actor: unknown,
  fallbackUri: string,
  documentLoader?: Context<void>["documentLoader"],
): Promise<{
  authorUri: string;
  authorHandle: string;
  authorName: string;
  authorUrl: string;
  authorAvatar: string | null;
}> {
  if (!isActor(actor) || !actor.id) {
    return buildFallbackAuthorMeta(fallbackUri);
  }
  const authorUri = actor.id.href;
  const domain = new URL(authorUri).hostname;
  const username = actor.preferredUsername?.toString() || "user";
  const authorHandle = `@${username}@${domain}`;
  const authorName = actor.name?.toString() || username;
  const authorRawUrl = actor.url;
  const authorUrl =
    typeof authorRawUrl === "string"
      ? authorRawUrl
      : authorRawUrl instanceof URL
        ? authorRawUrl.href
        : authorRawUrl?.href?.href || authorUri;

  let authorAvatar: string | null = null;
  try {
    const icon = documentLoader
      ? await actor.getIcon({ documentLoader })
      : await actor.getIcon(ctx);
    const iconUrl = icon?.url;
    authorAvatar =
      typeof iconUrl === "string" ? iconUrl : iconUrl instanceof URL ? iconUrl.href : null;
  } catch {
    // Non-fatal if remote avatar fetch fails
  }

  return {
    authorUri,
    authorHandle,
    authorName,
    authorUrl,
    authorAvatar,
  };
}

function buildTagUrl(origin: string, handle: ActorHandle, tag: string): URL {
  const base = origin.endsWith("/") ? origin.slice(0, -1) : origin;
  return new URL(`${base}/@${handle}?tag=${encodeURIComponent(tag)}`);
}

export function buildNoteFromPost(ctx: Context<void>, post: PostWithMeta): Note {
  const origin = ctx.canonicalOrigin || ctx.origin;
  const postUrl = new URL(`${origin}/@${post.actorHandle}/${post.id}`);
  const actorUri = ctx.getActorUri(post.actorHandle);
  const followersUri = ctx.getFollowersUri(post.actorHandle);
  const repliesUri = ctx.getCollectionUri("replies", { id: post.id });

  const tags: Array<Hashtag | Mention> = post.tags.map(
    (tag) =>
      new Hashtag({
        name: `#${tag}`,
        href: buildTagUrl(origin, post.actorHandle, tag),
      }),
  );

  const ccTargets: URL[] = [followersUri];
  for (const mention of post.mentions) {
    try {
      const mUri = new URL(mention.actorUri);
      ccTargets.push(mUri);
      tags.push(
        new Mention({
          name: mention.handle,
          href: mUri,
        }),
      );
    } catch {
      // Ignore malformed mention URI
    }
  }

  const attachments = post.media.map(
    (m) =>
      new Image({
        url: toAbsoluteUrl(m.url, origin),
        mediaType: m.mimeType,
        name: m.altText || undefined,
        width: m.width,
        height: m.height,
      }),
  );

  const publishedInstant = Temporal.Instant.from(new Date(post.publishedAt).toISOString());
  const updatedInstant = Temporal.Instant.from(new Date(post.updatedAt).toISOString());

  return new Note({
    id: ctx.getObjectUri(Note, { id: post.id }),
    attribution: actorUri,
    to: PUBLIC_COLLECTION,
    ccs: ccTargets,
    content: new LanguageString(post.contentHtml, post.lang || "fi"),
    summary: post.summaryCw ? new LanguageString(post.summaryCw, post.lang || "fi") : undefined,
    url: postUrl,
    published: publishedInstant,
    updated: updatedInstant,
    replyTarget: post.inReplyToUri ? new URL(post.inReplyToUri) : undefined,
    replies: repliesUri,
    tags,
    attachments,
  });
}

function buildActorObject(
  ctx: Context<void>,
  actor: ActorRecord,
  keys: ActorKeyPair[],
): Person | Organization {
  const origin = ctx.canonicalOrigin || ctx.origin;
  const profileUrl = new URL(`${origin}/@${actor.handle}`);
  const avatarUrl = toAbsoluteUrl(actor.avatarUrl || "/gogam-logo.png", origin);
  const summaryText = actor.summaryFi || actor.summaryEn;

  const attachments: PropertyValue[] = [
    new PropertyValue({
      name: "Website",
      value: `<a href="${origin}/" rel="me nofollow noopener noreferrer" target="_blank">${origin.replace(/^https?:\/\//, "")}</a>`,
    }),
  ];
  if (actor.handle === "petri") {
    attachments.push(
      new PropertyValue({
        name: "Profile",
        value: `<a href="${origin}/fi/petri-leinonen" rel="me nofollow noopener noreferrer" target="_blank">gogam.eu/fi/petri-leinonen</a>`,
      }),
    );
  }

  const commonProps = {
    id: ctx.getActorUri(actor.handle),
    preferredUsername: actor.handle,
    name: actor.displayName,
    summary: summaryText,
    url: profileUrl,
    inbox: ctx.getInboxUri(actor.handle),
    outbox: ctx.getOutboxUri(actor.handle),
    followers: ctx.getFollowersUri(actor.handle),
    endpoints: new Endpoints({ sharedInbox: ctx.getInboxUri() }),
    publicKeys: keys.map((k) => k.cryptographicKey),
    assertionMethods: keys.map((k) => k.multikey),
    icon: new Image({
      url: avatarUrl,
      mediaType: avatarUrl.pathname.endsWith(".png") ? "image/png" : "image/webp",
    }),
    image: actor.headerUrl ? new Image({ url: toAbsoluteUrl(actor.headerUrl, origin) }) : undefined,
    attachments,
    manuallyApprovesFollowers: false,
  };

  return actor.actorType === "Organization"
    ? new Organization(commonProps)
    : new Person(commonProps);
}

async function resolveRootPostForReply(inReplyToUri: string): Promise<string | null> {
  const store = getFediverseStore();
  const directPostId = extractPostIdFromUri(inReplyToUri);
  if (directPostId) {
    const post = await store.getPostById(directPostId);
    if (post) return post.id;
  }
  const existingReply = await store.getReplyByNoteUri(inReplyToUri);
  if (existingReply) {
    return existingReply.rootPostId;
  }
  return null;
}

function stripHtmlToSnippet(html: string, maxLength = 240): string {
  const plain = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, maxLength - 1)}…`;
}

export interface AppFederationOptions {
  kv?: KvStore;
  queue?: MessageQueue | FederationQueueOptions;
  origin?: string;
  manuallyStartQueue?: boolean;
  skipSignatureVerification?: boolean;
  allowPrivateAddress?: boolean;
}

export function createAppFederation(options: AppFederationOptions = {}): Federation<void> {
  const isPrerender = process.env.NITRO_PRERENDER === "true";
  const kv: KvStore = options.kv ?? (isPrerender ? new MemoryKvStore() : createDynamicKvStore());

  const isNetlifyRuntime = isNetlifyServerlessRuntime() && !isPrerender;
  let queue: MessageQueue | FederationQueueOptions | undefined;
  if (options.queue) {
    queue = options.queue;
  } else if (!isPrerender) {
    const outboundQueue: MessageQueue = isNetlifyRuntime
      ? new NetlifyMessageQueue({
          client: createLazyAsyncWorkloadsClient(),
          orderingKv: kv,
        })
      : new InProcessMessageQueue();
    // Keep inbox synchronous (`inbox: undefined`) so Follow/Reply/Reaction activities
    // complete inside the request lifecycle rather than waiting on background queues.
    queue = {
      outbox: outboundQueue,
      fanout: outboundQueue,
    };
  }

  const manuallyStartQueue = options.manuallyStartQueue ?? (isNetlifyRuntime || isPrerender);
  const origin = options.origin ?? resolveCanonicalOrigin();

  const federation = createFederation<void>({
    kv,
    queue,
    manuallyStartQueue,
    ...(origin ? { origin } : {}),
    ...(options.skipSignatureVerification !== undefined
      ? { skipSignatureVerification: options.skipSignatureVerification }
      : {}),
    ...(options.allowPrivateAddress !== undefined
      ? { allowPrivateAddress: options.allowPrivateAddress }
      : {}),
  });

  federation
    .setActorDispatcher("/ap/users/{identifier}", async (ctx, identifier) => {
      if (!isValidHandle(identifier)) return null;
      const store = getFediverseStore();
      const actor = await store.getActor(identifier);
      if (!actor) return null;
      const keys = await ctx.getActorKeyPairs(identifier);
      return buildActorObject(ctx, actor, keys);
    })
    .setKeyPairsDispatcher(async (_ctx, identifier) => {
      if (!isValidHandle(identifier)) return [];
      const store = getFediverseStore();
      const existing = await store.getActorKeys(identifier);
      const algorithms: KeyAlgorithm[] = ["RSASSA-PKCS1-v1_5", "Ed25519"];
      const pairs: CryptoKeyPair[] = [];

      for (const alg of algorithms) {
        const found = existing.find((k) => k.algorithm === alg);
        if (found) {
          pairs.push({
            privateKey: await importJwk(found.privateJwk, "private"),
            publicKey: await importJwk(found.publicJwk, "public"),
          });
        } else {
          const generated = await generateCryptoKeyPair(alg);
          const privateJwk = await exportJwk(generated.privateKey);
          const publicJwk = await exportJwk(generated.publicKey);
          await store.saveActorKey({
            handle: identifier,
            algorithm: alg,
            privateJwk,
            publicJwk,
          });
          pairs.push(generated);
        }
      }

      return pairs;
    })
    .mapAlias((_ctx, resource) => {
      if (resource.protocol === "http:" || resource.protocol === "https:") {
        const match = resource.pathname.match(/^\/@(petri|gogam)\/?$/i);
        const matched = match?.[1]?.toLowerCase();
        if (matched && isValidHandle(matched)) {
          return { identifier: matched };
        }
      }
      return null;
    });

  federation.setObjectDispatcher(Note, "/ap/posts/{id}", async (ctx, values) => {
    const store = getFediverseStore();
    const post = await store.getPostById(values.id);
    if (!post) return null;
    return buildNoteFromPost(ctx, post);
  });

  federation
    .setOutboxDispatcher("/ap/users/{identifier}/outbox", async (ctx, identifier, cursor) => {
      if (!isValidHandle(identifier)) return null;
      const store = getFediverseStore();
      const pageSize = 20;
      const offset = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
      const posts = await store.listPostsByActor(identifier, {
        limit: pageSize + 1,
        offset,
      });
      const hasNext = posts.length > pageSize;
      const slice = posts.slice(0, pageSize);
      const items = slice.map((post) => {
        const note = buildNoteFromPost(ctx, post);
        return new Create({
          id: new URL(`${note.id?.href}#activity`),
          actor: ctx.getActorUri(identifier),
          to: PUBLIC_COLLECTION,
          ccs: [ctx.getFollowersUri(identifier)],
          object: note,
          published: note.published,
        });
      });

      return {
        items,
        nextCursor: hasNext ? String(offset + pageSize) : null,
        prevCursor: offset > 0 ? String(Math.max(0, offset - pageSize)) : null,
      };
    })
    .setFirstCursor(async () => "0")
    .setCounter(async (_ctx, identifier) => {
      if (!isValidHandle(identifier)) return 0;
      const store = getFediverseStore();
      const posts = await store.listPostsByActor(identifier, { limit: 500 });
      return posts.length;
    });

  federation
    .setFollowersDispatcher(
      "/ap/users/{identifier}/followers",
      async (_ctx, identifier, cursor) => {
        if (!isValidHandle(identifier)) return null;
        const store = getFediverseStore();
        const pageSize = 50;
        const offset = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
        const followers = await store.listFollowers(identifier, pageSize + 1, offset);
        const hasNext = followers.length > pageSize;
        const slice = followers.slice(0, pageSize);
        const items: Recipient[] = slice.map((f) => ({
          id: new URL(f.followerUri),
          inboxId: new URL(f.followerInbox),
          endpoints: f.followerSharedInbox
            ? { sharedInbox: new URL(f.followerSharedInbox) }
            : undefined,
        }));
        return {
          items,
          nextCursor: hasNext ? String(offset + pageSize) : null,
          prevCursor: offset > 0 ? String(Math.max(0, offset - pageSize)) : null,
        };
      },
    )
    .setFirstCursor(async () => "0")
    .setCounter(async (_ctx, identifier) => {
      if (!isValidHandle(identifier)) return 0;
      const store = getFediverseStore();
      return store.countFollowers(identifier);
    });

  // Replies collection exposes all non-blocked replies so Mastodon displays full live threads
  federation
    .setCollectionDispatcher(
      "replies",
      ApObject,
      "/ap/posts/{id}/replies",
      async (ctx, values, cursor) => {
        const store = getFediverseStore();
        const post = await store.getPostById(values.id);
        if (!post) return null;
        const allReplies = await store.listRepliesForPost(post.id, {
          includePending: true,
          includeHidden: false,
        });
        const pageSize = 50;
        const offset = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
        const slice = allReplies.slice(offset, offset + pageSize);
        const items = slice.map(
          (r) =>
            new Note({
              id: new URL(r.noteUri),
              attribution: new URL(r.authorUri),
              replyTarget: new URL(r.parentUri),
              content: r.contentHtml,
              published: Temporal.Instant.from(new Date(r.publishedAt).toISOString()),
            }),
        );
        return {
          items,
          nextCursor: offset + pageSize < allReplies.length ? String(offset + pageSize) : null,
          prevCursor: offset > 0 ? String(Math.max(0, offset - pageSize)) : null,
        };
      },
    )
    .setFirstCursor(async () => "0")
    .setCounter(async (_ctx, values) => {
      const store = getFediverseStore();
      const replies = await store.listRepliesForPost(values.id, {
        includePending: true,
        includeHidden: false,
      });
      return replies.length;
    });

  federation.setNodeInfoDispatcher("/ap/nodeinfo/2.1", async () => {
    const store = getFediverseStore();
    const posts = await store.listAllPosts(500);
    return {
      software: {
        name: "gogam-fediverse",
        version: "1.0.0",
        homepage: new URL("https://gogam.eu/"),
      },
      protocols: ["activitypub"],
      usage: {
        users: {
          total: 2,
          activeHalfyear: 2,
          activeMonth: 2,
        },
        localPosts: posts.length,
        localComments: 0,
      },
      openRegistrations: false,
    };
  });

  federation
    .setInboxListeners("/ap/users/{identifier}/inbox", "/ap/inbox")
    .setSharedKeyDispatcher(async (_ctx) => ({ identifier: "petri" }))
    .on(Follow, async (ctx, follow) => {
      const targetHandle =
        (ctx.recipient && isValidHandle(ctx.recipient) ? ctx.recipient : null) ??
        resolveTargetActorFromObjectUri(ctx, follow.objectId);
      if (!targetHandle) return;

      if (!follow.actorId || !follow.objectId) return;
      const store = getFediverseStore();
      if (await store.isBlocked(follow.actorId.href)) return;

      const follower = await follow.getActor(ctx);
      if (!isActor(follower) || !follower.id || !follower.inboxId) return;

      const followerUri = follower.id.href;
      if (await store.isBlocked(followerUri)) return;

      const domain = new URL(followerUri).hostname;
      const preferredUsername = follower.preferredUsername?.toString() || "user";
      const followerHandle = `@${preferredUsername}@${domain}`;
      let followerAvatar: string | null = null;
      try {
        const icon = await follower.getIcon(ctx);
        const iconUrl = icon?.url;
        followerAvatar =
          typeof iconUrl === "string" ? iconUrl : iconUrl instanceof URL ? iconUrl.href : null;
      } catch {
        // Non-fatal if follower icon fetch fails
      }

      await store.addFollower({
        id: crypto.randomUUID(),
        actorHandle: targetHandle,
        followerUri,
        followerInbox: follower.inboxId.href,
        followerSharedInbox: follower.endpoints?.sharedInbox?.href ?? null,
        followerHandle,
        followerName: follower.name?.toString() || preferredUsername,
        followerAvatar,
      });

      await ctx.sendActivity(
        { identifier: targetHandle },
        follower,
        new Accept({
          id: new URL(`${ctx.getActorUri(targetHandle).href}#accept-${crypto.randomUUID()}`),
          actor: ctx.getActorUri(targetHandle),
          object: follow,
        }),
        { immediate: true },
      );
      console.info(`[fedify:follow] Accepted follow from ${followerHandle} -> @${targetHandle}`);
    })
    .on(Undo, async (ctx, undo) => {
      const store = getFediverseStore();
      const actorUri = undo.actorId?.href;
      if (!actorUri || (await store.isBlocked(actorUri))) return;

      const obj = await undo.getObject(ctx);
      if (obj instanceof Follow) {
        const targetHandle =
          (ctx.recipient && isValidHandle(ctx.recipient) ? ctx.recipient : null) ??
          resolveTargetActorFromObjectUri(ctx, obj.objectId);
        if (targetHandle) {
          await store.removeFollower(targetHandle, actorUri);
        } else {
          await store.removeFollower("petri", actorUri);
          await store.removeFollower("gogam", actorUri);
        }
      } else if (obj instanceof Like) {
        const postId = extractPostIdFromUri(obj.objectId);
        if (postId) {
          await store.removeReaction(postId, "like", actorUri);
        }
      } else if (obj instanceof Announce) {
        const postId = extractPostIdFromUri(obj.objectId);
        if (postId) {
          await store.removeReaction(postId, "announce", actorUri);
        }
      }
    })
    .on(Like, async (_ctx, like) => {
      const store = getFediverseStore();
      const actorUri = like.actorId?.href;
      if (!actorUri || (await store.isBlocked(actorUri))) return;
      const postId = extractPostIdFromUri(like.objectId);
      if (!postId) return;
      const post = await store.getPostById(postId);
      if (!post) return;
      await store.addReaction(
        crypto.randomUUID(),
        post.id,
        "like",
        actorUri,
        like.id?.href ?? null,
      );
    })
    .on(Announce, async (_ctx, announce) => {
      const store = getFediverseStore();
      const actorUri = announce.actorId?.href;
      if (!actorUri || (await store.isBlocked(actorUri))) return;
      const postId = extractPostIdFromUri(announce.objectId);
      if (!postId) return;
      const post = await store.getPostById(postId);
      if (!post) return;
      await store.addReaction(
        crypto.randomUUID(),
        post.id,
        "announce",
        actorUri,
        announce.id?.href ?? null,
      );
    })
    .on(Create, async (ctx, create) => {
      const store = getFediverseStore();
      const actorUri = create.actorId?.href;
      if (!actorUri || (await store.isBlocked(actorUri))) return;

      const obj = await create.getObject(ctx);
      if (!(obj instanceof Note) || !obj.id || !obj.replyTargetId) return;

      const parentUri = obj.replyTargetId.href;
      const rootPostId = await resolveRootPostForReply(parentUri);
      if (!rootPostId) return;

      let author: unknown = null;
      try {
        author = await create.getActor(ctx);
      } catch (err) {
        console.warn(
          "[fedify:reply] Failed to dereference reply author; using fallback metadata:",
          err,
        );
      }
      const authorMeta = await extractReplyAuthorMeta(ctx, author, actorUri);
      if (await store.isBlocked(authorMeta.authorUri)) return;

      const rawContent = obj.content?.toString() || "";
      const sanitizedHtml = sanitizeIncomingHtml(rawContent);
      if (!sanitizedHtml) return;

      const isTrusted = await store.isTrustedActor(authorMeta.authorUri);
      const publishedAt = obj.published
        ? new Date(obj.published.epochMilliseconds).toISOString()
        : new Date().toISOString();

      await store.upsertReply({
        id: crypto.randomUUID(),
        rootPostId,
        parentUri,
        noteUri: obj.id.href,
        activityUri: create.id?.href ?? null,
        ...authorMeta,
        contentHtml: sanitizedHtml,
        lang: null,
        status: isTrusted ? "approved" : "pending",
        isOwnReply: false,
        publishedAt,
      });

      console.info(
        `[fedify:reply] Stored reply from ${authorMeta.authorHandle} on post ${rootPostId} (${isTrusted ? "approved" : "pending"})`,
      );

      await notifyIncomingReplyIfDue({
        authorHandle: authorMeta.authorHandle,
        authorName: authorMeta.authorName,
        rootPostId,
        snippet: stripHtmlToSnippet(sanitizedHtml),
      });
    })
    .on(Update, async (ctx, update) => {
      const store = getFediverseStore();
      const actorUri = update.actorId?.href;
      if (!actorUri || (await store.isBlocked(actorUri))) return;
      const obj = await update.getObject(ctx);
      if (!(obj instanceof Note) || !obj.id) return;
      const sanitized = sanitizeIncomingHtml(obj.content?.toString() || "");
      await store.updateReplyContentByNoteUri(obj.id.href, actorUri, sanitized);
    })
    .on(Delete, async (_ctx, del) => {
      const store = getFediverseStore();
      const actorUri = del.actorId?.href;
      if (!actorUri) return;
      const objectUri = del.objectId?.href;
      if (!objectUri) return;
      await store.hideReplyByNoteUri(objectUri, actorUri);
    })
    .onError((_ctx, error) => {
      console.error("[fedify:inbox] Error handling activity:", error);
    });

  return federation;
}

let cachedFederation: Federation<void> | null = null;

export function getFederation(): Federation<void> {
  if (!cachedFederation) {
    cachedFederation = createAppFederation();
  }
  return cachedFederation;
}

export const federation = getFederation();

export async function importRemoteReplyByUrl(rawUrl: string): Promise<ReplyRecord> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl.trim());
  } catch {
    throw new Error("Virheellinen vastauksen URL-osoite.");
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("URL-osoitteen täytyy käyttää http- tai https-protokollaa.");
  }

  const ctx = getFederation().createContext(new URL(`${resolveCanonicalSiteUrl()}/`), undefined);
  const docLoader = await ctx.getDocumentLoader({ identifier: "petri" });
  const lookedUp = await ctx.lookupObject(parsedUrl, { documentLoader: docLoader });

  if (!(lookedUp instanceof Note) || !lookedUp.id || !lookedUp.replyTargetId) {
    throw new Error("Osoitteesta ei löytynyt kelvollista ActivityPub-vastausviestiä (Note).");
  }

  const parentUri = lookedUp.replyTargetId.href;
  const rootPostId = await resolveRootPostForReply(parentUri);
  if (!rootPostId) {
    throw new Error("Viesti ei ole vastaus mihinkään gogam.eu-julkaisuun.");
  }

  let author: unknown = null;
  try {
    author = await lookedUp.getAttribution({ documentLoader: docLoader });
  } catch {
    // Fall back to attributionId when remote author profile cannot be fetched
  }
  const fallbackUri = lookedUp.attributionId?.href || parsedUrl.href;
  const authorMeta = await extractReplyAuthorMeta(ctx, author, fallbackUri, docLoader);

  const sanitizedHtml = sanitizeIncomingHtml(lookedUp.content?.toString() || "");
  if (!sanitizedHtml) {
    throw new Error("Viestin sisältö oli tyhjä suodatuksen jälkeen.");
  }

  const store = getFediverseStore();
  const publishedAt = lookedUp.published
    ? new Date(lookedUp.published.epochMilliseconds).toISOString()
    : new Date().toISOString();

  const saved = await store.upsertReply({
    id: crypto.randomUUID(),
    rootPostId,
    parentUri,
    noteUri: lookedUp.id.href,
    activityUri: null,
    ...authorMeta,
    contentHtml: sanitizedHtml,
    lang: null,
    status: "approved",
    isOwnReply: false,
    publishedAt,
  });

  if (saved.status !== "approved") {
    return (await store.updateReplyStatus(saved.id, "approved")) ?? saved;
  }
  return saved;
}

export default federation;
