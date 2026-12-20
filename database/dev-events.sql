-- vaimod-events（Dev 账户，绑定 DB_EVENTS，经 dev-store 网关访问）
-- 事件流归档库：角色/权限变更事件镜像、社区/系统事件、按天计数。
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'role',
  action TEXT NOT NULL DEFAULT '',
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT '',
  group_id TEXT,
  group_name TEXT NOT NULL DEFAULT '',
  target_user_id TEXT,
  target_user_name TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'vaimod',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_created ON events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_type_action ON events (type, action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_actor ON events (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_target ON events (target_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS event_counters (
  bucket TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (bucket, day)
);
