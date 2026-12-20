-- vaimod-ops（Dev 账户，绑定 DB_OPS，经 dev-store 网关访问）
-- 运维库：KV 索引 / 定时任务记录 / 配置快照 / 配额巡检。
CREATE TABLE IF NOT EXISTS ops_kv_index (
  ns TEXT NOT NULL,
  key TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  ttl INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (ns, key)
);

CREATE TABLE IF NOT EXISTS ops_task_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  ms INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_task_runs_task ON ops_task_runs (task, started_at DESC);

CREATE TABLE IF NOT EXISTS ops_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ops_snapshots (
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (name, version)
);

CREATE TABLE IF NOT EXISTS ops_quota_audit (
  day TEXT PRIMARY KEY,
  d1_rows INTEGER NOT NULL DEFAULT 0,
  kv_keys INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
