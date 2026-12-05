import crypto from "node:crypto";
import {
  Announce,
  Create,
  Delete,
  Note,
  PUBLIC_COLLECTION,
  type Recipient,
  isActor,
} from "@fedify/fedify/vocab";
import { buildNoteFromPost, getFederation, resolveCanonicalSiteUrl } from "../federation";
import {
  type ActorHandle,
  type PostMediaRecord,
  type PostMention,
  type PostWithMeta,
  getFediverseStore,
} from "./fediverseStore";
import { extractMentionTokens, renderPostMarkdown } from "./fediverseText";

export interface PublishMediaInput {
  blobKey: string;
  url: string;
  mimeType: string;
  altText: string;
  width: number;
  height: number;
}

export interface PublishPostInput {
  actorHandle: ActorHandle;
  contentMarkdown: string;
  summaryCw?: string | null;
  lang: "fi" | "en";
  media?: PublishMediaInput[];
  articlePath?: string | null;
  inReplyToUri?: string | null;
  replyToReplyId?: string | null;
  boostByPetri?: boolean;
}

const IMMEDIATE_FOLLOWER_THRESHOLD = 200;

function getSiteUrl(): string {
  return resolveCanonicalSiteUrl();
}

function createFediverseContext() {
  const siteUrl = getSiteUrl();
  const fed = getFederation();
  return fed.createContext(new URL(`${siteUrl}/`), undefined);
}

export async function publishMicroblogPost(input: PublishPostInput): Promise<PostWithMeta> {
  const store = getFediverseStore();
  const siteUrl = getSiteUrl();
  const ctx = createFediverseContext();

  const rawMentions = extractMentionTokens(input.contentMarkdown);
  const resolvedMentionsMap = new Map<string, { url: string; handle: string }>();
  const storedMentions: PostMention[] = [];
  const directRecipients: Recipient[] = [];

  for (const token of rawMentions) {
    try {
      const obj = await ctx.lookupObject(token.handle);
      if (isActor(obj) && obj.id && obj.inboxId) {
        const rawActorUrl = obj.url;
        const actorUrl =
          typeof rawActorUrl === "string"
            ? rawActorUrl
            : rawActorUrl instanceof URL
              ? rawActorUrl.href
              : rawActorUrl?.href?.href || obj.id.href;
        resolvedMentionsMap.set(token.handle.toLowerCase(), {
          url: actorUrl,
          handle: token.handle,
        });
        storedMentions.push({
          handle: token.handle,
          actorUri: obj.id.href,
          url: actorUrl,
        });
        directRecipients.push(obj);
      }
    } catch {
      // Ignore unreachable remote accounts during mention lookup
    }
  }

  let effectiveReplyToUri = input.inReplyToUri ?? null;
  let rootPostIdForOwnReply: string | null = null;

  if (input.replyToReplyId) {
    const parentReply = await store.getReplyById(input.replyToReplyId);
    if (parentReply) {
      effectiveReplyToUri = parentReply.noteUri;
      rootPostIdForOwnReply = parentReply.rootPostId;
      // Approve parent reply automatically when Petri/Gogam replies to it
      await store.updateReplyStatus(parentReply.id, "approved");

      try {
        const parentAuthor = await ctx.lookupObject(parentReply.authorUri);
        if (isActor(parentAuthor)) {
          directRecipients.push(parentAuthor);
        }
      } catch {
        // Best-effort parent author delivery
      }
    }
  }

  const rendered = await renderPostMarkdown(
    input.contentMarkdown,
    siteUrl,
    input.actorHandle,
    resolvedMentionsMap,
  );

  const postId = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const mediaRows: Array<Omit<PostMediaRecord, "postId">> = (input.media ?? [])
    .slice(0, 4)
    .map((m, idx) => ({
      id: crypto.randomUUID(),
      blobKey: m.blobKey,
      url: m.url,
      mimeType: m.mimeType,
      altText: m.altText.trim(),
      width: m.width,
      height: m.height,
      sortOrder: idx,
    }));

  const shouldBoost = input.actorHandle === "gogam" && Boolean(input.boostByPetri);

  const createdPost = await store.createPost({
    id: postId,
    actorHandle: input.actorHandle,
    contentMarkdown: input.contentMarkdown,
    contentHtml: rendered.html,
    summaryCw: input.summaryCw?.trim() || null,
    lang: input.lang,
    tags: rendered.tags,
    mentions: storedMentions,
    articlePath: input.articlePath ?? null,
    inReplyToUri: effectiveReplyToUri,
    boostedByPetri: shouldBoost,
    media: mediaRows,
  });

  if (rootPostIdForOwnReply && effectiveReplyToUri) {
    const actor = await store.getActor(input.actorHandle);
    await store.upsertReply({
      id: crypto.randomUUID(),
      rootPostId: rootPostIdForOwnReply,
      parentUri: effectiveReplyToUri,
      noteUri: ctx.getObjectUri(Note, { id: createdPost.id }).href,
      authorUri: ctx.getActorUri(input.actorHandle).href,
      authorHandle: `@${input.actorHandle}@${new URL(siteUrl).hostname}`,
      authorName: actor?.displayName || input.actorHandle,
      authorUrl: `${siteUrl}/@${input.actorHandle}`,
      authorAvatar: actor?.avatarUrl ?? null,
      contentHtml: createdPost.contentHtml,
      lang: createdPost.lang,
      status: "approved",
      isOwnReply: true,
      localPostId: createdPost.id,
      publishedAt: createdPost.publishedAt,
    });
  }

  const note = buildNoteFromPost(ctx, createdPost);
  const activity = new Create({
    id: new URL(
      `${ctx.getObjectUri(Note, { id: createdPost.id }).href}#create-${crypto.randomUUID()}`,
    ),
    actor: ctx.getActorUri(input.actorHandle),
    to: PUBLIC_COLLECTION,
    ccs: [
      ctx.getFollowersUri(input.actorHandle),
      ...directRecipients.map((r) => r.id).filter((u): u is URL => Boolean(u)),
    ],
    object: note,
    published: note.published,
  });

  try {
    const followerCount = await store.countFollowers(input.actorHandle);
    await ctx.sendActivity({ identifier: input.actorHandle }, "followers", activity, {
      preferSharedInbox: true,
      immediate: followerCount <= IMMEDIATE_FOLLOWER_THRESHOLD,
    });
    if (directRecipients.length > 0) {
      await ctx.sendActivity({ identifier: input.actorHandle }, directRecipients, activity, {
        preferSharedInbox: true,
        immediate: true,
      });
    }

    if (shouldBoost) {
      const petriFollowerCount = await store.countFollowers("petri");
      const announce = new Announce({
        id: new URL(`${ctx.getActorUri("petri").href}#announce-${crypto.randomUUID()}`),
        actor: ctx.getActorUri("petri"),
        to: PUBLIC_COLLECTION,
        ccs: [ctx.getFollowersUri("petri")],
        object: note.id,
      });
      await ctx.sendActivity({ identifier: "petri" }, "followers", announce, {
        preferSharedInbox: true,
        immediate: petriFollowerCount <= IMMEDIATE_FOLLOWER_THRESHOLD,
      });
    }
  } catch (err) {
    console.warn("[fediversePublish] Activity delivery error (post still saved locally):", err);
  }

  return createdPost;
}

export async function redeliverMicroblogPost(
  postId: string,
): Promise<{ post: PostWithMeta; followerCount: number } | null> {
  const store = getFediverseStore();
  const post = await store.getPostById(postId);
  if (!post) return null;

  const ctx = createFediverseContext();
  const followerCount = await store.countFollowers(post.actorHandle);
  const note = buildNoteFromPost(ctx, post);
  const activity = new Create({
    id: new URL(`${note.id?.href}#create-${crypto.randomUUID()}`),
    actor: ctx.getActorUri(post.actorHandle),
    to: PUBLIC_COLLECTION,
    ccs: [ctx.getFollowersUri(post.actorHandle)],
    object: note,
    published: note.published,
  });

  if (followerCount > 0) {
    await ctx.sendActivity({ identifier: post.actorHandle }, "followers", activity, {
      preferSharedInbox: true,
      immediate: followerCount <= IMMEDIATE_FOLLOWER_THRESHOLD,
    });
  }

  if (post.actorHandle === "gogam" && post.boostedByPetri) {
    const petriFollowers = await store.countFollowers("petri");
    if (petriFollowers > 0) {
      const announce = new Announce({
        id: new URL(`${ctx.getActorUri("petri").href}#announce-${crypto.randomUUID()}`),
        actor: ctx.getActorUri("petri"),
        to: PUBLIC_COLLECTION,
        ccs: [ctx.getFollowersUri("petri")],
        object: note.id,
      });
      await ctx.sendActivity({ identifier: "petri" }, "followers", announce, {
        preferSharedInbox: true,
        immediate: petriFollowers <= IMMEDIATE_FOLLOWER_THRESHOLD,
      });
    }
  }

  return { post, followerCount };
}

export async function deleteMicroblogPost(postId: string): Promise<boolean> {
  const store = getFediverseStore();
  const existing = await store.getPostById(postId);
  if (!existing) return false;

  const deleted = await store.markPostDeleted(postId);
  if (!deleted) return false;

  try {
    const ctx = createFediverseContext();
    const followerCount = await store.countFollowers(existing.actorHandle);
    const noteUri = ctx.getObjectUri(Note, { id: postId });
    const delActivity = new Delete({
      id: new URL(`${noteUri.href}#delete-${crypto.randomUUID()}`),
      actor: ctx.getActorUri(existing.actorHandle),
      to: PUBLIC_COLLECTION,
      object: noteUri,
    });
    await ctx.sendActivity({ identifier: existing.actorHandle }, "followers", delActivity, {
      preferSharedInbox: true,
      immediate: followerCount <= IMMEDIATE_FOLLOWER_THRESHOLD,
    });
  } catch (err) {
    console.warn("[fediversePublish] Delete delivery error:", err);
  }

  return true;
}

export interface ArticleFederationInput {
  articlePath: string;
  title: string;
  summary?: string;
  description?: string;
  fediverseNote?: string;
  lang: "fi" | "en";
  tags?: string[];
  customMarkdown?: string;
  boostByPetri?: boolean;
}

export function buildArticleFediverseMarkdown(input: ArticleFederationInput): string {
  if (input.customMarkdown && input.customMarkdown.trim().length > 0) {
    return input.customMarkdown.trim();
  }
  const siteUrl = getSiteUrl();
  const normalizedPath = input.articlePath.startsWith("/")
    ? input.articlePath
    : `/${input.articlePath}`;
  const fullUrl = `${siteUrl}${normalizedPath}`;
  const body = (input.fediverseNote || input.summary || input.description || "").trim();
  const cleanTags = (input.tags ?? [])
    .map((t) => t.replace(/[^a-zA-Z0-9_\p{L}]/gu, ""))
    .filter((t) => t.length >= 2)
    .slice(0, 6);
  const hashtagLine = cleanTags.map((t) => `#${t}`).join(" ");

  return [`**${input.title}**`, body, fullUrl, hashtagLine]
    .filter((part) => part.length > 0)
    .join("\n\n");
}

export async function federateContentArticle(
  input: ArticleFederationInput,
): Promise<{ created: boolean; post: PostWithMeta }> {
  const store = getFediverseStore();
  const normalizedPath = input.articlePath.startsWith("/")
    ? input.articlePath
    : `/${input.articlePath}`;
  const existing = await store.getPostByArticlePath(normalizedPath);
  if (existing) {
    return { created: false, post: existing };
  }

  const markdown = buildArticleFediverseMarkdown({
    ...input,
    articlePath: normalizedPath,
  });

  const post = await publishMicroblogPost({
    actorHandle: "gogam",
    contentMarkdown: markdown,
    lang: input.lang,
    articlePath: normalizedPath,
    boostByPetri: input.boostByPetri ?? false,
  });

  return { created: true, post };
}
