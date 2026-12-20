-- VaIMod v68：用户端功能所需 D1 结构（Dev 账户 D1：vaimod-modules）
-- 1) 开放平台资源增加用户归属列（管理端原字段不变，多出 user_id 列默认空串）
-- 2) 积分任务领取记录 / 商城兑换订单；通知按用户的已读记录
-- 3) 默认积分行为规则（community.post / community.comment）
-- 执行：
--   CLOUDFLARE_ACCOUNT_ID=862a68f9f4dc08cbb4400d000ed4c509 npx wrangler d1 execute vaimod-modules --remote --file=database/dev-modules-v68.sql
-- 注意：ALTER TABLE ADD COLUMN 在 SQLite 中不支持 IF NOT EXISTS，本脚本只需在未迁移过的库执行一次。

ALTER TABLE integration_apps ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE integration_webhooks ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE integration_api_keys ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE developer_tokens ADD COLUMN user_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_integration_apps_user ON integration_apps (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_webhooks_user ON integration_webhooks (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_api_keys_user ON integration_api_keys (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_developer_tokens_user ON developer_tokens (user_id, kind, created_at DESC);

-- 任务领取记录（daily 按 UTC 日期、weekly 按 ISO 周、once/achievement 固定 once）
CREATE TABLE IF NOT EXISTS game_task_claims (
  user_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  claim_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, task_id, claim_key)
);
CREATE INDEX IF NOT EXISTS idx_task_claims_task ON game_task_claims (task_id, created_at DESC);

-- 积分商城兑换订单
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

-- 通知个人已读记录（广播通知的已读按用户隔离，不改写 notify_inbox 本身）
CREATE TABLE IF NOT EXISTS notify_user_reads (
  user_id TEXT NOT NULL,
  inbox_id TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, inbox_id)
);

-- 默认行为积分规则（管理端「积分规则」可继续编辑/停用）
INSERT OR IGNORE INTO game_point_rules (id, action, label, points, enabled, updated_at)
VALUES ('rule_community_post', 'community.post', '发布社区帖子', 5, 1, CAST(strftime('%s', 'now') AS INTEGER));
INSERT OR IGNORE INTO game_point_rules (id, action, label, points, enabled, updated_at)
VALUES ('rule_community_comment', 'community.comment', '发表社区评论', 1, 1, CAST(strftime('%s', 'now') AS INTEGER));
