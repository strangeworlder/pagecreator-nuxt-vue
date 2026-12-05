import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type DatabaseType from "better-sqlite3";
import type { Sql } from "postgres";
import { getPostgresSql } from "./db";

export type ActorHandle = "petri" | "gogam";
export type ActorType = "Person" | "Organization";
export type KeyAlgorithm = "RSASSA-PKCS1-v1_5" | "Ed25519";
export type ReplyStatus = "pending" | "approved" | "hidden";
export type ReactionType = "like" | "announce";
export type BlockTargetType = "actor" | "domain";

export interface ActorRecord {
  handle: ActorHandle;
  actorType: ActorType;
  displayName: string;
  summaryFi: string;
  summaryEn: string;
  avatarUrl: string;
  headerUrl: string | null;
  updatedAt: string;
}

export interface ActorKeyRecord {
  handle: ActorHandle;
  algorithm: KeyAlgorithm;
  privateJwk: JsonWebKey;
  publicJwk: JsonWebKey;
}

export interface FollowerRecord {
  id: string;
  actorHandle: ActorHandle;
  followerUri: string;
  followerInbox: string;
  followerSharedInbox: string | null;
  followerHandle: string | null;
  followerName: string | null;
  followerAvatar: string | null;
  createdAt: string;
}

export interface PostMention {
  handle: string;
  actorUri: string;
  url: string;
}

export interface PostMediaRecord {
  id: string;
  postId: string;
  blobKey: string;
  url: string;
  mimeType: string;
  altText: string;
  width: number;
  height: number;
  sortOrder: number;
}

export interface PostRecord {
  id: string;
  actorHandle: ActorHandle;
  contentMarkdown: string;
  contentHtml: string;
  summaryCw: string | null;
  lang: string;
  tags: string[];
  mentions: PostMention[];
  articlePath: string | null;
  inReplyToUri: string | null;
  boostedByPetri: boolean;
  publishedAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface PostWithMeta extends PostRecord {
  media: PostMediaRecord[];
  likeCount: number;
  announceCount: number;
  totalReplyCount: number;
  approvedReplyCount: number;
}

export interface ReplyRecord {
  id: string;
  rootPostId: string;
  parentUri: string;
  noteUri: string;
  activityUri: string | null;
  authorUri: string;
  authorHandle: string;
  authorName: string;
  authorUrl: string;
  authorAvatar: string | null;
  contentHtml: string;
  lang: string | null;
  status: ReplyStatus;
  isOwnReply: boolean;
  localPostId: string | null;
  publishedAt: string;
  receivedAt: string;
}

export interface TrustedActorRecord {
  actorUri: string;
  actorHandle: string;
  note: string | null;
  createdAt: string;
}

export interface BlockRecord {
  id: string;
  targetType: BlockTargetType;
  targetValue: string;
  reason: string | null;
  createdAt: string;
}

export interface AuthTokenRecord {
  tokenHash: string;
  email: string;
  expiresAt: string;
  consumedAt: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface CreatePostInput {
  id: string;
  actorHandle: ActorHandle;
  contentMarkdown: string;
  contentHtml: string;
  summaryCw?: string | null;
  lang: string;
  tags: string[];
  mentions: PostMention[];
  articlePath?: string | null;
  inReplyToUri?: string | null;
  boostedByPetri?: boolean;
  media?: Array<Omit<PostMediaRecord, "postId">>;
}

export interface UpsertReplyInput {
  id: string;
  rootPostId: string;
  parentUri: string;
  noteUri: string;
  activityUri?: string | null;
  authorUri: string;
  authorHandle: string;
  authorName: string;
  authorUrl: string;
  authorAvatar?: string | null;
  contentHtml: string;
  lang?: string | null;
  status: ReplyStatus;
  isOwnReply?: boolean;
  localPostId?: string | null;
  publishedAt?: string;
}

export const DEFAULT_ACTORS: ReadonlyArray<Omit<ActorRecord, "updatedAt">> = [
  {
    handle: "petri",
    actorType: "Person",
    displayName: "Petri Leinonen",
    summaryFi:
      "Suomalainen roolipelisuunnittelija ja Gogamin perustaja. Pelisuunnittelua, tarinoita ja kuulumisia.",
    summaryEn:
      "Finnish TTRPG designer and founder of Gogam. Game design notes, indie RPGs, and updates.",
    avatarUrl: "/gogam-logo.png",
    headerUrl: null,
  },
  {
    handle: "gogam",
    actorType: "Organization",
    displayName: "Gogam",
    summaryFi:
      "Gogam & Kustannusosakeyhtiö Gogam: suomalainen indie-roolipelibrändi ja kustantamo (Eevenkoto, Mustan kilven kantoni).",
    summaryEn:
      "Gogam: Finnish indie tabletop RPG brand and publisher. Official news, releases, and articles.",
    avatarUrl: "/gogam-logo.png",
    headerUrl: null,
  },
];

export const POSTGRES_DDL = `
CREATE TABLE IF NOT EXISTS ap_actors (
  handle TEXT PRIMARY KEY CHECK (handle IN ('petri', 'gogam')),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('Person', 'Organization')),
  display_name TEXT NOT NULL,
  summary_fi TEXT NOT NULL DEFAULT '',
  summary_en TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '/gogam-logo.png',
  header_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ap_actor_keys (
  handle TEXT NOT NULL REFERENCES ap_actors(handle) ON DELETE CASCADE,
  algorithm TEXT NOT NULL CHECK (algorithm IN ('RSASSA-PKCS1-v1_5', 'Ed25519')),
  private_jwk JSONB NOT NULL,
  public_jwk JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (handle, algorithm)
);

CREATE TABLE IF NOT EXISTS ap_followers (
  id TEXT PRIMARY KEY,
  actor_handle TEXT NOT NULL REFERENCES ap_actors(handle) ON DELETE CASCADE,
  follower_uri TEXT NOT NULL,
  follower_inbox TEXT NOT NULL,
  follower_shared_inbox TEXT,
  follower_handle TEXT,
  follower_name TEXT,
  follower_avatar TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (actor_handle, follower_uri)
);

CREATE INDEX IF NOT EXISTS idx_ap_followers_actor ON ap_followers (actor_handle, created_at DESC);

CREATE TABLE IF NOT EXISTS ap_posts (
  id TEXT PRIMARY KEY,
  actor_handle TEXT NOT NULL REFERENCES ap_actors(handle) ON DELETE CASCADE,
  content_markdown TEXT NOT NULL,
  content_html TEXT NOT NULL,
  summary_cw TEXT,
  lang TEXT NOT NULL DEFAULT 'fi',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
  article_path TEXT UNIQUE,
  in_reply_to_uri TEXT,
  boosted_by_petri BOOLEAN NOT NULL DEFAULT FALSE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ap_posts_actor_published
  ON ap_posts (actor_handle, published_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS ap_post_media (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES ap_posts(id) ON DELETE CASCADE,
  blob_key TEXT NOT NULL,
  url TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  alt_text TEXT NOT NULL DEFAULT '',
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_ap_post_media_post ON ap_post_media (post_id, sort_order);

CREATE TABLE IF NOT EXISTS ap_replies (
  id TEXT PRIMARY KEY,
  root_post_id TEXT NOT NULL REFERENCES ap_posts(id) ON DELETE CASCADE,
  parent_uri TEXT NOT NULL,
  note_uri TEXT NOT NULL UNIQUE,
  activity_uri TEXT,
  author_uri TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_url TEXT NOT NULL,
  author_avatar TEXT,
  content_html TEXT NOT NULL,
  lang TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'hidden')),
  is_own_reply BOOLEAN NOT NULL DEFAULT FALSE,
  local_post_id TEXT,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ap_replies_root_status
  ON ap_replies (root_post_id, status, published_at ASC);

CREATE TABLE IF NOT EXISTS ap_reactions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES ap_posts(id) ON DELETE CASCADE,
  reaction_type TEXT NOT NULL CHECK (reaction_type IN ('like', 'announce')),
  actor_uri TEXT NOT NULL,
  activity_uri TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (post_id, reaction_type, actor_uri)
);

CREATE INDEX IF NOT EXISTS idx_ap_reactions_post ON ap_reactions (post_id, reaction_type);

CREATE TABLE IF NOT EXISTS ap_trusted_actors (
  actor_uri TEXT PRIMARY KEY,
  actor_handle TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ap_blocks (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (target_type IN ('actor', 'domain')),
  target_value TEXT NOT NULL UNIQUE,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ap_auth_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ap_rate_limits (
  rate_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 1,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ap_notification_state (
  key TEXT PRIMARY KEY,
  last_sent_at TIMESTAMPTZ NOT NULL,
  pending_count INTEGER NOT NULL DEFAULT 0
);
`;

export interface FediverseStore {
  init(): Promise<void>;
  getActor(handle: ActorHandle): Promise<ActorRecord | null>;
  listActors(): Promise<ActorRecord[]>;
  updateActor(
    handle: ActorHandle,
    patch: Partial<
      Pick<ActorRecord, "displayName" | "summaryFi" | "summaryEn" | "avatarUrl" | "headerUrl">
    >,
  ): Promise<ActorRecord | null>;

  getActorKeys(handle: ActorHandle): Promise<ActorKeyRecord[]>;
  saveActorKey(record: ActorKeyRecord): Promise<void>;

  addFollower(input: Omit<FollowerRecord, "createdAt">): Promise<void>;
  removeFollower(actorHandle: ActorHandle, followerUri: string): Promise<void>;
  listFollowers(
    actorHandle: ActorHandle,
    limit?: number,
    offset?: number,
  ): Promise<FollowerRecord[]>;
  countFollowers(actorHandle: ActorHandle): Promise<number>;

  createPost(input: CreatePostInput): Promise<PostWithMeta>;
  getPostById(id: string): Promise<PostWithMeta | null>;
  getPostByArticlePath(articlePath: string): Promise<PostWithMeta | null>;
  listPostsByActor(
    handle: ActorHandle,
    options?: { lang?: string; tag?: string; limit?: number; offset?: number },
  ): Promise<PostWithMeta[]>;
  listAllPosts(limit?: number): Promise<PostWithMeta[]>;
  markPostDeleted(id: string): Promise<boolean>;
  listFederatedArticlePaths(): Promise<string[]>;

  upsertReply(input: UpsertReplyInput): Promise<ReplyRecord>;
  getReplyById(id: string): Promise<ReplyRecord | null>;
  getReplyByNoteUri(noteUri: string): Promise<ReplyRecord | null>;
  listRepliesForPost(
    rootPostId: string,
    options?: { includePending?: boolean; includeHidden?: boolean },
  ): Promise<ReplyRecord[]>;
  listInboxReplies(status?: ReplyStatus, limit?: number): Promise<ReplyRecord[]>;
  updateReplyStatus(id: string, status: ReplyStatus): Promise<ReplyRecord | null>;
  updateReplyContentByNoteUri(
    noteUri: string,
    authorUri: string,
    contentHtml: string,
  ): Promise<boolean>;
  hideReplyByNoteUri(noteUri: string, authorUri: string): Promise<boolean>;

  addReaction(
    id: string,
    postId: string,
    reactionType: ReactionType,
    actorUri: string,
    activityUri?: string | null,
  ): Promise<void>;
  removeReaction(postId: string, reactionType: ReactionType, actorUri: string): Promise<void>;

  isTrustedActor(actorUri: string): Promise<boolean>;
  addTrustedActor(actorUri: string, actorHandle: string, note?: string | null): Promise<void>;
  removeTrustedActor(actorUri: string): Promise<void>;

  isBlocked(actorUri: string): Promise<boolean>;
  addBlock(
    id: string,
    targetType: BlockTargetType,
    targetValue: string,
    reason?: string | null,
  ): Promise<BlockRecord>;
  listBlocks(): Promise<BlockRecord[]>;
  removeBlock(id: string): Promise<boolean>;

  createAuthToken(input: {
    tokenHash: string;
    email: string;
    expiresAt: string;
    ipAddress?: string | null;
  }): Promise<void>;
  consumeAuthToken(tokenHash: string): Promise<AuthTokenRecord | null>;
  checkAndIncrementRateLimit(
    rateKey: string,
    maxAttempts: number,
    windowMinutes: number,
  ): Promise<{ allowed: boolean; remaining: number }>;

  shouldSendNotification(
    key: string,
    minIntervalMinutes: number,
  ): Promise<{
    due: boolean;
    pendingCount: number;
  }>;
  recordNotificationSent(key: string): Promise<void>;
  incrementPendingNotification(key: string): Promise<void>;
}

function asIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.length > 0) return value;
  return new Date().toISOString();
}

function parseJsonArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJwk(value: unknown): JsonWebKey {
  if (typeof value === "string") {
    return JSON.parse(value) as JsonWebKey;
  }
  return (value ?? {}) as JsonWebKey;
}

export function extractDomainFromUri(actorUri: string): string | null {
  try {
    return new URL(actorUri).hostname.toLowerCase();
  } catch {
    return null;
  }
}

type RawRow = Record<string, unknown>;

function mapActorRow(row: RawRow): ActorRecord {
  return {
    handle: String(row.handle) as ActorHandle,
    actorType: String(row.actor_type) as ActorType,
    displayName: String(row.display_name),
    summaryFi: String(row.summary_fi ?? ""),
    summaryEn: String(row.summary_en ?? ""),
    avatarUrl: String(row.avatar_url ?? "/gogam-logo.png"),
    headerUrl: row.header_url ? String(row.header_url) : null,
    updatedAt: asIsoString(row.updated_at),
  };
}

function mapFollowerRow(row: RawRow): FollowerRecord {
  return {
    id: String(row.id),
    actorHandle: String(row.actor_handle) as ActorHandle,
    followerUri: String(row.follower_uri),
    followerInbox: String(row.follower_inbox),
    followerSharedInbox: row.follower_shared_inbox ? String(row.follower_shared_inbox) : null,
    followerHandle: row.follower_handle ? String(row.follower_handle) : null,
    followerName: row.follower_name ? String(row.follower_name) : null,
    followerAvatar: row.follower_avatar ? String(row.follower_avatar) : null,
    createdAt: asIsoString(row.created_at),
  };
}

function mapPostRow(row: RawRow): PostRecord {
  return {
    id: String(row.id),
    actorHandle: String(row.actor_handle) as ActorHandle,
    contentMarkdown: String(row.content_markdown),
    contentHtml: String(row.content_html),
    summaryCw: row.summary_cw ? String(row.summary_cw) : null,
    lang: String(row.lang || "fi"),
    tags: parseJsonArray<string>(row.tags),
    mentions: parseJsonArray<PostMention>(row.mentions),
    articlePath: row.article_path ? String(row.article_path) : null,
    inReplyToUri: row.in_reply_to_uri ? String(row.in_reply_to_uri) : null,
    boostedByPetri: Boolean(row.boosted_by_petri),
    publishedAt: asIsoString(row.published_at),
    updatedAt: asIsoString(row.updated_at),
    deletedAt: row.deleted_at ? asIsoString(row.deleted_at) : null,
  };
}

function mapMediaRow(row: RawRow): PostMediaRecord {
  return {
    id: String(row.id),
    postId: String(row.post_id),
    blobKey: String(row.blob_key),
    url: String(row.url),
    mimeType: String(row.mime_type),
    altText: String(row.alt_text ?? ""),
    width: Number(row.width),
    height: Number(row.height),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapReplyRow(row: RawRow): ReplyRecord {
  return {
    id: String(row.id),
    rootPostId: String(row.root_post_id),
    parentUri: String(row.parent_uri),
    noteUri: String(row.note_uri),
    activityUri: row.activity_uri ? String(row.activity_uri) : null,
    authorUri: String(row.author_uri),
    authorHandle: String(row.author_handle),
    authorName: String(row.author_name),
    authorUrl: String(row.author_url),
    authorAvatar: row.author_avatar ? String(row.author_avatar) : null,
    contentHtml: String(row.content_html),
    lang: row.lang ? String(row.lang) : null,
    status: String(row.status) as ReplyStatus,
    isOwnReply: Boolean(row.is_own_reply),
    localPostId: row.local_post_id ? String(row.local_post_id) : null,
    publishedAt: asIsoString(row.published_at),
    receivedAt: asIsoString(row.received_at),
  };
}

function mapBlockRow(row: RawRow): BlockRecord {
  return {
    id: String(row.id),
    targetType: String(row.target_type) as BlockTargetType,
    targetValue: String(row.target_value),
    reason: row.reason ? String(row.reason) : null,
    createdAt: asIsoString(row.created_at),
  };
}

const SQLITE_DDL = `
CREATE TABLE IF NOT EXISTS ap_actors (
  handle TEXT PRIMARY KEY CHECK (handle IN ('petri', 'gogam')),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('Person', 'Organization')),
  display_name TEXT NOT NULL,
  summary_fi TEXT NOT NULL DEFAULT '',
  summary_en TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '/gogam-logo.png',
  header_url TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ap_actor_keys (
  handle TEXT NOT NULL REFERENCES ap_actors(handle) ON DELETE CASCADE,
  algorithm TEXT NOT NULL CHECK (algorithm IN ('RSASSA-PKCS1-v1_5', 'Ed25519')),
  private_jwk TEXT NOT NULL,
  public_jwk TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (handle, algorithm)
);

CREATE TABLE IF NOT EXISTS ap_followers (
  id TEXT PRIMARY KEY,
  actor_handle TEXT NOT NULL REFERENCES ap_actors(handle) ON DELETE CASCADE,
  follower_uri TEXT NOT NULL,
  follower_inbox TEXT NOT NULL,
  follower_shared_inbox TEXT,
  follower_handle TEXT,
  follower_name TEXT,
  follower_avatar TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (actor_handle, follower_uri)
);

CREATE TABLE IF NOT EXISTS ap_posts (
  id TEXT PRIMARY KEY,
  actor_handle TEXT NOT NULL REFERENCES ap_actors(handle) ON DELETE CASCADE,
  content_markdown TEXT NOT NULL,
  content_html TEXT NOT NULL,
  summary_cw TEXT,
  lang TEXT NOT NULL DEFAULT 'fi',
  tags TEXT NOT NULL DEFAULT '[]',
  mentions TEXT NOT NULL DEFAULT '[]',
  article_path TEXT UNIQUE,
  in_reply_to_uri TEXT,
  boosted_by_petri INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS ap_post_media (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES ap_posts(id) ON DELETE CASCADE,
  blob_key TEXT NOT NULL,
  url TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  alt_text TEXT NOT NULL DEFAULT '',
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ap_replies (
  id TEXT PRIMARY KEY,
  root_post_id TEXT NOT NULL REFERENCES ap_posts(id) ON DELETE CASCADE,
  parent_uri TEXT NOT NULL,
  note_uri TEXT NOT NULL UNIQUE,
  activity_uri TEXT,
  author_uri TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_url TEXT NOT NULL,
  author_avatar TEXT,
  content_html TEXT NOT NULL,
  lang TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'hidden')),
  is_own_reply INTEGER NOT NULL DEFAULT 0,
  local_post_id TEXT,
  published_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ap_reactions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES ap_posts(id) ON DELETE CASCADE,
  reaction_type TEXT NOT NULL CHECK (reaction_type IN ('like', 'announce')),
  actor_uri TEXT NOT NULL,
  activity_uri TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (post_id, reaction_type, actor_uri)
);

CREATE TABLE IF NOT EXISTS ap_trusted_actors (
  actor_uri TEXT PRIMARY KEY,
  actor_handle TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ap_blocks (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (target_type IN ('actor', 'domain')),
  target_value TEXT NOT NULL UNIQUE,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ap_auth_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ap_rate_limits (
  rate_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 1,
  window_start TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ap_notification_state (
  key TEXT PRIMARY KEY,
  last_sent_at TEXT NOT NULL,
  pending_count INTEGER NOT NULL DEFAULT 0
);
`;

export class SqliteFediverseStore implements FediverseStore {
  private readonly db: InstanceType<typeof DatabaseType>;
  private initialized = false;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    const req = createRequire(import.meta.url);
    const sqlitePkg = ["better", "sqlite3"].join("-");
    const BetterSqlite3 = req(sqlitePkg) as typeof DatabaseType;
    this.db = new BetterSqlite3(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.db.exec(SQLITE_DDL);
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO ap_actors (handle, actor_type, display_name, summary_fi, summary_en, avatar_url, header_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const actor of DEFAULT_ACTORS) {
      stmt.run(
        actor.handle,
        actor.actorType,
        actor.displayName,
        actor.summaryFi,
        actor.summaryEn,
        actor.avatarUrl,
        actor.headerUrl,
        now,
      );
    }
    this.initialized = true;
  }

  async getActor(handle: ActorHandle): Promise<ActorRecord | null> {
    await this.init();
    const row = this.db.prepare("SELECT * FROM ap_actors WHERE handle = ?").get(handle) as
      | RawRow
      | undefined;
    return row ? mapActorRow(row) : null;
  }

  async listActors(): Promise<ActorRecord[]> {
    await this.init();
    const rows = this.db.prepare("SELECT * FROM ap_actors ORDER BY handle ASC").all() as RawRow[];
    return rows.map(mapActorRow);
  }

  async updateActor(
    handle: ActorHandle,
    patch: Partial<
      Pick<ActorRecord, "displayName" | "summaryFi" | "summaryEn" | "avatarUrl" | "headerUrl">
    >,
  ): Promise<ActorRecord | null> {
    await this.init();
    const existing = await this.getActor(handle);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE ap_actors
         SET display_name = ?, summary_fi = ?, summary_en = ?, avatar_url = ?, header_url = ?, updated_at = ?
         WHERE handle = ?`,
      )
      .run(
        patch.displayName ?? existing.displayName,
        patch.summaryFi ?? existing.summaryFi,
        patch.summaryEn ?? existing.summaryEn,
        patch.avatarUrl ?? existing.avatarUrl,
        patch.headerUrl !== undefined ? patch.headerUrl : existing.headerUrl,
        now,
        handle,
      );
    return this.getActor(handle);
  }

  async getActorKeys(handle: ActorHandle): Promise<ActorKeyRecord[]> {
    await this.init();
    const rows = this.db
      .prepare(
        "SELECT handle, algorithm, private_jwk, public_jwk FROM ap_actor_keys WHERE handle = ?",
      )
      .all(handle) as RawRow[];
    return rows.map((row) => ({
      handle: String(row.handle) as ActorHandle,
      algorithm: String(row.algorithm) as KeyAlgorithm,
      privateJwk: parseJwk(row.private_jwk),
      publicJwk: parseJwk(row.public_jwk),
    }));
  }

  async saveActorKey(record: ActorKeyRecord): Promise<void> {
    await this.init();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ap_actor_keys (handle, algorithm, private_jwk, public_jwk, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        record.handle,
        record.algorithm,
        JSON.stringify(record.privateJwk),
        JSON.stringify(record.publicJwk),
        new Date().toISOString(),
      );
  }

  async addFollower(input: Omit<FollowerRecord, "createdAt">): Promise<void> {
    await this.init();
    this.db
      .prepare(
        `INSERT INTO ap_followers (id, actor_handle, follower_uri, follower_inbox, follower_shared_inbox, follower_handle, follower_name, follower_avatar, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(actor_handle, follower_uri) DO UPDATE SET
           follower_inbox = excluded.follower_inbox,
           follower_shared_inbox = excluded.follower_shared_inbox,
           follower_handle = excluded.follower_handle,
           follower_name = excluded.follower_name,
           follower_avatar = excluded.follower_avatar`,
      )
      .run(
        input.id,
        input.actorHandle,
        input.followerUri,
        input.followerInbox,
        input.followerSharedInbox,
        input.followerHandle,
        input.followerName,
        input.followerAvatar,
        new Date().toISOString(),
      );
  }

  async removeFollower(actorHandle: ActorHandle, followerUri: string): Promise<void> {
    await this.init();
    this.db
      .prepare("DELETE FROM ap_followers WHERE actor_handle = ? AND follower_uri = ?")
      .run(actorHandle, followerUri);
  }

  async listFollowers(actorHandle: ActorHandle, limit = 50, offset = 0): Promise<FollowerRecord[]> {
    await this.init();
    const rows = this.db
      .prepare(
        "SELECT * FROM ap_followers WHERE actor_handle = ? ORDER BY created_at DESC LIMIT ? OFFSET ?",
      )
      .all(actorHandle, limit, offset) as RawRow[];
    return rows.map(mapFollowerRow);
  }

  async countFollowers(actorHandle: ActorHandle): Promise<number> {
    await this.init();
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM ap_followers WHERE actor_handle = ?")
      .get(actorHandle) as { cnt: number };
    return Number(row.cnt);
  }

  async createPost(input: CreatePostInput): Promise<PostWithMeta> {
    await this.init();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO ap_posts (id, actor_handle, content_markdown, content_html, summary_cw, lang, tags, mentions, article_path, in_reply_to_uri, boosted_by_petri, published_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.actorHandle,
        input.contentMarkdown,
        input.contentHtml,
        input.summaryCw ?? null,
        input.lang,
        JSON.stringify(input.tags),
        JSON.stringify(input.mentions),
        input.articlePath ?? null,
        input.inReplyToUri ?? null,
        input.boostedByPetri ? 1 : 0,
        now,
        now,
      );

    if (input.media && input.media.length > 0) {
      const mStmt = this.db.prepare(
        `INSERT INTO ap_post_media (id, post_id, blob_key, url, mime_type, alt_text, width, height, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of input.media) {
        mStmt.run(
          item.id,
          input.id,
          item.blobKey,
          item.url,
          item.mimeType,
          item.altText,
          item.width,
          item.height,
          item.sortOrder,
        );
      }
    }

    const created = await this.getPostById(input.id);
    if (!created) throw new Error("Failed to reload created post");
    return created;
  }

  private hydratePost(row: RawRow): PostWithMeta {
    const base = mapPostRow(row);
    const mediaRows = this.db
      .prepare("SELECT * FROM ap_post_media WHERE post_id = ? ORDER BY sort_order ASC")
      .all(base.id) as RawRow[];
    const likeCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM ap_reactions WHERE post_id = ? AND reaction_type = 'like'",
        )
        .get(base.id) as { cnt: number }
    ).cnt;
    const announceCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM ap_reactions WHERE post_id = ? AND reaction_type = 'announce'",
        )
        .get(base.id) as { cnt: number }
    ).cnt;
    const totalReplyCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM ap_replies WHERE root_post_id = ? AND status != 'hidden'",
        )
        .get(base.id) as { cnt: number }
    ).cnt;
    const approvedReplyCount = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM ap_replies WHERE root_post_id = ? AND (status = 'approved' OR is_own_reply = 1)",
        )
        .get(base.id) as { cnt: number }
    ).cnt;

    return {
      ...base,
      media: mediaRows.map(mapMediaRow),
      likeCount: Number(likeCount),
      announceCount: Number(announceCount),
      totalReplyCount: Number(totalReplyCount),
      approvedReplyCount: Number(approvedReplyCount),
    };
  }

  async getPostById(id: string): Promise<PostWithMeta | null> {
    await this.init();
    const row = this.db
      .prepare("SELECT * FROM ap_posts WHERE id = ? AND deleted_at IS NULL")
      .get(id) as RawRow | undefined;
    return row ? this.hydratePost(row) : null;
  }

  async getPostByArticlePath(articlePath: string): Promise<PostWithMeta | null> {
    await this.init();
    const row = this.db
      .prepare("SELECT * FROM ap_posts WHERE article_path = ? AND deleted_at IS NULL")
      .get(articlePath) as RawRow | undefined;
    return row ? this.hydratePost(row) : null;
  }

  async listPostsByActor(
    handle: ActorHandle,
    options?: { lang?: string; tag?: string; limit?: number; offset?: number },
  ): Promise<PostWithMeta[]> {
    await this.init();
    const limit = options?.limit ?? 30;
    const offset = options?.offset ?? 0;
    const params: unknown[] = [handle];
    let sql = "SELECT * FROM ap_posts WHERE actor_handle = ? AND deleted_at IS NULL";
    if (options?.lang && options.lang !== "all") {
      sql += " AND lang = ?";
      params.push(options.lang);
    }
    sql += " ORDER BY published_at DESC";
    if (!options?.tag) {
      sql += " LIMIT ? OFFSET ?";
      params.push(limit, offset);
    }
    const rows = this.db.prepare(sql).all(...params) as RawRow[];
    let posts = rows.map((row) => this.hydratePost(row));
    if (options?.tag) {
      const targetTag = options.tag.toLowerCase();
      posts = posts
        .filter((p) => p.tags.some((t) => t.toLowerCase() === targetTag))
        .slice(offset, offset + limit);
    }
    return posts;
  }

  async listAllPosts(limit = 50): Promise<PostWithMeta[]> {
    await this.init();
    const rows = this.db
      .prepare("SELECT * FROM ap_posts WHERE deleted_at IS NULL ORDER BY published_at DESC LIMIT ?")
      .all(limit) as RawRow[];
    return rows.map((row) => this.hydratePost(row));
  }

  async markPostDeleted(id: string): Promise<boolean> {
    await this.init();
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        "UPDATE ap_posts SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
      )
      .run(now, now, id);
    return res.changes > 0;
  }

  async listFederatedArticlePaths(): Promise<string[]> {
    await this.init();
    const rows = this.db
      .prepare(
        "SELECT article_path FROM ap_posts WHERE article_path IS NOT NULL AND deleted_at IS NULL",
      )
      .all() as Array<{ article_path: string }>;
    return rows.map((r) => r.article_path);
  }

  async upsertReply(input: UpsertReplyInput): Promise<ReplyRecord> {
    await this.init();
    const now = new Date().toISOString();
    const publishedAt = input.publishedAt ?? now;
    this.db
      .prepare(
        `INSERT INTO ap_replies (id, root_post_id, parent_uri, note_uri, activity_uri, author_uri, author_handle, author_name, author_url, author_avatar, content_html, lang, status, is_own_reply, local_post_id, published_at, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(note_uri) DO UPDATE SET
           content_html = excluded.content_html,
           author_name = excluded.author_name,
           author_avatar = excluded.author_avatar`,
      )
      .run(
        input.id,
        input.rootPostId,
        input.parentUri,
        input.noteUri,
        input.activityUri ?? null,
        input.authorUri,
        input.authorHandle,
        input.authorName,
        input.authorUrl,
        input.authorAvatar ?? null,
        input.contentHtml,
        input.lang ?? null,
        input.status,
        input.isOwnReply ? 1 : 0,
        input.localPostId ?? null,
        publishedAt,
        now,
      );
    const saved = await this.getReplyByNoteUri(input.noteUri);
    if (!saved) throw new Error("Failed to load saved reply");
    return saved;
  }

  async getReplyById(id: string): Promise<ReplyRecord | null> {
    await this.init();
    const row = this.db.prepare("SELECT * FROM ap_replies WHERE id = ?").get(id) as
      | RawRow
      | undefined;
    return row ? mapReplyRow(row) : null;
  }

  async getReplyByNoteUri(noteUri: string): Promise<ReplyRecord | null> {
    await this.init();
    const row = this.db.prepare("SELECT * FROM ap_replies WHERE note_uri = ?").get(noteUri) as
      | RawRow
      | undefined;
    return row ? mapReplyRow(row) : null;
  }

  async listRepliesForPost(
    rootPostId: string,
    options?: { includePending?: boolean; includeHidden?: boolean },
  ): Promise<ReplyRecord[]> {
    await this.init();
    let sql = "SELECT * FROM ap_replies WHERE root_post_id = ?";
    if (!options?.includeHidden && !options?.includePending) {
      sql += " AND (status = 'approved' OR is_own_reply = 1)";
    } else if (!options?.includeHidden) {
      sql += " AND status != 'hidden'";
    }
    sql += " ORDER BY published_at ASC";
    const rows = this.db.prepare(sql).all(rootPostId) as RawRow[];
    return rows.map(mapReplyRow);
  }

  async listInboxReplies(status?: ReplyStatus, limit = 100): Promise<ReplyRecord[]> {
    await this.init();
    const rows = status
      ? (this.db
          .prepare(
            "SELECT * FROM ap_replies WHERE is_own_reply = 0 AND status = ? ORDER BY received_at DESC LIMIT ?",
          )
          .all(status, limit) as RawRow[])
      : (this.db
          .prepare(
            "SELECT * FROM ap_replies WHERE is_own_reply = 0 ORDER BY received_at DESC LIMIT ?",
          )
          .all(limit) as RawRow[]);
    return rows.map(mapReplyRow);
  }

  async updateReplyStatus(id: string, status: ReplyStatus): Promise<ReplyRecord | null> {
    await this.init();
    this.db.prepare("UPDATE ap_replies SET status = ? WHERE id = ?").run(status, id);
    return this.getReplyById(id);
  }

  async updateReplyContentByNoteUri(
    noteUri: string,
    authorUri: string,
    contentHtml: string,
  ): Promise<boolean> {
    await this.init();
    const res = this.db
      .prepare("UPDATE ap_replies SET content_html = ? WHERE note_uri = ? AND author_uri = ?")
      .run(contentHtml, noteUri, authorUri);
    return res.changes > 0;
  }

  async hideReplyByNoteUri(noteUri: string, authorUri: string): Promise<boolean> {
    await this.init();
    const res = this.db
      .prepare("UPDATE ap_replies SET status = 'hidden' WHERE note_uri = ? AND author_uri = ?")
      .run(noteUri, authorUri);
    return res.changes > 0;
  }

  async addReaction(
    id: string,
    postId: string,
    reactionType: ReactionType,
    actorUri: string,
    activityUri?: string | null,
  ): Promise<void> {
    await this.init();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO ap_reactions (id, post_id, reaction_type, actor_uri, activity_uri, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, postId, reactionType, actorUri, activityUri ?? null, new Date().toISOString());
  }

  async removeReaction(
    postId: string,
    reactionType: ReactionType,
    actorUri: string,
  ): Promise<void> {
    await this.init();
    this.db
      .prepare("DELETE FROM ap_reactions WHERE post_id = ? AND reaction_type = ? AND actor_uri = ?")
      .run(postId, reactionType, actorUri);
  }

  async isTrustedActor(actorUri: string): Promise<boolean> {
    await this.init();
    const row = this.db
      .prepare("SELECT actor_uri FROM ap_trusted_actors WHERE actor_uri = ?")
      .get(actorUri);
    return Boolean(row);
  }

  async addTrustedActor(
    actorUri: string,
    actorHandle: string,
    note?: string | null,
  ): Promise<void> {
    await this.init();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ap_trusted_actors (actor_uri, actor_handle, note, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(actorUri, actorHandle, note ?? null, new Date().toISOString());
  }

  async removeTrustedActor(actorUri: string): Promise<void> {
    await this.init();
    this.db.prepare("DELETE FROM ap_trusted_actors WHERE actor_uri = ?").run(actorUri);
  }

  async isBlocked(actorUri: string): Promise<boolean> {
    await this.init();
    const domain = extractDomainFromUri(actorUri);
    const row = domain
      ? this.db
          .prepare(
            "SELECT id FROM ap_blocks WHERE (target_type = 'actor' AND target_value = ?) OR (target_type = 'domain' AND target_value = ?)",
          )
          .get(actorUri, domain)
      : this.db
          .prepare("SELECT id FROM ap_blocks WHERE target_type = 'actor' AND target_value = ?")
          .get(actorUri);
    return Boolean(row);
  }

  async addBlock(
    id: string,
    targetType: BlockTargetType,
    targetValue: string,
    reason?: string | null,
  ): Promise<BlockRecord> {
    await this.init();
    const normalized = targetType === "domain" ? targetValue.toLowerCase() : targetValue;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO ap_blocks (id, target_type, target_value, reason, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(target_value) DO UPDATE SET reason = excluded.reason`,
      )
      .run(id, targetType, normalized, reason ?? null, now);
    const row = this.db
      .prepare("SELECT * FROM ap_blocks WHERE target_value = ?")
      .get(normalized) as RawRow;
    return mapBlockRow(row);
  }

  async listBlocks(): Promise<BlockRecord[]> {
    await this.init();
    const rows = this.db
      .prepare("SELECT * FROM ap_blocks ORDER BY created_at DESC")
      .all() as RawRow[];
    return rows.map(mapBlockRow);
  }

  async removeBlock(id: string): Promise<boolean> {
    await this.init();
    const res = this.db.prepare("DELETE FROM ap_blocks WHERE id = ?").run(id);
    return res.changes > 0;
  }

  async createAuthToken(input: {
    tokenHash: string;
    email: string;
    expiresAt: string;
    ipAddress?: string | null;
  }): Promise<void> {
    await this.init();
    this.db
      .prepare(
        `INSERT INTO ap_auth_tokens (token_hash, email, expires_at, consumed_at, ip_address, created_at)
         VALUES (?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        input.tokenHash,
        input.email,
        input.expiresAt,
        input.ipAddress ?? null,
        new Date().toISOString(),
      );
  }

  async consumeAuthToken(tokenHash: string): Promise<AuthTokenRecord | null> {
    await this.init();
    const row = this.db
      .prepare("SELECT * FROM ap_auth_tokens WHERE token_hash = ?")
      .get(tokenHash) as RawRow | undefined;
    if (!row) return null;
    if (row.consumed_at) return null;
    const expiresMs = new Date(String(row.expires_at)).getTime();
    if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) return null;

    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        "UPDATE ap_auth_tokens SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL",
      )
      .run(now, tokenHash);
    if (res.changes === 0) return null;

    return {
      tokenHash: String(row.token_hash),
      email: String(row.email),
      expiresAt: asIsoString(row.expires_at),
      consumedAt: now,
      ipAddress: row.ip_address ? String(row.ip_address) : null,
      createdAt: asIsoString(row.created_at),
    };
  }

  async checkAndIncrementRateLimit(
    rateKey: string,
    maxAttempts: number,
    windowMinutes: number,
  ): Promise<{ allowed: boolean; remaining: number }> {
    await this.init();
    const now = new Date();
    const row = this.db
      .prepare("SELECT attempts, window_start FROM ap_rate_limits WHERE rate_key = ?")
      .get(rateKey) as { attempts: number; window_start: string } | undefined;

    if (!row) {
      this.db
        .prepare("INSERT INTO ap_rate_limits (rate_key, attempts, window_start) VALUES (?, 1, ?)")
        .run(rateKey, now.toISOString());
      return { allowed: true, remaining: Math.max(0, maxAttempts - 1) };
    }

    const windowStartMs = new Date(row.window_start).getTime();
    const windowMs = windowMinutes * 60 * 1000;
    if (now.getTime() - windowStartMs >= windowMs) {
      this.db
        .prepare("UPDATE ap_rate_limits SET attempts = 1, window_start = ? WHERE rate_key = ?")
        .run(now.toISOString(), rateKey);
      return { allowed: true, remaining: Math.max(0, maxAttempts - 1) };
    }

    if (row.attempts >= maxAttempts) {
      return { allowed: false, remaining: 0 };
    }

    const nextAttempts = row.attempts + 1;
    this.db
      .prepare("UPDATE ap_rate_limits SET attempts = ? WHERE rate_key = ?")
      .run(nextAttempts, rateKey);
    return { allowed: true, remaining: Math.max(0, maxAttempts - nextAttempts) };
  }

  async shouldSendNotification(
    key: string,
    minIntervalMinutes: number,
  ): Promise<{ due: boolean; pendingCount: number }> {
    await this.init();
    const row = this.db
      .prepare("SELECT last_sent_at, pending_count FROM ap_notification_state WHERE key = ?")
      .get(key) as { last_sent_at: string; pending_count: number } | undefined;
    if (!row) {
      return { due: true, pendingCount: 1 };
    }
    const elapsedMs = Date.now() - new Date(row.last_sent_at).getTime();
    const due = elapsedMs >= minIntervalMinutes * 60 * 1000;
    return { due, pendingCount: Number(row.pending_count) + 1 };
  }

  async recordNotificationSent(key: string): Promise<void> {
    await this.init();
    this.db
      .prepare(
        `INSERT INTO ap_notification_state (key, last_sent_at, pending_count)
         VALUES (?, ?, 0)
         ON CONFLICT(key) DO UPDATE SET last_sent_at = excluded.last_sent_at, pending_count = 0`,
      )
      .run(key, new Date().toISOString());
  }

  async incrementPendingNotification(key: string): Promise<void> {
    await this.init();
    this.db
      .prepare(
        `INSERT INTO ap_notification_state (key, last_sent_at, pending_count)
         VALUES (?, ?, 1)
         ON CONFLICT(key) DO UPDATE SET pending_count = pending_count + 1`,
      )
      .run(key, new Date().toISOString());
  }
}

export class PostgresFediverseStore implements FediverseStore {
  private readonly fallbackSql: Sql;
  private initPromise: Promise<void> | null = null;

  constructor(sql: Sql) {
    this.fallbackSql = sql;
  }

  private get sql(): Sql {
    return getPostgresSql() ?? this.fallbackSql;
  }

  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.runInit();
    }
    return this.initPromise;
  }

  private async runInit(): Promise<void> {
    await this.sql.unsafe(POSTGRES_DDL);
    for (const actor of DEFAULT_ACTORS) {
      await this.sql`
        INSERT INTO ap_actors (handle, actor_type, display_name, summary_fi, summary_en, avatar_url, header_url)
        VALUES (${actor.handle}, ${actor.actorType}, ${actor.displayName}, ${actor.summaryFi}, ${actor.summaryEn}, ${actor.avatarUrl}, ${actor.headerUrl})
        ON CONFLICT (handle) DO NOTHING
      `;
    }
  }

  async getActor(handle: ActorHandle): Promise<ActorRecord | null> {
    await this.init();
    const rows = await this.sql<RawRow[]>`SELECT * FROM ap_actors WHERE handle = ${handle}`;
    return rows[0] ? mapActorRow(rows[0]) : null;
  }

  async listActors(): Promise<ActorRecord[]> {
    await this.init();
    const rows = await this.sql<RawRow[]>`SELECT * FROM ap_actors ORDER BY handle ASC`;
    return rows.map(mapActorRow);
  }

  async updateActor(
    handle: ActorHandle,
    patch: Partial<
      Pick<ActorRecord, "displayName" | "summaryFi" | "summaryEn" | "avatarUrl" | "headerUrl">
    >,
  ): Promise<ActorRecord | null> {
    await this.init();
    const existing = await this.getActor(handle);
    if (!existing) return null;
    await this.sql`
      UPDATE ap_actors
      SET display_name = ${patch.displayName ?? existing.displayName},
          summary_fi = ${patch.summaryFi ?? existing.summaryFi},
          summary_en = ${patch.summaryEn ?? existing.summaryEn},
          avatar_url = ${patch.avatarUrl ?? existing.avatarUrl},
          header_url = ${patch.headerUrl !== undefined ? patch.headerUrl : existing.headerUrl},
          updated_at = NOW()
      WHERE handle = ${handle}
    `;
    return this.getActor(handle);
  }

  async getActorKeys(handle: ActorHandle): Promise<ActorKeyRecord[]> {
    await this.init();
    const rows = await this.sql<RawRow[]>`
      SELECT handle, algorithm, private_jwk, public_jwk FROM ap_actor_keys WHERE handle = ${handle}
    `;
    return rows.map((row) => ({
      handle: String(row.handle) as ActorHandle,
      algorithm: String(row.algorithm) as KeyAlgorithm,
      privateJwk: parseJwk(row.private_jwk),
      publicJwk: parseJwk(row.public_jwk),
    }));
  }

  async saveActorKey(record: ActorKeyRecord): Promise<void> {
    await this.init();
    const privJson = JSON.stringify(record.privateJwk);
    const pubJson = JSON.stringify(record.publicJwk);
    await this.sql`
      INSERT INTO ap_actor_keys (handle, algorithm, private_jwk, public_jwk)
      VALUES (${record.handle}, ${record.algorithm}, ${privJson}::jsonb, ${pubJson}::jsonb)
      ON CONFLICT (handle, algorithm) DO UPDATE SET
        private_jwk = excluded.private_jwk,
        public_jwk = excluded.public_jwk
    `;
  }

  async addFollower(input: Omit<FollowerRecord, "createdAt">): Promise<void> {
    await this.init();
    await this.sql`
      INSERT INTO ap_followers (id, actor_handle, follower_uri, follower_inbox, follower_shared_inbox, follower_handle, follower_name, follower_avatar)
      VALUES (${input.id}, ${input.actorHandle}, ${input.followerUri}, ${input.followerInbox}, ${input.followerSharedInbox}, ${input.followerHandle}, ${input.followerName}, ${input.followerAvatar})
      ON CONFLICT (actor_handle, follower_uri) DO UPDATE SET
        follower_inbox = excluded.follower_inbox,
        follower_shared_inbox = excluded.follower_shared_inbox,
        follower_handle = excluded.follower_handle,
        follower_name = excluded.follower_name,
        follower_avatar = excluded.follower_avatar
    `;
  }

  async removeFollower(actorHandle: ActorHandle, followerUri: string): Promise<void> {
    await this.init();
    await this.sql`
      DELETE FROM ap_followers WHERE actor_handle = ${actorHandle} AND follower_uri = ${followerUri}
    `;
  }

  async listFollowers(actorHandle: ActorHandle, limit = 50, offset = 0): Promise<FollowerRecord[]> {
    await this.init();
    const rows = await this.sql<RawRow[]>`
      SELECT * FROM ap_followers WHERE actor_handle = ${actorHandle}
      ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}
    `;
    return rows.map(mapFollowerRow);
  }

  async countFollowers(actorHandle: ActorHandle): Promise<number> {
    await this.init();
    const rows = await this.sql<Array<{ cnt: string | number }>>`
      SELECT COUNT(*) AS cnt FROM ap_followers WHERE actor_handle = ${actorHandle}
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  async createPost(input: CreatePostInput): Promise<PostWithMeta> {
    await this.init();
    const tagsJson = JSON.stringify(input.tags);
    const mentionsJson = JSON.stringify(input.mentions);
    await this.sql`
      INSERT INTO ap_posts (id, actor_handle, content_markdown, content_html, summary_cw, lang, tags, mentions, article_path, in_reply_to_uri, boosted_by_petri)
      VALUES (${input.id}, ${input.actorHandle}, ${input.contentMarkdown}, ${input.contentHtml}, ${input.summaryCw ?? null}, ${input.lang}, ${tagsJson}::jsonb, ${mentionsJson}::jsonb, ${input.articlePath ?? null}, ${input.inReplyToUri ?? null}, ${Boolean(input.boostedByPetri)})
    `;

    if (input.media && input.media.length > 0) {
      for (const item of input.media) {
        await this.sql`
          INSERT INTO ap_post_media (id, post_id, blob_key, url, mime_type, alt_text, width, height, sort_order)
          VALUES (${item.id}, ${input.id}, ${item.blobKey}, ${item.url}, ${item.mimeType}, ${item.altText}, ${item.width}, ${item.height}, ${item.sortOrder})
        `;
      }
    }

    const created = await this.getPostById(input.id);
    if (!created) throw new Error("Failed to reload created post");
    return created;
  }

  private async hydratePosts(rows: RawRow[]): Promise<PostWithMeta[]> {
    if (rows.length === 0) return [];
    const postIds = rows.map((r) => String(r.id));
    const mediaRows = await this.sql<RawRow[]>`
      SELECT * FROM ap_post_media WHERE post_id = ANY(${postIds}) ORDER BY sort_order ASC
    `;
    const reactionRows = await this.sql<
      Array<{ post_id: string; reaction_type: ReactionType; cnt: string | number }>
    >`
      SELECT post_id, reaction_type, COUNT(*) AS cnt FROM ap_reactions
      WHERE post_id = ANY(${postIds}) GROUP BY post_id, reaction_type
    `;
    const replyRows = await this.sql<
      Array<{ root_post_id: string; total_cnt: string | number; approved_cnt: string | number }>
    >`
      SELECT root_post_id,
        COUNT(*) FILTER (WHERE status != 'hidden') AS total_cnt,
        COUNT(*) FILTER (WHERE status = 'approved' OR is_own_reply = TRUE) AS approved_cnt
      FROM ap_replies WHERE root_post_id = ANY(${postIds}) GROUP BY root_post_id
    `;

    return rows.map((row) => {
      const base = mapPostRow(row);
      const media = mediaRows.filter((m) => String(m.post_id) === base.id).map(mapMediaRow);
      const likeRow = reactionRows.find((r) => r.post_id === base.id && r.reaction_type === "like");
      const announceRow = reactionRows.find(
        (r) => r.post_id === base.id && r.reaction_type === "announce",
      );
      const repRow = replyRows.find((r) => r.root_post_id === base.id);
      return {
        ...base,
        media,
        likeCount: Number(likeRow?.cnt ?? 0),
        announceCount: Number(announceRow?.cnt ?? 0),
        totalReplyCount: Number(repRow?.total_cnt ?? 0),
        approvedReplyCount: Number(repRow?.approved_cnt ?? 0),
      };
    });
  }

  async getPostById(id: string): Promise<PostWithMeta | null> {
    await this.init();
    const rows = await this.sql<RawRow[]>`
      SELECT * FROM ap_posts WHERE id = ${id} AND deleted_at IS NULL
    `;
    const hydrated = await this.hydratePosts(rows);
    return hydrated[0] ?? null;
  }

  async getPostByArticlePath(articlePath: string): Promise<PostWithMeta | null> {
    await this.init();
    const rows = await this.sql<RawRow[]>`
      SELECT * FROM ap_posts WHERE article_path = ${articlePath} AND deleted_at IS NULL
    `;
    const hydrated = await this.hydratePosts(rows);
    return hydrated[0] ?? null;
  }

  async listPostsByActor(
    handle: ActorHandle,
    options?: { lang?: string; tag?: string; limit?: number; offset?: number },
  ): Promise<PostWithMeta[]> {
    await this.init();
    const limit = options?.limit ?? 30;
    const offset = options?.offset ?? 0;
    const langFilter = options?.lang && options.lang !== "all" ? options.lang : null;

    const rows = langFilter
      ? await this.sql<RawRow[]>`
          SELECT * FROM ap_posts
          WHERE actor_handle = ${handle} AND deleted_at IS NULL AND lang = ${langFilter}
          ORDER BY published_at DESC
          LIMIT ${options?.tag ? 200 : limit} OFFSET ${options?.tag ? 0 : offset}
        `
      : await this.sql<RawRow[]>`
          SELECT * FROM ap_posts
          WHERE actor_handle = ${handle} AND deleted_at IS NULL
          ORDER BY published_at DESC
          LIMIT ${options?.tag ? 200 : limit} OFFSET ${options?.tag ? 0 : offset}
        `;

    let hydrated = await this.hydratePosts(rows);
    if (options?.tag) {
      const targetTag = options.tag.toLowerCase();
      hydrated = hydrated
        .filter((p) => p.tags.some((t) => t.toLowerCase() === targetTag))
        .slice(offset, offset + limit);
    }
    return hydrated;
  }

  async listAllPosts(limit = 50): Promise<PostWithMeta[]> {
    await this.init();
    const rows = await this.sql<RawRow[]>`
      SELECT * FROM ap_posts WHERE deleted_at IS NULL ORDER BY published_at DESC LIMIT ${limit}
    `;
    return this.hydratePosts(rows);
  }

  async markPostDeleted(id: string): Promise<boolean> {
    await this.init();
    const rows = await this.sql<Array<{ id: string }>>`
      UPDATE ap_posts SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = ${id} AND deleted_at IS NULL RETURNING id
    `;
    return rows.length > 0;
  }

  async listFederatedArticlePaths(): Promise<string[]> {
    await this.init();
    const rows = await this.sql<Array<{ article_path: string }>>`
      SELECT article_path FROM ap_posts WHERE article_path IS NOT NULL AND deleted_at IS NULL
    `;
    return rows.map((r) => r.article_path);
  }

  async upsertReply(input: UpsertReplyInput): Promise<ReplyRecord> {
    await this.init();
    const publishedAt = input.publishedAt ?? new Date().toISOString();
    await this.sql`
      INSERT INTO ap_replies (id, root_post_id, parent_uri, note_uri, activity_uri, author_uri, author_handle, author_name, author_url, author_avatar, content_html, lang, status, is_own_reply, local_post_id, published_at)
      VALUES (${input.id}, ${input.rootPostId}, ${input.parentUri}, ${input.noteUri}, ${input.activityUri ?? null}, ${input.authorUri}, ${input.authorHandle}, ${input.authorName}, ${input.authorUrl}, ${input.authorAvatar ?? null}, ${input.contentHtml}, ${input.lang ?? null}, ${input.status}, ${Boolean(input.isOwnReply)}, ${input.localPostId ?? null}, ${publishedAt})
      ON CONFLICT (note_uri) DO UPDATE SET
        content_html = excluded.content_html,
        author_name = excluded.author_name,
        author_avatar = excluded.author_avatar
    `;
    const saved = await this.getReplyByNoteUri(input.noteUri);
    if (!saved) throw new Error("Failed to load saved reply");
    return saved;
  }

  async getReplyById(id: string): Promise<ReplyRecord | null> {
    await this.init();
    const rows = await this.sql<RawRow[]>`SELECT * FROM ap_replies WHERE id = ${id}`;
    return rows[0] ? mapReplyRow(rows[0]) : null;
  }

  async getReplyByNoteUri(noteUri: string): Promise<ReplyRecord | null> {
    await this.init();
    const rows = await this.sql<RawRow[]>`SELECT * FROM ap_replies WHERE note_uri = ${noteUri}`;
    return rows[0] ? mapReplyRow(rows[0]) : null;
  }

  async listRepliesForPost(
    rootPostId: string,
    options?: { includePending?: boolean; includeHidden?: boolean },
  ): Promise<ReplyRecord[]> {
    await this.init();
    const rows =
      options?.includeHidden && options?.includePending
        ? await this.sql<RawRow[]>`
            SELECT * FROM ap_replies WHERE root_post_id = ${rootPostId} ORDER BY published_at ASC
          `
        : options?.includePending
          ? await this.sql<RawRow[]>`
              SELECT * FROM ap_replies WHERE root_post_id = ${rootPostId} AND status != 'hidden' ORDER BY published_at ASC
            `
          : await this.sql<RawRow[]>`
              SELECT * FROM ap_replies WHERE root_post_id = ${rootPostId} AND (status = 'approved' OR is_own_reply = TRUE) ORDER BY published_at ASC
            `;
    return rows.map(mapReplyRow);
  }

  async listInboxReplies(status?: ReplyStatus, limit = 100): Promise<ReplyRecord[]> {
    await this.init();
    const rows = status
      ? await this.sql<RawRow[]>`
          SELECT * FROM ap_replies WHERE is_own_reply = FALSE AND status = ${status}
          ORDER BY received_at DESC LIMIT ${limit}
        `
      : await this.sql<RawRow[]>`
          SELECT * FROM ap_replies WHERE is_own_reply = FALSE
          ORDER BY received_at DESC LIMIT ${limit}
        `;
    return rows.map(mapReplyRow);
  }

  async updateReplyStatus(id: string, status: ReplyStatus): Promise<ReplyRecord | null> {
    await this.init();
    await this.sql`UPDATE ap_replies SET status = ${status} WHERE id = ${id}`;
    return this.getReplyById(id);
  }

  async updateReplyContentByNoteUri(
    noteUri: string,
    authorUri: string,
    contentHtml: string,
  ): Promise<boolean> {
    await this.init();
    const rows = await this.sql<Array<{ id: string }>>`
      UPDATE ap_replies SET content_html = ${contentHtml}
      WHERE note_uri = ${noteUri} AND author_uri = ${authorUri} RETURNING id
    `;
    return rows.length > 0;
  }

  async hideReplyByNoteUri(noteUri: string, authorUri: string): Promise<boolean> {
    await this.init();
    const rows = await this.sql<Array<{ id: string }>>`
      UPDATE ap_replies SET status = 'hidden'
      WHERE note_uri = ${noteUri} AND author_uri = ${authorUri} RETURNING id
    `;
    return rows.length > 0;
  }

  async addReaction(
    id: string,
    postId: string,
    reactionType: ReactionType,
    actorUri: string,
    activityUri?: string | null,
  ): Promise<void> {
    await this.init();
    await this.sql`
      INSERT INTO ap_reactions (id, post_id, reaction_type, actor_uri, activity_uri)
      VALUES (${id}, ${postId}, ${reactionType}, ${actorUri}, ${activityUri ?? null})
      ON CONFLICT (post_id, reaction_type, actor_uri) DO NOTHING
    `;
  }

  async removeReaction(
    postId: string,
    reactionType: ReactionType,
    actorUri: string,
  ): Promise<void> {
    await this.init();
    await this.sql`
      DELETE FROM ap_reactions WHERE post_id = ${postId} AND reaction_type = ${reactionType} AND actor_uri = ${actorUri}
    `;
  }

  async isTrustedActor(actorUri: string): Promise<boolean> {
    await this.init();
    const rows = await this.sql<Array<{ actor_uri: string }>>`
      SELECT actor_uri FROM ap_trusted_actors WHERE actor_uri = ${actorUri}
    `;
    return rows.length > 0;
  }

  async addTrustedActor(
    actorUri: string,
    actorHandle: string,
    note?: string | null,
  ): Promise<void> {
    await this.init();
    await this.sql`
      INSERT INTO ap_trusted_actors (actor_uri, actor_handle, note)
      VALUES (${actorUri}, ${actorHandle}, ${note ?? null})
      ON CONFLICT (actor_uri) DO UPDATE SET actor_handle = excluded.actor_handle, note = excluded.note
    `;
  }

  async removeTrustedActor(actorUri: string): Promise<void> {
    await this.init();
    await this.sql`DELETE FROM ap_trusted_actors WHERE actor_uri = ${actorUri}`;
  }

  async isBlocked(actorUri: string): Promise<boolean> {
    await this.init();
    const domain = extractDomainFromUri(actorUri);
    const rows = domain
      ? await this.sql<Array<{ id: string }>>`
          SELECT id FROM ap_blocks
          WHERE (target_type = 'actor' AND target_value = ${actorUri})
             OR (target_type = 'domain' AND target_value = ${domain})
        `
      : await this.sql<Array<{ id: string }>>`
          SELECT id FROM ap_blocks WHERE target_type = 'actor' AND target_value = ${actorUri}
        `;
    return rows.length > 0;
  }

  async addBlock(
    id: string,
    targetType: BlockTargetType,
    targetValue: string,
    reason?: string | null,
  ): Promise<BlockRecord> {
    await this.init();
    const normalized = targetType === "domain" ? targetValue.toLowerCase() : targetValue;
    const rows = await this.sql<RawRow[]>`
      INSERT INTO ap_blocks (id, target_type, target_value, reason)
      VALUES (${id}, ${targetType}, ${normalized}, ${reason ?? null})
      ON CONFLICT (target_value) DO UPDATE SET reason = excluded.reason
      RETURNING *
    `;
    return mapBlockRow(rows[0] as RawRow);
  }

  async listBlocks(): Promise<BlockRecord[]> {
    await this.init();
    const rows = await this.sql<RawRow[]>`SELECT * FROM ap_blocks ORDER BY created_at DESC`;
    return rows.map(mapBlockRow);
  }

  async removeBlock(id: string): Promise<boolean> {
    await this.init();
    const rows = await this.sql<Array<{ id: string }>>`
      DELETE FROM ap_blocks WHERE id = ${id} RETURNING id
    `;
    return rows.length > 0;
  }

  async createAuthToken(input: {
    tokenHash: string;
    email: string;
    expiresAt: string;
    ipAddress?: string | null;
  }): Promise<void> {
    await this.init();
    await this.sql`
      INSERT INTO ap_auth_tokens (token_hash, email, expires_at, ip_address)
      VALUES (${input.tokenHash}, ${input.email}, ${input.expiresAt}, ${input.ipAddress ?? null})
    `;
  }

  async consumeAuthToken(tokenHash: string): Promise<AuthTokenRecord | null> {
    await this.init();
    const rows = await this.sql<RawRow[]>`
      UPDATE ap_auth_tokens
      SET consumed_at = NOW()
      WHERE token_hash = ${tokenHash} AND consumed_at IS NULL AND expires_at > NOW()
      RETURNING *
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      tokenHash: String(row.token_hash),
      email: String(row.email),
      expiresAt: asIsoString(row.expires_at),
      consumedAt: row.consumed_at ? asIsoString(row.consumed_at) : null,
      ipAddress: row.ip_address ? String(row.ip_address) : null,
      createdAt: asIsoString(row.created_at),
    };
  }

  async checkAndIncrementRateLimit(
    rateKey: string,
    maxAttempts: number,
    windowMinutes: number,
  ): Promise<{ allowed: boolean; remaining: number }> {
    await this.init();
    const rows = await this.sql<Array<{ attempts: number; window_start: Date }>>`
      SELECT attempts, window_start FROM ap_rate_limits WHERE rate_key = ${rateKey}
    `;
    const row = rows[0];
    if (!row) {
      await this.sql`
        INSERT INTO ap_rate_limits (rate_key, attempts, window_start)
        VALUES (${rateKey}, 1, NOW())
        ON CONFLICT (rate_key) DO UPDATE SET attempts = 1, window_start = NOW()
      `;
      return { allowed: true, remaining: Math.max(0, maxAttempts - 1) };
    }

    const elapsedMs = Date.now() - new Date(row.window_start).getTime();
    if (elapsedMs >= windowMinutes * 60 * 1000) {
      await this.sql`
        UPDATE ap_rate_limits SET attempts = 1, window_start = NOW() WHERE rate_key = ${rateKey}
      `;
      return { allowed: true, remaining: Math.max(0, maxAttempts - 1) };
    }

    if (row.attempts >= maxAttempts) {
      return { allowed: false, remaining: 0 };
    }

    const nextAttempts = row.attempts + 1;
    await this.sql`
      UPDATE ap_rate_limits SET attempts = ${nextAttempts} WHERE rate_key = ${rateKey}
    `;
    return { allowed: true, remaining: Math.max(0, maxAttempts - nextAttempts) };
  }

  async shouldSendNotification(
    key: string,
    minIntervalMinutes: number,
  ): Promise<{ due: boolean; pendingCount: number }> {
    await this.init();
    const rows = await this.sql<Array<{ last_sent_at: Date; pending_count: number }>>`
      SELECT last_sent_at, pending_count FROM ap_notification_state WHERE key = ${key}
    `;
    const row = rows[0];
    if (!row) {
      return { due: true, pendingCount: 1 };
    }
    const elapsedMs = Date.now() - new Date(row.last_sent_at).getTime();
    return {
      due: elapsedMs >= minIntervalMinutes * 60 * 1000,
      pendingCount: Number(row.pending_count) + 1,
    };
  }

  async recordNotificationSent(key: string): Promise<void> {
    await this.init();
    await this.sql`
      INSERT INTO ap_notification_state (key, last_sent_at, pending_count)
      VALUES (${key}, NOW(), 0)
      ON CONFLICT (key) DO UPDATE SET last_sent_at = NOW(), pending_count = 0
    `;
  }

  async incrementPendingNotification(key: string): Promise<void> {
    await this.init();
    await this.sql`
      INSERT INTO ap_notification_state (key, last_sent_at, pending_count)
      VALUES (${key}, NOW(), 1)
      ON CONFLICT (key) DO UPDATE SET pending_count = ap_notification_state.pending_count + 1
    `;
  }
}

let cachedStore: FediverseStore | null = null;

export function setFediverseStoreForTesting(store: FediverseStore | null): void {
  cachedStore = store;
}

export function createSqliteFediverseStore(dbPath = ":memory:"): SqliteFediverseStore {
  return new SqliteFediverseStore(dbPath);
}

export function getFediverseStore(): FediverseStore {
  if (cachedStore) return cachedStore;

  const pgSql = getPostgresSql();
  if (pgSql) {
    cachedStore = new PostgresFediverseStore(pgSql);
    return cachedStore;
  }

  if (process.env.NETLIFY === "true") {
    if (process.env.NITRO_PRERENDER === "true") {
      return new SqliteFediverseStore(":memory:");
    }
    throw new Error(
      "Netlify Database connection (NETLIFY_DB_URL) is not available in this Function context.",
    );
  }

  const isTestEnv = process.env.VITEST === "true" || process.env.NODE_ENV === "test";
  const localPath = isTestEnv
    ? ":memory:"
    : path.join(process.cwd(), ".data", "fediverse-local.sqlite");
  cachedStore = new SqliteFediverseStore(localPath);
  return cachedStore;
}
