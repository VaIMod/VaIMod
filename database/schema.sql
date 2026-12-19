-- VaIMod 插件集市 / 账号与审核系统 Schema（总览；v55 起分三库）
--   vaimod-pm      (DB)          ：users / sessions / device_grants / audit_logs / announcements
--   vaimod-content (DB_CONTENT)  ：plugins / plugin_versions / plugin_reviews / media
--   vaimod-social  (DB_SOCIAL)   ：medals / user_medals
-- 分库后的独立建表脚本见 database/content.sql、database/social.sql。
-- 与 Workers KV 分工：KV 负责会话热缓存、插件线上源码缓存、限流计数、用户信息缓存。

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar TEXT,
  bio TEXT,
  role TEXT NOT NULL DEFAULT 'developer'
    CHECK (role IN ('security_admin', 'super_admin', 'admin', 'developer')),
  banned INTEGER NOT NULL DEFAULT 0,
  ban_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

-- 系统唯一核心管理员：安全策略管理员（首个注册账号自动获得）
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_security_admin
  ON users (role) WHERE role = 'security_admin';

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip_hash TEXT,
  ua_hash TEXT,
  client TEXT NOT NULL DEFAULT 'web',
  device_name TEXT NOT NULL DEFAULT '',
  last_seen_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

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
  shielded INTEGER NOT NULL DEFAULT 0,
  shield_reason TEXT,
  shielded_by TEXT,
  shielded_at INTEGER,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_plugins_owner ON plugins (owner_id);
CREATE INDEX IF NOT EXISTS idx_plugins_status ON plugins (status);
CREATE INDEX IF NOT EXISTS idx_plugins_live ON plugins (live_version, published_at);
CREATE INDEX IF NOT EXISTS idx_plugins_shielded ON plugins (shielded, updated_at);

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

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail TEXT,
  ip_hash TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);

-- 设备授权登录（VaIMod 客户端）：状态强一致存 D1，访问令牌经 KV 一次性中转
CREATE TABLE IF NOT EXISTS device_grants (
  device_hash TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'denied')),
  user_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_device_expires ON device_grants (expires_at);

-- 勋章体系：勋章定义 + 用户持有关系（由管理员授予 / 撤销）
CREATE TABLE IF NOT EXISTS medals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'blue',
  glyph TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_medals (
  user_id TEXT NOT NULL,
  medal_id TEXT NOT NULL,
  granted_by TEXT,
  note TEXT NOT NULL DEFAULT '',
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, medal_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (medal_id) REFERENCES medals(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_medals_user ON user_medals (user_id);
CREATE INDEX IF NOT EXISTS idx_user_medals_medal ON user_medals (medal_id);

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

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'info' CHECK (kind IN ('info', 'warn', 'success')),
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements (active, created_at DESC);
