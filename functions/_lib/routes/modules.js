// 管理后台扩展模块路由（v67）——挂载在 /PM/api/admin/modules/* 下
// 存储：Dev 账户 D1 vaimod-modules（db: 'modules'）/ vaimod-community + vaimod-community-ext，经 workers/dev-store 网关访问。
// 模块：文档与帮助(content) / 积分激励(game) / 通知私信(notify) / 客服工单(support) / 开放平台(integration)
//       / 开发者工具(developer) / 数据分析(analytics) / 系统运维(system) / 社区管理(community)
import { ApiError, ok, readJson, assertSameSite, cleanString, parseIntRange } from '../http.js';
import { audit } from '../auth.js';
import { rateLimit, randomId, randomToken, validateHttpsUrl } from '../security.js';
import { can, requirePerm } from '../permissions.js';
import { devStoreCall, devStoreStatus } from '../devstore.js';
import { mainDb, contentDb, mediaDb, auditDb, kvCache } from '../db.js';
import { scanPluginCode } from '../plugins.js';

const nowSec = () => Math.floor(Date.now() / 1000);

// ---------------- Dev 存储节点查询 ----------------

async function dsQuery(env, db, sql, params = [], mode = 'all') {
  const r = await devStoreCall(env, '/d1', { body: { db, sql, params, mode }, timeoutMs: 6000 });
  if (!r.ok) {
    if (r.configured === false) throw new ApiError(503, 'Dev 存储节点未配置（缺少 DEV_STORE_TOKEN）', 'DEV_STORE_UNCONFIGURED');
    throw new ApiError(502, 'Dev 存储节点暂不可用，请稍后重试', 'DEV_STORE_UNAVAILABLE', { detail: r.error || 'unknown' });
  }
  if (mode === 'all') return r.results || [];
  if (mode === 'first') return r.result ?? null;
  return r.meta || {};
}

async function dsTry(env, db, sql, params = [], mode = 'all') {
  try {
    return await dsQuery(env, db, sql, params, mode);
  } catch {
    return mode === 'all' ? [] : null;
  }
}

async function dsCount(env, db, table, where = '', params = []) {
  const row = await dsQuery(env, db, `SELECT COUNT(*) AS n FROM ${table}${where ? ` WHERE ${where}` : ''}`, params, 'first');
  return Number((row && row.n) || 0);
}

async function kvGet(env, ns, key, fallback = null) {
  const r = await devStoreCall(env, '/kv/get', { body: { ns, key } });
  if (!r.ok || r.value === null || r.value === undefined) return fallback;
  try {
    return JSON.parse(r.value);
  } catch {
    return fallback;
  }
}

async function kvPut(env, ns, key, value) {
  const r = await devStoreCall(env, '/kv/put', { body: { ns, key, value: JSON.stringify(value) } });
  if (!r.ok) throw new ApiError(502, 'Dev 存储节点写入失败', 'DEV_STORE_UNAVAILABLE', { detail: r.error || 'unknown' });
  return true;
}

function safeJson(raw, fallback) {
  if (raw && typeof raw === 'object') return raw;
  try {
    const v = JSON.parse(raw);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

async function modRate(env, request, bucket = 'admin-modules', limit = 300) {
  await rateLimit(env, request, bucket, limit, 3600);
}

function mustWeb(ctx) {
  assertSameSite(ctx.request, ctx.url, ctx.env);
}

// ---------------- 通用 CRUD 资源 ----------------

function parseField(key, spec, raw) {
  if (spec.type === 'int') {
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      if (spec.def !== undefined) return spec.def;
      throw new ApiError(400, `字段 ${key} 必须是数字`, 'VALIDATION');
    }
    const v = Math.trunc(n);
    const min = spec.min ?? -1e9;
    const max = spec.max ?? 1e9;
    if (v < min || v > max) throw new ApiError(400, `字段 ${key} 超出范围（${min} ~ ${max}）`, 'VALIDATION');
    return v;
  }
  if (spec.type === 'bool') return raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;
  if (spec.type === 'list') {
    let arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (typeof raw === 'string') arr = raw.split(/[,，\n]/);
    const maxItems = spec.max || 20;
    const out = [];
    for (const item of arr) {
      const s = cleanString(String(item ?? ''), spec.itemMax || 60);
      if (s && !out.includes(s)) out.push(s);
      if (out.length >= maxItems) break;
    }
    return JSON.stringify(out);
  }
  if (spec.type === 'enum') {
    const v = String(raw ?? '');
    if (!spec.values.includes(v)) throw new ApiError(400, `字段 ${key} 取值不合法`, 'VALIDATION');
    return v;
  }
  if (spec.type === 'json') {
    let v = raw;
    if (typeof v === 'string') v = safeJson(v, undefined);
    if (v === undefined || v === null) v = spec.def ?? {};
    const s = JSON.stringify(v);
    if (s.length > (spec.max || 20000)) throw new ApiError(400, `字段 ${key} 过大`, 'VALIDATION');
    return s;
  }
  const s = cleanString(String(raw ?? ''), spec.max || 200, { trim: spec.trim !== false });
  if (spec.required && !s) throw new ApiError(400, `缺少必填字段：${spec.label || key}`, 'VALIDATION');
  return s;
}

function buildCols(res, body, { partial }) {
  const cols = {};
  for (const [key, spec] of Object.entries(res.fields)) {
    if (partial && !(key in body)) continue;
    const raw = body[key];
    if (raw === undefined) {
      if (spec.required) throw new ApiError(400, `缺少必填字段：${spec.label || key}`, 'VALIDATION');
      cols[key] = parseField(key, spec, spec.def);
    } else {
      cols[key] = parseField(key, spec, raw);
    }
  }
  return cols;
}

function serializeRow(res, row) {
  const out = { ...row };
  for (const [key, spec] of Object.entries(res.fields)) {
    if (!(key in out)) continue;
    if (spec.type === 'list') out[key] = safeJson(out[key], []);
    else if (spec.type === 'bool') out[key] = !!out[key];
    else if (spec.type === 'json') out[key] = safeJson(out[key], {});
  }
  return out;
}

const RESOURCES = {
  docs: {
    db: 'modules', table: 'docs_articles', idPrefix: 'doc_', audit: 'content.doc', label: 'title',
    perms: { view: 'content.doc.view', create: 'content.doc.create', update: 'content.doc.edit', delete: 'content.doc.delete' },
    search: ['title', 'summary', 'category', 'tags'], filters: ['status', 'category'],
    order: 'pinned DESC, sort ASC, updated_at DESC',
    fields: {
      title: { max: 160, required: true, label: '标题' },
      slug: { max: 80 },
      category: { max: 30, def: 'guide' },
      summary: { max: 400 },
      body: { max: 30000, trim: false },
      tags: { type: 'list', max: 12 },
      status: { type: 'enum', values: ['draft', 'published', 'archived'], def: 'draft' },
      pinned: { type: 'bool', def: 0 },
      sort: { type: 'int', min: -9999, max: 9999, def: 0 },
      author: { max: 60 },
    },
    onCreate(cols, auth) {
      if (!cols.author) cols.author = auth.user.username || '';
      if (cols.status === 'published') cols.published_at = nowSec();
    },
    onUpdate(cols) {
      if (cols.status === 'published' && cols.published_at === undefined) cols.published_at = nowSec();
      if (cols.status === 'draft') cols.published_at = null;
    },
  },

  tasks: {
    db: 'modules', table: 'game_tasks', idPrefix: 'task_', audit: 'game.task', label: 'title',
    perms: { view: 'game.task.view', create: 'game.task.create', update: 'game.task.edit', delete: 'game.task.delete' },
    search: ['title', 'description', 'kind'], filters: ['status', 'kind'], order: 'sort ASC, created_at DESC',
    fields: {
      title: { max: 120, required: true, label: '任务名称' },
      description: { max: 1000 },
      kind: { type: 'enum', values: ['daily', 'weekly', 'once', 'achievement'], def: 'daily' },
      reward_points: { type: 'int', min: 0, max: 100000, def: 0 },
      reward_exp: { type: 'int', min: 0, max: 100000, def: 0 },
      status: { type: 'enum', values: ['active', 'paused'], def: 'active' },
      sort: { type: 'int', min: -9999, max: 9999, def: 0 },
    },
  },

  shop: {
    db: 'modules', table: 'game_shop_items', idPrefix: 'shop_', audit: 'game.shop', label: 'name',
    perms: { view: 'game.shop.view', create: 'game.shop.item.manage', update: 'game.shop.item.manage', delete: 'game.shop.item.manage' },
    search: ['name', 'description'], filters: ['status'], order: 'sort ASC, created_at DESC',
    fields: {
      name: { max: 100, required: true, label: '商品名称' },
      description: { max: 800 },
      cost_points: { type: 'int', min: 0, max: 1000000, def: 0 },
      stock: { type: 'int', min: -1, max: 1000000, def: -1 },
      icon: { max: 200 },
      status: { type: 'enum', values: ['on', 'off'], def: 'on' },
      sort: { type: 'int', min: -9999, max: 9999, def: 0 },
    },
  },

  rules: {
    db: 'modules', table: 'game_point_rules', idPrefix: 'rule_', audit: 'game.point.rule', label: 'action',
    perms: { view: 'game.point.view', create: 'game.point.rule.manage', update: 'game.point.rule.manage', delete: 'game.point.rule.manage' },
    search: ['action', 'label'], filters: [], order: 'action ASC', stamps: ['updated_at'],
    fields: {
      action: { max: 60, required: true, label: '行为标识' },
      label: { max: 80 },
      points: { type: 'int', min: -100000, max: 100000, def: 0 },
      enabled: { type: 'bool', def: 1 },
    },
  },

  templates: {
    db: 'modules', table: 'notify_templates', idPrefix: 'tpl_', audit: 'notify.template', label: 'name',
    perms: { view: 'notify.template.manage', create: 'notify.template.manage', update: 'notify.template.manage', delete: 'notify.template.manage' },
    search: ['name', 'event', 'title'], filters: [], order: 'updated_at DESC',
    fields: {
      name: { max: 80, required: true, label: '模板名称' },
      channel: { type: 'enum', values: ['inapp'], def: 'inapp' },
      event: { max: 60 },
      title: { max: 160 },
      body: { max: 4000, trim: false },
      enabled: { type: 'bool', def: 1 },
    },
  },

  messages: {
    db: 'modules', table: 'notify_messages', idPrefix: 'msg_', audit: 'notify.message', label: 'title',
    perms: { view: 'notify.inbox.view', create: 'notify.send', update: 'notify.send', delete: 'notify.delete' },
    search: ['title', 'body'], filters: ['audience', 'status'], order: 'created_at DESC', hasUpdatedAt: false,
    fields: {
      title: { max: 160, required: true, label: '标题' },
      body: { max: 4000, trim: false },
      audience: { type: 'enum', values: ['all', 'admins', 'role', 'user'], def: 'all' },
      target: { max: 60 },
      channel: { type: 'enum', values: ['inapp'], def: 'inapp' },
      status: { type: 'enum', values: ['sent', 'draft'], def: 'sent' },
      delivered: { type: 'int', min: 0, max: 100000000, def: 0 },
    },
    onCreate(cols, auth) {
      cols.created_by = auth.user.username || '';
    },
  },

  canned: {
    db: 'modules', table: 'support_canned', idPrefix: 'canned_', audit: 'support.canned', label: 'title',
    perms: { view: 'support.ticket.view', create: 'support.ticket.canned', update: 'support.ticket.canned', delete: 'support.ticket.canned' },
    search: ['title', 'body', 'category'], filters: ['category'], order: 'created_at DESC', hasUpdatedAt: false,
    fields: {
      title: { max: 100, required: true, label: '标题' },
      body: { max: 4000, required: true, trim: false, label: '回复内容' },
      category: { max: 40, def: 'general' },
    },
  },

  apps: {
    db: 'modules', table: 'integration_apps', idPrefix: 'app_', audit: 'integration.app', label: 'name',
    perms: { view: 'integration.app.view', create: 'integration.app.create', update: 'integration.app.edit', delete: 'integration.app.delete' },
    search: ['name', 'description', 'owner', 'client_id'], filters: ['status'], order: 'created_at DESC',
    fields: {
      name: { max: 80, required: true, label: '应用名称' },
      description: { max: 500 },
      owner: { max: 80 },
      redirect_uri: { max: 300 },
      scopes: { type: 'list', max: 20 },
      status: { type: 'enum', values: ['active', 'disabled', 'pending'], def: 'active' },
    },
    onCreate(cols, auth) {
      cols.client_id = 'vm_' + randomToken(10);
      cols.client_secret = 'vms_' + randomToken(20);
      if (!cols.owner) cols.owner = auth.user.username || '';
    },
    mapRow(row, auth) {
      const out = { ...row };
      if (!can(auth.grant, 'integration.app.secret')) out.client_secret = '••••••••';
      return out;
    },
  },

  webhooks: {
    db: 'modules', table: 'integration_webhooks', idPrefix: 'wh_', audit: 'integration.webhook', label: 'name',
    perms: { view: 'integration.app.view', create: 'integration.webhook.create', update: 'integration.webhook.edit', delete: 'integration.webhook.delete' },
    search: ['name', 'url', 'app_id'], filters: ['status', 'app_id'], order: 'created_at DESC', hasUpdatedAt: false,
    fields: {
      app_id: { max: 40 },
      name: { max: 80, required: true, label: 'Webhook 名称' },
      url: { max: 300, required: true, label: '回调地址' },
      events: { type: 'list', max: 20 },
      status: { type: 'enum', values: ['active', 'disabled'], def: 'active' },
    },
    onCreate(cols) {
      if (!cols.secret) cols.secret = 'whsec_' + randomToken(16);
    },
  },

  apikeys: {
    db: 'modules', table: 'integration_api_keys', idPrefix: 'key_', audit: 'integration.apikey', label: 'name',
    perms: { view: 'integration.app.view', create: 'integration.api.key.create', update: 'integration.api.key.create', delete: 'integration.api.key.revoke' },
    search: ['name', 'prefix'], filters: ['status'], order: 'created_at DESC', hasUpdatedAt: false,
    fields: {
      name: { max: 80, required: true, label: 'Key 名称' },
      scopes: { type: 'list', max: 20 },
      status: { type: 'enum', values: ['active', 'revoked'], def: 'active' },
    },
    onCreate(cols) {
      cols.prefix = 'vmk_' + randomToken(4);
      cols.secret = 'vmk_' + randomToken(20);
    },
  },

  devtokens: {
    db: 'modules', table: 'developer_tokens', idPrefix: 'dev_', audit: 'developer.token', label: 'name',
    perms: { view: 'developer.api.key', create: 'developer.api.key', update: 'developer.api.key', delete: 'developer.api.key.revoke' },
    createPerm: (body) => (body && body.kind === 'cli' ? 'developer.cli.token' : 'developer.api.key'),
    search: ['name', 'prefix'], filters: ['kind', 'status'], order: 'created_at DESC', hasUpdatedAt: false,
    fields: {
      name: { max: 80, required: true, label: '令牌名称' },
      kind: { type: 'enum', values: ['cli', 'api'], def: 'cli' },
      scopes: { type: 'list', max: 20 },
      status: { type: 'enum', values: ['active', 'revoked'], def: 'active' },
    },
    onCreate(cols) {
      const prefix = cols.kind === 'cli' ? 'vmcli_' : 'vmdk_';
      cols.prefix = prefix + randomToken(3);
      cols.token = prefix + randomToken(20);
    },
  },

  ptemplates: {
    db: 'modules', table: 'developer_templates', idPrefix: 'ptpl_', audit: 'developer.template', label: 'name',
    perms: { view: 'developer.plugin.template', create: 'developer.plugin.template', update: 'developer.plugin.template', delete: 'developer.plugin.template' },
    search: ['name', 'description', 'category'], filters: ['category'], order: 'created_at ASC',
    fields: {
      name: { max: 80, required: true, label: '模板名称' },
      description: { max: 500 },
      category: { max: 40, def: 'basic' },
      files: { type: 'json', max: 20000, def: {} },
    },
  },

  reports: {
    db: 'modules', table: 'analytics_reports', idPrefix: 'rpt_', audit: 'analytics.report', label: 'name',
    perms: { view: 'analytics.report.view', create: 'analytics.report.create', update: 'analytics.report.create', delete: 'analytics.report.create' },
    search: ['name', 'metric'], filters: ['metric'], order: 'created_at DESC', hasUpdatedAt: false,
    fields: {
      name: { max: 100, required: true, label: '报表名称' },
      metric: { type: 'enum', values: ['overview', 'users', 'plugins', 'community', 'audit'], def: 'overview' },
      range_days: { type: 'int', min: 1, max: 90, def: 14 },
      filters: { type: 'json', max: 4000, def: {} },
    },
    onCreate(cols, auth) {
      cols.created_by = auth.user.username || '';
    },
  },

  notes: {
    db: 'modules', table: 'system_notes', idPrefix: 'note_', audit: 'system.note', label: 'title',
    perms: { view: 'system.logs.view', create: 'system.settings.update', update: 'system.settings.update', delete: 'system.settings.update' },
    search: ['title', 'body'], filters: ['level'], order: 'created_at DESC', hasUpdatedAt: false,
    fields: {
      level: { type: 'enum', values: ['info', 'warn', 'critical'], def: 'info' },
      title: { max: 120, required: true, label: '标题' },
      body: { max: 2000, trim: false },
    },
    onCreate(cols, auth) {
      cols.created_by = auth.user.username || '';
    },
  },

  topics: {
    db: 'ext', table: 'community_topics', idPrefix: 'topic_', audit: 'community.topic', label: 'name',
    perms: { view: 'community.feed.view', create: 'community.topic.manage', update: 'community.topic.manage', delete: 'community.topic.manage' },
    search: ['name', 'slug', 'description'], filters: ['status'], order: 'post_count DESC, created_at ASC',
    fields: {
      slug: { max: 40, required: true, label: '标识 slug' },
      name: { max: 60, required: true, label: '话题名称' },
      description: { max: 300 },
      color: { max: 20, def: 'blue' },
      icon: { max: 20 },
      status: { type: 'enum', values: ['active', 'hidden'], def: 'active' },
    },
    onCreate(cols, auth) {
      cols.created_by = auth.user.id || '';
    },
  },

  cevents: {
    db: 'ext', table: 'community_events', idPrefix: 'cev_', audit: 'community.event', label: 'title',
    perms: { view: 'community.event.manage', create: 'community.event.manage', update: 'community.event.manage', delete: 'community.event.delete' },
    search: ['title', 'summary', 'location'], filters: ['status', 'mode'], order: 'starts_at DESC',
    fields: {
      title: { max: 120, required: true, label: '活动标题' },
      summary: { max: 500 },
      cover: { max: 300 },
      location: { max: 120 },
      mode: { type: 'enum', values: ['online', 'offline', 'hybrid'], def: 'online' },
      starts_at: { type: 'int', min: 0, max: 4102444800, def: 0 },
      ends_at: { type: 'int', min: 0, max: 4102444800, def: 0 },
      enroll_deadline: { type: 'int', min: 0, max: 4102444800, def: 0 },
      max_enroll: { type: 'int', min: 0, max: 1000000, def: 0 },
      status: { type: 'enum', values: ['draft', 'published', 'canceled', 'ended'], def: 'draft' },
    },
    onCreate(cols, auth) {
      cols.created_by = auth.user.id || '';
    },
  },
};

async function listResource(ctx, res) {
  const { env, request } = ctx;
  const auth = await requirePerm(env, request, res.perms.view);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const q = cleanString(sp.get('q') || '', 80);
  const where = [];
  const params = [];
  if (q && res.search && res.search.length) {
    where.push('(' + res.search.map((c) => `${c} LIKE ?`).join(' OR ') + ')');
    for (let i = 0; i < res.search.length; i++) params.push(`%${q}%`);
  }
  for (const f of res.filters || []) {
    const v = cleanString(sp.get(f) || '', 60);
    if (v) {
      where.push(`${f} = ?`);
      params.push(v);
    }
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const totalRow = await dsQuery(env, res.db, `SELECT COUNT(*) AS n FROM ${res.table}${whereSql}`, params, 'first');
  const rows = await dsQuery(
    env,
    res.db,
    `SELECT * FROM ${res.table}${whereSql} ORDER BY ${res.order} LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  const items = rows.map((row) => {
    const out = serializeRow(res, row);
    return res.mapRow ? res.mapRow(out, auth) : out;
  });
  return ok({ items, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function createResource(ctx, name, res) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const body = await readJson(request, res.maxBody || 120_000);
  const perm = typeof res.createPerm === 'function' ? res.createPerm(body) : res.perms.create;
  const auth = await requirePerm(env, request, perm, { web: true });
  await modRate(env, request);
  const cols = buildCols(res, body, { partial: false });
  const now = nowSec();
  cols.id = randomId(res.idPrefix);
  const stamps = res.stamps || (res.hasUpdatedAt === false ? ['created_at'] : ['created_at', 'updated_at']);
  for (const s of stamps) cols[s] = now;
  if (res.onCreate) res.onCreate(cols, auth, env);
  const keys = Object.keys(cols);
  await dsQuery(
    env,
    res.db,
    `INSERT INTO ${res.table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    keys.map((k) => cols[k]),
    'run',
  );
  await audit(env, request, auth.user.id, `${res.audit}.create`, res.table, cols.id, String(cols[res.label] || cols.id).slice(0, 120));
  return ok({ id: cols.id, item: res.mapRow ? res.mapRow(serializeRow(res, cols), auth) : serializeRow(res, cols) });
}

async function updateResource(ctx, name, res, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const body = await readJson(request, res.maxBody || 120_000);
  const auth = await requirePerm(env, request, res.perms.update, { web: true });
  await modRate(env, request);
  const cols = buildCols(res, body, { partial: true });
  if (!Object.keys(cols).length) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  const targetId = String(id || '').slice(0, 120);
  const row = await dsQuery(env, res.db, `SELECT * FROM ${res.table} WHERE id = ?`, [targetId], 'first');
  if (!row) throw new ApiError(404, '记录不存在', 'NOT_FOUND');
  if (res.hasUpdatedAt !== false) cols.updated_at = nowSec();
  if (res.onUpdate) res.onUpdate(cols, auth, row);
  const keys = Object.keys(cols);
  await dsQuery(
    env,
    res.db,
    `UPDATE ${res.table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
    [...keys.map((k) => cols[k]), targetId],
    'run',
  );
  const label = String((res.label && (cols[res.label] || row[res.label])) || targetId).slice(0, 120);
  await audit(env, request, auth.user.id, `${res.audit}.update`, res.table, targetId, label);
  return ok({ id: targetId });
}

async function deleteResource(ctx, name, res, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, res.perms.delete, { web: true });
  await modRate(env, request);
  const targetId = String(id || '').slice(0, 120);
  const row = await dsQuery(env, res.db, `SELECT * FROM ${res.table} WHERE id = ?`, [targetId], 'first');
  if (!row) throw new ApiError(404, '记录不存在', 'NOT_FOUND');
  await dsQuery(env, res.db, `DELETE FROM ${res.table} WHERE id = ?`, [targetId], 'run');
  await audit(env, request, auth.user.id, `${res.audit}.delete`, res.table, targetId, String(row[res.label] || targetId).slice(0, 120));
  return ok({ id: targetId });
}

// ---------------- 社区管理 ----------------

async function communityOverview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['community.feed.view', 'community.post.view', 'community.stats.view', 'community.report.view']);
  const [posts, hidden, comments, reports, appeals, creatorPending, worksPending, events, topics] = await Promise.all([
    dsCount(env, 'community', 'community_posts'),
    dsCount(env, 'community', 'community_posts', "status = 'hidden'"),
    dsCount(env, 'community', 'community_comments'),
    dsCount(env, 'ext', 'community_reports', "status = 'open'"),
    dsCount(env, 'ext', 'community_appeals', "status = 'open'"),
    dsCount(env, 'ext', 'community_creator_apps', "status = 'pending'"),
    dsCount(env, 'ext', 'community_works', "status = 'pending'"),
    dsCount(env, 'ext', 'community_events'),
    dsCount(env, 'ext', 'community_topics'),
  ]);
  return ok({ posts, hidden, comments, reports, appeals, creatorPending, worksPending, events, topics });
}

async function communityPosts(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['community.post.view', 'community.feed.view', 'community.stats.view']);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const q = cleanString(sp.get('q') || '', 80);
  const status = cleanString(sp.get('status') || '', 20);
  const where = [];
  const params = [];
  if (q) {
    where.push('(title LIKE ? OR body LIKE ? OR author_name LIKE ? OR category LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const totalRow = await dsQuery(env, 'community', `SELECT COUNT(*) AS n FROM community_posts${whereSql}`, params, 'first');
  const rows = await dsQuery(
    env,
    'community',
    `SELECT id, author_id, author_name, title, body, category, tags, pinned, locked, status, likes, comments, views, created_at, updated_at FROM community_posts${whereSql} ORDER BY pinned DESC, created_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  const items = rows.map((r) => ({
    id: r.id,
    authorId: r.author_id,
    authorName: r.author_name,
    title: r.title,
    body: r.body,
    category: r.category,
    tags: safeJson(r.tags, []),
    pinned: !!r.pinned,
    locked: !!r.locked,
    status: r.status,
    likes: Number(r.likes || 0),
    comments: Number(r.comments || 0),
    views: Number(r.views || 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
  return ok({ items, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

const POST_ACTIONS = {
  pin: { perms: ['community.post.pin'], set: 'pinned = 1', label: '置顶帖子' },
  unpin: { perms: ['community.post.pin'], set: 'pinned = 0', label: '取消置顶' },
  lock: { perms: ['community.post.lock'], set: 'locked = 1', label: '锁定帖子' },
  unlock: { perms: ['community.post.unlock'], set: 'locked = 0', label: '解锁帖子' },
  hide: { perms: ['community.post.hide'], set: "status = 'hidden'", label: '隐藏帖子' },
  restore: { perms: ['community.post.restore'], set: "status = 'published'", label: '恢复帖子' },
  delete: { perms: ['community.post.delete.any'], set: "status = 'deleted'", label: '删除帖子' },
  feature: { perms: ['community.post.feature'], set: 'pinned = 1', label: '精选帖子' },
  approve: { perms: ['community.post.restore', 'community.post.pin'], set: "status = 'published'", label: '通过帖子' },
};

async function communityPostAction(ctx, id, action) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const def = POST_ACTIONS[action];
  if (!def) throw new ApiError(400, '不支持的操作', 'BAD_ACTION');
  const auth = await requirePerm(env, request, def.perms, { web: true });
  await modRate(env, request);
  const pid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'community', 'SELECT id, title, status FROM community_posts WHERE id = ?', [pid], 'first');
  if (!row) throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  await dsQuery(env, 'community', `UPDATE community_posts SET ${def.set}, updated_at = ? WHERE id = ?`, [nowSec(), pid], 'run');
  await audit(env, request, auth.user.id, `community.post.${action}`, 'community_post', pid, String(row.title || pid).slice(0, 100));
  return ok({ id: pid, action });
}

async function communityComments(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['community.comment.moderate', 'community.post.view', 'community.stats.view']);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const q = cleanString(sp.get('q') || '', 80);
  const where = [];
  const params = [];
  if (q) {
    where.push('(body LIKE ? OR author_name LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const totalRow = await dsQuery(env, 'community', `SELECT COUNT(*) AS n FROM community_comments${whereSql}`, params, 'first');
  const rows = await dsQuery(
    env,
    'community',
    `SELECT id, post_id, author_id, author_name, body, parent_id, likes, status, created_at FROM community_comments${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  const items = rows.map((r) => ({
    id: r.id,
    postId: r.post_id,
    authorName: r.author_name,
    body: r.body,
    likes: Number(r.likes || 0),
    status: r.status,
    createdAt: r.created_at,
  }));
  return ok({ items, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function communityCommentDelete(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'community.comment.delete.any', { web: true });
  await modRate(env, request);
  const cid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'community', 'SELECT id, body FROM community_comments WHERE id = ?', [cid], 'first');
  if (!row) throw new ApiError(404, '评论不存在', 'NOT_FOUND');
  await dsQuery(env, 'community', "UPDATE community_comments SET status = 'deleted' WHERE id = ?", [cid], 'run');
  await audit(env, request, auth.user.id, 'community.comment.delete', 'community_comment', cid, String(row.body || cid).slice(0, 80));
  return ok({ id: cid });
}

async function communityReports(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['community.report.view', 'community.post.view', 'community.stats.view']);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const status = cleanString(sp.get('status') || '', 20);
  const where = status ? ' WHERE status = ?' : '';
  const params = status ? [status] : [];
  const totalRow = await dsQuery(env, 'ext', `SELECT COUNT(*) AS n FROM community_reports${where}`, params, 'first');
  const rows = await dsQuery(env, 'ext', `SELECT * FROM community_reports${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  return ok({ items: rows, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function communityReportAction(ctx, id, action) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const map = {
    assign: { perm: 'community.report.assign', status: 'assigned' },
    resolve: { perm: 'community.report.handle', status: 'resolved' },
    dismiss: { perm: 'community.report.dismiss', status: 'dismissed' },
  };
  const def = map[action];
  if (!def) throw new ApiError(400, '不支持的操作', 'BAD_ACTION');
  const auth = await requirePerm(env, request, def.perm, { web: true });
  await modRate(env, request);
  const body = await readJson(request, 5000).catch(() => ({}));
  const rid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'ext', 'SELECT * FROM community_reports WHERE id = ?', [rid], 'first');
  if (!row) throw new ApiError(404, '举报不存在', 'NOT_FOUND');
  const resolution = cleanString(String(body.resolution || body.note || ''), 300);
  const handledBy = action === 'assign' ? cleanString(String(body.assignee || auth.user.username || ''), 60) : auth.user.username || auth.user.id;
  await dsQuery(
    env,
    'ext',
    'UPDATE community_reports SET status = ?, handled_by = ?, handled_at = ?, resolution = ? WHERE id = ?',
    [def.status, handledBy, nowSec(), resolution || row.resolution || '', rid],
    'run',
  );
  await audit(env, request, auth.user.id, `community.report.${action}`, 'community_report', rid, `${row.target_type || ''}:${row.target_id || ''} ${resolution}`.trim().slice(0, 160));
  return ok({ id: rid, status: def.status });
}

async function communityAppeals(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['community.appeal.handle', 'community.stats.view']);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const status = cleanString(sp.get('status') || '', 20);
  const where = status ? ' WHERE status = ?' : '';
  const params = status ? [status] : [];
  const totalRow = await dsQuery(env, 'ext', `SELECT COUNT(*) AS n FROM community_appeals${where}`, params, 'first');
  const rows = await dsQuery(env, 'ext', `SELECT * FROM community_appeals${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  return ok({ items: rows, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function communityAppealAction(ctx, id, action) {
  const { env, request } = ctx;
  mustWeb(ctx);
  if (action !== 'approve' && action !== 'reject') throw new ApiError(400, '不支持的操作', 'BAD_ACTION');
  const auth = await requirePerm(env, request, 'community.appeal.handle', { web: true });
  await modRate(env, request);
  const body = await readJson(request, 5000).catch(() => ({}));
  const aid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'ext', 'SELECT * FROM community_appeals WHERE id = ?', [aid], 'first');
  if (!row) throw new ApiError(404, '申诉不存在', 'NOT_FOUND');
  const status = action === 'approve' ? 'approved' : 'rejected';
  const resolution = cleanString(String(body.resolution || body.note || ''), 300);
  await dsQuery(env, 'ext', 'UPDATE community_appeals SET status = ?, handled_by = ?, handled_at = ?, resolution = ? WHERE id = ?', [status, auth.user.username || auth.user.id, nowSec(), resolution, aid], 'run');
  if (status === 'approved' && row.target_type === 'post' && row.target_id) {
    await dsQuery(env, 'community', "UPDATE community_posts SET status = 'published', updated_at = ? WHERE id = ?", [nowSec(), String(row.target_id)], 'run').catch(() => {});
  }
  await audit(env, request, auth.user.id, `community.appeal.${action}`, 'community_appeal', aid, resolution || String(row.reason || '').slice(0, 120));
  return ok({ id: aid, status });
}

async function communityCreatorApps(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['community.creator.verify', 'community.stats.view']);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const status = cleanString(sp.get('status') || '', 20);
  const where = status ? ' WHERE status = ?' : '';
  const params = status ? [status] : [];
  const totalRow = await dsQuery(env, 'ext', `SELECT COUNT(*) AS n FROM community_creator_apps${where}`, params, 'first');
  const rows = await dsQuery(env, 'ext', `SELECT * FROM community_creator_apps${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  return ok({ items: rows.map((r) => ({ ...r, portfolio: safeJson(r.portfolio, []) })), total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function communityCreatorAction(ctx, id, action) {
  const { env, request } = ctx;
  mustWeb(ctx);
  if (action !== 'approve' && action !== 'reject') throw new ApiError(400, '不支持的操作', 'BAD_ACTION');
  const auth = await requirePerm(env, request, 'community.creator.verify', { web: true });
  await modRate(env, request);
  const body = await readJson(request, 5000).catch(() => ({}));
  const cid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'ext', 'SELECT * FROM community_creator_apps WHERE id = ?', [cid], 'first');
  if (!row) throw new ApiError(404, '申请不存在', 'NOT_FOUND');
  const status = action === 'approve' ? 'approved' : 'rejected';
  const note = cleanString(String(body.note || ''), 300);
  await dsQuery(env, 'ext', 'UPDATE community_creator_apps SET status = ?, reviewed_by = ?, reviewed_at = ?, note = ? WHERE id = ?', [status, auth.user.username || auth.user.id, nowSec(), note, cid], 'run');
  await audit(env, request, auth.user.id, `community.creator.${action}`, 'community_creator_app', cid, `${row.username || row.user_id || cid}${note ? ` | ${note}` : ''}`.slice(0, 160));
  return ok({ id: cid, status });
}

async function communityWorks(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['community.work.review', 'community.post.view', 'community.stats.view']);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const q = cleanString(sp.get('q') || '', 80);
  const status = cleanString(sp.get('status') || '', 20);
  const where = [];
  const params = [];
  if (q) {
    where.push('(title LIKE ? OR author_name LIKE ? OR summary LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const totalRow = await dsQuery(env, 'ext', `SELECT COUNT(*) AS n FROM community_works${whereSql}`, params, 'first');
  const rows = await dsQuery(env, 'ext', `SELECT * FROM community_works${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const items = rows.map((r) => ({ ...r, tags: safeJson(r.tags, []) }));
  return ok({ items, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function communityWorkAction(ctx, id, action) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const map = {
    feature: { perms: ['community.work.feature'], set: 'featured = 1', label: '精选作品' },
    unfeature: { perms: ['community.work.feature'], set: 'featured = 0', label: '取消精选' },
    approve: { perms: ['community.work.review'], set: "status = 'published'", label: '通过作品' },
    hide: { perms: ['community.work.review'], set: "status = 'hidden'", label: '隐藏作品' },
    delete: { perms: ['community.work.delete.any'], set: "status = 'deleted'", label: '删除作品' },
  };
  const def = map[action];
  if (!def) throw new ApiError(400, '不支持的操作', 'BAD_ACTION');
  const auth = await requirePerm(env, request, def.perms, { web: true });
  await modRate(env, request);
  const wid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'ext', 'SELECT * FROM community_works WHERE id = ?', [wid], 'first');
  if (!row) throw new ApiError(404, '作品不存在', 'NOT_FOUND');
  await dsQuery(env, 'ext', `UPDATE community_works SET ${def.set}, updated_at = ? WHERE id = ?`, [nowSec(), wid], 'run');
  await audit(env, request, auth.user.id, `community.work.${action}`, 'community_work', wid, String(row.title || wid).slice(0, 100));
  return ok({ id: wid, action });
}

// ---------------- 积分与激励 ----------------

async function gameOverview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['game.point.view', 'game.task.view', 'game.shop.view', 'game.level.view']);
  const [tasks, shop, users, sumRow, logs] = await Promise.all([
    dsCount(env, 'modules', 'game_tasks', "status = 'active'"),
    dsCount(env, 'modules', 'game_shop_items', "status = 'on'"),
    dsCount(env, 'modules', 'game_user_points'),
    dsTry(env, 'modules', 'SELECT COALESCE(SUM(points), 0) AS n FROM game_user_points', [], 'first'),
    dsCount(env, 'modules', 'game_point_logs'),
  ]);
  return ok({ tasks, shop, pointUsers: users, pointsTotal: Number((sumRow && sumRow.n) || 0), logs });
}

async function gamePointsLogs(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'game.point.view');
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const q = cleanString(sp.get('q') || '', 80);
  const where = q ? ' WHERE (username LIKE ? OR reason LIKE ? OR actor LIKE ?)' : '';
  const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const totalRow = await dsQuery(env, 'modules', `SELECT COUNT(*) AS n FROM game_point_logs${where}`, params, 'first');
  const rows = await dsQuery(env, 'modules', `SELECT * FROM game_point_logs${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const items = rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    username: r.username,
    delta: Number(r.delta || 0),
    balanceAfter: Number(r.balance_after || 0),
    reason: r.reason,
    actor: r.actor,
    createdAt: r.created_at,
  }));
  return ok({ items, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function gameLeaderboard(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['game.point.view', 'game.level.view', 'game.shop.order.view']);
  const limit = parseIntRange(ctx.url.searchParams.get('limit'), 20, 1, 100);
  const rows = await dsQuery(env, 'modules', 'SELECT user_id, username, points, exp, updated_at FROM game_user_points ORDER BY points DESC, exp DESC LIMIT ?', [limit]);
  return ok({ items: rows.map((r, i) => ({ rank: i + 1, userId: r.user_id, username: r.username, points: Number(r.points || 0), exp: Number(r.exp || 0), updatedAt: r.updated_at })) });
}

async function gameAdjustPoints(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'game.point.adjust', { web: true });
  await modRate(env, request);
  const body = await readJson(request, 8000);
  const delta = Math.trunc(Number(body.delta));
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 1000000) throw new ApiError(400, '积分变动值不合法（不能为 0，且绝对值 ≤ 1000000）', 'VALIDATION');
  const reason = cleanString(String(body.reason || ''), 200);
  if (reason.length < 2) throw new ApiError(400, '请填写调整原因', 'VALIDATION');
  const db = mainDb(env);
  let user = null;
  if (body.userId) user = await db.prepare('SELECT id, username FROM users WHERE id = ?').bind(String(body.userId).slice(0, 80)).first();
  else {
    const uname = cleanString(String(body.username || ''), 40).replace(/^@/, '');
    if (!uname) throw new ApiError(400, '请填写用户名或用户 ID', 'VALIDATION');
    user = await db.prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE').bind(uname).first();
  }
  if (!user) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  const cur = await dsQuery(env, 'modules', 'SELECT points, exp FROM game_user_points WHERE user_id = ?', [user.id], 'first');
  const before = Number((cur && cur.points) || 0);
  const exp = Number((cur && cur.exp) || 0);
  const after = before + delta;
  if (after < 0) throw new ApiError(400, `积分不足：当前 ${before}，无法扣减 ${Math.abs(delta)}`, 'INSUFFICIENT_POINTS');
  const now = nowSec();
  await dsQuery(env, 'modules', 'INSERT OR REPLACE INTO game_user_points (user_id, username, points, exp, updated_at) VALUES (?, ?, ?, ?, ?)', [user.id, user.username, after, exp, now], 'run');
  const logId = randomId('pt_');
  await dsQuery(
    env,
    'modules',
    'INSERT INTO game_point_logs (id, user_id, username, delta, balance_after, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [logId, user.id, user.username, delta, after, reason, auth.user.username || auth.user.id, now],
    'run',
  );
  await audit(env, request, auth.user.id, 'game.point.adjust', 'user', user.id, `${user.username} ${delta > 0 ? '+' : ''}${delta} → ${after} | ${reason}`);
  return ok({ id: logId, userId: user.id, username: user.username, delta, balance: after });
}

// ---------------- 通知与私信 ----------------

async function notifySend(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, ['notify.broadcast', 'notify.send'], { web: true });
  await modRate(env, request);
  const body = await readJson(request, 30000);
  const title = cleanString(String(body.title || ''), 160);
  if (!title) throw new ApiError(400, '请填写通知标题', 'VALIDATION');
  const content = cleanString(String(body.body || ''), 4000, { trim: false });
  const audience = ['all', 'admins', 'role', 'user'].includes(body.audience) ? body.audience : 'all';
  if (body.channel !== undefined && body.channel !== null && body.channel !== '' && body.channel !== 'inapp') {
    throw new ApiError(400, '目前仅支持站内通知渠道', 'UNSUPPORTED_CHANNEL');
  }
  const channel = 'inapp';
  const db = mainDb(env);
  let target = '';
  let delivered = 0;
  let targetUserId = '';
  if (audience === 'all') {
    if (!can(auth.grant, 'notify.broadcast')) throw new ApiError(403, '权限不足：需要「全站广播通知」权限', 'PERMISSION_DENIED', { permission: 'notify.broadcast' });
    const row = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE banned = 0').first();
    delivered = Number((row && row.n) || 0);
  } else if (audience === 'admins') {
    if (!can(auth.grant, 'notify.broadcast')) throw new ApiError(403, '权限不足：需要「全站广播通知」权限', 'PERMISSION_DENIED', { permission: 'notify.broadcast' });
    const row = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role IN ('admin','super_admin','security_admin') AND banned = 0").first();
    delivered = Number((row && row.n) || 0);
  } else if (audience === 'role') {
    if (!can(auth.grant, 'notify.broadcast')) throw new ApiError(403, '权限不足：需要「全站广播通知」权限', 'PERMISSION_DENIED', { permission: 'notify.broadcast' });
    const role = ['developer', 'admin', 'super_admin', 'security_admin'].includes(body.target) ? body.target : '';
    if (!role) throw new ApiError(400, '请选择目标角色（developer / admin / super_admin / security_admin）', 'VALIDATION');
    target = role;
    const row = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE role = ? AND banned = 0').bind(role).first();
    delivered = Number((row && row.n) || 0);
  } else {
    const uname = cleanString(String(body.target || ''), 40).replace(/^@/, '');
    if (!uname) throw new ApiError(400, '请填写目标用户名', 'VALIDATION');
    const user = await db.prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE').bind(uname).first();
    if (!user) throw new ApiError(404, '目标用户不存在', 'NOT_FOUND');
    target = user.username;
    targetUserId = user.id;
    delivered = 1;
  }
  const now = nowSec();
  const id = randomId('msg_');
  await dsQuery(
    env,
    'modules',
    'INSERT INTO notify_messages (id, title, body, audience, target, channel, status, created_by, delivered, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, title, content, audience, target, channel, 'sent', auth.user.username || auth.user.id, delivered, now],
    'run',
  );
  if (audience === 'all') {
    await dsQuery(
      env,
      'modules',
      'INSERT INTO notify_inbox (id, message_id, user_id, title, body, read_at, created_at) VALUES (?, ?, \'*\', ?, ?, NULL, ?)',
      [randomId('inbox_'), id, title, content, now],
      'run',
    );
  } else if (audience === 'user') {
    await dsQuery(
      env,
      'modules',
      'INSERT INTO notify_inbox (id, message_id, user_id, title, body, read_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)',
      [randomId('inbox_'), id, targetUserId, title, content, now],
      'run',
    );
  } else {
    const sql = audience === 'role'
      ? 'SELECT id FROM users WHERE role = ? AND banned = 0 LIMIT 500'
      : "SELECT id FROM users WHERE role IN ('admin','super_admin','security_admin') AND banned = 0 LIMIT 500";
    const stmt = audience === 'role' ? db.prepare(sql).bind(target) : db.prepare(sql);
    const list = await stmt.all();
    const ids = ((list && list.results) || []).map((u) => u.id).filter(Boolean);
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const values = chunk.map(() => '(?, ?, ?, ?, ?, NULL, ?)').join(', ');
      const params = [];
      for (const uid of chunk) params.push(randomId('inbox_'), id, uid, title, content, now);
      await dsQuery(
        env,
        'modules',
        `INSERT INTO notify_inbox (id, message_id, user_id, title, body, read_at, created_at) VALUES ${values}`,
        params,
        'run',
      );
    }
  }
  await audit(env, request, auth.user.id, 'notify.send', 'notify_message', id, `${title} → ${audience}${target ? `:${target}` : ''}（${delivered} 人）`.slice(0, 180));
  return ok({ id, delivered, audience, target, channel });
}

async function notifyInbox(ctx) {
  const { env, request } = ctx;
  const auth = await requirePerm(env, request, 'notify.inbox.view');
  const limit = parseIntRange(ctx.url.searchParams.get('limit'), 20, 1, 50);
  const rows = await dsQuery(env, 'modules', "SELECT * FROM notify_inbox WHERE user_id IN (?, '*') ORDER BY created_at DESC LIMIT ?", [auth.user.id, limit]);
  const unread = await dsQuery(env, 'modules', "SELECT COUNT(*) AS n FROM notify_inbox WHERE user_id IN (?, '*') AND read_at IS NULL", [auth.user.id], 'first');
  return ok({
    items: rows.map((r) => ({ id: r.id, messageId: r.message_id, title: r.title, body: r.body, readAt: r.read_at, createdAt: r.created_at, broadcast: r.user_id === '*' })),
    unread: Number((unread && unread.n) || 0),
  });
}

async function notifyOverview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['notify.stats.view', 'notify.inbox.view', 'notify.template.manage']);
  const [templates, messages, inbox] = await Promise.all([
    dsCount(env, 'modules', 'notify_templates'),
    dsCount(env, 'modules', 'notify_messages'),
    dsTry(env, 'modules', 'SELECT COALESCE(SUM(delivered), 0) AS n FROM notify_messages', [], 'first'),
  ]);
  const tplEnabled = await dsCount(env, 'modules', 'notify_templates', 'enabled = 1');
  return ok({ templates, templatesEnabled: tplEnabled, messages, deliveredTotal: Number((inbox && inbox.n) || 0) });
}

// ---------------- 客服与工单 ----------------

const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

async function loadTicket(env, id) {
  const tid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM support_tickets WHERE id = ?', [tid], 'first');
  if (!row) throw new ApiError(404, '工单不存在', 'NOT_FOUND');
  return row;
}

async function supportOverview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['support.ticket.view', 'support.ticket.create', 'support.feedback.view']);
  const [open, pending, resolved, closed, high, canned] = await Promise.all([
    dsCount(env, 'modules', 'support_tickets', "status = 'open'"),
    dsCount(env, 'modules', 'support_tickets', "status = 'pending'"),
    dsCount(env, 'modules', 'support_tickets', "status = 'resolved'"),
    dsCount(env, 'modules', 'support_tickets', "status = 'closed'"),
    dsCount(env, 'modules', 'support_tickets', "priority IN ('high','urgent') AND status NOT IN ('resolved','closed')"),
    dsCount(env, 'modules', 'support_canned'),
  ]);
  return ok({ open, pending, resolved, closed, high, canned, total: open + pending + resolved + closed });
}

async function supportTickets(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'support.ticket.view');
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 100);
  const q = cleanString(sp.get('q') || '', 80);
  const status = cleanString(sp.get('status') || '', 20);
  const priority = cleanString(sp.get('priority') || '', 20);
  const where = [];
  const params = [];
  if (q) {
    where.push('(subject LIKE ? OR body LIKE ? OR username LIKE ? OR id LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (priority) {
    where.push('priority = ?');
    params.push(priority);
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const totalRow = await dsQuery(env, 'modules', `SELECT COUNT(*) AS n FROM support_tickets${whereSql}`, params, 'first');
  const rows = await dsQuery(
    env,
    'modules',
    `SELECT * FROM support_tickets${whereSql} ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, updated_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  const items = rows.map((r) => ({ ...r, tags: safeJson(r.tags, []) }));
  return ok({ items, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function supportCreateTicket(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'support.ticket.create', { web: true });
  await modRate(env, request);
  const body = await readJson(request, 20000);
  const subject = cleanString(String(body.subject || ''), 140);
  if (!subject) throw new ApiError(400, '请填写工单主题', 'VALIDATION');
  const content = cleanString(String(body.body || ''), 8000, { trim: false });
  const category = cleanString(String(body.category || 'general'), 40) || 'general';
  const priority = PRIORITIES.includes(body.priority) ? body.priority : 'normal';
  let userId = auth.user.id;
  let username = auth.user.username || '';
  if (body.username) {
    const uname = cleanString(String(body.username), 40).replace(/^@/, '');
    const db = mainDb(env);
    const u = await db.prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE').bind(uname).first();
    if (!u) throw new ApiError(404, '提交用户不存在', 'NOT_FOUND');
    userId = u.id;
    username = u.username;
  }
  const now = nowSec();
  const id = randomId('tk_');
  await dsQuery(
    env,
    'modules',
    'INSERT INTO support_tickets (id, user_id, username, subject, body, category, priority, status, assignee, tags, created_at, updated_at, last_reply_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
    [id, userId, username, subject, content, category, priority, 'open', '', '[]', now, now],
    'run',
  );
  await audit(env, request, auth.user.id, 'support.ticket.create', 'support_ticket', id, `${subject}（${priority}）`.slice(0, 140));
  return ok({ id, ticket: { id, subject, priority, status: 'open' } });
}

async function supportTicketDetail(ctx, id) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'support.ticket.view');
  const row = await loadTicket(env, id);
  const replies = await dsQuery(env, 'modules', 'SELECT * FROM support_ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC LIMIT 200', [row.id]);
  return ok({ ticket: { ...row, tags: safeJson(row.tags, []) }, replies });
}

async function supportTicketUpdate(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const body = await readJson(request, 8000).catch(() => ({}));
  const need = [];
  if ('status' in body) need.push('support.ticket.close', 'support.ticket.reopen');
  if ('priority' in body) need.push('support.ticket.priority');
  if ('assignee' in body) need.push('support.ticket.assign');
  if ('tags' in body) need.push('support.ticket.tag');
  if ('category' in body) need.push('support.ticket.reply');
  if (!need.length) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  const auth = await requirePerm(env, request, need, { web: true });
  await modRate(env, request);
  const row = await loadTicket(env, id);
  const sets = [];
  const params = [];
  const detail = [];
  if ('status' in body) {
    const status = ['open', 'pending', 'resolved', 'closed'].includes(body.status) ? body.status : '';
    if (!status) throw new ApiError(400, '工单状态不合法', 'VALIDATION');
    sets.push('status = ?');
    params.push(status);
    detail.push(`状态 ${row.status} → ${status}`);
  }
  if ('priority' in body) {
    if (!PRIORITIES.includes(body.priority)) throw new ApiError(400, '优先级不合法', 'VALIDATION');
    sets.push('priority = ?');
    params.push(body.priority);
    detail.push(`优先级 ${row.priority} → ${body.priority}`);
  }
  if ('assignee' in body) {
    const assignee = cleanString(String(body.assignee || ''), 60);
    sets.push('assignee = ?');
    params.push(assignee);
    detail.push(assignee ? `指派给 ${assignee}` : '取消指派');
  }
  if ('tags' in body) {
    const tags = parseField('tags', { type: 'list', max: 12 }, body.tags);
    sets.push('tags = ?');
    params.push(tags);
    detail.push(`标签 ${safeJson(tags, []).join(',')}`);
  }
  if ('category' in body) {
    sets.push('category = ?');
    params.push(cleanString(String(body.category || 'general'), 40) || 'general');
  }
  sets.push('updated_at = ?');
  params.push(nowSec());
  params.push(row.id);
  await dsQuery(env, 'modules', `UPDATE support_tickets SET ${sets.join(', ')} WHERE id = ?`, params, 'run');
  await audit(env, request, auth.user.id, 'support.ticket.update', 'support_ticket', row.id, `${row.subject} | ${detail.join('；')}`.slice(0, 200));
  return ok({ id: row.id });
}

async function supportTicketReply(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'support.ticket.reply', { web: true });
  await modRate(env, request);
  const body = await readJson(request, 20000);
  const content = cleanString(String(body.body || ''), 8000, { trim: false });
  if (!content) throw new ApiError(400, '回复内容不能为空', 'VALIDATION');
  const row = await loadTicket(env, id);
  const now = nowSec();
  const rid = randomId('tr_');
  const internal = body.internal ? 1 : 0;
  await dsQuery(
    env,
    'modules',
    'INSERT INTO support_ticket_replies (id, ticket_id, author, author_name, body, internal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [rid, row.id, auth.user.id, auth.user.username || auth.user.id, content, internal, now],
    'run',
  );
  const nextStatus = row.status === 'open' ? 'pending' : row.status;
  await dsQuery(env, 'modules', 'UPDATE support_tickets SET updated_at = ?, last_reply_at = ?, status = ? WHERE id = ?', [now, now, nextStatus, row.id], 'run');
  await audit(env, request, auth.user.id, 'support.ticket.reply', 'support_ticket', row.id, `${row.subject}${internal ? '（内部备注）' : ''}`.slice(0, 140));
  return ok({ id: rid });
}

async function supportTicketDelete(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'support.ticket.delete', { web: true });
  await modRate(env, request);
  const row = await loadTicket(env, id);
  await dsQuery(env, 'modules', 'DELETE FROM support_ticket_replies WHERE ticket_id = ?', [row.id], 'run');
  await dsQuery(env, 'modules', 'DELETE FROM support_tickets WHERE id = ?', [row.id], 'run');
  await audit(env, request, auth.user.id, 'support.ticket.delete', 'support_ticket', row.id, String(row.subject || row.id).slice(0, 120));
  return ok({ id: row.id });
}

// ---------------- 开放平台 ----------------

async function postWebhook(url, payload, headers = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'VaIMod-Webhook/1.0', ...headers },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    return { ok: res.ok, status: res.status, ms: Date.now() - started };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - started, error: String((e && e.message) || e).slice(0, 160) };
  }
}

async function integrationOverview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'integration.app.view');
  const [apps, appsActive, webhooks, keys, keysActive] = await Promise.all([
    dsCount(env, 'modules', 'integration_apps'),
    dsCount(env, 'modules', 'integration_apps', "status = 'active'"),
    dsCount(env, 'modules', 'integration_webhooks'),
    dsCount(env, 'modules', 'integration_api_keys'),
    dsCount(env, 'modules', 'integration_api_keys', "status = 'active'"),
  ]);
  return ok({ apps, appsActive, webhooks, keys, keysActive });
}

async function integrationRotateSecret(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'integration.app.secret', { web: true });
  await modRate(env, request);
  const aid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM integration_apps WHERE id = ?', [aid], 'first');
  if (!row) throw new ApiError(404, '应用不存在', 'NOT_FOUND');
  const secret = 'vms_' + randomToken(20);
  await dsQuery(env, 'modules', 'UPDATE integration_apps SET client_secret = ?, updated_at = ? WHERE id = ?', [secret, nowSec(), aid], 'run');
  await audit(env, request, auth.user.id, 'integration.app.secret', 'integration_app', aid, `${row.name} 重置 client_secret`);
  return ok({ id: aid, clientSecret: secret });
}

async function integrationTestWebhook(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'integration.webhook.test', { web: true });
  await modRate(env, request, 'admin-webhook-test', 60);
  const wid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM integration_webhooks WHERE id = ?', [wid], 'first');
  if (!row) throw new ApiError(404, 'Webhook 不存在', 'NOT_FOUND');
  const url = validateHttpsUrl(row.url, { optional: false });
  const result = await postWebhook(
    url,
    { event: 'webhook.ping', webhookId: wid, at: nowSec(), test: true },
    { 'x-vaimod-event': 'webhook.ping', 'x-vaimod-webhook': wid, 'x-vaimod-signature': `sha256=${row.secret || ''}`.slice(0, 64) },
  );
  await dsQuery(env, 'modules', 'UPDATE integration_webhooks SET last_status = ?, last_at = ? WHERE id = ?', [result.status, nowSec(), wid], 'run');
  await audit(env, request, auth.user.id, 'integration.webhook.test', 'integration_webhook', wid, `${row.name} → ${result.status || 'ERR'}`);
  return ok({ id: wid, delivered: result.ok, status: result.status, ms: result.ms, error: result.error || '' });
}

async function integrationRotateKey(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'integration.api.key.create', { web: true });
  await modRate(env, request);
  const kid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM integration_api_keys WHERE id = ?', [kid], 'first');
  if (!row) throw new ApiError(404, 'API Key 不存在', 'NOT_FOUND');
  const secret = 'vmk_' + randomToken(20);
  await dsQuery(env, 'modules', "UPDATE integration_api_keys SET secret = ?, status = 'active' WHERE id = ?", [secret, kid], 'run');
  await audit(env, request, auth.user.id, 'integration.apikey.rotate', 'integration_api_key', kid, row.name);
  return ok({ id: kid, secret });
}

async function integrationRevokeKey(ctx, id) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'integration.api.key.revoke', { web: true });
  await modRate(env, request);
  const kid = String(id || '').slice(0, 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM integration_api_keys WHERE id = ?', [kid], 'first');
  if (!row) throw new ApiError(404, 'API Key 不存在', 'NOT_FOUND');
  await dsQuery(env, 'modules', "UPDATE integration_api_keys SET status = 'revoked' WHERE id = ?", [kid], 'run');
  await audit(env, request, auth.user.id, 'integration.apikey.revoke', 'integration_api_key', kid, row.name);
  return ok({ id: kid });
}

// ---------------- 开发者工具 ----------------

async function developerTokenAction(ctx, id, action) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const kind = ctx.url.searchParams.get('kind') || '';
  const tid = String(id || '').slice(0, 80);
  // 先读取记录确定 kind（cli / api）再决定权限
  const pre = await dsQuery(env, 'modules', 'SELECT * FROM developer_tokens WHERE id = ?', [tid], 'first');
  if (!pre) throw new ApiError(404, '令牌不存在', 'NOT_FOUND');
  const isCli = (pre.kind || kind) === 'cli';
  let perm;
  if (action === 'rotate') perm = isCli ? 'developer.cli.token' : 'developer.api.key';
  else if (action === 'revoke') perm = isCli ? 'developer.cli.token.revoke' : 'developer.api.key.revoke';
  else throw new ApiError(400, '不支持的操作', 'BAD_ACTION');
  const auth = await requirePerm(env, request, perm, { web: true });
  await modRate(env, request);
  if (action === 'rotate') {
    const prefix = isCli ? 'vmcli_' : 'vmdk_';
    const token = prefix + randomToken(20);
    await dsQuery(env, 'modules', "UPDATE developer_tokens SET token = ?, status = 'active' WHERE id = ?", [token, tid], 'run');
    await audit(env, request, auth.user.id, 'developer.token.rotate', 'developer_token', tid, pre.name);
    return ok({ id: tid, token });
  }
  await dsQuery(env, 'modules', "UPDATE developer_tokens SET status = 'revoked' WHERE id = ?", [tid], 'run');
  await audit(env, request, auth.user.id, 'developer.token.revoke', 'developer_token', tid, pre.name);
  return ok({ id: tid });
}

async function developerWebhookTest(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'developer.webhook.test', { web: true });
  await modRate(env, request, 'admin-webhook-test', 60);
  const body = await readJson(request, 8000);
  const url = validateHttpsUrl(String(body.url || ''), { optional: false });
  const event = cleanString(String(body.event || 'test.ping'), 60) || 'test.ping';
  const result = await postWebhook(url, { event, at: nowSec(), test: true, source: 'vaimod-developer' }, { 'x-vaimod-event': event });
  await audit(env, request, auth.user.id, 'developer.webhook.test', 'webhook', url.slice(0, 80), `${event} → ${result.status || 'ERR'}`);
  return ok({ delivered: result.ok, status: result.status, ms: result.ms, error: result.error || '' });
}

async function developerValidate(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'developer.plugin.validate', { web: true });
  await modRate(env, request, 'admin-validate', 120);
  const body = await readJson(request, 400_000);
  const code = String(body.code || '');
  if (!code.trim()) throw new ApiError(400, '请粘贴插件源码', 'VALIDATION');
  if (code.length > 300_000) throw new ApiError(400, '源码过大（上限 300KB）', 'VALIDATION');
  const scan = scanPluginCode(code);
  await audit(env, request, auth.user.id, 'developer.plugin.validate', 'plugin_code', null, `level=${scan.level} bytes=${code.length}`);
  return ok({ bytes: code.length, ...scan });
}

// ---------------- 数据分析 ----------------

async function analyticsCompute(env, days) {
  const now = nowSec();
  const since = now - days * 86400;
  const mdb = mainDb(env);
  const cdb = contentDb(env);
  const adb = auditDb(env);
  const safe = async (p, fallback = null) => {
    try {
      return await p;
    } catch {
      return fallback;
    }
  };
  const [uTotal, pTotal, pStatus, rTotal, mTotal, uTrend, pTrend, statusRows, pDown, rAvg, aTrend, actions, topPlugins, postTrend, postTotal, ticketTotal, pointsRow] = await Promise.all([
    safe(mdb.prepare('SELECT COUNT(*) AS n FROM users').first(), { n: 0 }),
    safe(cdb.prepare('SELECT COUNT(*) AS n FROM plugins WHERE shielded = 0').first(), { n: 0 }),
    safe(cdb.prepare("SELECT COUNT(*) AS n FROM plugins WHERE status = 'pending' AND shielded = 0").first(), { n: 0 }),
    safe(cdb.prepare('SELECT COUNT(*) AS n FROM plugin_reviews').first(), { n: 0 }),
    safe(mediaDb(env).prepare('SELECT COUNT(*) AS n FROM media').first(), { n: 0 }),
    safe(mdb.prepare("SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') AS d, COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY d").bind(since).all(), { results: [] }),
    safe(cdb.prepare("SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') AS d, COUNT(*) AS n FROM plugins WHERE created_at >= ? GROUP BY d").bind(since).all(), { results: [] }),
    safe(mdb.prepare("SELECT role, COUNT(*) AS n FROM users GROUP BY role").all(), { results: [] }),
    safe(cdb.prepare('SELECT COALESCE(SUM(downloads), 0) AS n FROM plugins WHERE shielded = 0').first(), { n: 0 }),
    safe(cdb.prepare('SELECT AVG(rating_avg) AS n FROM plugins WHERE rating_count > 0').first(), { n: 0 }),
    safe(adb.prepare("SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') AS d, COUNT(*) AS n FROM audit_logs WHERE created_at >= ? GROUP BY d").bind(since).all(), { results: [] }),
    safe(adb.prepare('SELECT action, COUNT(*) AS n FROM audit_logs WHERE created_at >= ? GROUP BY action ORDER BY n DESC LIMIT 10').bind(since).all(), { results: [] }),
    safe(cdb.prepare('SELECT slug, name, downloads, rating_avg, rating_count FROM plugins WHERE shielded = 0 ORDER BY downloads DESC LIMIT 8').all(), { results: [] }),
    dsTry(env, 'community', "SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') AS d, COUNT(*) AS n FROM community_posts WHERE created_at >= ? GROUP BY d", [since]),
    dsTry(env, 'community', 'SELECT COUNT(*) AS n FROM community_posts', [], 'first'),
    dsTry(env, 'modules', 'SELECT COUNT(*) AS n FROM support_tickets', [], 'first'),
    dsTry(env, 'modules', 'SELECT COALESCE(SUM(points), 0) AS n FROM game_user_points', [], 'first'),
  ]);
  const map = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date((now - i * 86400) * 1000).toISOString().slice(0, 10);
    map.set(d, { d, users: 0, plugins: 0, posts: 0, audit: 0 });
  }
  for (const r of uTrend.results || []) if (map.has(r.d)) map.get(r.d).users = Number(r.n || 0);
  for (const r of pTrend.results || []) if (map.has(r.d)) map.get(r.d).plugins = Number(r.n || 0);
  for (const r of aTrend.results || []) if (map.has(r.d)) map.get(r.d).audit = Number(r.n || 0);
  for (const r of postTrend || []) if (map.has(r.d)) map.get(r.d).posts = Number(r.n || 0);
  return {
    days,
    generatedAt: now,
    totals: {
      users: Number((uTotal && uTotal.n) || 0),
      plugins: Number((pTotal && pTotal.n) || 0),
      pendingPlugins: Number((pStatus && pStatus.n) || 0),
      reviews: Number((rTotal && rTotal.n) || 0),
      media: Number((mTotal && mTotal.n) || 0),
      downloads: Number((pDown && pDown.n) || 0),
      avgRating: Math.round(Number((rAvg && rAvg.n) || 0) * 100) / 100,
      posts: Number((postTotal && postTotal.n) || 0),
      tickets: Number((ticketTotal && ticketTotal.n) || 0),
      points: Number((pointsRow && pointsRow.n) || 0),
    },
    roles: (statusRows.results || []).map((r) => ({ role: r.role, n: Number(r.n || 0) })),
    trend: [...map.values()],
    actions: (actions.results || []).map((r) => ({ action: r.action, n: Number(r.n || 0) })),
    topPlugins: (topPlugins.results || []).map((r) => ({ slug: r.slug, name: r.name, downloads: Number(r.downloads || 0), ratingAvg: Number(r.rating_avg || 0), ratingCount: Number(r.rating_count || 0) })),
  };
}

async function analyticsOverview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['analytics.dashboard.view', 'analytics.report.view', 'analytics.metric.view', 'stats.overview']);
  const days = parseIntRange(ctx.url.searchParams.get('days'), 14, 7, 90);
  return ok(await analyticsCompute(env, days));
}

async function analyticsExport(ctx) {
  const { env, request } = ctx;
  const auth = await requirePerm(env, request, 'analytics.report.export');
  await modRate(env, request, 'admin-analytics-export', 60);
  const days = parseIntRange(ctx.url.searchParams.get('days'), 14, 7, 90);
  const p = await analyticsCompute(env, days);
  const lines = ['date,users,plugins,posts,audit'];
  for (const row of p.trend || []) lines.push([row.d, row.users, row.plugins, row.posts, row.audit].join(','));
  const csv = '\ufeff' + lines.join('\r\n');
  const filename = `vaimod-analytics-${days}d-${new Date().toISOString().slice(0, 10)}.csv`;
  await audit(env, request, auth.user.id, 'analytics.report.export', 'analytics', null, filename);
  return ok({ filename, csv, days });
}

// ---------------- 系统运维 ----------------

const DEFAULT_SETTINGS = {
  siteName: 'VaIMod',
  siteDescription: 'VaIMod 插件集市与管理平台',
  supportEmail: '',
  maintenance: false,
  maintenanceNote: '',
  registerOpen: true,
  maxUploadMb: 10,
};
const DEFAULT_FLAGS = { community: true, ratings: true, uploads: true, support: true, notifications: true, registration: true, plugins: true };
const FLAG_KEYS = Object.keys(DEFAULT_FLAGS);

async function systemOverview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['system.settings.view', 'system.status.page']);
  const [status, settings, flags] = await Promise.all([
    devStoreStatus(env),
    kvGet(env, 'modules', 'system:settings', null),
    kvGet(env, 'modules', 'system:flags', null),
  ]);
  let cacheKeys = 0;
  try {
    const list = await kvCache(env).list({ limit: 1000 });
    cacheKeys = (list.keys || []).length;
  } catch {
    cacheKeys = 0;
  }
  return ok({ status, settings: { ...DEFAULT_SETTINGS, ...(settings || {}) }, flags: { ...DEFAULT_FLAGS, ...(flags || {}) }, cacheKeys });
}

async function systemGetSettings(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'system.settings.view');
  const saved = await kvGet(env, 'modules', 'system:settings', {});
  return ok({ settings: { ...DEFAULT_SETTINGS, ...(saved || {}) } });
}

async function systemPutSettings(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'system.settings.update', { web: true });
  await modRate(env, request);
  const body = await readJson(request, 8000);
  const cur = { ...DEFAULT_SETTINGS, ...((await kvGet(env, 'modules', 'system:settings', {})) || {}) };
  const next = {
    siteName: cleanString(String(body.siteName ?? cur.siteName), 60) || 'VaIMod',
    siteDescription: cleanString(String(body.siteDescription ?? cur.siteDescription), 200),
    supportEmail: cleanString(String(body.supportEmail ?? cur.supportEmail), 120),
    maintenance: body.maintenance === true || body.maintenance === 1 || body.maintenance === '1',
    maintenanceNote: cleanString(String(body.maintenanceNote ?? cur.maintenanceNote), 300),
    registerOpen: body.registerOpen === true || body.registerOpen === 1 || body.registerOpen === '1',
    maxUploadMb: parseIntRange(body.maxUploadMb ?? cur.maxUploadMb, 10, 1, 100),
    updatedBy: auth.user.username || auth.user.id,
    updatedAt: nowSec(),
  };
  await kvPut(env, 'modules', 'system:settings', next);
  await audit(env, request, auth.user.id, 'system.settings.update', 'system', 'settings', `站点 ${next.siteName} | 维护 ${next.maintenance ? '开' : '关'} | 注册 ${next.registerOpen ? '开' : '关'}`);
  return ok({ settings: next });
}

async function systemGetFlags(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'system.settings.view');
  const saved = await kvGet(env, 'modules', 'system:flags', {});
  return ok({ flags: { ...DEFAULT_FLAGS, ...(saved || {}) } });
}

async function systemPutFlags(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'system.feature.toggle', { web: true });
  await modRate(env, request);
  const body = await readJson(request, 4000);
  const cur = { ...DEFAULT_FLAGS, ...((await kvGet(env, 'modules', 'system:flags', {})) || {}) };
  const next = {};
  for (const k of FLAG_KEYS) next[k] = k in body ? body[k] === true || body[k] === 1 || body[k] === '1' : !!cur[k];
  await kvPut(env, 'modules', 'system:flags', next);
  const changed = FLAG_KEYS.filter((k) => !!cur[k] !== next[k]).map((k) => `${k}=${next[k] ? 'on' : 'off'}`);
  await audit(env, request, auth.user.id, 'system.feature.toggle', 'system', 'flags', changed.join(' ') || '无变化');
  return ok({ flags: next });
}

async function systemCachePurge(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'system.cache.purge', { web: true });
  await modRate(env, request, 'admin-cache-purge', 60);
  const body = await readJson(request, 2000).catch(() => ({}));
  const prefix = cleanString(String(body.prefix || ''), 100);
  const kv = kvCache(env);
  let deleted = 0;
  let cursor;
  let more = false;
  for (let round = 0; round < 4; round++) {
    const opts = { limit: 200 };
    if (prefix) opts.prefix = prefix;
    if (cursor) opts.cursor = cursor;
    const list = await kv.list(opts);
    for (const k of list.keys || []) {
      await kv.delete(k.name);
      deleted++;
    }
    if (list.list_complete) {
      more = false;
      break;
    }
    cursor = list.cursor;
    more = true;
  }
  await audit(env, request, auth.user.id, 'system.cache.purge', 'cache', prefix || '*', `清除 ${deleted} 个缓存键${more ? '（仍有剩余）' : ''}`);
  return ok({ deleted, prefix, more });
}

const KV_NS = ['modules', 'ops', 'community', 'ext', 'events'];

async function systemKvList(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'system.kv.inspect');
  const body = await readJson(request, 4000).catch(() => ({}));
  const ns = KV_NS.includes(body.ns) ? body.ns : 'modules';
  const prefix = cleanString(String(body.prefix || ''), 100);
  const limit = parseIntRange(body.limit, 50, 1, 200);
  const r = await devStoreCall(env, '/kv/list', { body: { ns, prefix, limit } });
  if (!r.ok) throw new ApiError(502, 'Dev 存储节点暂不可用', 'DEV_STORE_UNAVAILABLE', { detail: r.error || 'unknown' });
  return ok({ ns, prefix, keys: r.keys || [], listComplete: !!r.list_complete, cursor: r.cursor || null });
}

async function systemKvGet(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'system.kv.inspect');
  const body = await readJson(request, 4000).catch(() => ({}));
  const ns = KV_NS.includes(body.ns) ? body.ns : 'modules';
  const key = cleanString(String(body.key || ''), 200);
  if (!key) throw new ApiError(400, '缺少 key', 'VALIDATION');
  const r = await devStoreCall(env, '/kv/get', { body: { ns, key, type: 'text' } });
  if (!r.ok) throw new ApiError(502, 'Dev 存储节点暂不可用', 'DEV_STORE_UNAVAILABLE', { detail: r.error || 'unknown' });
  const raw = r.value === null || r.value === undefined ? '' : String(r.value);
  return ok({ ns, key, value: raw.slice(0, 4000), truncated: raw.length > 4000, bytes: raw.length });
}

async function systemTasks(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['system.logs.view', 'system.cron.view', 'system.queue.view']);
  const rows = await dsTry(env, 'ops', 'SELECT id, task, status, started_at, finished_at, ms, detail FROM ops_task_runs ORDER BY started_at DESC LIMIT 50');
  return ok({ items: rows });
}

async function systemSnapshots(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'system.backup.list');
  const rows = await dsQuery(env, 'ops', 'SELECT name, MAX(version) AS version, COUNT(*) AS versions, MAX(created_at) AS latest_at FROM ops_snapshots GROUP BY name ORDER BY latest_at DESC LIMIT 50');
  return ok({ items: rows });
}

async function systemCreateSnapshot(ctx) {
  const { env, request } = ctx;
  mustWeb(ctx);
  const auth = await requirePerm(env, request, 'system.backup.create', { web: true });
  await modRate(env, request, 'admin-snapshot', 30);
  const body = await readJson(request, 4000).catch(() => ({}));
  const name = cleanString(String(body.name || `manual-${new Date().toISOString().slice(0, 10)}`), 40);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,39}$/.test(name)) throw new ApiError(400, '快照名称仅支持字母、数字、中划线和下划线（2-40 位）', 'VALIDATION');
  const maxRow = await dsQuery(env, 'ops', 'SELECT MAX(version) AS v FROM ops_snapshots WHERE name = ?', [name], 'first');
  const version = Number((maxRow && maxRow.v) || 0) + 1;
  const note = cleanString(String(body.note || ''), 200);
  const payload = JSON.stringify({ note, by: auth.user.username || auth.user.id, at: nowSec(), flags: await kvGet(env, 'modules', 'system:flags', {}), settings: await kvGet(env, 'modules', 'system:settings', {}) });
  await dsQuery(env, 'ops', 'INSERT INTO ops_snapshots (name, version, payload, created_at) VALUES (?, ?, ?, ?)', [name, version, payload, nowSec()], 'run');
  await audit(env, request, auth.user.id, 'system.backup.create', 'snapshot', `${name}@${version}`, note);
  return ok({ name, version });
}

// ---------------- 路由分发 ----------------

export async function handleModules(ctx, rest, method) {
  const [head, a, b, c] = rest;
  if (!head) throw new ApiError(404, '接口不存在', 'NOT_FOUND');

  if (head === 'community') {
    if (method === 'GET' && a === 'overview' && !b) return communityOverview(ctx);
    if (method === 'GET' && a === 'posts' && !b) return communityPosts(ctx);
    if (method === 'POST' && a === 'posts' && b && c) return communityPostAction(ctx, b, c);
    if (method === 'GET' && a === 'comments' && !b) return communityComments(ctx);
    if (method === 'DELETE' && a === 'comments' && b && !c) return communityCommentDelete(ctx, b);
    if (method === 'GET' && a === 'reports' && !b) return communityReports(ctx);
    if (method === 'POST' && a === 'reports' && b && c) return communityReportAction(ctx, b, c);
    if (method === 'GET' && a === 'appeals' && !b) return communityAppeals(ctx);
    if (method === 'POST' && a === 'appeals' && b && c) return communityAppealAction(ctx, b, c);
    if (method === 'GET' && a === 'creator-apps' && !b) return communityCreatorApps(ctx);
    if (method === 'POST' && a === 'creator-apps' && b && c) return communityCreatorAction(ctx, b, c);
    if (method === 'GET' && a === 'works' && !b) return communityWorks(ctx);
    if (method === 'POST' && a === 'works' && b && c) return communityWorkAction(ctx, b, c);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'game') {
    if (method === 'GET' && a === 'overview' && !b) return gameOverview(ctx);
    if (method === 'GET' && a === 'points' && !b) return gamePointsLogs(ctx);
    if (method === 'POST' && a === 'points' && b === 'adjust' && !c) return gameAdjustPoints(ctx);
    if (method === 'GET' && a === 'leaderboard' && !b) return gameLeaderboard(ctx);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'notify') {
    if (method === 'GET' && a === 'overview' && !b) return notifyOverview(ctx);
    if (method === 'GET' && a === 'inbox' && !b) return notifyInbox(ctx);
    if (method === 'POST' && a === 'send' && !b) return notifySend(ctx);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'support') {
    if (method === 'GET' && a === 'overview' && !b) return supportOverview(ctx);
    if (method === 'GET' && a === 'tickets' && !b) return supportTickets(ctx);
    if (method === 'POST' && a === 'tickets' && !b) return supportCreateTicket(ctx);
    if (method === 'GET' && a === 'tickets' && b && !c) return supportTicketDetail(ctx, b);
    if ((method === 'PATCH' || method === 'PUT') && a === 'tickets' && b && !c) return supportTicketUpdate(ctx, b);
    if (method === 'DELETE' && a === 'tickets' && b && !c) return supportTicketDelete(ctx, b);
    if (method === 'POST' && a === 'tickets' && b && c === 'replies') return supportTicketReply(ctx, b);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'integration') {
    if (method === 'GET' && a === 'overview' && !b) return integrationOverview(ctx);
    if (method === 'POST' && a === 'apps' && b && c === 'secret') return integrationRotateSecret(ctx, b);
    if (method === 'POST' && a === 'webhooks' && b && c === 'test') return integrationTestWebhook(ctx, b);
    if (method === 'POST' && a === 'apikeys' && b && c === 'rotate') return integrationRotateKey(ctx, b);
    if (method === 'POST' && a === 'apikeys' && b && c === 'revoke') return integrationRevokeKey(ctx, b);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'developer') {
    if (method === 'POST' && a === 'tokens' && b && c) return developerTokenAction(ctx, b, c);
    if (method === 'POST' && a === 'webhook-test' && !b) return developerWebhookTest(ctx);
    if (method === 'POST' && a === 'validate' && !b) return developerValidate(ctx);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'analytics') {
    if (method === 'GET' && a === 'overview' && !b) return analyticsOverview(ctx);
    if (method === 'GET' && a === 'export' && !b) return analyticsExport(ctx);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'system') {
    if (method === 'GET' && a === 'overview' && !b) return systemOverview(ctx);
    if (method === 'GET' && a === 'settings' && !b) return systemGetSettings(ctx);
    if ((method === 'PUT' || method === 'PATCH' || method === 'POST') && a === 'settings' && !b) return systemPutSettings(ctx);
    if (method === 'GET' && a === 'flags' && !b) return systemGetFlags(ctx);
    if ((method === 'PUT' || method === 'PATCH' || method === 'POST') && a === 'flags' && !b) return systemPutFlags(ctx);
    if (method === 'POST' && a === 'cache' && b === 'purge' && !c) return systemCachePurge(ctx);
    if (method === 'POST' && a === 'kv' && b === 'list' && !c) return systemKvList(ctx);
    if (method === 'POST' && a === 'kv' && b === 'get' && !c) return systemKvGet(ctx);
    if (method === 'GET' && a === 'tasks' && !b) return systemTasks(ctx);
    if (method === 'GET' && a === 'snapshots' && !b) return systemSnapshots(ctx);
    if (method === 'POST' && a === 'snapshots' && !b) return systemCreateSnapshot(ctx);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  // 通用资源 CRUD：/admin/modules/:res[/:id]
  const res = RESOURCES[head];
  if (!res) throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  if (rest.length === 1) {
    if (method === 'GET') return listResource(ctx, res);
    if (method === 'POST') return createResource(ctx, head, res);
    throw new ApiError(405, '方法不允许', 'METHOD_NOT_ALLOWED');
  }
  if (rest.length === 2) {
    if (method === 'GET') {
      const auth = await requirePerm(ctx.env, ctx.request, res.perms.view);
      const row = await dsQuery(ctx.env, res.db, `SELECT * FROM ${res.table} WHERE id = ?`, [String(a || '').slice(0, 120)], 'first');
      if (!row) throw new ApiError(404, '记录不存在', 'NOT_FOUND');
      const out = serializeRow(res, row);
      return ok({ item: res.mapRow ? res.mapRow(out, auth) : out });
    }
    if (method === 'PATCH' || method === 'PUT') return updateResource(ctx, head, res, a);
    if (method === 'DELETE') return deleteResource(ctx, head, res, a);
    throw new ApiError(405, '方法不允许', 'METHOD_NOT_ALLOWED');
  }
  throw new ApiError(404, '接口不存在', 'NOT_FOUND');
}
