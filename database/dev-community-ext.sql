-- vaimod-community-ext（Dev 账户，绑定 DB_COMMUNITY_EXT，经 dev-store 网关访问）
-- VaIMod 社区扩展库：话题 / 活动与报名 / 举报与申诉 / 投票 / 创作者认证申请 / 作品 / 收藏夹。
CREATE TABLE IF NOT EXISTS community_topics (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'blue',
  icon TEXT NOT NULL DEFAULT '',
  post_count INTEGER NOT NULL DEFAULT 0,
  follower_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_topics_status ON community_topics (status, post_count DESC);

CREATE TABLE IF NOT EXISTS community_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'online',
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  enroll_deadline INTEGER,
  max_enroll INTEGER NOT NULL DEFAULT 0,
  enrolled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_status ON community_events (status, starts_at);

CREATE TABLE IF NOT EXISTS community_event_enrolls (
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'enrolled',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_event_enrolls_user ON community_event_enrolls (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS community_reports (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL DEFAULT 'post',
  target_id TEXT NOT NULL,
  reporter_id TEXT,
  reporter_name TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  handled_by TEXT,
  handled_at INTEGER,
  resolution TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON community_reports (status, created_at DESC);

CREATE TABLE IF NOT EXISTS community_appeals (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL DEFAULT 'post',
  target_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  handled_by TEXT,
  handled_at INTEGER,
  resolution TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON community_appeals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS community_polls (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL DEFAULT '',
  question TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '[]',
  votes TEXT NOT NULL DEFAULT '{}',
  multiple INTEGER NOT NULL DEFAULT 0,
  closes_at INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_polls_post ON community_polls (post_id);

CREATE TABLE IF NOT EXISTS community_creator_apps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  field TEXT NOT NULL DEFAULT '',
  intro TEXT NOT NULL DEFAULT '',
  portfolio TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_creator_apps_status ON community_creator_apps (status, created_at DESC);

CREATE TABLE IF NOT EXISTS community_works (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'plugin',
  cover TEXT NOT NULL DEFAULT '',
  asset_key TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'public',
  status TEXT NOT NULL DEFAULT 'published',
  likes INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  downloads INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_works_author ON community_works (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_works_hot ON community_works (status, visibility, likes DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS community_collection_folders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_public INTEGER NOT NULL DEFAULT 1,
  items TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collection_folders_user ON community_collection_folders (user_id, updated_at DESC);
