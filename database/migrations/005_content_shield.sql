-- v55：内容库 plugins 增加「屏蔽审核 / 回收站」字段（作用于 vaimod-content / DB_CONTENT）
-- 屏蔽后插件在集市隐藏、不可下载与提交新版本；管理员可在插件审核回收站查看并恢复。
ALTER TABLE plugins ADD COLUMN shielded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plugins ADD COLUMN shield_reason TEXT;
ALTER TABLE plugins ADD COLUMN shielded_by TEXT;
ALTER TABLE plugins ADD COLUMN shielded_at INTEGER;
CREATE INDEX IF NOT EXISTS idx_plugins_shielded ON plugins (shielded, updated_at);
