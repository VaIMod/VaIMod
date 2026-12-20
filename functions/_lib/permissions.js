// 细粒度权限目录与解析引擎（v65）
// - PERMISSIONS：160 项权限（AIGC 社区式分组），key 为 `域.动作` / `域.子域.动作`
// - 基础角色（users.role）默认权限集；security_admin 为系统唯一根账号（通配 `*`）
// - 自定义身份组（DB_RBAC.role_groups）授予额外权限；用户级覆盖（permission_overrides）可单独 allow / deny
// - 有效权限 = 角色默认 ∪ 已分配身份组 − deny 覆盖（allow 覆盖可加回）
// - KV_RBAC 缓存身份组表（带版本号失效）；成员关系走 D1 主键查询，撤销即时生效
import { getAuth } from './auth.js';

// ---------------------------------------------------------------------------
// 分组元信息
// ---------------------------------------------------------------------------
export const PERMISSION_GROUPS = [
  { id: 'core', label: '后台基础', desc: '进入管理后台与概览', color: 'blue' },
  { id: 'plugin', label: '插件内容', desc: '插件投稿、编辑、版本与分发', color: 'blue' },
  { id: 'moderation', label: '插件审核', desc: '审核队列与上下架、屏蔽回收站', color: 'amber' },
  { id: 'rating', label: '评价互动', desc: '插件评价、回复与精选', color: 'green' },
  { id: 'media', label: '媒体素材', desc: '图片上传、素材库与配额', color: 'purple' },
  { id: 'announcement', label: '公告', desc: '集市公告与全站广播', color: 'amber' },
  { id: 'banner', label: '首页 Banner', desc: '官网首页轮播位', color: 'purple' },
  { id: 'medal', label: '勋章成就', desc: '勋章定义与授予', color: 'gold' },
  { id: 'user', label: '用户管理', desc: '账号、角色、封禁与会话', color: 'red' },
  { id: 'role', label: '身份组与权限', desc: '自定义权限组、成员分配与授权码', color: 'red' },
  { id: 'security', label: '安全策略', desc: '人机验证、会话与站点安全开关', color: 'red' },
  { id: 'audit', label: '审计与数据', desc: '审计日志、统计与数据导入导出', color: 'gray' },
  { id: 'system', label: '系统运维', desc: '系统设置、缓存、配额与日志', color: 'gray' },
  { id: 'community', label: '社区与 AIGC', desc: '社区内容、创作者与 AIGC 能力（社区化扩展）', color: 'cyan' },
];

/** 列表：key / label / group / desc */
export const PERMISSIONS = [
  // ---- core（3）----
  { key: 'admin.access', label: '进入管理后台', group: 'core', desc: '允许登录管理后台（主站 AC 与 VMACP）' },
  { key: 'admin.dashboard.view', label: '查看概览', group: 'core', desc: '查看仪表盘统计与近期动态' },
  { key: 'admin.dashboard.export', label: '导出概览数据', group: 'core', desc: '导出统计与趋势数据' },

  // ---- plugin（18）----
  { key: 'plugin.view', label: '查看插件列表与详情', group: 'plugin' },
  { key: 'plugin.create', label: '投稿新插件', group: 'plugin' },
  { key: 'plugin.edit.own', label: '编辑自己的插件', group: 'plugin' },
  { key: 'plugin.edit.any', label: '编辑任意插件', group: 'plugin' },
  { key: 'plugin.delete.own', label: '删除自己的未上线插件', group: 'plugin' },
  { key: 'plugin.delete.any', label: '彻底删除任意插件', group: 'plugin' },
  { key: 'plugin.publish', label: '直接上线插件（免审核）', group: 'plugin' },
  { key: 'plugin.unpublish', label: '下架自己的插件', group: 'plugin' },
  { key: 'plugin.resubmit', label: '重新提交审核', group: 'plugin' },
  { key: 'plugin.version.view', label: '查看历史版本', group: 'plugin' },
  { key: 'plugin.version.rollback', label: '回滚历史版本', group: 'plugin' },
  { key: 'plugin.category.manage', label: '管理插件分类', group: 'plugin' },
  { key: 'plugin.tag.manage', label: '管理插件标签库', group: 'plugin' },
  { key: 'plugin.featured.manage', label: '管理推荐 / 精选位', group: 'plugin' },
  { key: 'plugin.quota.exempt', label: '忽略投稿数量配额', group: 'plugin' },
  { key: 'plugin.transfer', label: '转让插件归属', group: 'plugin' },
  { key: 'plugin.source.view', label: '查看插件源码', group: 'plugin' },
  { key: 'plugin.scan.rescan', label: '重新触发源码扫描', group: 'plugin' },

  // ---- moderation（12）----
  { key: 'moderation.view', label: '查看审核队列', group: 'moderation' },
  { key: 'moderation.approve', label: '通过审核', group: 'moderation' },
  { key: 'moderation.reject', label: '驳回投稿', group: 'moderation' },
  { key: 'moderation.offline', label: '下架插件', group: 'moderation' },
  { key: 'moderation.online', label: '重新上架插件', group: 'moderation' },
  { key: 'moderation.block', label: '屏蔽插件（回收站）', group: 'moderation' },
  { key: 'moderation.restore', label: '恢复被屏蔽插件', group: 'moderation' },
  { key: 'moderation.batch', label: '批量审核操作', group: 'moderation' },
  { key: 'moderation.claim', label: '认领审核任务', group: 'moderation' },
  { key: 'moderation.assign', label: '分配审核任务', group: 'moderation' },
  { key: 'moderation.self.approve', label: '审核自己的作品', group: 'moderation', desc: '跳过「不能审核自己上传的插件」限制' },
  { key: 'moderation.appeal.handle', label: '处理审核申诉', group: 'moderation' },

  // ---- rating（12）----
  { key: 'rating.view', label: '查看评价列表', group: 'rating' },
  { key: 'rating.create', label: '发表评价', group: 'rating' },
  { key: 'rating.edit.own', label: '修改自己的评价', group: 'rating' },
  { key: 'rating.delete.own', label: '删除自己的评价', group: 'rating' },
  { key: 'rating.delete.any', label: '删除任意评价', group: 'rating' },
  { key: 'rating.reply', label: '回复自己插件的评价', group: 'rating' },
  { key: 'rating.reply.any', label: '以官方身份回复任意评价', group: 'rating' },
  { key: 'rating.reply.clear', label: '清除评价回复', group: 'rating' },
  { key: 'rating.pin', label: '置顶评价', group: 'rating' },
  { key: 'rating.feature', label: '精选评价', group: 'rating' },
  { key: 'rating.report.handle', label: '处理评价举报', group: 'rating' },
  { key: 'rating.lock', label: '锁定评价区', group: 'rating' },

  // ---- media（11）----
  { key: 'media.upload.own', label: '上传自己的素材', group: 'media' },
  { key: 'media.delete.own', label: '删除自己的素材', group: 'media' },
  { key: 'media.view.any', label: '查看全站素材库', group: 'media' },
  { key: 'media.delete.any', label: '删除任意素材', group: 'media' },
  { key: 'media.library.manage', label: '管理官方素材库', group: 'media' },
  { key: 'media.cleanup', label: '清理孤儿素材', group: 'media' },
  { key: 'media.quota.exempt', label: '忽略素材容量配额', group: 'media' },
  { key: 'media.icon.manage', label: '管理站点图标', group: 'media' },
  { key: 'media.cover.manage', label: '管理封面图', group: 'media' },
  { key: 'media.screenshot.manage', label: '管理截图画廊', group: 'media' },
  { key: 'media.moderation', label: '审核投稿图片', group: 'media' },

  // ---- announcement（7）----
  { key: 'announcement.view', label: '查看公告', group: 'announcement' },
  { key: 'announcement.create', label: '发布公告', group: 'announcement' },
  { key: 'announcement.update', label: '编辑公告', group: 'announcement' },
  { key: 'announcement.delete', label: '删除公告', group: 'announcement' },
  { key: 'announcement.pin', label: '置顶公告', group: 'announcement' },
  { key: 'announcement.expire.manage', label: '管理公告过期时间', group: 'announcement' },
  { key: 'announcement.broadcast', label: '全站弹窗广播', group: 'announcement' },

  // ---- banner（7）----
  { key: 'banner.view', label: '查看首页 Banner', group: 'banner' },
  { key: 'banner.create', label: '新建 Banner', group: 'banner' },
  { key: 'banner.update', label: '编辑 Banner', group: 'banner' },
  { key: 'banner.delete', label: '删除 Banner', group: 'banner' },
  { key: 'banner.reorder', label: '调整 Banner 顺序', group: 'banner' },
  { key: 'banner.schedule', label: '定时上下线', group: 'banner' },
  { key: 'banner.target', label: '定向投放 Banner', group: 'banner' },

  // ---- medal（8）----
  { key: 'medal.view', label: '查看勋章', group: 'medal' },
  { key: 'medal.create', label: '新建勋章', group: 'medal' },
  { key: 'medal.update', label: '编辑勋章', group: 'medal' },
  { key: 'medal.delete', label: '删除勋章', group: 'medal' },
  { key: 'medal.grant', label: '授予勋章', group: 'medal' },
  { key: 'medal.revoke', label: '撤销勋章', group: 'medal' },
  { key: 'medal.rarity.manage', label: '管理稀有度与排序', group: 'medal' },
  { key: 'medal.feature', label: '精选勋章展示', group: 'medal' },

  // ---- user（16）----
  { key: 'user.view', label: '查看用户列表', group: 'user' },
  { key: 'user.search', label: '搜索用户', group: 'user' },
  { key: 'user.profile.edit.any', label: '编辑任意用户资料', group: 'user' },
  { key: 'user.role.assign', label: '调整用户基础角色', group: 'user' },
  { key: 'user.ban', label: '封禁用户', group: 'user' },
  { key: 'user.unban', label: '解除封禁', group: 'user' },
  { key: 'user.ban.exempt', label: '免疫封禁', group: 'user', desc: '持有该权限的账号不会被封禁' },
  { key: 'user.session.list', label: '查看用户会话', group: 'user' },
  { key: 'user.session.revoke', label: '下线用户会话', group: 'user' },
  { key: 'user.email.view', label: '查看完整邮箱', group: 'user' },
  { key: 'user.export', label: '导出用户数据', group: 'user' },
  { key: 'user.note.write', label: '写入管理员备注', group: 'user' },
  { key: 'user.verified.toggle', label: '设置认证标识', group: 'user' },
  { key: 'user.level.adjust', label: '调整用户等级', group: 'user' },
  { key: 'user.mute', label: '禁言用户', group: 'user' },
  { key: 'user.force.rename', label: '强制修改用户名', group: 'user' },

  // ---- role（15）----
  { key: 'role.group.view', label: '查看身份组', group: 'role' },
  { key: 'role.group.create', label: '创建身份组', group: 'role' },
  { key: 'role.group.update', label: '编辑身份组', group: 'role' },
  { key: 'role.group.delete', label: '删除身份组', group: 'role' },
  { key: 'role.group.permission.edit', label: '修改身份组权限', group: 'role' },
  { key: 'role.group.assign', label: '给用户分配身份组', group: 'role' },
  { key: 'role.group.unassign', label: '移除用户身份组', group: 'role' },
  { key: 'role.group.copy', label: '复制身份组', group: 'role' },
  { key: 'role.group.export', label: '导出身份组配置', group: 'role' },
  { key: 'role.group.import', label: '导入身份组配置', group: 'role' },
  { key: 'role.group.code.create', label: '生成授权码', group: 'role' },
  { key: 'role.group.code.revoke', label: '撤销授权码', group: 'role' },
  { key: 'role.override.set', label: '设置用户级权限覆盖', group: 'role' },
  { key: 'role.override.clear', label: '清除用户级权限覆盖', group: 'role' },
  { key: 'role.group.system.manage', label: '管理内置身份组', group: 'role' },

  // ---- security（9）----
  { key: 'security.settings.view', label: '查看安全策略', group: 'security' },
  { key: 'security.settings.update', label: '修改安全策略', group: 'security' },
  { key: 'security.turnstile.toggle', label: '开关人机验证', group: 'security' },
  { key: 'security.ip.block', label: '管理 IP 黑白名单', group: 'security' },
  { key: 'security.session.force_logout', label: '全站强制下线', group: 'security' },
  { key: 'security.invite.toggle', label: '开关注册邀请', group: 'security' },
  { key: 'security.maintenance.toggle', label: '切换维护模式', group: 'security' },
  { key: 'security.login.alert', label: '管理登录告警', group: 'security' },
  { key: 'security.password.policy', label: '修改密码策略', group: 'security' },

  // ---- audit（9）----
  { key: 'audit.view', label: '查看审计日志', group: 'audit' },
  { key: 'audit.export', label: '导出审计日志', group: 'audit' },
  { key: 'audit.retention', label: '管理日志保留期', group: 'audit' },
  { key: 'audit.sensitive.view', label: '查看敏感操作明细', group: 'audit' },
  { key: 'stats.overview', label: '查看统计数据', group: 'audit' },
  { key: 'stats.export', label: '导出统计数据', group: 'audit' },
  { key: 'data.content.export', label: '导出内容数据', group: 'audit' },
  { key: 'data.content.import', label: '导入内容数据', group: 'audit' },
  { key: 'data.purge', label: '清空回收站数据', group: 'audit' },

  // ---- system（11）----
  { key: 'system.settings.view', label: '查看系统设置', group: 'system' },
  { key: 'system.settings.update', label: '修改系统设置', group: 'system' },
  { key: 'system.feature.toggle', label: '管理功能开关', group: 'system' },
  { key: 'system.cache.purge', label: '清理站点缓存', group: 'system' },
  { key: 'system.kv.inspect', label: '查看 KV 状态', group: 'system' },
  { key: 'system.db.inspect', label: '查看数据库状态', group: 'system' },
  { key: 'system.notice.broadcast', label: '发布系统通知', group: 'system' },
  { key: 'system.webhook.manage', label: '管理 Webhook', group: 'system' },
  { key: 'system.token.manage', label: '管理 API 令牌', group: 'system' },
  { key: 'system.logs.view', label: '查看运行日志', group: 'system' },
  { key: 'system.quota.manage', label: '管理资源配额', group: 'system' },

  // ---- community（22）----
  { key: 'community.feed.view', label: '查看社区内容流', group: 'community' },
  { key: 'community.post.create', label: '发布社区帖子', group: 'community' },
  { key: 'community.post.edit.own', label: '编辑自己的帖子', group: 'community' },
  { key: 'community.post.delete.any', label: '删除任意帖子', group: 'community' },
  { key: 'community.post.pin', label: '置顶帖子', group: 'community' },
  { key: 'community.post.feature', label: '精选 / 推荐帖子', group: 'community' },
  { key: 'community.topic.create', label: '创建话题', group: 'community' },
  { key: 'community.topic.manage', label: '管理话题', group: 'community' },
  { key: 'community.comment.moderate', label: '管理社区评论', group: 'community' },
  { key: 'community.report.view', label: '查看举报', group: 'community' },
  { key: 'community.report.handle', label: '处理举报', group: 'community' },
  { key: 'community.creator.verify', label: '认证创作者', group: 'community' },
  { key: 'community.creator.level', label: '调整创作者等级', group: 'community' },
  { key: 'community.event.create', label: '发起社区活动', group: 'community' },
  { key: 'community.event.manage', label: '管理社区活动', group: 'community' },
  { key: 'community.collection.manage', label: '管理合集 / 收藏夹', group: 'community' },
  { key: 'community.aigc.generate', label: '使用 AIGC 生成能力', group: 'community' },
  { key: 'community.aigc.model.manage', label: '管理 AIGC 模型', group: 'community' },
  { key: 'community.aigc.prompt.review', label: '审核 AIGC 提示词', group: 'community' },
  { key: 'community.aigc.asset.export', label: '导出 AIGC 素材', group: 'community' },
  { key: 'community.aigc.content.review', label: '审核 AIGC 内容', group: 'community' },
  { key: 'community.asset.market', label: '管理素材交易市场', group: 'community' },
];

export const PERMISSION_MAP = new Map(PERMISSIONS.map((p) => [p.key, p]));
export const ALL_PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);
const ALL_KEY_SET = new Set(ALL_PERMISSION_KEYS);

export function isKnownPerm(key) {
  return ALL_KEY_SET.has(key);
}

export function permLabel(key) {
  if (key === '*') return '全部权限';
  return PERMISSION_MAP.get(key)?.label || key;
}

// ---------------------------------------------------------------------------
// 基础角色默认权限
// ---------------------------------------------------------------------------
const DEV_DEFAULT = [
  'plugin.create',
  'plugin.edit.own',
  'plugin.delete.own',
  'plugin.unpublish',
  'plugin.resubmit',
  'plugin.version.view',
  'plugin.source.view',
  'media.upload.own',
  'media.delete.own',
  'rating.create',
  'rating.edit.own',
  'rating.delete.own',
  'rating.reply',
  'community.feed.view',
  'community.post.create',
  'community.post.edit.own',
  'community.aigc.generate',
  'community.aigc.asset.export',
];

const ADMIN_DEFAULT = [
  ...DEV_DEFAULT,
  'admin.access',
  'admin.dashboard.view',
  'plugin.view',
  'plugin.edit.any',
  'plugin.version.rollback',
  'plugin.scan.rescan',
  'plugin.tag.manage',
  'moderation.view',
  'moderation.approve',
  'moderation.reject',
  'moderation.offline',
  'moderation.online',
  'moderation.block',
  'moderation.restore',
  'moderation.batch',
  'moderation.claim',
  'moderation.appeal.handle',
  'rating.view',
  'rating.delete.any',
  'rating.reply.any',
  'rating.reply.clear',
  'rating.report.handle',
  'media.view.any',
  'media.delete.any',
  'media.library.manage',
  'media.moderation',
  'announcement.view',
  'announcement.create',
  'announcement.update',
  'announcement.delete',
  'banner.view',
  'banner.create',
  'banner.update',
  'banner.delete',
  'medal.view',
  'medal.grant',
  'medal.revoke',
  'user.view',
  'user.search',
  'user.session.list',
  'user.verified.toggle',
  'user.note.write',
  'role.group.view',
  'security.settings.view',
  'audit.view',
  'stats.overview',
  'community.feed.view',
  'community.post.create',
  'community.post.edit.own',
  'community.post.delete.any',
  'community.comment.moderate',
  'community.report.view',
  'community.report.handle',
  'community.aigc.content.review',
];

const SUPER_DEFAULT = [
  ...ADMIN_DEFAULT,
  'admin.dashboard.export',
  'plugin.delete.any',
  'plugin.category.manage',
  'plugin.featured.manage',
  'plugin.quota.exempt',
  'plugin.transfer',
  'moderation.assign',
  'rating.pin',
  'rating.feature',
  'rating.lock',
  'media.cleanup',
  'media.icon.manage',
  'media.cover.manage',
  'media.screenshot.manage',
  'announcement.pin',
  'announcement.expire.manage',
  'announcement.broadcast',
  'banner.reorder',
  'banner.schedule',
  'banner.target',
  'medal.create',
  'medal.update',
  'medal.delete',
  'medal.rarity.manage',
  'medal.feature',
  'user.profile.edit.any',
  'user.role.assign',
  'user.ban',
  'user.unban',
  'user.session.revoke',
  'user.email.view',
  'user.export',
  'user.level.adjust',
  'user.mute',
  'user.force.rename',
  'role.group.create',
  'role.group.update',
  'role.group.delete',
  'role.group.permission.edit',
  'role.group.assign',
  'role.group.unassign',
  'role.group.copy',
  'role.group.export',
  'role.group.import',
  'role.group.code.create',
  'role.group.code.revoke',
  'role.override.set',
  'role.override.clear',
  'security.settings.update',
  'security.turnstile.toggle',
  'security.session.force_logout',
  'audit.export',
  'audit.sensitive.view',
  'stats.export',
  'data.content.export',
  'system.settings.view',
  'system.cache.purge',
  'system.db.inspect',
  'community.post.pin',
  'community.post.feature',
  'community.topic.create',
  'community.topic.manage',
  'community.creator.verify',
  'community.creator.level',
  'community.event.create',
  'community.aigc.prompt.review',
];

export const ROLE_PERMS = {
  developer: DEV_DEFAULT,
  admin: ADMIN_DEFAULT,
  super_admin: SUPER_DEFAULT,
  security_admin: ['*'],
};

export const ROLE_CATALOG = [
  { id: 'developer', label: '开发者', desc: '普通投稿者：投稿插件、上传素材、发表评价' },
  { id: 'admin', label: '管理员', desc: '审核插件、管理评价/媒体/公告/Banner/勋章与用户查看' },
  { id: 'super_admin', label: '超级管理员', desc: '管理员 + 用户角色/封禁、身份组管理、安全策略' },
  { id: 'security_admin', label: '安全策略管理员', desc: '系统唯一根账号，拥有全部权限' },
];

// ---------------------------------------------------------------------------
// 身份组模板（创建时可一键套用；不落库，按需复制成新身份组）
// ---------------------------------------------------------------------------
export const GROUP_TEMPLATES = [
  {
    id: 'tpl_moderator',
    name: '插件审核员',
    description: '负责审核插件投稿与上下架，不含删除与用户管理',
    color: 'amber',
    permissions: [
      'admin.access',
      'admin.dashboard.view',
      'plugin.view',
      'plugin.version.view',
      'moderation.view',
      'moderation.approve',
      'moderation.reject',
      'moderation.offline',
      'moderation.online',
      'moderation.block',
      'moderation.restore',
      'moderation.claim',
      'moderation.appeal.handle',
    ],
  },
  {
    id: 'tpl_community',
    name: '社区版主',
    description: '管理社区帖子、话题、评论与举报',
    color: 'cyan',
    permissions: [
      'admin.access',
      'community.feed.view',
      'community.post.create',
      'community.post.delete.any',
      'community.post.pin',
      'community.post.feature',
      'community.topic.create',
      'community.topic.manage',
      'community.comment.moderate',
      'community.report.view',
      'community.report.handle',
      'community.creator.verify',
    ],
  },
  {
    id: 'tpl_editor',
    name: '内容运营',
    description: '管理公告、首页 Banner 与勋章授予',
    color: 'purple',
    permissions: [
      'admin.access',
      'announcement.view',
      'announcement.create',
      'announcement.update',
      'announcement.delete',
      'banner.view',
      'banner.create',
      'banner.update',
      'banner.delete',
      'banner.reorder',
      'medal.view',
      'medal.grant',
      'medal.revoke',
    ],
  },
  {
    id: 'tpl_analyst',
    name: '数据观察员',
    description: '只读查看统计、审计日志与插件列表',
    color: 'gray',
    permissions: ['admin.access', 'admin.dashboard.view', 'stats.overview', 'plugin.view', 'audit.view', 'user.view'],
  },
  {
    id: 'tpl_aigc',
    name: 'AIGC 创作者',
    description: '开放 AIGC 生成、导出资材与作品投稿能力',
    color: 'green',
    permissions: [
      'plugin.create',
      'plugin.edit.own',
      'plugin.resubmit',
      'media.upload.own',
      'community.feed.view',
      'community.post.create',
      'community.aigc.generate',
      'community.aigc.asset.export',
    ],
  },
  {
    id: 'tpl_auditor',
    name: '安全审计员',
    description: '查看安全策略与审计日志（不含修改）',
    color: 'red',
    permissions: ['admin.access', 'security.settings.view', 'audit.view', 'audit.sensitive.view', 'user.view', 'user.session.list'],
  },
];

// ---------------------------------------------------------------------------
// 匹配与展开
// ---------------------------------------------------------------------------

/** 检查权限条目列表（可含 `*` / `前缀.*`）是否覆盖 key */
export function permAllows(perms, key) {
  if (!perms) return false;
  if (perms instanceof Set) {
    if (perms.has('*') || perms.has(key)) return true;
    for (const p of perms) {
      if (typeof p === 'string' && p.endsWith('.*') && key.startsWith(p.slice(0, -1))) return true;
    }
    return false;
  }
  if (Array.isArray(perms)) {
    if (perms.includes('*') || perms.includes(key)) return true;
    for (const p of perms) {
      if (typeof p === 'string' && p.endsWith('.*') && key.startsWith(p.slice(0, -1))) return true;
    }
  }
  return false;
}

/** 把权限条目（含通配）展开成目录内的精确 key 列表（去重、保序） */
export function expandPermList(entries) {
  const out = new Set();
  for (const raw of entries || []) {
    const p = String(raw || '').trim();
    if (!p) continue;
    if (p === '*') {
      for (const k of ALL_PERMISSION_KEYS) out.add(k);
    } else if (p.endsWith('.*')) {
      const pre = p.slice(0, -1);
      for (const k of ALL_PERMISSION_KEYS) if (k.startsWith(pre)) out.add(k);
    } else if (ALL_KEY_SET.has(p)) {
      out.add(p);
    }
  }
  return [...out];
}

/** 校验并清洗身份组权限数组（去重；未知权限丢弃；支持 `域.*`） */
export function cleanPermList(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const v of arr) {
    const p = String(v || '').trim().slice(0, 64);
    if (!p) continue;
    if (p === '*') continue; // 通配全部只能属于根账号，不允许写进身份组
    if (p.endsWith('.*')) {
      const pre = p.slice(0, -1);
      if (ALL_PERMISSION_KEYS.some((k) => k.startsWith(pre))) out.push(p);
    } else if (ALL_KEY_SET.has(p)) {
      out.push(p);
    }
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------
// 身份组表（D1 DB_RBAC，KV_RBAC 带版本缓存）
// ---------------------------------------------------------------------------
const CACHE_TTL = 60;

export function rbacDb(env) {
  return env.DB_RBAC || null;
}

export function kvRbac(env) {
  return env.KV_RBAC || env.KV || null;
}

export function kvInvite(env) {
  return env.KV_INVITE || env.KV || null;
}

async function rbacVersion(env) {
  try {
    const kv = kvRbac(env);
    if (!kv) return '0';
    const v = await kv.get('rbac:ver');
    return v || '0';
  } catch {
    return '0';
  }
}

/** 权限数据变更后递增版本，使身份组缓存失效 */
export async function bumpRbacCache(env) {
  try {
    const kv = kvRbac(env);
    if (!kv) return;
    const next = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    await kv.put('rbac:ver', next);
  } catch {
    /* 缓存失效失败不影响主流程 */
  }
}

function parseGroupRow(row) {
  let permissions = [];
  try {
    const a = JSON.parse(row.permissions || '[]');
    if (Array.isArray(a)) permissions = cleanPermList(a);
  } catch {
    permissions = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    color: row.color || 'blue',
    badge: row.badge || '',
    permissions,
    priority: Number(row.priority || 0),
    isSystem: !!row.is_system,
    createdBy: row.created_by || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

/** 读取全部身份组（KV_RBAC 缓存，带版本号；无 DB_RBAC 时返回空表） */
export async function listGroups(env, { fresh = false } = {}) {
  const db = rbacDb(env);
  if (!db) return [];
  const kv = kvRbac(env);
  const ver = await rbacVersion(env);
  const key = `rbac:groups:${ver}`;
  if (!fresh && kv) {
    try {
      const cached = await kv.get(key, 'json');
      if (Array.isArray(cached)) return cached;
    } catch {
      /* ignore */
    }
  }
  const rows = await db.prepare('SELECT * FROM role_groups ORDER BY priority DESC, created_at ASC LIMIT 500').all();
  const list = (rows.results || []).map(parseGroupRow);
  if (kv) {
    try {
      await kv.put(key, JSON.stringify(list), { expirationTtl: CACHE_TTL });
    } catch {
      /* ignore */
    }
  }
  return list;
}

export async function getGroup(env, id) {
  const list = await listGroups(env);
  return list.find((g) => g.id === id) || null;
}

// ---------------------------------------------------------------------------
// 有效权限解析
// ---------------------------------------------------------------------------

/**
 * 解析用户有效权限：
 *   基础角色默认 ∪ 已分配（未过期）身份组权限 ± 用户级覆盖
 * @returns {{ wildcard: boolean, permissions: string[], groups: Array<{id,name,color,badge,permissions?:string[]}>, overrides: Array<{key,effect,reason}> }}
 */
export async function resolvePermissions(env, user) {
  if (!user) return { wildcard: false, permissions: [], groups: [], overrides: [] };
  const role = String(user.role || 'developer');
  if (role === 'security_admin') {
    return { wildcard: true, permissions: ALL_PERMISSION_KEYS.slice(), groups: [], overrides: [] };
  }
  const base = new Set(expandPermList(ROLE_PERMS[role] || ROLE_PERMS.developer));
  const groups = [];
  const overrides = [];
  const db = rbacDb(env);
  if (db) {
    try {
      const now = Math.floor(Date.now() / 1000);
      const rows = await db
        .prepare('SELECT group_id, expires_at, note FROM user_role_groups WHERE user_id = ?')
        .bind(user.id)
        .all();
      const assignments = (rows.results || []).filter((r) => !r.expires_at || Number(r.expires_at) > now);
      if (assignments.length) {
        const all = await listGroups(env);
        const gmap = new Map(all.map((g) => [g.id, g]));
        for (const a of assignments) {
          const g = gmap.get(a.group_id);
          if (!g) continue;
          groups.push({
            id: g.id,
            name: g.name,
            color: g.color,
            badge: g.badge,
            expiresAt: a.expires_at || null,
            note: a.note || '',
          });
          for (const k of expandPermList(g.permissions)) base.add(k);
        }
      }
    } catch {
      /* 身份组查询失败时退化为角色默认权限，不影响登录 */
    }
    try {
      const orows = await db.prepare('SELECT perm_key, effect, reason FROM permission_overrides WHERE user_id = ?').bind(user.id).all();
      for (const o of orows.results || []) {
        const key = String(o.perm_key || '');
        if (!ALL_KEY_SET.has(key)) continue;
        overrides.push({ key, effect: o.effect === 'deny' ? 'deny' : 'allow', reason: o.reason || '' });
        if (o.effect === 'deny') base.delete(key);
        else base.add(key);
      }
    } catch {
      /* ignore */
    }
  }
  const permissions = ALL_PERMISSION_KEYS.filter((k) => base.has(k));
  return { wildcard: false, permissions, groups, overrides };
}

/** 在已解析的权限结果上判断 */
export function can(grant, key) {
  if (!grant) return false;
  if (grant.wildcard) return true;
  const set = grant.perms instanceof Set ? grant.perms : new Set(grant.permissions || []);
  return permAllows(set, key);
}

/**
 * 路由守卫：要求登录且持有指定权限（或任一权限，传数组时）
 * @param {object} env
 * @param {Request} request
 * @param {string|string[]} perm 单个权限 key 或候选 key 数组（任一满足即可）
 * @param {{ web?: boolean }} opts
 */
export async function requirePerm(env, request, perm, opts = {}) {
  const { ApiError } = await import('./http.js');
  const auth = await getAuth(env, request);
  if (!auth) throw new ApiError(401, '请先登录', 'UNAUTHENTICATED');
  const grant = await resolvePermissions(env, auth.user);
  auth.grant = grant;
  auth.perms = new Set(grant.permissions);
  auth.wildcard = grant.wildcard;
  if (opts.web && auth.client !== 'web') {
    throw new ApiError(403, '该操作仅限网页端登录会话执行', 'WEB_SESSION_ONLY');
  }
  const list = Array.isArray(perm) ? perm : [perm];
  const ok = list.some((k) => permAllows(auth.perms, k) || grant.wildcard);
  if (!ok) {
    const need = list.map(permLabel).join(' / ');
    throw new ApiError(403, `权限不足：需要「${need}」权限`, 'PERMISSION_DENIED', {
      permission: list[0],
      permissions: list,
    });
  }
  return auth;
}

/** 无异常版本：判断用户是否拥有某权限（用于条件分支） */
export async function userCan(env, user, perm) {
  if (!user) return false;
  const grant = await resolvePermissions(env, user);
  return can(grant, perm);
}
