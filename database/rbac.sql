-- vaimod-rbac (DB_RBAC)：自定义身份组（权限组）/ 成员关系 / 用户级权限覆盖 / 授权事件
-- 与主库 users 跨库关联（不做 FOREIGN KEY，应用层校验；用户被删除时由钩子清理成员关系）。
-- D1 绑定 DB_RBAC（wrangler.toml），KV_RBAC 存权限快照缓存，KV_INVITE 存身份组授权码。

CREATE TABLE IF NOT EXISTS role_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'blue',
  badge TEXT NOT NULL DEFAULT '',
  permissions TEXT NOT NULL DEFAULT '[]',
  priority INTEGER NOT NULL DEFAULT 0,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_role_groups_priority ON role_groups (priority DESC, created_at ASC);

CREATE TABLE IF NOT EXISTS user_role_groups (
  user_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  assigned_by TEXT,
  assigned_at INTEGER NOT NULL,
  expires_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_urg_group ON user_role_groups (group_id);
CREATE INDEX IF NOT EXISTS idx_urg_expires ON user_role_groups (expires_at);

CREATE TABLE IF NOT EXISTS permission_overrides (
  user_id TEXT NOT NULL,
  perm_key TEXT NOT NULL,
  effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, perm_key)
);
CREATE INDEX IF NOT EXISTS idx_overrides_user ON permission_overrides (user_id);

CREATE TABLE IF NOT EXISTS role_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  group_id TEXT,
  group_name TEXT NOT NULL DEFAULT '',
  target_user_id TEXT,
  target_user_name TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_role_events_created ON role_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_role_events_target ON role_events (target_user_id, created_at DESC);

-- v66：身份组继承（子身份组自动获得父身份组的全部权限，多级递归 + 环检测）
CREATE TABLE IF NOT EXISTS role_group_inherits (
  group_id TEXT NOT NULL,
  parent_group_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, parent_group_id)
);
CREATE INDEX IF NOT EXISTS idx_group_inherits_parent ON role_group_inherits (parent_group_id);
