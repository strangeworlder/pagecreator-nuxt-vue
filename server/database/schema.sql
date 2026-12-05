-- PostgreSQL schema for Gogam Fediverse microblog & ActivityPub federation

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
