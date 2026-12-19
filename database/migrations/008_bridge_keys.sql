-- 008: VMACP → 主站一键登录的一次性桥接密钥（D1 强一致，替代 KV 最终一致导致刚发起就失效）
CREATE TABLE IF NOT EXISTS bridge_keys (
  key_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bridge_keys_expires ON bridge_keys(expires_at);
