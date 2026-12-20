-- v70：用户删除站内通知的墓碑表（全站广播通知按用户隐藏）
-- 对库：vaimod-modules（Dev 账户 D1）

CREATE TABLE IF NOT EXISTS notify_user_deletes (
  user_id    TEXT NOT NULL,
  inbox_id   TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, inbox_id)
);

CREATE INDEX IF NOT EXISTS idx_notify_user_deletes_inbox ON notify_user_deletes (inbox_id);
