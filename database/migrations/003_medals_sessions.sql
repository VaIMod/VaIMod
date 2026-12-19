-- v54：会话区分网页 / 客户端（设备授权），新增勋章体系
ALTER TABLE sessions ADD COLUMN client TEXT NOT NULL DEFAULT 'web';
ALTER TABLE sessions ADD COLUMN device_name TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER;

CREATE TABLE IF NOT EXISTS medals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'blue',
  glyph TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_medals (
  user_id TEXT NOT NULL,
  medal_id TEXT NOT NULL,
  granted_by TEXT,
  note TEXT NOT NULL DEFAULT '',
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, medal_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (medal_id) REFERENCES medals(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_medals_user ON user_medals (user_id);
CREATE INDEX IF NOT EXISTS idx_user_medals_medal ON user_medals (medal_id);
