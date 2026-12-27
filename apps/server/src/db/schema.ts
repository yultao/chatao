/** SQL DDL for Phase 1 models. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar_url TEXT,
  -- admin: see all rooms; user: public + own private only
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- A room points at one flow, or none. Every flow is a graph:
-- graph_json holds its nodes (bot/human, optional join) and edges.
CREATE TABLE IF NOT EXISTS flows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  graph_json TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- public: anyone may join; private: membership required (ACL stub for later).
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  -- Room reply override: always | mention | decide.
  -- Smart mode (no flow) is always, mentions (mention), or bots (decide).
  -- always forces every bot to always; mention forces mention-only;
  -- decide leaves each bot's own always|mention.
  -- Manual mode is a graph: a non-null flow_id requires mention.
  auto_act_policy TEXT NOT NULL DEFAULT 'decide',
  -- Assigned flow. NULL = no flow; model mentions stand.
  flow_id TEXT REFERENCES flows(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_members (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('user', 'bot')),
  display_name TEXT,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (room_id, actor_id)
);

CREATE INDEX IF NOT EXISTS idx_room_members_actor ON room_members(actor_id);

CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  avatar_url TEXT,
  description TEXT,
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  -- Bot reply policy: mention|always. Stored on this row; register does not write it.
  auto_act TEXT NOT NULL DEFAULT 'mention',
  -- Configured model for this bot. NULL = default. DB owns the value;
  -- catalog frontmatter only seeds it at creation.
  model TEXT,
  -- Safe runtime identity from bot.register (implementation/model/provider/params JSON)
  runtime_json TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Multiple rotatable tokens per bot (Phase 6). Auth prefers active rows here.
CREATE TABLE IF NOT EXISTS bot_tokens (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_bot_tokens_bot ON bot_tokens(bot_id);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  sender_kind TEXT NOT NULL CHECK (sender_kind IN ('user', 'bot', 'system')),
  sender_display_name TEXT,
  text TEXT NOT NULL,
  reply_to_message_id TEXT,
  correlation_id TEXT,
  client_message_id TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_idempotency
  ON messages(room_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_room_created
  ON messages(room_id, created_at);

CREATE TABLE IF NOT EXISTS message_mentions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  mention_id TEXT NOT NULL,
  mention_kind TEXT NOT NULL CHECK (mention_kind IN ('bot', 'user', 'room')),
  display_name TEXT,
  range_start INTEGER,
  range_end INTEGER,
  PRIMARY KEY (message_id, mention_id, mention_kind)
);

CREATE INDEX IF NOT EXISTS idx_message_mentions_target
  ON message_mentions(mention_id, mention_kind);

-- Uploaded files. Bytes live on disk in the attachments dir (beside the DB
-- file, or CHATAO_ATTACHMENTS_DIR) under storage_name; this row is metadata.
-- message_id is NULL between upload and the message that claims the file;
-- unclaimed rows are swept at startup. uploader_id is a user or bot id
-- (no FK: either table). Rows cascade with their room/message; the files
-- are unlinked by the repos that delete messages/rooms.
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  uploader_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);
CREATE INDEX IF NOT EXISTS idx_attachments_room ON attachments(room_id);

-- Per-bot-per-room product session (distinct from WS connection sessionId).
-- Room Message history stays in messages; runtime events stay on the event stream.
CREATE TABLE IF NOT EXISTS bot_sessions (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  thread_id TEXT,
  runtime_session_id TEXT,
  last_seen_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (bot_id, room_id)
);

CREATE INDEX IF NOT EXISTS idx_bot_sessions_room
  ON bot_sessions(room_id);

-- Active human↔bot partner per room (follows until the human @s someone else).
CREATE TABLE IF NOT EXISTS room_active_interlocutors (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_room_active_interlocutors_bot
  ON room_active_interlocutors(bot_id);

-- One durable reply per bot per inbound message. Inserted in the same
-- transaction as the reply; a failed send rolls the claim back.
CREATE TABLE IF NOT EXISTS bot_reply_claims (
  bot_id TEXT NOT NULL,
  inbound_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (bot_id, inbound_message_id)
);
`;
