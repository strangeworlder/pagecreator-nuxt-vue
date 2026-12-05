import {
  type ActorKeyPair,
  type Context,
  type Federation,
  InProcessMessageQueue,
  type KvStore,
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
import { Temporal } from "temporal-polyfill";
import { getPostgresSql } from "./utils/db";
import { notifyIncomingReplyIfDue } from "./utils/email";
import {
  type ActorHandle,
  type ActorRecord,
  type KeyAlgorithm,
  type PostWithMeta,
  getFediverseStore,
} from "./utils/fediverseStore";
import { sanitizeIncomingHtml } from "./utils/fediverseText";
import { createLazyAsyncWorkloadsClient } from "./utils/netlifyAsyncWorkloads";

function isValidHandle(value: string): value is ActorHandle {
  return value === "petri" || value === "gogam";
}

function resolveCanonicalOrigin(): string | undefined {
  const configured = (process.env.NUXT_PUBLIC_SITE_URL || "").trim();
  if (!configured) return undefined;
  if (configured.startsWith("https://")) {
    return new URL(configured).origin;
  }
  return undefined;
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
  const match = str.match(/\/ap\/posts\/([a-zA-Z0-9_-]+)/);
  return match?.[1] ?? null;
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
  queue?: MessageQueue;
  origin?: string;
  manuallyStartQueue?: boolean;
}

export function createAppFederation(options: AppFederationOptions = {}): Federation<void> {
  const isPrerender = process.env.NITRO_PRERENDER === "true";
  const pgSql = isPrerender ? null : getPostgresSql();
  const kv: KvStore = options.kv ?? (pgSql ? new PostgresKvStore(pgSql) : new MemoryKvStore());

  const isNetlifyRuntime = process.env.NETLIFY === "true" && !isPrerender;
  const queue: MessageQueue | undefined =
    options.queue ??
    (isPrerender
      ? undefined
      : isNetlifyRuntime
        ? new NetlifyMessageQueue({
            client: createLazyAsyncWorkloadsClient(),
            orderingKv: kv,
          })
        : new InProcessMessageQueue());

  const manuallyStartQueue = options.manuallyStartQueue ?? (isNetlifyRuntime || isPrerender);
  const origin = options.origin ?? resolveCanonicalOrigin();

  const federation = createFederation<void>({
    kv,
    queue,
    manuallyStartQueue,
    ...(origin ? { origin } : {}),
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
    .on(Follow, async (ctx, follow) => {
      const targetHandle = ctx.recipient;
      if (!targetHandle || !isValidHandle(targetHandle)) return;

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
      const icon = await follower.getIcon();

      const iconUrl = icon?.url;
      const followerAvatar =
        typeof iconUrl === "string" ? iconUrl : iconUrl instanceof URL ? iconUrl.href : null;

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
      );
    })
    .on(Undo, async (ctx, undo) => {
      const store = getFediverseStore();
      const actorUri = undo.actorId?.href;
      if (!actorUri || (await store.isBlocked(actorUri))) return;

      const obj = await undo.getObject(ctx);
      if (obj instanceof Follow) {
        const targetHandle = ctx.recipient;
        if (targetHandle && isValidHandle(targetHandle)) {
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

      const obj = await create.getObject();
      if (!(obj instanceof Note) || !obj.id || !obj.replyTargetId) return;

      const parentUri = obj.replyTargetId.href;
      const rootPostId = await resolveRootPostForReply(parentUri);
      if (!rootPostId) return;

      const author = await create.getActor(ctx);
      if (!isActor(author) || !author.id) return;
      const authorUri = author.id.href;
      if (await store.isBlocked(authorUri)) return;

      const domain = new URL(authorUri).hostname;
      const username = author.preferredUsername?.toString() || "user";
      const authorHandle = `@${username}@${domain}`;
      const authorName = author.name?.toString() || username;
      const authorRawUrl = author.url;
      const authorUrl =
        typeof authorRawUrl === "string"
          ? authorRawUrl
          : authorRawUrl instanceof URL
            ? authorRawUrl.href
            : authorRawUrl?.href?.href || authorUri;
      const icon = await author.getIcon();
      const iconUrl = icon?.url;
      const authorAvatar =
        typeof iconUrl === "string" ? iconUrl : iconUrl instanceof URL ? iconUrl.href : null;
      const rawContent = obj.content?.toString() || "";
      const sanitizedHtml = sanitizeIncomingHtml(rawContent);
      if (!sanitizedHtml) return;

      const isTrusted = await store.isTrustedActor(authorUri);
      const publishedAt = obj.published
        ? new Date(obj.published.epochMilliseconds).toISOString()
        : new Date().toISOString();

      await store.upsertReply({
        id: crypto.randomUUID(),
        rootPostId,
        parentUri,
        noteUri: obj.id.href,
        activityUri: create.id?.href ?? null,
        authorUri,
        authorHandle,
        authorName,
        authorUrl,
        authorAvatar,
        contentHtml: sanitizedHtml,
        lang: null,
        status: isTrusted ? "approved" : "pending",
        isOwnReply: false,
        publishedAt,
      });

      await notifyIncomingReplyIfDue({
        authorHandle,
        authorName,
        rootPostId,
        snippet: stripHtmlToSnippet(sanitizedHtml),
      });
    })
    .on(Update, async (_ctx, update) => {
      const store = getFediverseStore();
      const actorUri = update.actorId?.href;
      if (!actorUri || (await store.isBlocked(actorUri))) return;
      const obj = await update.getObject();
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
export default federation;
