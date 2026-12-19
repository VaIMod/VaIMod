// 管理路由：审核插件、用户角色 / 封禁、勋章管理、审计日志、概览
import { ApiError, ok, readJson, assertSameSite, cleanString, parseIntRange } from '../http.js';
import { requireUser, audit, revokeUserSessions, publicUser, ROLE_RANK } from '../auth.js';
import { rateLimit, randomId } from '../security.js';
import { parseTags, scanPluginCode } from '../plugins.js';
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

function ymdUtc(ts) {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

export async function overview(ctx) {
  const { env, request } = ctx;
  await requireUser(env, request, 'admin');
  const now = Math.floor(Date.now() / 1000);
  const dayStart = Math.floor(now / 86400) * 86400;
  const since = dayStart - 13 * 86400;
  const [u, p, pending, live, dl, banned, medals] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM users').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM plugins').first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM plugins WHERE status = 'pending'").first(),
    env.DB.prepare(
      "SELECT COUNT(*) AS n FROM plugins WHERE live_version IS NOT NULL AND status != 'offline'",
    ).first(),
    env.DB.prepare('SELECT COALESCE(SUM(downloads), 0) AS n FROM plugins').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE banned = 1').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM medals').first(),
  ]);
  const [userTrend, pluginTrend] = await Promise.all([
    env.DB.prepare(
      "SELECT date(created_at, 'unixepoch') AS d, COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY d",
    )
      .bind(since)
      .all(),
    env.DB.prepare(
      "SELECT date(created_at, 'unixepoch') AS d, COUNT(*) AS n FROM plugins WHERE created_at >= ? GROUP BY d",
    )
      .bind(since)
      .all(),
  ]);
  const uMap = new Map((userTrend.results || []).map((r) => [r.d, Number(r.n)]));
  const pMap = new Map((pluginTrend.results || []).map((r) => [r.d, Number(r.n)]));
  const trend = [];
  for (let i = 13; i >= 0; i--) {
    const key = ymdUtc(dayStart - i * 86400);
    trend.push({ date: key, users: uMap.get(key) || 0, plugins: pMap.get(key) || 0 });
  }
  const recent = await env.DB.prepare(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.created_at, u.username AS actor_username
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 8`,
  ).all();
  const pendingList = await env.DB.prepare(
    `SELECT p.id, p.slug, p.name, p.version, p.updated_at, u.username AS owner_username
     FROM plugins p JOIN users u ON u.id = p.owner_id
     WHERE p.status = 'pending' ORDER BY p.updated_at DESC LIMIT 5`,
  ).all();
  return ok({
    stats: {
      users: Number(u?.n || 0),
      plugins: Number(p?.n || 0),
      pending: Number(pending?.n || 0),
      live: Number(live?.n || 0),
      downloads: Number(dl?.n || 0),
      banned: Number(banned?.n || 0),
      medals: Number(medals?.n || 0),
    },
    trend,
    recent: recent.results || [],
    pendingPlugins: pendingList.results || [],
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
  const auth = await requireUser(env, request, 'admin', { web: true });
  await rateLimit(env, request, 'admin-review', 300, 3600);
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
         scan_report = ?, published_at = COALESCE(published_at, ?), reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(
        row.version,
        row.code_sha256,
        JSON.stringify(rescan),
        now,
        actor.id,
        now,
        now,
        id,
      )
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
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 500);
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
  const list = rows.results || [];
  const medalMap = await listUserMedals(env, list.map((r) => r.id));
  return ok({
    items: list.map((r) => ({
      ...publicUser(r),
      banReason: r.ban_reason || '',
      pluginCount: Number(r.plugin_count || 0),
      medals: medalMap.get(r.id) || [],
    })),
    total: Number(totalRow?.n || 0),
    page,
    limit,
  });
}

export async function setUserRole(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'super_admin', { web: true });
  await rateLimit(env, request, 'admin-role', 120, 3600);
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
  if (actorRank <= targetRank) {
    throw new ApiError(403, '不能调整同级或更高权限账号的角色', 'FORBIDDEN');
  }
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
    .bind(role, now, id)
    .run();
  await revokeUserSessions(env, id);
  await audit(
    env,
    request,
    actor.id,
    'user.role',
    'user',
    id,
    `${target.username}: ${target.role} -> ${role}`,
  );
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  return ok({
    user: { ...publicUser(fresh), banReason: fresh.ban_reason || '', medals: await getUserMedals(env, id) },
  });
}

export async function banUser(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'super_admin', { web: true });
  await rateLimit(env, request, 'admin-ban', 120, 3600);
  const body = await readJson(request, 10_000);
  const banned = body.banned === true;
  const reason = cleanString(body.reason ?? '', 200);
  if (id === actor.id) throw new ApiError(400, '不能封禁自己', 'SELF_BAN');
  const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  if (target.role === 'security_admin') {
    throw new ApiError(400, '安全策略管理员不可被封禁', 'ROOT_PROTECTED');
  }
  if (target.role === 'super_admin' && actor.role !== 'security_admin') {
    throw new ApiError(403, '仅安全策略管理员可处理超级管理员账号', 'FORBIDDEN');
  }
  const now = Math.floor(Date.now() / 1000);
  const finalReason = banned ? reason || '违反社区规范' : null;
  await env.DB.prepare(
    'UPDATE users SET banned = ?, ban_reason = ?, updated_at = ? WHERE id = ?',
  )
    .bind(banned ? 1 : 0, finalReason, now, id)
    .run();
  if (banned) await revokeUserSessions(env, id);
  try {
    await env.KV.delete(`pm:user:${id}`);
  } catch {
    /* ignore */
  }
  await audit(
    env,
    request,
    actor.id,
    banned ? 'user.ban' : 'user.unban',
    'user',
    id,
    `${target.username}${finalReason ? `: ${finalReason}` : ''}`,
  );
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  return ok({
    user: { ...publicUser(fresh), banReason: fresh.ban_reason || '', medals: await getUserMedals(env, id) },
  });
}

// ---------------- 勋章管理 ----------------

export async function listMedals(ctx) {
  const { env, request } = ctx;
  await requireUser(env, request, 'admin');
  const rows = await env.DB.prepare(
    `SELECT m.*, (SELECT COUNT(*) FROM user_medals um WHERE um.medal_id = m.id) AS granted_count
     FROM medals m ORDER BY m.sort ASC, m.created_at ASC LIMIT 200`,
  ).all();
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
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'super_admin', { web: true });
  await rateLimit(env, request, 'admin-medal', 120, 3600);
  const body = await readJson(request, 10_000);
  const input = validateMedalInput(body);
  const dup = await env.DB.prepare('SELECT id FROM medals WHERE name = ? COLLATE NOCASE')
    .bind(input.name)
    .first();
  if (dup) throw new ApiError(409, '已存在同名勋章', 'MEDAL_NAME_TAKEN');
  const now = Math.floor(Date.now() / 1000);
  const id = randomId('md_');
  await env.DB.prepare(
    `INSERT INTO medals (id, name, description, color, glyph, sort, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      input.name,
      input.description || '',
      input.color || 'blue',
      input.glyph || '',
      input.sort || 0,
      actor.id,
      now,
      now,
    )
    .run();
  await audit(env, request, actor.id, 'medal.create', 'medal', id, input.name);
  const row = await env.DB.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  return ok({ medal: { ...publicMedal(row), grantedCount: 0, createdAt: now, updatedAt: now } });
}

export async function updateMedal(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'super_admin', { web: true });
  await rateLimit(env, request, 'admin-medal', 120, 3600);
  const row = await env.DB.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '勋章不存在', 'NOT_FOUND');
  const body = await readJson(request, 10_000);
  const input = validateMedalInput(body, { partial: true });
  if (input.name && input.name.toLowerCase() !== String(row.name).toLowerCase()) {
    const dup = await env.DB.prepare('SELECT id FROM medals WHERE name = ? COLLATE NOCASE AND id != ?')
      .bind(input.name, id)
      .first();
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
  await env.DB.prepare(`UPDATE medals SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...vals)
    .run();
  await audit(env, request, actor.id, 'medal.update', 'medal', id, input.name || row.name);
  const fresh = await env.DB.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM user_medals WHERE medal_id = ?')
    .bind(id)
    .first();
  return ok({
    medal: { ...publicMedal(fresh), grantedCount: Number(cnt?.n || 0), createdAt: fresh.created_at, updatedAt: fresh.updated_at },
  });
}

export async function deleteMedal(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'super_admin', { web: true });
  const row = await env.DB.prepare('SELECT * FROM medals WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '勋章不存在', 'NOT_FOUND');
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM user_medals WHERE medal_id = ?')
    .bind(id)
    .first();
  await env.DB.prepare('DELETE FROM user_medals WHERE medal_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM medals WHERE id = ?').bind(id).run();
  await audit(
    env,
    request,
    actor.id,
    'medal.delete',
    'medal',
    id,
    `${row.name}（撤销 ${Number(cnt?.n || 0)} 次授予）`,
  );
  return ok({ deleted: true });
}

export async function setUserMedals(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user: actor } = await requireUser(env, request, 'admin', { web: true });
  await rateLimit(env, request, 'admin-medal-grant', 300, 3600);
  const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  const body = await readJson(request, 5000);
  const action = String(body.action || '');
  const medalId = cleanString(String(body.medalId || ''), 40);
  if (action !== 'grant' && action !== 'revoke') throw new ApiError(400, '未知的勋章操作', 'BAD_ACTION');
  const medal = await env.DB.prepare('SELECT * FROM medals WHERE id = ?').bind(medalId).first();
  if (!medal) throw new ApiError(404, '勋章不存在', 'NOT_FOUND');
  const now = Math.floor(Date.now() / 1000);
  if (action === 'grant') {
    const note = cleanString(body.note ?? '', 100);
    await env.DB.prepare(
      `INSERT INTO user_medals (user_id, medal_id, granted_by, note, granted_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, medal_id) DO UPDATE SET granted_by = excluded.granted_by, note = excluded.note, granted_at = excluded.granted_at`,
    )
      .bind(id, medalId, actor.id, note, now)
      .run();
    await audit(env, request, actor.id, 'medal.grant', 'user', id, `${target.username} <- ${medal.name}${note ? ` | ${note}` : ''}`);
  } else {
    await env.DB.prepare('DELETE FROM user_medals WHERE user_id = ? AND medal_id = ?')
      .bind(id, medalId)
      .run();
    await audit(env, request, actor.id, 'medal.revoke', 'user', id, `${target.username} -/- ${medal.name}`);
  }
  return ok({ medals: await getUserMedals(env, id) });
}

export async function listAudit(ctx) {
  const { env, request, url } = ctx;
  await requireUser(env, request, 'admin');
  const limit = parseIntRange(url.searchParams.get('limit'), 100, 1, 200);
  const kind = cleanString(url.searchParams.get('kind') || '', 20);
  let rows;
  if (kind) {
    const like = `${kind.replace(/[\\%_]/g, (m) => '\\' + m)}.%`;
    rows = await env.DB.prepare(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.ip_hash, a.created_at,
              u.username AS actor_username, u.display_name AS actor_name
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.action LIKE ? ESCAPE '\\'
       ORDER BY a.id DESC LIMIT ?`,
    )
      .bind(like, limit)
      .all();
  } else {
    rows = await env.DB.prepare(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.ip_hash, a.created_at,
              u.username AS actor_username, u.display_name AS actor_name
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.id DESC LIMIT ?`,
    )
      .bind(limit)
      .all();
  }
  return ok({ items: rows.results || [] });
}

export { ROLE_RANK };
