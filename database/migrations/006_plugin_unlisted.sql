-- v56：开发者自行下架标记（不改 status 的 CHECK 约束；unlisted=1 时公开接口全部隐藏）
ALTER TABLE plugins ADD COLUMN unlisted INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_plugins_unlisted ON plugins (unlisted, updated_at);
