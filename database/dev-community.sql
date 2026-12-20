-- vaimod-community（Dev 账户，绑定 DB_COMMUNITY，经 dev-store 网关访问）
-- 社区库：帖子 / 评论 / 表态 / 关注 / 收藏 / 标签榜。
CREATE TABLE IF NOT EXISTS community_posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  tags TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published',
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_category ON community_posts (status, category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_author ON community_posts (author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS community_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  parent_id TEXT,
  likes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON community_comments (post_id, created_at);

CREATE TABLE IF NOT EXISTS community_reactions (
  target_type TEXT NOT NULL DEFAULT 'post',
  target_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'like',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (target_type, target_id, user_id, kind)
);

CREATE TABLE IF NOT EXISTS community_follows (
  follower_id TEXT NOT NULL,
  followee_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (follower_id, followee_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON community_follows (followee_id);

CREATE TABLE IF NOT EXISTS community_collections (
  user_id TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'post',
  target_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS community_tags (
  tag TEXT PRIMARY KEY,
  posts INTEGER NOT NULL DEFAULT 0,
  followers INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
