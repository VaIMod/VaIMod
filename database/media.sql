-- VaIMod 媒体库 Schema（D1: vaimod-media，绑定 DB_MEDIA）
-- 仅保存媒体元数据；图片二进制存 Workers KV（绑定 KV_MEDIA，key = m:<id>），
-- 释放 D1 空间并支持大图缓存。旧数据（content.media.data）标记 legacy=1 做兼容读取。

PRAGMA foreign_keys = ON;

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
  sha256 TEXT NOT NULL DEFAULT '',
  legacy INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_owner ON media (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_plugin ON media (plugin_id);
CREATE INDEX IF NOT EXISTS idx_media_kind ON media (kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_created ON media (created_at DESC);
