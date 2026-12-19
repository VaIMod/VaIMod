-- v55：主库新增站点公告表（账号、会话、设备授权、审计仍在主库 vaimod-pm）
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
