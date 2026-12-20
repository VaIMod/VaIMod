// 管理路由（v56 多库 + 增强）：概览、插件审核/屏蔽回收站/编辑删除/批量审核、用户、勋章、评价、媒体（DB_MEDIA+KV_MEDIA）、公告、审计（DB_AUDIT）
import { ApiError, ok, readJson, assertSameSite, cleanString, parseIntRange } from '../http.js';
import { audit, revokeUserSessions, publicUser, ROLE_RANK } from '../auth.js';
import { can, requirePerm, resolvePermissions } from '../permissions.js';
import { groupsByUserIds } from '../rbac.js';
import { rateLimit, randomId, validateHttpsUrl, turnstileDisabled } from '../security.js';
import { parseTags, scanPluginCode, CATEGORIES, LICENSE_OPTIONS, MIN_VERSION_RE } from '../plugins.js';
import { contentDb, mainDb, socialDb, mediaDb, auditDb, kvCache, findUsersByIds } from '../db.js';
import { purgePlugin, clearPluginCache } from '../cleanup.js';
import {
  readMediaMeta,
  deleteMediaRow,
  mediaUsage,
  decodeDataUrl,
  writeMediaBytes,
  digestBytes,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_PER_USER,
  MEDIA_MAX_BYTES_PER_USER,
  MEDIA_KINDS,
} from '../media.js';
import {
  MEDAL_COLORS,
  publicMedal,
  validateMedalInput,
  listUserMedals,
  getUserMedals,
} from '../medals.js';

function parseScan(raw) {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

function ymdUtc(ts) {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

function parseJsonList(raw, max = 20) {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr.map(String).slice(0, max) : [];
  } catch {
    return [];
  }
}

function adminPlugin(row, opts = {}) {
  const { includeCode = false, versions = null, owner = null } = typeof opts === 'boolean' ? { includeCode: opts } : opts;
  const out = {
    id: row.id,
    slug: row.slug,
    pluginId: row.plugin_uid,
    ownerId: row.owner_id,
    ownerUsername: owner?.username || row.owner_username || '',
    ownerName: owner?.display_name || row.owner_name || '',
    name: row.name,
    summary: row.summary,
    description: row.description || '',
    category: row.category,
    tags: parseTags(row.tags),
    icon: row.icon || '',
    logo: row.logo || '',
    cover: row.cover || '',
    homepage: row.homepage || '',
    repoUrl: row.repo_url || '',
    demoUrl: row.demo_url || '',
    license: row.license || '',
    minVersion: row.min_version || '',
    screenshots: parseJsonList(row.screenshots, 12),
    version: row.version,
    changelog: row.changelog || '',
    codeSha256: row.code_sha256,
    codeSize: row.code_size,
    scan: parseScan(row.scan_report),
    status: row.status,
    unlisted: !!row.unlisted,
    rejectReason: row.reject_reason || '',
    shielded: !!row.shielded,
    shieldReason: row.shield_reason || '',
    shieldedAt: row.shielded_at || null,
    liveVersion: row.live_version || null,
    liveSha256: row.live_sha256 || null,
    downloads: Number(row.downloads || 0),
    ratingAvg: Number(row.rating_avg || 0),
    ratingCount: Number(row.rating_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at || null,
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
  };
  if (includeCode) out.code = row.code;
  if (versions) out.versions = versions;
  return out;
}

async function attachOwners(env, rows) {
  const users = await findUsersByIds(env, rows.map((r) => r.owner_id), 'id, username, display_name');
  return rows.map((r) => adminPlugin(r, { owner: users.get(r.owner_id) || null }));
}

// ---------------- 概览 ----------------

export async function overview(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'admin.dashboard.view');
  const now = Math.floor(Date.now() / 1000);
  const dayStart = Math.floor(now / 86400) * 86400;
  const since = dayStart - 13 * 86400;
  const mdb = mainDb(env);
  const cdb = contentDb(env);
  const sdb = socialDb(env);
  const adb = auditDb(env);
  const medb = mediaDb(env);
  const [u, p, pending, live, dl, banned, medals, reviews, media, shielded, unlisted] = await Promise.all([
    mdb.prepare('SELECT COUNT(*) AS n FROM users').first(),
    cdb.prepare('SELECT COUNT(*) AS n FROM plugins').first(),
    cdb.prepare("SELECT COUNT(*) AS n FROM plugins WHERE status = 'pending' AND shielded = 0").first(),
    cdb.prepare("SELECT COUNT(*) AS n FROM plugins WHERE live_version IS NOT NULL AND status != 'offline' AND shielded = 0").first(),
    cdb.prepare('SELECT COALESCE(SUM(downloads), 0) AS n FROM plugins').first(),
    mdb.prepare('SELECT COUNT(*) AS n FROM users WHERE banned = 1').first(),
    sdb.prepare('SELECT COUNT(*) AS n FROM medals').first().catch(() => null),
    cdb.prepare('SELECT COUNT(*) AS n FROM plugin_reviews').first().catch(() => null),
    medb.prepare('SELECT COUNT(*) AS n FROM media').first().catch(() => null),
    cdb.prepare('SELECT COUNT(*) AS n FROM plugins WHERE shielded = 1').first(),
    cdb.prepare('SELECT COUNT(*) AS n FROM plugins WHERE unlisted = 1 AND shielded = 0').first().catch(() => null),
  ]);
  let mediaUsageRow = null;
  try {
    mediaUsageRow = await mediaUsage(env);
  } catch {
    mediaUsageRow = null;
  }
  const [userTrend, pluginTrend] = await Promise.all([
    mdb.prepare("SELECT date(created_at, 'unixepoch') AS d, COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY d").bind(since).all(),
    cdb.prepare("SELECT date(created_at, 'unixepoch') AS d, COUNT(*) AS n FROM plugins WHERE created_at >= ? GROUP BY d").bind(since).all(),
  ]);
  const uMap = new Map((userTrend.results || []).map((r) => [r.d, Number(r.n)]));
  const pMap = new Map((pluginTrend.results || []).map((r) => [r.d, Number(r.n)]));
  const trend = [];
  for (let i = 13; i >= 0; i--) {
    const key = ymdUtc(dayStart - i * 86400);
    trend.push({ date: key, users: uMap.get(key) || 0, plugins: pMap.get(key) || 0 });
  }
  const recentRaw = await adb
    .prepare('SELECT id, actor_id, action, target_type, target_id, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 8')
    .all()
    .catch(() => ({ results: [] }));
  const recentActors = await findUsersByIds(env, (recentRaw.results || []).map((r) => r.actor_id), 'id, username, display_name');
  const recent = {
    results: (recentRaw.results || []).map((r) => ({
      ...r,
      actor_username: recentActors.get(r.actor_id)?.username || '',
      actor_name: recentActors.get(r.actor_id)?.display_name || '',
    })),
  };
  const pendingRows = await cdb
    .prepare("SELECT id, owner_id, slug, name, version, updated_at FROM plugins WHERE status = 'pending' AND shielded = 0 ORDER BY updated_at DESC LIMIT 5")
    .all();
  const owners = await findUsersByIds(env, (pendingRows.results || []).map((r) => r.owner_id), 'id, username');
  const pendingPlugins = (pendingRows.results || []).map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    version: r.version,
    updated_at: r.updated_at,
    owner_username: owners.get(r.owner_id)?.username || '',
  }));
  return ok({
    stats: {
      users: Number(u?.n || 0),
      plugins: Number(p?.n || 0),
      pending: Number(pending?.n || 0),
      live: Number(live?.n || 0),
      downloads: Number(dl?.n || 0),
      banned: Number(banned?.n || 0),
      medals: Number(medals?.n || 0),
      reviews: Number(reviews?.n || 0),
      media: Number(media?.n || 0),
      mediaBytes: Number(mediaUsageRow?.bytes || 0),
      shielded: Number(shielded?.n || 0),
      unlisted: Number(unlisted?.n || 0),
    },
    trend,
    recent: recent.results,
    pendingPlugins,
  });
}

// ---------------- 插件审核 / 管理 / 屏蔽回收站 ----------------

export async function listPlugins(ctx) {
  const { env, request, url } = ctx;
  await requirePerm(env, request, ['plugin.view', 'moderation.view']);
  const status = cleanString(url.searchParams.get('status') || '', 20);
  const trash = url.searchParams.get('trash') === '1' || status === 'trash';
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const where = [];
  const binds = [];
  if (trash) {
    where.push('p.shielded = 1');
  } else {
    where.push('p.shielded = 0');
    if (status === 'unlisted') {
      where.push('p.unlisted = 1');
    } else if (['pending', 'published', 'rejected', 'offline'].includes(status)) {
      where.push('p.status = ?');
      binds.push(status);
    }
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    const uidRows = await mainDb(env)
      .prepare("SELECT id FROM users WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' LIMIT 200")
      .bind(like, like)
      .all();
    const ownerIds = (uidRows.results || []).map((r) => r.id).filter(Boolean);
    if (ownerIds.length) {
      where.push(
        `(p.name LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\' OR p.plugin_uid LIKE ? ESCAPE '\\' OR p.owner_id IN (${ownerIds.map(() => '?').join(', ')}))`,
      );
      binds.push(like, like, like, ...ownerIds);
    } else {
      where.push("(p.name LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\' OR p.plugin_uid LIKE ? ESCAPE '\\')");
      binds.push(like, like, like);
    }
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await contentDb(env)
    .prepare(
      `SELECT p.* FROM plugins p
       ${w}
       ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.updated_at DESC
       LIMIT 200`,
    )
    .bind(...binds)
    .all();
  const items = await attachOwners(env, rows.results || []);
  const cdb = contentDb(env);
  const trashCount = await cdb.prepare('SELECT COUNT(*) AS n FROM plugins WHERE shielded = 1').first();
  const unlistedCount = await cdb.prepare('SELECT COUNT(*) AS n FROM plugins WHERE unlisted = 1 AND shielded = 0').first().catch(() => null);
  return ok({ items, trashCount: Number(trashCount?.n || 0), unlistedCount: Number(unlistedCount?.n || 0) });
}

export async function getPlugin(ctx, id) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['plugin.view', 'moderation.view']);
  const cdb = contentDb(env);
  const row = await cdb.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const versions = await cdb
    .prepare('SELECT version, changelog, code_sha256, code_size, created_at FROM plugin_versions WHERE plugin_id = ? ORDER BY created_at DESC LIMIT 30')
    .bind(id)
    .all();
  const owners = await findUsersByIds(env, [row.owner_id], 'id, username, display_name');
  const reviewCnt = await cdb.prepare('SELECT COUNT(*) AS n FROM plugin_reviews WHERE plugin_id = ?').bind(id).first().catch(() => null);
  return ok({
    plugin: {
      ...adminPlugin(row, { includeCode: true, versions: versions.results || [], owner: owners.get(row.owner_id) || null }),
      reviewCount: Number(reviewCnt?.n || 0),
    },
  });
}

async function auditBeforeFresh(env, request, actorId, action, row, detail) {
  await audit(env, request, actorId, action, 'plugin', row.id, detail);
  const fresh = await contentDb(env).prepare('SELECT * FROM plugins WHERE id = ?').bind(row.id).first();
  const owners = await findUsersByIds(env, [fresh.owner_id], 'id, username, display_name');
  return adminPlugin(fresh, { owner: owners.get(fresh.owner_id) || null });
}

const REVIEW_ACTIONS = ['approve', 'reject', 'offline', 'online', 'block', 'restore'];
const BATCH_ACTIONS = [...REVIEW_ACTIONS, 'delete'];

/** 单个插件审核动作（reviewPlugin 与 batchPlugins 共用） */
const REVIEW_ACTION_PERM = {
  approve: 'moderation.approve',
  reject: 'moderation.reject',
  offline: 'moderation.offline',
  online: 'moderation.online',
  block: 'moderation.block',
  restore: 'moderation.restore',
};

async function applyReviewAction(env, actor, id, action, note, grant = null) {
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id === actor.id && actor.role !== 'security_admin' && !(grant && can(grant, 'moderation.self.approve'))) {
    throw new ApiError(403, '不能审核自己上传的插件', 'SELF_REVIEW');
  }
  if (row.shielded && action !== 'restore' && action !== 'block') {
    throw new ApiError(400, '该插件已被屏蔽，请先在回收站中恢复后再操作', 'SHIELDED');
  }
  const now = Math.floor(Date.now() / 1000);
  const slug = row.slug;

  if (action === 'approve') {
    if (!row.code || !row.version) throw new ApiError(400, '插件缺少有效源码', 'NO_CODE');
    const rescan = scanPluginCode(row.code);
    if (rescan.critical.length > 0) {
      throw new ApiError(422, `上线前复审未通过：${rescan.critical.join('；')}`, 'RESCAN_FAILED');
    }
    const uidConflict = await db
      .prepare("SELECT slug FROM plugins WHERE plugin_uid = ? AND id != ? AND live_version IS NOT NULL AND status != 'offline' AND shielded = 0 AND unlisted = 0 LIMIT 1")
      .bind(row.plugin_uid, id)
      .first();
    if (uidConflict) {
      throw new ApiError(409, `插件 id 与其他已上线插件冲突（${uidConflict.slug}），无法上线`, 'PLUGIN_ID_CONFLICT');
    }
    await db
      .prepare(
        `INSERT INTO plugin_versions (plugin_id, version, changelog, code, code_sha256, code_size, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(plugin_id, version) DO UPDATE SET
           changelog = excluded.changelog, code = excluded.code, code_sha256 = excluded.code_sha256,
           code_size = excluded.code_size, created_at = excluded.created_at`,
      )
      .bind(id, row.version, row.changelog || '', row.code, row.code_sha256, row.code_size, now)
      .run();
    await db
      .prepare(
        `UPDATE plugins SET status = 'published', unlisted = 0, live_version = ?, live_sha256 = ?, reject_reason = NULL,
           scan_report = ?, published_at = COALESCE(published_at, ?), reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(row.version, row.code_sha256, JSON.stringify(rescan), now, actor.id, now, now, id)
      .run();
    await clearPluginCache(env, slug);
    try {
      await kvCache(env).put(`live:${slug}`, JSON.stringify({ code: row.code, sha: row.code_sha256, version: row.version }), { expirationTtl: 3600 });
    } catch {
      /* ignore */
    }
  } else if (action === 'reject') {
    if (!note) throw new ApiError(400, '请填写驳回原因', 'NOTE_REQUIRED');
    await db
      .prepare("UPDATE plugins SET status = 'rejected', unlisted = 0, reject_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
      .bind(note, actor.id, now, now, id)
      .run();
    await clearPluginCache(env, slug);
  } else if (action === 'offline') {
    await db
      .prepare("UPDATE plugins SET status = 'offline', reject_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
      .bind(note || '管理员下架', actor.id, now, now, id)
      .run();
    await clearPluginCache(env, slug);
  } else if (action === 'online') {
    if (!row.live_version) throw new ApiError(400, '该插件从未通过审核，无法直接上架', 'NO_LIVE');
    await db
      .prepare("UPDATE plugins SET status = 'published', unlisted = 0, reject_reason = NULL, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
      .bind(actor.id, now, now, id)
      .run();
    await clearPluginCache(env, slug);
  } else if (action === 'block') {
    if (!note) throw new ApiError(400, '请填写屏蔽原因', 'NOTE_REQUIRED');
    await db
      .prepare('UPDATE plugins SET shielded = 1, shield_reason = ?, shielded_by = ?, shielded_at = ?, updated_at = ? WHERE id = ?')
      .bind(note, actor.id, now, now, id)
      .run();
    await clearPluginCache(env, slug);
  } else if (action === 'restore') {
    await db
      .prepare('UPDATE plugins SET shielded = 0, shield_reason = NULL, shielded_by = NULL, shielded_at = NULL, updated_at = ? WHERE id = ?')
      .bind(now, id)
      .run();
    await clearPluginCache(env, slug);
  }
  return { row, slug };
}

export async function reviewPlugin(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const body = await readJson(request, 10_000);
  const action = String(body.action || '');
  const note = cleanString(body.note ?? '', 500);
  if (!REVIEW_ACTIONS.includes(action)) {
    throw new ApiError(400, '未知审核动作', 'BAD_ACTION');
  }
  const auth = await requirePerm(env, request, REVIEW_ACTION_PERM[action], { web: true });
  await rateLimit(env, request, 'admin-review', 300, 3600);
  const actor = auth.user;
  const applied = await applyReviewAction(env, actor, id, action, note, auth.grant);
  const freshPlugin = await auditBeforeFresh(
    env,
    request,
    actor.id,
    `plugin.${action}`,
    applied.row,
    `${applied.slug}@${applied.row.version}${note ? ` | ${note}` : ''}`,
  );
  return ok({ plugin: freshPlugin });
}

/** 批量管理/审核：POST /PM/api/admin/plugins/batch { ids:[], action, note } */
export async function batchPlugins(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const body = await readJson(request, 60_000);
  const action = String(body.action || '');
  if (!BATCH_ACTIONS.includes(action)) throw new ApiError(400, '未知批量操作', 'BAD_ACTION');
  const auth = await requirePerm(env, request, 'moderation.batch', { web: true });
  await requirePerm(env, request, action === 'delete' ? 'plugin.delete.any' : REVIEW_ACTION_PERM[action], { web: true });
  const actor = auth.user;
  await rateLimit(env, request, 'admin-batch', 60, 3600);
  const note = cleanString(body.note ?? '', 500);
  if ((action === 'reject' || action === 'block') && !note) {
    throw new ApiError(400, action === 'reject' ? '请填写驳回原因' : '请填写屏蔽原因', 'NOTE_REQUIRED');
  }
  const rawIds = Array.isArray(body.ids) ? body.ids : [];
  const ids = [...new Set(rawIds.map((x) => cleanString(String(x || ''), 80)).filter(Boolean))].slice(0, 50);
  if (!ids.length) throw new ApiError(400, '请选择要操作的插件', 'NO_IDS');

  const cdb = contentDb(env);
  const results = [];
  let okCount = 0;
  let failCount = 0;
  let freedBytes = 0;
  let mediaDeleted = 0;
  for (const id of ids) {
    try {
      if (action === 'delete') {
        const row = await cdb.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
        if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
        if (row.live_version && row.status !== 'offline' && !row.unlisted) {
          throw new ApiError(400, '已上线插件需先下架后再彻底删除', 'HAS_LIVE');
        }
        const purge = await purgePlugin(env, id);
        const freed = Number(purge?.freedBytes || 0);
        const mdel = Number(purge?.mediaDeleted || 0);
        freedBytes += freed;
        mediaDeleted += mdel;
        results.push({ id, ok: true, slug: row.slug, freedBytes: freed, mediaDeleted: mdel, versionsDeleted: Number(purge?.versionsDeleted || 0) });
        await audit(env, request, actor.id, 'plugin.delete_admin', 'plugin', id, `${row.slug}@${row.version} | 释放 ${freed} 字节，媒体 ${mdel} 个`);
      } else {
        const applied = await applyReviewAction(env, actor, id, action, note, auth.grant);
        results.push({ id, ok: true, slug: applied.slug });
        await audit(env, request, actor.id, `plugin.${action}`, 'plugin', id, `${applied.slug}@${applied.row.version}${note ? ` | ${note}` : ''}`);
      }
      okCount += 1;
    } catch (err) {
      failCount += 1;
      results.push({
        id,
        ok: false,
        error: err instanceof ApiError ? err.message : '操作失败',
        code: err instanceof ApiError ? err.code : 'INTERNAL',
      });
    }
  }
  await audit(env, request, actor.id, `plugin.batch_${action}`, 'plugin', ids.slice(0, 20).join(','), `ok=${okCount} fail=${failCount}${freedBytes ? ` | 释放 ${freedBytes} 字节` : ''}${note ? ` | ${note}` : ''}`);
  return ok({ action, okCount, failCount, results, freedBytes, mediaDeleted });
}

function validatePluginEdit(body) {
  const out = {};
  if (body.name !== undefined) {
    const name = cleanString(body.name, 60);
    if (name.length < 2) throw new ApiError(400, '插件名称至少 2 个字符', 'BAD_NAME');
    out.name = name;
  }
  if (body.summary !== undefined) {
    const summary = cleanString(body.summary, 240);
    if (summary.length < 4) throw new ApiError(400, '插件简介至少 4 个字符', 'BAD_SUMMARY');
    out.summary = summary;
  }
  if (body.description !== undefined) out.description = cleanString(body.description ?? '', 5000);
  if (body.category !== undefined) {
    const c = cleanString(body.category, 20);
    out.category = CATEGORIES.includes(c) ? c : '工具';
  }
  if (body.tags !== undefined) {
    let tags = [];
    if (Array.isArray(body.tags)) tags = body.tags.map((t) => cleanString(String(t), 20)).filter(Boolean);
    else if (typeof body.tags === 'string') tags = body.tags.split(/[,，\s]+/).map((t) => cleanString(t, 20)).filter(Boolean);
    out.tags = JSON.stringify([...new Set(tags)].slice(0, 8));
  }
  if (body.license !== undefined) {
    const l = cleanString(body.license, 40);
    if (l && !LICENSE_OPTIONS.includes(l)) throw new ApiError(400, '许可证不在可选范围内', 'BAD_LICENSE');
    out.license = l;
  }
  for (const [key, col] of [['homepage', 'homepage'], ['repoUrl', 'repo_url'], ['demoUrl', 'demo_url']]) {
    if (body[key] !== undefined) out[col] = validateHttpsUrl(body[key] ?? '', { optional: true });
  }
  if (body.minVersion !== undefined) {
    const mv = cleanString(body.minVersion ?? '', 20);
    if (mv && !MIN_VERSION_RE.test(mv)) throw new ApiError(400, '最低 VaIMod 版本格式需为 a.b.c', 'BAD_MIN_VERSION');
    out.min_version = mv;
  }
  if (body.changelog !== undefined) out.changelog = cleanString(body.changelog ?? '', 1000);
  return out;
}

export async function updatePlugin(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'plugin.edit.any', { web: true });
  await rateLimit(env, request, 'admin-plugin-edit', 120, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const body = await readJson(request, 20_000);
  const patch = validatePluginEdit(body);
  const cols = Object.keys(patch);
  if (!cols.length) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  const now = Math.floor(Date.now() / 1000);
  const sets = cols.map((c) => `${c} = ?`);
  await db
    .prepare(`UPDATE plugins SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`)
    .bind(...cols.map((c) => patch[c]), now, id)
    .run();
  const freshPlugin = await auditBeforeFresh(env, request, actor.id, 'plugin.edit', row, `${row.slug}：更新了 ${cols.join(', ')}`);
  return ok({ plugin: freshPlugin });
}

export async function deletePlugin(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'plugin.delete.any', { web: true });
  await rateLimit(env, request, 'admin-plugin-delete', 60, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.live_version && row.status !== 'offline' && !row.unlisted) {
    throw new ApiError(400, '已上线插件不能直接删除，请先下架（或由开发者下架）后再删除', 'HAS_LIVE');
  }
  const purge = await purgePlugin(env, id);
  await audit(
    env,
    request,
    actor.id,
    'plugin.delete_admin',
    'plugin',
    id,
    `${row.slug}@${row.version} | 释放 ${purge?.freedBytes || 0} 字节，媒体 ${purge?.mediaDeleted || 0} 个，版本 ${purge?.versionsDeleted || 0} 个`,
  );
  return ok({
    deleted: true,
    freedBytes: purge?.freedBytes || 0,
    mediaDeleted: purge?.mediaDeleted || 0,
    mediaFreedBytes: purge?.mediaFreedBytes || 0,
    versionsDeleted: purge?.versionsDeleted || 0,
    reviewsDeleted: purge?.reviewsDeleted || 0,
  });
}

// ---------------- 用户管理 ----------------

export async function listUsers(ctx) {
  const { env, request, url } = ctx;
  await requirePerm(env, request, ['user.view', 'role.group.view']);
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 500);
  const limit = 30;
  const mdb = mainDb(env);
  let rows;
  let totalRow;
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    totalRow = await mdb
      .prepare("SELECT COUNT(*) AS n FROM users WHERE username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\'")
      .bind(like, like, like)
      .first();
    rows = await mdb
      .prepare(
        `SELECT u.id, u.username, u.email, u.display_name, u.avatar, u.bio, u.role, u.banned, u.ban_reason,
                u.created_at, u.last_login_at
         FROM users u
         WHERE u.username LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\'
         ORDER BY u.created_at ASC LIMIT ? OFFSET ?`,
      )
      .bind(like, like, like, limit, (page - 1) * limit)
      .all();
  } else {
    totalRow = await mdb.prepare('SELECT COUNT(*) AS n FROM users').first();
    rows = await mdb
      .prepare(
        `SELECT u.id, u.username, u.email, u.display_name, u.avatar, u.bio, u.role, u.banned, u.ban_reason,
                u.created_at, u.last_login_at
         FROM users u ORDER BY u.created_at ASC LIMIT ? OFFSET ?`,
      )
      .bind(limit, (page - 1) * limit)
      .all();
  }
  const list = rows.results || [];
  const ids = list.map((r) => r.id);
  const counts = new Map();
  if (ids.length) {
    try {
      const marks = ids.map(() => '?').join(', ');
      const crows = await contentDb(env)
        .prepare(`SELECT owner_id, COUNT(*) AS n FROM plugins WHERE owner_id IN (${marks}) GROUP BY owner_id`)
        .bind(...ids)
        .all();
      for (const r of crows.results || []) counts.set(r.owner_id, Number(r.n || 0));
    } catch {
      /* ignore */
    }
  }
  const medalMap = await listUserMedals(env, ids);
  const groupMap = await groupsByUserIds(env, ids);
  return ok({
    items: list.map((r) => ({
      ...publicUser(r),
      banReason: r.ban_reason || '',
      pluginCount: counts.get(r.id) || 0,
      medals: medalMap.get(r.id) || [],
      groups: groupMap.get(r.id) || [],
    })),
    total: Number(totalRow?.n || 0),
    page,
    limit,
  });
}

export async function setUserRole(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'user.role.assign', { web: true });
  await rateLimit(env, request, 'admin-role', 120, 3600);
  const body = await readJson(request, 10_000);
  const role = String(body.role || '');
  if (!['super_admin', 'admin', 'developer'].includes(role)) {
    throw new ApiError(400, '目标角色非法', 'BAD_ROLE');
  }
  if (id === actor.id) throw new ApiError(400, '不能修改自己的角色', 'SELF_ROLE');
  const mdb = mainDb(env);
  const target = await mdb.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  if (target.role === 'security_admin') {
    throw new ApiError(400, '安全策略管理员为系统唯一核心管理员，不可变更', 'ROOT_PROTECTED');
  }
  if (target.role === role) throw new ApiError(400, '该用户已经是这个角色', 'ROLE_SAME');
  const actorRank = ROLE_RANK[actor.role] || 0;
  const targetRank = ROLE_RANK[target.role] || 0;
  const nextRank = ROLE_RANK[role] || 0;
  if (actor.role !== 'security_admin') {
    if (targetRank >= ROLE_RANK.super_admin) {
      throw new ApiError(403, '仅安全策略管理员可调整超级管理员的角色', 'FORBIDDEN');
    }
    if (nextRank >= ROLE_RANK.super_admin) {
      throw new ApiError(403, '仅安全策略管理员可授予超级管理员', 'FORBIDDEN');
    }
  }
  // 基础管理员及以上仍遵守「不能调整同级或更高权限账号」；通过自定义身份组获得该权限的普通账号只受上面的超级管理员保护约束
  if (actorRank <= targetRank && actorRank >= ROLE_RANK.admin) {
    throw new ApiError(403, '不能调整同级或更高权限账号的角色', 'FORBIDDEN');
  }
  const now = Math.floor(Date.now() / 1000);
  await mdb.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').bind(role, now, id).run();
  await revokeUserSessions(env, id);
  await audit(env, request, actor.id, 'user.role', 'user', id, `${target.username}: ${target.role} -> ${role}`);
  const fresh = await mdb.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  return ok({ user: { ...publicUser(fresh), banReason: fresh.ban_reason || '', medals: await getUserMedals(env, id) } });
}

export async function banUser(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, ['user.ban', 'user.unban'], { web: true });
  const actor = auth.user;
  await rateLimit(env, request, 'admin-ban', 120, 3600);
  const body = await readJson(request, 10_000);
  const banned = body.banned === true;
  const reason = cleanString(body.reason ?? '', 200);
  if (banned && !can(auth.grant, 'user.ban')) {
    throw new ApiError(403, '权限不足：需要「封禁用户」权限', 'PERMISSION_DENIED', { permission: 'user.ban' });
  }
  if (!banned && !can(auth.grant, 'user.unban')) {
    throw new ApiError(403, '权限不足：需要「解除封禁」权限', 'PERMISSION_DENIED', { permission: 'user.unban' });
  }
  if (id === actor.id) throw new ApiError(400, '不能封禁自己', 'SELF_BAN');
  const mdb = mainDb(env);
  const target = await mdb.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  if (target.role === 'security_admin') {
    throw new ApiError(400, '安全策略管理员不可被封禁', 'ROOT_PROTECTED');
  }
  if (target.role === 'super_admin' && actor.role !== 'security_admin') {
    throw new ApiError(403, '仅安全策略管理员可处理超级管理员账号', 'FORBIDDEN');
  }
  if (banned && target.role !== 'security_admin') {
    const targetGrant = await resolvePermissions(env, target);
    if (can(targetGrant, 'user.ban.exempt')) {
      throw new ApiError(403, '该账号持有「免疫封禁」权限，无法封禁', 'BAN_EXEMPT');
    }
  }
  const now = Math.floor(Date.now() / 1000);
  const finalReason = banned ? reason || '违反社区规范' : null;
  await mdb.prepare('UPDATE users SET banned = ?, ban_reason = ?, updated_at = ? WHERE id = ?').bind(banned ? 1 : 0, finalReason, now, id).run();
  if (banned) await revokeUserSessions(env, id);
  try {
    await env.KV.delete(`pm:user:${id}`);
  } catch {
    /* ignore */
  }
  await audit(env, request, actor.id, banned ? 'user.ban' : 'user.unban', 'user', id, `${target.username}${finalReason ? `: ${finalReason}` : ''}`);
  const fresh = await mdb.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  return ok({ user: { ...publicUser(fresh), banReason: fresh.ban_reason || '', medals: await getUserMedals(env, id) } });
}

// ---------------- 勋章管理（社交库 DB_SOCIAL） ----------------

export async function listMedals(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'medal.view');
  const sdb = socialDb(env);
  const rows = await sdb
    .prepare(
      `SELECT m.*, (SELECT COUNT(*) FROM user_medals um WHERE um.medal_id = m.id) AS granted_count
       FROM medals m ORDER BY m.sort ASC, m.created_at ASC LIMIT 200`,
    )
    .all();
  return ok({
    colors: MEDAL_COLORS,
    items: (rows.results || []).map((r) => ({
      ...publicMedal(r),
      grantedCount: Number(r.granted_count || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
}

export async function createMedal(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'medal.create', { web: true });
  await rateLimit(env, request, 'admin-medal', 120, 3600);
  const body = await readJson(request, 10_000);
  const input = validateMedalInput(body);
  const sdb = socialDb(env);
  const dup = await sdb.prepare('SELECT id FROM medals WHERE name = ? COLLATE NOCASE').bind(input.name).first();
  if (dup) throw new ApiError(409, '已存在同名勋章', 'MEDAL_NAME_TAKEN');
  const now = Math.floor(Date.now() / 1000);
  const id = randomId('md_');
  await sdb
    .prepare(
      `INSERT INTO medals (id, name, description, color, glyph, sort, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, input.name, input.description || '', input.color || 'blue', input.glyph || '', input.sort || 0, actor.id, now, now)
    .run();
  await audit(env, request, actor.id, 'medal.create', 'medal', id, input.name);
  const row = await sdb.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  return ok({ medal: { ...publicMedal(row), grantedCount: 0, createdAt: now, updatedAt: now } });
}

export async function updateMedal(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'medal.update', { web: true });
  await rateLimit(env, request, 'admin-medal', 120, 3600);
  const sdb = socialDb(env);
  const row = await sdb.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '勋章不存在', 'NOT_FOUND');
  const body = await readJson(request, 10_000);
  const input = validateMedalInput(body, { partial: true });
  if (input.name && input.name.toLowerCase() !== String(row.name).toLowerCase()) {
    const dup = await sdb.prepare('SELECT id FROM medals WHERE name = ? COLLATE NOCASE AND id != ?').bind(input.name, id).first();
    if (dup) throw new ApiError(409, '已存在同名勋章', 'MEDAL_NAME_TAKEN');
  }
  const sets = [];
  const vals = [];
  for (const key of ['name', 'description', 'color', 'glyph', 'sort']) {
    if (input[key] !== undefined) {
      sets.push(`${key} = ?`);
      vals.push(input[key]);
    }
  }
  if (!sets.length) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  const now = Math.floor(Date.now() / 1000);
  sets.push('updated_at = ?');
  vals.push(now, id);
  await sdb.prepare(`UPDATE medals SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
  await audit(env, request, actor.id, 'medal.update', 'medal', id, input.name || row.name);
  const fresh = await sdb.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  const cnt = await sdb.prepare('SELECT COUNT(*) AS n FROM user_medals WHERE medal_id = ?').bind(id).first();
  return ok({
    medal: { ...publicMedal(fresh), grantedCount: Number(cnt?.n || 0), createdAt: fresh.created_at, updatedAt: fresh.updated_at },
  });
}

export async function deleteMedal(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'medal.delete', { web: true });
  const sdb = socialDb(env);
  const row = await sdb.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '勋章不存在', 'NOT_FOUND');
  const cnt = await sdb.prepare('SELECT COUNT(*) AS n FROM user_medals WHERE medal_id = ?').bind(id).first();
  await sdb.prepare('DELETE FROM user_medals WHERE medal_id = ?').bind(id).run();
  await sdb.prepare('DELETE FROM medals WHERE id = ?').bind(id).run();
  await audit(env, request, actor.id, 'medal.delete', 'medal', id, `${row.name}（撤销 ${Number(cnt?.n || 0)} 次授予）`);
  return ok({ deleted: true });
}

export async function setUserMedals(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, ['medal.grant', 'medal.revoke'], { web: true });
  const actor = auth.user;
  await rateLimit(env, request, 'admin-medal-grant', 300, 3600);
  const target = await mainDb(env).prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  const body = await readJson(request, 5000);
  const action = String(body.action || '');
  const medalId = cleanString(String(body.medalId || ''), 40);
  if (action !== 'grant' && action !== 'revoke') throw new ApiError(400, '未知的勋章操作', 'BAD_ACTION');
  if (!can(auth.grant, action === 'grant' ? 'medal.grant' : 'medal.revoke')) {
    throw new ApiError(403, `权限不足：需要「${action === 'grant' ? '授予勋章' : '撤销勋章'}」权限`, 'PERMISSION_DENIED');
  }
  const sdb = socialDb(env);
  const medal = await sdb.prepare('SELECT * FROM medals WHERE id = ?').bind(medalId).first();
  if (!medal) throw new ApiError(404, '勋章不存在', 'NOT_FOUND');
  const now = Math.floor(Date.now() / 1000);
  if (action === 'grant') {
    const note = cleanString(body.note ?? '', 100);
    await sdb
      .prepare(
        `INSERT INTO user_medals (user_id, medal_id, granted_by, note, granted_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, medal_id) DO UPDATE SET granted_by = excluded.granted_by, note = excluded.note, granted_at = excluded.granted_at`,
      )
      .bind(id, medalId, actor.id, note, now)
      .run();
    await audit(env, request, actor.id, 'medal.grant', 'user', id, `${target.username} <- ${medal.name}${note ? ` | ${note}` : ''}`);
  } else {
    await sdb.prepare('DELETE FROM user_medals WHERE user_id = ? AND medal_id = ?').bind(id, medalId).run();
    await audit(env, request, actor.id, 'medal.revoke', 'user', id, `${target.username} -/- ${medal.name}`);
  }
  return ok({ medals: await getUserMedals(env, id) });
}

// ---------------- 评价管理 ----------------

async function recomputeRating(db, pluginId) {
  const row = await db
    .prepare('SELECT COUNT(*) AS n, COALESCE(AVG(rating), 0) AS avg FROM plugin_reviews WHERE plugin_id = ?')
    .bind(pluginId)
    .first();
  const count = Number(row?.n || 0);
  const avg = count ? Math.round(Number(row.avg) * 100) / 100 : 0;
  await db.prepare('UPDATE plugins SET rating_avg = ?, rating_count = ? WHERE id = ?').bind(avg, count, pluginId).run();
  return { ratingAvg: avg, ratingCount: count };
}

export async function listReviews(ctx) {
  const { env, request, url } = ctx;
  await requirePerm(env, request, 'rating.view');
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const rating = parseIntRange(url.searchParams.get('rating'), 0, 0, 5);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 1000);
  const limit = 20;
  const cdb = contentDb(env);
  const where = [];
  const binds = [];
  if (rating >= 1 && rating <= 5) {
    where.push('r.rating = ?');
    binds.push(rating);
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    const uidRows = await mainDb(env)
      .prepare("SELECT id FROM users WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' LIMIT 200")
      .bind(like, like)
      .all();
    const uids = (uidRows.results || []).map((r) => r.id).filter(Boolean);
    if (uids.length) {
      where.push(`(r.content LIKE ? ESCAPE '\\' OR r.reply LIKE ? ESCAPE '\\' OR r.user_id IN (${uids.map(() => '?').join(', ')}))`);
      binds.push(like, like, ...uids);
    } else {
      where.push("(r.content LIKE ? ESCAPE '\\' OR r.reply LIKE ? ESCAPE '\\')");
      binds.push(like, like);
    }
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = await cdb.prepare(`SELECT COUNT(*) AS n FROM plugin_reviews r ${w}`).bind(...binds).first();
  const rows = await cdb
    .prepare(`SELECT r.* FROM plugin_reviews r ${w} ORDER BY r.updated_at DESC, r.created_at DESC LIMIT ? OFFSET ?`)
    .bind(...binds, limit, (page - 1) * limit)
    .all();
  const list = rows.results || [];
  const users = await findUsersByIds(env, list.map((r) => r.user_id), 'id, username, display_name, avatar, role');
  const pids = [...new Set(list.map((r) => r.plugin_id))];
  const pmap = new Map();
  if (pids.length) {
    const marks = pids.map(() => '?').join(', ');
    const prows = await cdb.prepare(`SELECT id, slug, name FROM plugins WHERE id IN (${marks})`).bind(...pids).all();
    for (const p of prows.results || []) pmap.set(p.id, p);
  }
  const items = list.map((r) => {
    const u = users.get(r.user_id);
    const p = pmap.get(r.plugin_id);
    return {
      id: r.id,
      rating: Number(r.rating || 0),
      content: r.content || '',
      reply: r.reply || '',
      replyAt: r.reply_at || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      user: {
        id: r.user_id,
        username: u?.username || '',
        displayName: u?.display_name || u?.username || '已注销用户',
        avatar: u?.avatar || null,
        role: u?.role || 'developer',
      },
      plugin: { id: r.plugin_id, slug: p?.slug || '', name: p?.name || '（插件已删除）' },
    };
  });
  return ok({ items, total: Number(totalRow?.n || 0), page, limit });
}

export async function deleteReview(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'rating.delete.any', { web: true });
  await rateLimit(env, request, 'admin-review-delete', 120, 3600);
  const cdb = contentDb(env);
  const row = await cdb.prepare('SELECT * FROM plugin_reviews WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '评价不存在', 'NOT_FOUND');
  const plugin = await cdb.prepare('SELECT id, slug, name FROM plugins WHERE id = ?').bind(row.plugin_id).first();
  await cdb.prepare('DELETE FROM plugin_reviews WHERE id = ?').bind(id).run();
  const rating = await recomputeRating(cdb, row.plugin_id);
  await audit(
    env,
    request,
    actor.id,
    'review.remove',
    'plugin',
    row.plugin_id,
    `${plugin?.slug || row.plugin_id} · ${row.rating}★ · ${(row.content || '').slice(0, 60)}`,
  );
  return ok({ deleted: true, rating });
}

// ---------------- 媒体管理（DB_MEDIA 元数据 + KV_MEDIA 二进制，兼容旧 content.media） ----------------

export async function listMedia(ctx) {
  const { env, request, url } = ctx;
  await requirePerm(env, request, 'media.view.any');
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const kind = cleanString(url.searchParams.get('kind') || '', 20);
  const owner = cleanString(url.searchParams.get('owner') || '', 80);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 1000);
  const limit = 24;
  const cdb = contentDb(env);

  const runQuery = async (db, alias) => {
    const where = [];
    const binds = [];
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
      where.push(`(${alias}.name LIKE ? ESCAPE '\\' OR ${alias}.id LIKE ? ESCAPE '\\')`);
      binds.push(like, like);
    }
    if (kind && MEDIA_KINDS.includes(kind)) {
      where.push(`${alias}.kind = ?`);
      binds.push(kind);
    }
    if (owner) {
      where.push(`${alias}.owner_id = ?`);
      binds.push(owner);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = await db.prepare(`SELECT COUNT(*) AS n FROM media ${alias} ${w}`).bind(...binds).first();
    const r = await db
      .prepare(
        `SELECT ${alias}.id, ${alias}.owner_id, ${alias}.plugin_id, ${alias}.kind, ${alias}.name, ${alias}.mime,
                ${alias}.size, ${alias}.width, ${alias}.height, ${alias}.created_at
         FROM media ${alias} ${w} ORDER BY ${alias}.created_at DESC LIMIT ? OFFSET ?`,
      )
      .bind(...binds, limit, (page - 1) * limit)
      .all();
    return { total: Number(totalRow?.n || 0), rows: r.results || [] };
  };

  let legacy = false;
  let main = { total: 0, rows: [] };
  try {
    main = await runQuery(mediaDb(env), 'm');
  } catch {
    main = { total: 0, rows: [] };
  }
  if (main.total === 0) {
    try {
      const old = await runQuery(cdb, 'm');
      if (old.total > 0) {
        main = old;
        legacy = true;
      }
    } catch {
      /* ignore */
    }
  }

  const list = main.rows;
  const users = await findUsersByIds(env, list.map((r) => r.owner_id), 'id, username, display_name');
  const pids = [...new Set(list.map((r) => r.plugin_id).filter(Boolean))];
  const pmap = new Map();
  if (pids.length) {
    const marks = pids.map(() => '?').join(', ');
    const prows = await cdb.prepare(`SELECT id, slug, name FROM plugins WHERE id IN (${marks})`).bind(...pids).all();
    for (const p of prows.results || []) pmap.set(p.id, p);
  }
  const origin = ctx.url.origin;
  const items = list.map((r) => {
    const u = users.get(r.owner_id);
    const p = r.plugin_id ? pmap.get(r.plugin_id) : null;
    return {
      id: r.id,
      ownerId: r.owner_id,
      ownerUsername: u?.username || '',
      ownerName: u?.display_name || '',
      pluginId: r.plugin_id || null,
      pluginSlug: p?.slug || '',
      pluginName: p?.name || '',
      kind: r.kind || 'screenshot',
      name: r.name || '',
      mime: r.mime,
      size: Number(r.size || 0),
      width: Number(r.width || 0),
      height: Number(r.height || 0),
      legacy: legacy || !!r.legacy,
      createdAt: r.created_at,
      url: `${origin}/PM/api/media/${encodeURIComponent(r.id)}`,
    };
  });

  let usage = { count: 0, bytes: 0 };
  let legacyCount = 0;
  try {
    usage = await mediaUsage(env);
  } catch {
    /* ignore */
  }
  try {
    // 旧版 content.media 中尚未迁移的记录数（跨库不 JOIN：先取旧库 id 列表，再排除媒体库已有 id）
    const oldRows = (await cdb.prepare('SELECT id FROM media').all()).results || [];
    if (oldRows.length) {
      const ids = oldRows.map((r) => r.id);
      const existing = new Set();
      const mdb = mediaDb(env);
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const marks = chunk.map(() => '?').join(', ');
        try {
          const found = (await mdb.prepare(`SELECT id FROM media WHERE id IN (${marks})`).bind(...chunk).all()).results || [];
          for (const r of found) existing.add(r.id);
        } catch {
          /* ignore */
        }
      }
      legacyCount = ids.filter((id) => !existing.has(id)).length;
    }
  } catch {
    legacyCount = 0;
  }
  return ok({
    items,
    total: main.total,
    page,
    limit,
    usage: { ...usage, legacyCount, legacy },
    limits: { perUser: MEDIA_MAX_PER_USER, bytesPerUser: MEDIA_MAX_BYTES_PER_USER, maxBytes: MEDIA_MAX_BYTES },
  });
}

export async function deleteMedia(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'media.delete.any', { web: true });
  await rateLimit(env, request, 'admin-media-delete', 120, 3600);
  const row = await readMediaMeta(env, id);
  if (!row) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  await deleteMediaRow(env, row, { detach: true });
  await audit(env, request, actor.id, 'media.remove', 'media', id, `${row.name || id} | 释放 ${Number(row.size || 0)} 字节`);
  return ok({ deleted: true, freedBytes: Number(row.size || 0) });
}

// ---------------- 公告管理（主库 DB） ----------------

function publicAnnouncement(row) {
  return {
    id: row.id,
    title: row.title,
    content: row.content || '',
    kind: ['info', 'warn', 'success'].includes(row.kind) ? row.kind : 'info',
    image: row.image || '',
    link: row.link || '',
    active: !!row.active,
    createdAt: row.created_at,
    expiresAt: row.expires_at || null,
  };
}

/** 图片字段：允许媒体 id（md_xxx）或外链 https 图片；链接允许 http(s) 或站内相对路径 */
function validateImageRef(v, label = '图片') {
  const s = cleanString(v ?? '', 300);
  if (!s) return '';
  if (/^md_[A-Za-z0-9_-]{6,40}$/.test(s)) return s;
  if (/^https:\/\//i.test(s)) return s;
  if (/^\/PM\/api\/media\/[A-Za-z0-9_-]+$/.test(s)) return s;
  throw new ApiError(400, `${label}必须是媒体库 id 或 https 图片地址`, 'BAD_IMAGE_REF');
}

function validateLinkRef(v) {
  const s = cleanString(v ?? '', 500);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  throw new ApiError(400, '跳转链接必须是 http(s) 地址或站内路径', 'BAD_LINK_REF');
}

function validateAnnouncement(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.title !== undefined) {
    const title = cleanString(body.title ?? '', 80);
    if (title.length < 2) throw new ApiError(400, '公告标题至少 2 个字符', 'BAD_ANNOUNCEMENT_TITLE');
    out.title = title;
  }
  if (!partial || body.content !== undefined) out.content = cleanString(body.content ?? '', 1000);
  if (!partial || body.kind !== undefined) {
    const kind = cleanString(body.kind ?? 'info', 12);
    out.kind = ['info', 'warn', 'success'].includes(kind) ? kind : 'info';
  }
  if (!partial || body.active !== undefined) out.active = body.active === false || body.active === 0 ? 0 : 1;
  if (!partial || body.image !== undefined) out.image = validateImageRef(body.image);
  if (!partial || body.link !== undefined) out.link = validateLinkRef(body.link);
  if (body.expiresAt !== undefined) {
    if (body.expiresAt === null || body.expiresAt === '' || body.expiresAt === 0) out.expires_at = null;
    else {
      const n = Number(body.expiresAt);
      if (!Number.isFinite(n) || n < 0) throw new ApiError(400, '过期时间格式非法', 'BAD_EXPIRES');
      out.expires_at = Math.trunc(n);
    }
  }
  return out;
}

export async function listAnnouncements(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'announcement.view');
  const rows = await mainDb(env).prepare('SELECT * FROM announcements ORDER BY created_at DESC LIMIT 100').all();
  return ok({ items: (rows.results || []).map(publicAnnouncement) });
}

export async function createAnnouncement(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'announcement.create', { web: true });
  await rateLimit(env, request, 'admin-announce', 60, 3600);
  const body = await readJson(request, 20_000);
  const input = validateAnnouncement(body);
  const id = randomId('an_');
  const now = Math.floor(Date.now() / 1000);
  await mainDb(env)
    .prepare('INSERT INTO announcements (id, title, content, kind, image, link, active, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(
      id,
      input.title,
      input.content || '',
      input.kind || 'info',
      input.image || '',
      input.link || '',
      input.active ?? 1,
      actor.id,
      now,
      input.expires_at ?? null,
    )
    .run();
  await audit(env, request, actor.id, 'announcement.create', 'announcement', id, input.title);
  const row = await mainDb(env).prepare('SELECT * FROM announcements WHERE id = ?').bind(id).first();
  return ok({ announcement: publicAnnouncement(row) });
}

export async function updateAnnouncement(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'announcement.update', { web: true });
  await rateLimit(env, request, 'admin-announce', 60, 3600);
  const mdb = mainDb(env);
  const row = await mdb.prepare('SELECT * FROM announcements WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '公告不存在', 'NOT_FOUND');
  const body = await readJson(request, 20_000);
  const patch = validateAnnouncement(body, { partial: true });
  const cols = Object.keys(patch);
  if (!cols.length) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  await mdb
    .prepare(`UPDATE announcements SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
    .bind(...cols.map((c) => patch[c]), id)
    .run();
  await audit(env, request, actor.id, 'announcement.update', 'announcement', id, patch.title || row.title);
  const fresh = await mdb.prepare('SELECT * FROM announcements WHERE id = ?').bind(id).first();
  return ok({ announcement: publicAnnouncement(fresh) });
}

export async function deleteAnnouncement(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'announcement.delete', { web: true });
  await rateLimit(env, request, 'admin-announce', 60, 3600);
  const mdb = mainDb(env);
  const row = await mdb.prepare('SELECT * FROM announcements WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '公告不存在', 'NOT_FOUND');
  await mdb.prepare('DELETE FROM announcements WHERE id = ?').bind(id).run();
  await audit(env, request, actor.id, 'announcement.delete', 'announcement', id, row.title);
  return ok({ deleted: true });
}

// ---------------- 官网首页 Banner ----------------

function publicBanner(row) {
  return {
    id: row.id,
    title: row.title || '',
    subtitle: row.subtitle || '',
    image: row.image || '',
    link: row.link || '',
    sort: Number(row.sort || 0),
    active: !!row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateBanner(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.title !== undefined) out.title = cleanString(body.title ?? '', 80);
  if (!partial || body.subtitle !== undefined) out.subtitle = cleanString(body.subtitle ?? '', 200);
  if (!partial || body.image !== undefined) out.image = validateImageRef(body.image, 'Banner 图片');
  if (!partial || body.link !== undefined) out.link = validateLinkRef(body.link);
  if (!partial || body.sort !== undefined) {
    const n = Number(body.sort ?? 0);
    out.sort = Number.isFinite(n) ? Math.max(-9999, Math.min(9999, Math.trunc(n))) : 0;
  }
  if (!partial || body.active !== undefined) out.active = body.active === false || body.active === 0 ? 0 : 1;
  return out;
}

export async function listBanners(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'banner.view');
  const rows = await mainDb(env).prepare('SELECT * FROM banners ORDER BY sort ASC, created_at DESC LIMIT 100').all();
  return ok({ items: (rows.results || []).map(publicBanner) });
}

export async function createBanner(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'banner.create', { web: true });
  await rateLimit(env, request, 'admin-banner', 60, 3600);
  const body = await readJson(request, 20_000);
  const input = validateBanner(body);
  const id = randomId('bn_');
  const now = Math.floor(Date.now() / 1000);
  await mainDb(env)
    .prepare('INSERT INTO banners (id, title, subtitle, image, link, sort, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, input.title, input.subtitle, input.image, input.link, input.sort, input.active, now, now)
    .run();
  await audit(env, request, actor.id, 'banner.create', 'banner', id, input.title);
  const row = await mainDb(env).prepare('SELECT * FROM banners WHERE id = ?').bind(id).first();
  return ok({ banner: publicBanner(row) });
}

export async function updateBanner(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'banner.update', { web: true });
  await rateLimit(env, request, 'admin-banner', 60, 3600);
  const mdb = mainDb(env);
  const row = await mdb.prepare('SELECT * FROM banners WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, 'Banner 不存在', 'NOT_FOUND');
  const body = await readJson(request, 20_000);
  const patch = validateBanner(body, { partial: true });
  const cols = Object.keys(patch);
  if (!cols.length) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  patch.updated_at = Math.floor(Date.now() / 1000);
  cols.push('updated_at');
  await mdb
    .prepare(`UPDATE banners SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
    .bind(...cols.map((c) => patch[c]), id)
    .run();
  await audit(env, request, actor.id, 'banner.update', 'banner', id, patch.title || row.title);
  const fresh = await mdb.prepare('SELECT * FROM banners WHERE id = ?').bind(id).first();
  return ok({ banner: publicBanner(fresh) });
}

export async function deleteBanner(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'banner.delete', { web: true });
  await rateLimit(env, request, 'admin-banner', 60, 3600);
  const mdb = mainDb(env);
  const row = await mdb.prepare('SELECT * FROM banners WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, 'Banner 不存在', 'NOT_FOUND');
  await mdb.prepare('DELETE FROM banners WHERE id = ?').bind(id).run();
  await audit(env, request, actor.id, 'banner.delete', 'banner', id, row.title);
  return ok({ deleted: true });
}

// ---------------- 安全策略设置 ----------------

/** 读取安全策略（当前仅人机验证总开关）。任何管理员可读 */
export async function getSecuritySettings(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'security.settings.view');
  return ok({ turnstileEnabled: !(await turnstileDisabled(env)) });
}

/** 修改安全策略：开关人机验证组件（登录 / 注册 / 管理后台统一生效）。仅 security_admin / super_admin */
export async function updateSecuritySettings(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'security.turnstile.toggle', { web: true });
  await rateLimit(env, request, 'admin-security', 20, 3600);
  const body = await readJson(request, 2000);
  const enabled = body.turnstileEnabled === true || body.turnstileEnabled === 'on';
  try {
    await env.KV.put('pm:cfg:turnstile', enabled ? 'on' : 'off');
  } catch {
    throw new ApiError(503, '设置保存失败，请稍后再试', 'KV_FAIL');
  }
  await audit(env, request, actor.id, 'security.turnstile_toggle', 'system', 'turnstile', enabled ? 'on' : 'off');
  return ok({ turnstileEnabled: enabled });
}

/** 管理员上传图片（公告 / Banner 用）：写入 DB_MEDIA + KV_MEDIA，返回媒体 id */
export async function uploadAdminMedia(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user: actor } = await requirePerm(env, request, 'media.library.manage', { web: true });
  await rateLimit(env, request, 'admin-media-upload', 120, 3600);
  const body = await readJson(request, 3_000_000);
  const { mime, bytes } = decodeDataUrl(body.dataUrl);
  if (!/^image\/(png|jpeg|webp|gif)$/i.test(mime)) {
    throw new ApiError(400, '仅支持 PNG / JPEG / WebP / GIF 图片', 'BAD_IMAGE');
  }
  if (bytes.length > MEDIA_MAX_BYTES) {
    throw new ApiError(413, `图片不能超过 ${Math.round(MEDIA_MAX_BYTES / 1024)}KB`, 'IMAGE_TOO_LARGE');
  }
  const usage = await mediaUsage(env, actor.id);
  if (usage.count >= MEDIA_MAX_PER_USER) {
    throw new ApiError(409, `图片数量已达上限（${MEDIA_MAX_PER_USER} 张）`, 'MEDIA_FULL');
  }
  if (usage.bytes + bytes.length > MEDIA_MAX_BYTES_PER_USER) {
    throw new ApiError(409, '图片存储空间已达上限', 'MEDIA_QUOTA');
  }
  const id = randomId('md_');
  const name = cleanString(body.name ?? 'image', 80) || 'image';
  const kind = MEDIA_KINDS.includes(body.kind) ? body.kind : 'other';
  const now = Math.floor(Date.now() / 1000);
  await mediaDb(env)
    .prepare('INSERT INTO media (id, owner_id, plugin_id, kind, name, mime, size, width, height, sha256, legacy, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, 0, 0, ?, 0, ?)')
    .bind(id, actor.id, kind, name, mime, bytes.length, await digestBytes(bytes), now)
    .run();
  await writeMediaBytes(env, id, bytes);
  await audit(env, request, actor.id, 'media.upload', 'media', id, `${name} ${bytes.length}B`);
  return ok({ id, url: `${ctx.url.origin}/PM/api/media/${id}`, name, size: bytes.length, mime });
}

// ---------------- 审计日志 ----------------

export async function listAudit(ctx) {
  const { env, request, url } = ctx;
  await requirePerm(env, request, 'audit.view');
  const limit = parseIntRange(url.searchParams.get('limit'), 50, 1, 120);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 2000);
  const kind = cleanString(url.searchParams.get('kind') || '', 24);
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const adb = auditDb(env);
  const where = [];
  const binds = [];
  if (kind) {
    where.push("a.action LIKE ? ESCAPE '\\'");
    binds.push(`${kind.replace(/[\\%_]/g, (m) => '\\' + m)}.%`);
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    // 跨库不能 JOIN：先在主库查出匹配用户 id，再在审计库按 actor_id 过滤
    let uidRows = { results: [] };
    try {
      uidRows = await mainDb(env)
        .prepare("SELECT id FROM users WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' LIMIT 100")
        .bind(like, like)
        .all();
    } catch {
      uidRows = { results: [] };
    }
    const uids = (uidRows.results || []).map((r) => r.id).filter(Boolean);
    if (uids.length) {
      where.push(
        `(a.detail LIKE ? ESCAPE '\\' OR a.action LIKE ? ESCAPE '\\' OR a.target_id = ? OR a.actor_id IN (${uids.map(() => '?').join(', ')}))`,
      );
      binds.push(like, like, q, ...uids);
    } else {
      where.push("(a.detail LIKE ? ESCAPE '\\' OR a.action LIKE ? ESCAPE '\\' OR a.target_id = ?)");
      binds.push(like, like, q);
    }
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = await adb.prepare(`SELECT COUNT(*) AS n FROM audit_logs a ${w}`).bind(...binds).first();
  const rows = await adb
    .prepare(
      `SELECT a.id, a.actor_id, a.action, a.target_type, a.target_id, a.detail, a.created_at
       FROM audit_logs a
       ${w}
       ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    )
    .bind(...binds, limit, (page - 1) * limit)
    .all();
  const list = rows.results || [];
  const actors = await findUsersByIds(env, list.map((r) => r.actor_id), 'id, username, display_name');
  const items = list.map((r) => ({
    ...r,
    actor_username: actors.get(r.actor_id)?.username || '',
    actor_name: actors.get(r.actor_id)?.display_name || '',
  }));
  return ok({ items, total: Number(totalRow?.n || 0), page, limit });
}

export { ROLE_RANK };
