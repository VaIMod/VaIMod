// 管理员路由：审核插件、上线下架、用户角色 / 封禁、审计日志、概览
import { ApiError, ok, readJson, assertSameSite, cleanString, parseIntRange } from '../http.js';
import { requireUser, audit, revokeUserSessions, publicUser, ROLE_RANK } from '../auth.js';
import { parseTags, scanPluginCode } from '../plugins.js';

function parseScan(raw) {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

function adminPlugin(row, includeCode = false, versions = null) {
  const out = {
    id: row.id,
    slug: row.slug,
    pluginId: row.plugin_uid,
    ownerId: row.owner_id,
    ownerUsername: row.owner_username || '',
    ownerName: row.owner_name || '',
    name: row.name,
    summary: row.summary,
    description: row.description || '',
    category: row.category,
    tags: parseTags(row.tags),
    icon: row.icon || '',
    logo: row.logo || '',
    cover: row.cover || '',
    homepage: row.homepage || '',
    license: row.license || '',
    version: row.version,
    changelog: row.changelog || '',
    codeSha256: row.code_sha256,
    codeSize: row.code_size,
    scan: parseScan(row.scan_report),
    status: row.status,
    rejectReason: row.reject_reason || '',
    liveVersion: row.live_version || null,
    liveSha256: row.live_sha256 || null,
    downloads: Number(row.downloads || 0),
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

export async function overview(ctx) {
  const { env, request } = ctx;
  await requireUser(env, request, 'admin');
  const [u, p, pending, live, dl] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM users').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM plugins').first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM plugins WHERE status = 'pending'").first(),
    env.DB.prepare(
      "SELECT COUNT(*) AS n FROM plugins WHERE live_version IS NOT NULL AND status != 'offline'",
    ).first(),
    env.DB.prepare('SELECT COALESCE(SUM(downloads), 0) AS n FROM plugins').first(),
  ]);
  const recent = await env.DB.prepare(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.created_at, u.username AS actor_username
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 8`,
  ).all();
  return ok({
    stats: {
      users: Number(u?.n || 0),
      plugins: Number(p?.n || 0),
      pending: Number(pending?.n || 0),
      live: Number(live?.n || 0),
      downloads: Number(dl?.n || 0),
    },
    recent: recent.results || [],
  });
}

export async function listPlugins(ctx) {
  const { env, request, url } = ctx;
  await requireUser(env, request, 'admin');
  const status = cleanString(url.searchParams.get('status') || '', 20);
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const where = [];
  const binds = [];
  if (['pending', 'published', 'rejected', 'offline'].includes(status)) {
    where.push('p.status = ?');
    binds.push(status);
  }
  if (q) {
    where.push("(p.name LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')");
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    binds.push(like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await env.DB.prepare(
    `SELECT p.*, u.username AS owner_username, u.display_name AS owner_name
     FROM plugins p JOIN users u ON u.id = p.owner_id
     ${w}
     ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.updated_at DESC
     LIMIT 200`,
  )
    .bind(...binds)
    .all();
  return ok({ items: (rows.results || []).map((r) => adminPlugin(r, false)) });
}

export async function getPlugin(ctx, id) {
  const { env, request } = ctx;
  await requireUser(env, request, 'admin');
  const row = await env.DB.prepare(
    `SELECT p.*, u.username AS owner_username, u.display_name AS owner_name
     FROM plugins p JOIN users u ON u.id = p.owner_id WHERE p.id = ?`,
  )
    .bind(id)
    .first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const versions = await env.DB.prepare(
    'SELECT version, changelog, code_sha256, code_size, created_at FROM plugin_versions WHERE plugin_id = ? ORDER BY created_at DESC LIMIT 30',
  )
    .bind(id)
    .all();
  return ok({
    plugin: adminPlugin(row, true, versions.results || []),
  });
}

export async function reviewPlugin(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const auth = await requireUser(env, request, 'admin');
  const actor = auth.user;
  const body = await readJson(request, 10_000);
  const action = String(body.action || '');
  const note = cleanString(body.note ?? '', 500);
  if (!['approve', 'reject', 'offline', 'online'].includes(action)) {
    throw new ApiError(400, '未知审核动作', 'BAD_ACTION');
  }
  const row = await env.DB.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id === actor.id && actor.role !== 'security_admin') {
    throw new ApiError(403, '不能审核自己上传的插件', 'SELF_REVIEW');
  }
  const now = Math.floor(Date.now() / 1000);
  const slug = row.slug;
  const cacheKey = `pm:live:${slug}`;

  if (action === 'approve') {
    if (!row.code || !row.version) throw new ApiError(400, '插件缺少有效源码', 'NO_CODE');
    const rescan = scanPluginCode(row.code);
    if (rescan.critical.length > 0) {
      throw new ApiError(422, `上线前复审未通过：${rescan.critical.join('；')}`, 'RESCAN_FAILED');
    }
    const uidConflict = await env.DB.prepare(
      "SELECT slug FROM plugins WHERE plugin_uid = ? AND id != ? AND live_version IS NOT NULL AND status != 'offline' LIMIT 1",
    )
      .bind(row.plugin_uid, id)
      .first();
    if (uidConflict) {
      throw new ApiError(409, `插件 id 与其他已上线插件冲突（${uidConflict.slug}），无法上线`, 'PLUGIN_ID_CONFLICT');
    }
    await env.DB.prepare(
      `INSERT INTO plugin_versions (plugin_id, version, changelog, code, code_sha256, code_size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(plugin_id, version) DO UPDATE SET
         changelog = excluded.changelog, code = excluded.code, code_sha256 = excluded.code_sha256,
         code_size = excluded.code_size, created_at = excluded.created_at`,
    )
      .bind(id, row.version, row.changelog || '', row.code, row.code_sha256, row.code_size, now)
      .run();
    await env.DB.prepare(
      `UPDATE plugins SET status = 'published', live_version = ?, live_sha256 = ?, reject_reason = NULL,
         published_at = COALESCE(published_at, ?), reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(row.version, row.code_sha256, now, actor.id, now, now, id)
      .run();
    try {
      await env.KV.put(
        cacheKey,
        JSON.stringify({ code: row.code, sha: row.code_sha256, version: row.version }),
        { expirationTtl: 3600 },
      );
    } catch {
      /* ignore */
    }
  } else if (action === 'reject') {
    if (!note) throw new ApiError(400, '请填写驳回原因', 'NOTE_REQUIRED');
    await env.DB.prepare(
      `UPDATE plugins SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(note, actor.id, now, now, id)
      .run();
  } else if (action === 'offline') {
    await env.DB.prepare(
      `UPDATE plugins SET status = 'offline', reject_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(note || '管理员下架', actor.id, now, now, id)
      .run();
    try {
      await env.KV.delete(cacheKey);
    } catch {
      /* ignore */
    }
  } else if (action === 'online') {
    if (!row.live_version) throw new ApiError(400, '该插件从未通过审核，无法直接上架', 'NO_LIVE');
    await env.DB.prepare(
      `UPDATE plugins SET status = 'published', reject_reason = NULL, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(actor.id, now, now, id)
      .run();
    try {
      await env.KV.delete(cacheKey);
    } catch {
      /* ignore */
    }
  }
  await audit(
    env,
    request,
    actor.id,
    `plugin.${action}`,
    'plugin',
    id,
    `${slug}@${row.version}${note ? ` | ${note}` : ''}`,
  );
  const fresh = await env.DB.prepare(
    `SELECT p.*, u.username AS owner_username, u.display_name AS owner_name
     FROM plugins p JOIN users u ON u.id = p.owner_id WHERE p.id = ?`,
  )
    .bind(id)
    .first();
  return ok({ plugin: adminPlugin(fresh, false) });
}

export async function listUsers(ctx) {
  const { env, request, url } = ctx;
  await requireUser(env, request, 'admin');
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 100);
  const limit = 30;
  let rows;
  let totalRow;
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    totalRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\'",
    )
      .bind(like, like, like)
      .first();
    rows = await env.DB.prepare(
      `SELECT u.id, u.username, u.email, u.display_name, u.avatar, u.bio, u.role, u.banned, u.ban_reason,
              u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM plugins p WHERE p.owner_id = u.id) AS plugin_count
       FROM users u
       WHERE u.username LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\'
       ORDER BY u.created_at ASC LIMIT ? OFFSET ?`,
    )
      .bind(like, like, like, limit, (page - 1) * limit)
      .all();
  } else {
    totalRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    rows = await env.DB.prepare(
      `SELECT u.id, u.username, u.email, u.display_name, u.avatar, u.bio, u.role, u.banned, u.ban_reason,
              u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM plugins p WHERE p.owner_id = u.id) AS plugin_count
       FROM users u ORDER BY u.created_at ASC LIMIT ? OFFSET ?`,
    )
      .bind(limit, (page - 1) * limit)
      .all();
  }
  return ok({
    items: (rows.results || []).map((r) => ({
      ...publicUser(r),
      banReason: r.ban_reason || '',
      pluginCount: Number(r.plugin_count || 0),
    })),
    total: Number(totalRow?.n || 0),
    page,
    limit,
  });
}

export async function setUserRole(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'security_admin');
  const body = await readJson(request, 10_000);
  const role = String(body.role || '');
  if (!['super_admin', 'admin', 'developer'].includes(role)) {
    throw new ApiError(400, '目标角色非法', 'BAD_ROLE');
  }
  if (id === actor.id) throw new ApiError(400, '不能修改自己的角色', 'SELF_ROLE');
  const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  if (target.role === 'security_admin') {
    throw new ApiError(400, '安全策略管理员为系统唯一核心管理员，不可变更', 'ROOT_PROTECTED');
  }
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
    .bind(role, now, id)
    .run();
  await revokeUserSessions(env, id);
  await audit(env, request, actor.id, 'user.role', 'user', id, `${target.username}: ${target.role} -> ${role}`);
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  return ok({ user: publicUser(fresh) });
}

export async function banUser(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'super_admin');
  const body = await readJson(request, 10_000);
  const banned = body.banned === true;
  const reason = cleanString(body.reason ?? '', 200);
  if (id === actor.id) throw new ApiError(400, '不能封禁自己', 'SELF_BAN');
  const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  if (target.role === 'security_admin') {
    throw new ApiError(400, '安全策略管理员不可被封禁', 'ROOT_PROTECTED');
  }
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    'UPDATE users SET banned = ?, ban_reason = ?, updated_at = ? WHERE id = ?',
  )
    .bind(banned ? 1 : 0, banned ? reason || '违反社区规范' : null, now, id)
    .run();
  if (banned) await revokeUserSessions(env, id);
  try {
    await env.KV.delete(`pm:user:${id}`);
  } catch {
    /* ignore */
  }
  await audit(env, request, actor.id, banned ? 'user.ban' : 'user.unban', 'user', id, `${target.username}${reason ? `: ${reason}` : ''}`);
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  return ok({ user: publicUser(fresh) });
}

export async function listAudit(ctx) {
  const { env, request, url } = ctx;
  await requireUser(env, request, 'admin');
  const limit = parseIntRange(url.searchParams.get('limit'), 100, 1, 200);
  const rows = await env.DB.prepare(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.ip_hash, a.created_at,
            u.username AS actor_username, u.display_name AS actor_name
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     ORDER BY a.id DESC LIMIT ?`,
  )
    .bind(limit)
    .all();
  return ok({ items: rows.results || [] });
}

export { ROLE_RANK };
