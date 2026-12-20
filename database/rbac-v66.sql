-- v66 迁移：为已存在的 vaimod-rbac 增加身份组继承表（幂等，可重复执行）
CREATE TABLE IF NOT EXISTS role_group_inherits (
  group_id TEXT NOT NULL,
  parent_group_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, parent_group_id)
);
CREATE INDEX IF NOT EXISTS idx_group_inherits_parent ON role_group_inherits (parent_group_id);
