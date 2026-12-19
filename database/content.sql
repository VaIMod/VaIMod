-- VaIMod 内容库 Schema（D1: vaimod-content，绑定 DB_CONTENT）
-- 负责：插件、插件版本、插件评价（媒体元数据 v56 起迁至 vaimod-media / DB_MEDIA，旧 media 表仅作遗留读取兼容）
-- 账号/审计在主库 vaimod-pm（DB），勋章在社交库 vaimod-social（DB_SOCIAL）
-- 跨库不建外键：owner_id / user_id 存主库用户 id，由应用层关联查询。

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS plugins (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  plugin_uid TEXT NOT NULL,
  name TEXT NOT NULL,
  summary TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '工具',
  tags TEXT NOT NULL DEFAULT '[]',
  icon TEXT NOT NULL DEFAULT '',
  logo TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  homepage TEXT NOT NULL DEFAULT '',
  repo_url TEXT NOT NULL DEFAULT '',
  demo_url TEXT NOT NULL DEFAULT '',
  license TEXT NOT NULL DEFAULT '',
  min_version TEXT NOT NULL DEFAULT '',
  screenshots TEXT NOT NULL DEFAULT '[]',
  version TEXT NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  code_sha256 TEXT NOT NULL,
  code_size INTEGER NOT NULL,
  scan_report TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'published', 'rejected', 'offline')),
  reject_reason TEXT,
  live_version TEXT,
  live_sha256 TEXT,
  downloads INTEGER NOT NULL DEFAULT 0,
  rating_avg REAL NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  unlisted INTEGER NOT NULL DEFAULT 0,
  shielded INTEGER NOT NULL DEFAULT 0,
  shield_reason TEXT,
  shielded_by TEXT,
  shielded_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_plugins_owner ON plugins (owner_id);
CREATE INDEX IF NOT EXISTS idx_plugins_status ON plugins (status);
CREATE INDEX IF NOT EXISTS idx_plugins_live ON plugins (live_version, published_at);
CREATE INDEX IF NOT EXISTS idx_plugins_shielded ON plugins (shielded, updated_at);
CREATE INDEX IF NOT EXISTS idx_plugins_unlisted ON plugins (unlisted, updated_at);

CREATE TABLE IF NOT EXISTS plugin_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id TEXT NOT NULL,
  version TEXT NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  code_sha256 TEXT NOT NULL,
  code_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (plugin_id, version),
  FOREIGN KEY (plugin_id) REFERENCES plugins(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_plugin_versions_plugin ON plugin_versions (plugin_id);

CREATE TABLE IF NOT EXISTS plugin_reviews (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  content TEXT NOT NULL DEFAULT '',
  reply TEXT NOT NULL DEFAULT '',
  reply_at INTEGER,
  reply_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (plugin_id, user_id),
  FOREIGN KEY (plugin_id) REFERENCES plugins(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin ON plugin_reviews (plugin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plugin_reviews_user ON plugin_reviews (user_id);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  plugin_id TEXT,
  kind TEXT NOT NULL DEFAULT 'screenshot'
    CHECK (kind IN ('screenshot', 'cover', 'logo', 'other')),
  name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_owner ON media (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_plugin ON media (plugin_id);
