-- VaIMod 管理后台扩展模块库（Dev 账户 D1：vaimod-modules）
-- v67：文档与帮助、积分激励、通知私信、客服工单、开放平台、开发者工具、数据分析、系统运维
-- 通过 workers/dev-store 网关访问（db: 'modules'），执行：
--   CLOUDFLARE_ACCOUNT_ID=862a68f9f4dc08cbb4400d000ed4c509 npx wrangler d1 execute vaimod-modules --remote --file=database/dev-modules.sql

-- ---------- 文档与帮助 ----------
CREATE TABLE IF NOT EXISTS docs_articles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'guide',
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft',
  pinned INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  author TEXT NOT NULL DEFAULT '',
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_docs_status ON docs_articles (status, category, sort, updated_at DESC);

-- ---------- 积分与激励 ----------
CREATE TABLE IF NOT EXISTS game_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'daily',
  reward_points INTEGER NOT NULL DEFAULT 0,
  reward_exp INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_shop_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cost_points INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT -1,
  icon TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'on',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_point_rules (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_user_points (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL DEFAULT 0,
  exp INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_point_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  delta INTEGER NOT NULL DEFAULT 0,
  balance_after INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_point_logs_user ON game_point_logs (user_id, created_at DESC);

-- ---------- 通知与私信 ----------
CREATE TABLE IF NOT EXISTS notify_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'inapp',
  event TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notify_messages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT 'all',
  target TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'inapp',
  status TEXT NOT NULL DEFAULT 'sent',
  created_by TEXT NOT NULL DEFAULT '',
  delivered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notify_messages_at ON notify_messages (created_at DESC);

CREATE TABLE IF NOT EXISTS notify_inbox (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  read_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notify_inbox_user ON notify_inbox (user_id, created_at DESC);

-- ---------- 客服与工单 ----------
CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  assignee TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_reply_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON support_tickets (status, priority, updated_at DESC);

CREATE TABLE IF NOT EXISTS support_ticket_replies (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  internal INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_replies ON support_ticket_replies (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS support_canned (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  created_at INTEGER NOT NULL
);

-- ---------- 开放平台 ----------
CREATE TABLE IF NOT EXISTS integration_apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  client_secret TEXT NOT NULL DEFAULT '',
  redirect_uri TEXT NOT NULL DEFAULT '',
  scopes TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  user_id TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS integration_webhooks (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  events TEXT NOT NULL DEFAULT '[]',
  secret TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  last_status INTEGER NOT NULL DEFAULT 0,
  last_at INTEGER,
  created_at INTEGER NOT NULL,
  user_id TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS integration_api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL DEFAULT '',
  scopes TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  user_id TEXT NOT NULL DEFAULT ''
);

-- ---------- 开发者工具 ----------
CREATE TABLE IF NOT EXISTS developer_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'cli',
  prefix TEXT NOT NULL DEFAULT '',
  token TEXT NOT NULL DEFAULT '',
  scopes TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  user_id TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS developer_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'basic',
  files TEXT NOT NULL DEFAULT '{}',
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- ---------- 数据分析 ----------
CREATE TABLE IF NOT EXISTS analytics_reports (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  metric TEXT NOT NULL DEFAULT 'overview',
  range_days INTEGER NOT NULL DEFAULT 14,
  filters TEXT NOT NULL DEFAULT '{}',
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- ---------- 系统运维 ----------
CREATE TABLE IF NOT EXISTS system_notes (
  id TEXT PRIMARY KEY,
  level TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- ---------- v68 用户端：任务领取 / 商城订单 / 通知个人已读 ----------
CREATE TABLE IF NOT EXISTS game_task_claims (
  user_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  claim_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, task_id, claim_key)
);
CREATE INDEX IF NOT EXISTS idx_task_claims_task ON game_task_claims (task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS game_shop_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL DEFAULT '',
  cost_points INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shop_orders_user ON game_shop_orders (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notify_user_reads (
  user_id TEXT NOT NULL,
  inbox_id TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, inbox_id)
);

CREATE INDEX IF NOT EXISTS idx_integration_apps_user ON integration_apps (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_webhooks_user ON integration_webhooks (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_api_keys_user ON integration_api_keys (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_developer_tokens_user ON developer_tokens (user_id, kind, created_at DESC);

-- v70：用户删除站内通知的墓碑表（广播通知按用户隐藏）
CREATE TABLE IF NOT EXISTS notify_user_deletes (
  user_id    TEXT NOT NULL,
  inbox_id   TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, inbox_id)
);
