-- v57：公告支持图片与跳转链接；官网首页滚动 Banner
-- 目标库：vaimod-pm（DB，公告表所在库）

ALTER TABLE announcements ADD COLUMN image TEXT;
ALTER TABLE announcements ADD COLUMN link TEXT;

CREATE TABLE IF NOT EXISTS banners (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_banners_active ON banners (active, sort, created_at DESC);
