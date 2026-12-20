// 身份组（权限组）与权限管理路由（v65）——挂载在 /PM/api/admin 下
//   GET    /admin/permissions                         权限目录（分组/角色默认/模板）
//   GET    /admin/role-groups                         身份组列表（含成员数）
//   POST   /admin/role-groups                         创建身份组
//   GET    /admin/role-groups/export                  导出全部身份组配置
//   POST   /admin/role-groups/import                  导入身份组配置
//   GET    /admin/role-groups/events                  授权动态
//   GET    /admin/role-groups/codes                   授权码列表
//   POST   /admin/role-groups/codes/redeem            使用授权码加入身份组
//   DELETE /admin/role-groups/codes/:hash             撤销授权码
//   GET    /admin/role-groups/:id                     身份组详情
//   PATCH  /admin/role-groups/:id                     编辑身份组（名称/说明/颜色/权限）
//   DELETE /admin/role-groups/:id                     删除身份组
//   POST   /admin/role-groups/:id/copy                复制身份组
//   GET    /admin/role-groups/:id/members             成员列表
//   POST   /admin/role-groups/:id/members             给用户分配该身份组
//   DELETE /admin/role-groups/:id/members/:userId     移除成员
//   POST   /admin/role-groups/:id/codes               为该身份组生成授权码
//   GET    /admin/users/:id/grants                    用户身份组 / 覆盖 / 有效权限
//   PUT    /admin/users/:id/overrides                 设置用户级权限覆盖（全量替换）
//   DELETE /admin/users/:id/overrides                 清空用户级权限覆盖
import { ApiError, ok, readJson, assertSameSite, cleanString, parseIntRange } from '../http.js';
import { audit } from '../auth.js';
import { devStoreStatus } from '../devstore.js';
import { rateLimit } from '../security.js';
import {
  PERMISSION_GROUPS,
  PERMISSIONS,
  ROLE_PERMS,
  ROLE_CATALOG,
  GROUP_TEMPLATES,
  bumpRbacCache,
  can,
  expandPermList,
  getGroup,
  isKnownPerm,
  listGroups,
  requirePerm,
  resolvePermissions,
} from '../permissions.js';
import {
  GROUP_COLORS,
  assignGroupToUser,
  createGroup,
  createInviteCode,
  deleteGroupRow,
  ensureRbac,
  groupsByUserIds,
  listGroupMembers,
  listInviteCodes,
  listOverrides,
  listRoleEvents,
  logRoleEvent,
  redeemInviteCode,
  replaceOverrides,
  setGroupInherits,
  revokeInviteCode,
  unassignGroupFromUser,
  updateGroupRow,
  validateGroupInput,
} from '../rbac.js';

function rbacRate(env, request, bucket = 'admin-rbac') {
  return rateLimit(env, request, bucket, 180, 3600);
}

async function requireGroupPermissionEdit(auth, env, request, target = 'role.group.permission.edit') {
  if (!can(auth.grant, target)) {
    throw new ApiError(403, '权限不足：需要「修改身份组权限」权限', 'PERMISSION_DENIED', { permission: target });
  }
}

async function loadGroupRow(env, id) {
  const db = ensureRbac(env);
  const row = await db.prepare('SELECT * FROM role_groups WHERE id = ?').bind(String(id || '')).first();
  if (!row) throw new ApiError(404, '身份组不存在', 'NOT_FOUND');
  return row;
}

// ---------------- 权限目录 ----------------

export async function catalog(ctx) {
  const { env, request } = ctx;
  const auth = await requirePerm(env, request, 'role.group.view');
  const counts = {};
  for (const p of PERMISSIONS) counts[p.group] = (counts[p.group] || 0) + 1;
  return ok({
    groups: PERMISSION_GROUPS.map((g) => ({ ...g, count: counts[g.id] || 0 })),
    permissions: PERMISSIONS,
    total: PERMISSIONS.length,
    roles: ROLE_CATALOG.map((r) => ({
      ...r,
      permCount: (ROLE_PERMS[r.id] || []).includes('*') ? PERMISSIONS.length : expandPermList(ROLE_PERMS[r.id] || []).length,
      wildcard: (ROLE_PERMS[r.id] || []).includes('*'),
    })),
    templates: GROUP_TEMPLATES,
    colors: GROUP_COLORS,
    my: { wildcard: auth.wildcard, permissions: [...auth.perms].slice(0, 2000) },
  });
}

// ---------------- 身份组 CRUD ----------------

export async function listGroupsRoute(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'role.group.view');
  const groups = await listGroups(env, { fresh: true });
  const db = ensureRbac(env);
  const counts = new Map();
  try {
    const rows = await db.prepare('SELECT group_id, COUNT(*) AS n FROM user_role_groups GROUP BY group_id').all();
    for (const r of rows.results || []) counts.set(r.group_id, Number(r.n || 0));
  } catch {
    /* ignore */
  }
  const now = Math.floor(Date.now() / 1000);
  const activeCounts = new Map();
  try {
    const rows = await db.prepare('SELECT group_id, COUNT(*) AS n FROM user_role_groups WHERE expires_at IS NULL OR expires_at > ? GROUP BY group_id').bind(now).all();
    for (const r of rows.results || []) activeCounts.set(r.group_id, Number(r.n || 0));
  } catch {
    /* ignore */
  }
  return ok({
    items: groups.map((g) => ({
      ...g,
      memberCount: counts.get(g.id) || 0,
      activeMemberCount: activeCounts.get(g.id) || 0,
    })),
    total: groups.length,
  });
}

export async function createGroupRoute(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.create', { web: true });
  await rbacRate(env, request);
  const body = await readJson(request, 60_000);
  const input = validateGroupInput(body);
  if ((input.permissions || []).length) await requireGroupPermissionEdit(auth, env, request);
  if ((input.inherits || []).length && !can(auth.grant, 'role.group.inherit')) {
    throw new ApiError(403, '权限不足：需要「配置身份组继承」权限', 'PERMISSION_DENIED', { permission: 'role.group.inherit' });
  }
  const group = await createGroup(env, auth.user, input);
  await audit(env, request, auth.user.id, 'role.group.create', 'role_group', group.id, `${group.name}（${group.permissions.length} 项权限）`);
  return ok({ group: { ...group, memberCount: 0, activeMemberCount: 0 } });
}

export async function getGroupRoute(ctx, id) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'role.group.view');
  const group = await getGroup(env, id);
  if (!group) throw new ApiError(404, '身份组不存在', 'NOT_FOUND');
  return ok({ group });
}

export async function updateGroupRoute(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.update', { web: true });
  await rbacRate(env, request);
  const row = await loadGroupRow(env, id);
  if (Number(row.is_system) === 1 && !can(auth.grant, 'role.group.system.manage')) {
    throw new ApiError(403, '内置身份组需要「管理内置身份组」权限才能修改', 'SYSTEM_GROUP_PROTECTED');
  }
  const body = await readJson(request, 60_000);
  const patch = validateGroupInput(body, { partial: true });
  if (patch.permissions !== undefined) await requireGroupPermissionEdit(auth, env, request);
  if (patch.inherits !== undefined && !can(auth.grant, 'role.group.inherit')) {
    throw new ApiError(403, '权限不足：需要「配置身份组继承」权限', 'PERMISSION_DENIED', { permission: 'role.group.inherit' });
  }
  const group = await updateGroupRow(env, auth.user, id, patch);
  await audit(
    env,
    request,
    auth.user.id,
    'role.group.update',
    'role_group',
    id,
    `${row.name}${patch.permissions !== undefined ? ` | 权限 ${patch.permissions.length} 项` : ''}`,
  );
  return ok({ group });
}

export async function deleteGroupRoute(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.delete', { web: true });
  await rbacRate(env, request);
  const row = await loadGroupRow(env, id);
  if (Number(row.is_system) === 1 && !can(auth.grant, 'role.group.system.manage')) {
    throw new ApiError(403, '内置身份组需要「管理内置身份组」权限才能删除', 'SYSTEM_GROUP_PROTECTED');
  }
  const res = await deleteGroupRow(env, auth.user, id);
  await audit(env, request, auth.user.id, 'role.group.delete', 'role_group', id, `${row.name}（移除 ${res.removedMembers} 名成员）`);
  return ok(res);
}

export async function copyGroupRoute(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, ['role.group.copy', 'role.group.create'], { web: true });
  if (auth.grant && !can(auth.grant, 'role.group.copy') && !auth.wildcard) {
    throw new ApiError(403, '权限不足：需要「复制身份组」权限', 'PERMISSION_DENIED', { permission: 'role.group.copy' });
  }
  await rbacRate(env, request);
  const src = await loadGroupRow(env, id);
  const srcGroup = await getGroup(env, id);
  const db = ensureRbac(env);
  let name = `${src.name} 副本`.slice(0, 24);
  for (let i = 2; i < 50; i++) {
    const dup = await db.prepare('SELECT id FROM role_groups WHERE name = ? COLLATE NOCASE').bind(name).first();
    if (!dup) break;
    name = `${src.name} 副本${i}`.slice(0, 24);
  }
  const body = await readJson(request, 5000).catch(() => ({}));
  const newName = cleanString(body?.name ?? '', 24) || name;
  const group = await createGroup(env, auth.user, {
    name: newName,
    description: src.description || '',
    color: src.color || 'blue',
    badge: src.badge || '',
    permissions: JSON.parse(src.permissions || '[]'),
    priority: Number(src.priority || 0),
    inherits: can(auth.grant, 'role.group.inherit') ? srcGroup?.inherits || [] : [],
  });
  await audit(env, request, auth.user.id, 'role.group.copy', 'role_group', group.id, `${src.name} → ${group.name}`);
  return ok({ group });
}

export async function exportGroupsRoute(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'role.group.export');
  const groups = await listGroups(env, { fresh: true });
  const nameById = new Map(groups.map((g) => [g.id, g.name]));
  return ok({
    exportedAt: Math.floor(Date.now() / 1000),
    version: 2,
    groups: groups.map((g) => ({
      name: g.name,
      description: g.description,
      color: g.color,
      badge: g.badge,
      priority: g.priority,
      permissions: g.permissions,
      inherits: g.inherits || [],
      inheritNames: (g.inherits || []).map((pid) => nameById.get(pid)).filter(Boolean),
    })),
  });
}

export async function importGroupsRoute(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, ['role.group.import', 'role.group.create'], { web: true });
  await requireGroupPermissionEdit(auth, env, request);
  await rbacRate(env, request);
  const body = await readJson(request, 200_000);
  const list = Array.isArray(body.groups) ? body.groups.slice(0, 50) : [];
  if (!list.length) throw new ApiError(400, '没有可导入的身份组', 'NO_GROUPS');
  const db = ensureRbac(env);
  let created = 0;
  let linked = 0;
  const skipped = [];
  const createdPairs = [];
  for (const raw of list) {
    try {
      const input = validateGroupInput(raw || {});
      // 继承关系在第二阶段按名称解析（允许引用同一批导入里的新身份组）
      input.inherits = [];
      const dup = await db.prepare('SELECT id FROM role_groups WHERE name = ? COLLATE NOCASE').bind(input.name).first();
      if (dup) {
        skipped.push({ name: input.name, reason: '同名身份组已存在' });
        continue;
      }
      const g = await createGroup(env, auth.user, input);
      created += 1;
      createdPairs.push({ raw, group: g });
      await audit(env, request, auth.user.id, 'role.group.import', 'role_group', g.id, `${g.name}（${g.permissions.length} 项权限）`);
    } catch (err) {
      skipped.push({ name: String(raw?.name || ''), reason: err instanceof ApiError ? err.message : '格式错误' });
    }
  }
  if (createdPairs.length) {
    const all = await listGroups(env, { fresh: true });
    const idByName = new Map(all.map((g) => [String(g.name).toLowerCase(), g.id]));
    for (const { raw, group } of createdPairs) {
      const names = Array.isArray(raw?.inheritNames) ? raw.inheritNames : [];
      const ids = names.map((n) => idByName.get(String(n || '').toLowerCase())).filter((x) => x && x !== group.id);
      if (!ids.length) continue;
      try {
        await setGroupInherits(env, group.id, ids);
        linked += 1;
      } catch (err) {
        skipped.push({ name: group.name, reason: err instanceof ApiError ? err.message : '继承关系无效' });
      }
    }
    if (linked) await bumpRbacCache(env);
  }
  return ok({ created, linked, skipped });
}

// ---------------- 成员 ----------------

export async function listMembersRoute(ctx, id) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'role.group.view');
  const group = await getGroup(env, id);
  if (!group) throw new ApiError(404, '身份组不存在', 'NOT_FOUND');
  const items = await listGroupMembers(env, id);
  return ok({ group, items, total: items.length });
}

export async function assignMemberRoute(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.assign', { web: true });
  await rbacRate(env, request);
  const body = await readJson(request, 5000);
  const userId = cleanString(body.userId ?? body.username ?? '', 80);
  if (!userId) throw new ApiError(400, '请指定要分配的用户', 'USER_REQUIRED');
  let targetId = userId;
  // 支持传用户名
  if (!/^u_|^[0-9a-f-]{8,}$/i.test(userId) || userId.startsWith('@')) {
    const uname = userId.replace(/^@/, '');
    const u = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').bind(uname).first();
    if (u) targetId = u.id;
  }
  const res = await assignGroupToUser(env, auth.user, targetId, id, {
    expiresAt: body.expiresAt ?? null,
    note: body.note ?? '',
  });
  await audit(
    env,
    request,
    auth.user.id,
    'role.group.assign',
    'user',
    res.user.id,
    `${res.user.username} <- ${res.group.name}${body.expiresAt ? `（到期 ${new Date(Number(body.expiresAt) * 1000).toISOString().slice(0, 10)}）` : ''}`,
  );
  return ok(res);
}

export async function bulkAssignMemberRoute(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.assign', { web: true });
  await rbacRate(env, request, 'admin-rbac-bulk');
  const body = await readJson(request, 30_000);
  const rawList = Array.isArray(body.usernames) ? body.usernames : String(body.usernames || '').split(/[\n,，;；\s]+/);
  const names = [...new Set(rawList.map((x) => String(x || '').trim().replace(/^@/, '')).filter(Boolean))].slice(0, 100);
  if (!names.length) throw new ApiError(400, '请至少填写一个用户名或用户 ID', 'USER_REQUIRED');
  if (!can(auth.grant, 'role.group.member.bulk') && names.length > 1) {
    throw new ApiError(403, '批量分配需要「批量分配身份组成员」权限', 'PERMISSION_DENIED', { permission: 'role.group.member.bulk' });
  }
  const group = await getGroup(env, id);
  if (!group) throw new ApiError(404, '身份组不存在', 'NOT_FOUND');
  let expiresAt = null;
  if (body.expiresAt !== null && body.expiresAt !== undefined && body.expiresAt !== '') {
    const n = Number(body.expiresAt);
    if (!Number.isFinite(n) || n <= Math.floor(Date.now() / 1000)) {
      throw new ApiError(400, '过期时间必须晚于当前时间', 'BAD_EXPIRES');
    }
    expiresAt = Math.trunc(n);
  }
  const note = cleanString(body.note ?? '', 100);
  const done = [];
  const failed = [];
  for (const who of names) {
    let userId = who;
    if (!/^u_|^[0-9a-f-]{8,}$/i.test(who)) {
      const u = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').bind(who).first();
      if (u) userId = u.id;
    }
    try {
      const res = await assignGroupToUser(env, auth.user, userId, id, { expiresAt, note });
      done.push({ username: res.user.username, userId: res.user.id });
    } catch (err) {
      failed.push({ username: who, reason: err instanceof ApiError ? err.message : '分配失败' });
    }
  }
  if (done.length) {
    await logRoleEvent(env, {
      actor: auth.user,
      action: 'group.bulk_assign',
      group,
      detail: `批量分配身份组：成功 ${done.length} 人${failed.length ? `，失败 ${failed.length} 人` : ''}`,
    });
    await audit(env, request, auth.user.id, 'role.group.bulk_assign', 'role_group', id, `${group.name}：成功 ${done.length}，失败 ${failed.length}`);
  }
  return ok({ assigned: done.length, failed: failed.length, done, failures: failed });
}

export async function unassignMemberRoute(ctx, id, userId) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.unassign', { web: true });
  await rbacRate(env, request);
  const res = await unassignGroupFromUser(env, auth.user, userId, id);
  await audit(env, request, auth.user.id, 'role.group.unassign', 'user', userId, `移除身份组 ${id}`);
  return ok(res);
}

// ---------------- 授权码 ----------------

export async function listCodesRoute(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'role.group.view');
  const items = await listInviteCodes(env);
  return ok({ items, total: items.length });
}

export async function createCodeRoute(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.code.create', { web: true });
  await rbacRate(env, request, 'admin-rbac-code');
  const group = await getGroup(env, id);
  if (!group) throw new ApiError(404, '身份组不存在', 'NOT_FOUND');
  const body = await readJson(request, 5000);
  const res = await createInviteCode(env, auth.user, group, {
    expiresInSec: body.expiresInSec,
    maxUses: body.maxUses,
    note: body.note,
    grantDays: body.grantDays,
  });
  await audit(env, request, auth.user.id, 'role.group.code_create', 'role_group', id, `${group.name} · ${res.maxUses} 次 · ${res.hash}`);
  return ok({ code: res.code, id: res.hash, groupId: group.id, groupName: group.name, expiresAt: res.expiresAt, maxUses: res.maxUses, grantDays: res.grantDays });
}

export async function revokeCodeRoute(ctx, hash) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.code.revoke', { web: true });
  await rbacRate(env, request, 'admin-rbac-code');
  const res = await revokeInviteCode(env, auth.user, hash);
  await audit(env, request, auth.user.id, 'role.group.code_revoke', 'role_group', null, String(hash).slice(0, 16));
  return ok(res);
}

export async function redeemCodeRoute(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.group.assign', { web: true });
  await rbacRate(env, request, 'admin-rbac-redeem');
  const body = await readJson(request, 5000);
  const code = String(body.code || '');
  let targetId = cleanString(body.userId ?? '', 80);
  let targetUser = auth.user;
  if (targetId && targetId !== auth.user.id) {
    const u = await env.DB.prepare('SELECT id, username, display_name FROM users WHERE id = ?').bind(targetId).first();
    if (!u) throw new ApiError(404, '目标用户不存在', 'USER_NOT_FOUND');
    targetUser = u;
  } else {
    targetId = auth.user.id;
  }
  const res = await redeemInviteCode(env, auth.user, code, targetId, targetUser);
  await audit(env, request, auth.user.id, 'role.group.code_redeem', 'user', targetId, `${targetUser.username} <- ${res.group.name}（授权码）`);
  return ok(res);
}

// ---------------- 用户授权视图 / 权限覆盖 ----------------

export async function userGrantsRoute(ctx, userId) {
  const { env, request } = ctx;
  await requirePerm(env, request, ['role.group.view', 'user.view']);
  const user = await env.DB.prepare('SELECT id, username, display_name, avatar, role, banned FROM users WHERE id = ?').bind(userId).first();
  if (!user) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  const [grant, overrides, gmap] = await Promise.all([
    resolvePermissions(env, user),
    listOverrides(env, userId),
    groupsByUserIds(env, [userId]),
  ]);
  return ok({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name || user.username,
      avatar: user.avatar || '',
      role: user.role,
      banned: !!user.banned,
    },
    groups: gmap.get(userId) || [],
    overrides,
    effective: { wildcard: grant.wildcard, count: grant.permissions.length, permissions: grant.permissions },
  });
}

export async function setUserOverridesRoute(ctx, userId) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.override.set', { web: true });
  await rbacRate(env, request);
  const body = await readJson(request, 100_000);
  const list = Array.isArray(body.overrides) ? body.overrides : [];
  for (const o of list) {
    const key = String(o?.key || '').trim();
    if (!key || !isKnownPerm(key)) throw new ApiError(400, `权限项不存在：${key}`, 'BAD_PERMISSION');
    if (o?.effect !== 'allow' && o?.effect !== 'deny') throw new ApiError(400, '覆盖效果只能是 allow 或 deny', 'BAD_EFFECT');
  }
  const prev = await listOverrides(env, userId);
  const nextKeys = new Set(list.map((o) => String(o.key)));
  const removing = prev.some((o) => !nextKeys.has(o.key));
  if (removing && !can(auth.grant, 'role.override.clear')) {
    throw new ApiError(403, '移除已有权限覆盖需要「清除用户级权限覆盖」权限', 'PERMISSION_DENIED', { permission: 'role.override.clear' });
  }
  const saved = await replaceOverrides(env, auth.user, userId, list);
  await audit(env, request, auth.user.id, 'role.override.set', 'user', userId, `覆盖 ${saved.length} 项`);
  const target = await env.DB.prepare('SELECT id, username, display_name, role FROM users WHERE id = ?').bind(userId).first();
  const grant = await resolvePermissions(env, target);
  return ok({
    overrides: await listOverrides(env, userId),
    effective: { wildcard: grant.wildcard, count: grant.permissions.length, permissions: grant.permissions },
  });
}

export async function clearUserOverridesRoute(ctx, userId) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const auth = await requirePerm(env, request, 'role.override.clear', { web: true });
  await rbacRate(env, request);
  await replaceOverrides(env, auth.user, userId, []);
  await audit(env, request, auth.user.id, 'role.override.clear', 'user', userId, '清空权限覆盖');
  const target = await env.DB.prepare('SELECT id, username, display_name, role FROM users WHERE id = ?').bind(userId).first();
  const grant = target ? await resolvePermissions(env, target) : { wildcard: false, permissions: [] };
  return ok({ overrides: [], effective: { wildcard: grant.wildcard, count: grant.permissions.length, permissions: grant.permissions } });
}

// ---------------- 授权动态 ----------------

export async function eventsRoute(ctx) {
  const { env, request, url } = ctx;
  await requirePerm(env, request, 'role.group.view');
  const limit = parseIntRange(url.searchParams.get('limit'), 60, 1, 200);
  const items = await listRoleEvents(env, limit);
  return ok({ items });
}

// ---------------- 分布式存储节点（Dev 账户 D1/KV 网关） ----------------

export async function devStoreRoute(ctx) {
  const { env, request } = ctx;
  await requirePerm(env, request, 'role.group.view');
  const status = await devStoreStatus(env);
  return ok(status);
}

export { logRoleEvent };
