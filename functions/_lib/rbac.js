// 自定义身份组（权限组）存储层（v65）：DB_RBAC 身份组 / 成员关系 / 用户权限覆盖 / 授权事件，
// KV_INVITE 授权码（一次性 / 限次 / 带过期，只存 SHA-256 摘要与元数据）。
import { ApiError, cleanString } from './http.js';
import { randomId, sha256Hex } from './security.js';
import { mirrorRoleEvent } from './devstore.js';
import {
  bumpRbacCache,
  cleanPermList,
  listGroups,
  getGroup,
  kvInvite,
  rbacDb,
} from './permissions.js';

export const GROUP_COLORS = ['blue', 'green', 'amber', 'red', 'purple', 'cyan', 'gray', 'gold', 'pink'];

export function ensureRbac(env) {
  const db = rbacDb(env);
  if (!db) throw new ApiError(503, '权限库（DB_RBAC）未绑定，请稍后再试', 'RBAC_UNAVAILABLE');
  return db;
}

const MAX_INHERIT_DEPTH = 5;
const MAX_INHERIT_PARENTS = 8;

/** 清洗继承父组 ID 列表（去重、限制数量、只保留合法 ID 形态） */
export function cleanInheritIds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const v of raw) {
    const id = String(v || '').trim().slice(0, 48);
    if (!id || id === '*') continue;
    if (!/^[A-Za-z0-9_-]{2,48}$/.test(id)) continue;
    if (!out.includes(id)) out.push(id);
    if (out.length >= MAX_INHERIT_PARENTS) break;
  }
  return out;
}

/** 若 groupId 继承 parentIds，是否会形成环或超过最大继承深度（5 级） */
export function inheritWouldCycle(groups, groupId, parentIds) {
  const gmap = new Map((groups || []).map((g) => [g.id, g]));
  const reaches = (from, target, depth, seen) => {
    if (from === target) return true;
    if (depth > MAX_INHERIT_DEPTH) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    const g = gmap.get(from);
    if (!g) return false;
    for (const pid of g.inherits || []) if (reaches(pid, target, depth + 1, seen)) return true;
    return false;
  };
  for (const pid of parentIds || []) {
    if (pid === groupId) return true;
    if (reaches(pid, groupId, 1, new Set())) return true;
  }
  return false;
}

/** 全量替换某身份组的继承关系（只保留存在的父组；禁止成环 / 过深） */
export async function setGroupInherits(env, groupId, parentIds) {
  const db = ensureRbac(env);
  const clean = cleanInheritIds(parentIds).filter((p) => p !== groupId);
  const groups = await listGroups(env, { fresh: true });
  const known = new Set(groups.map((g) => g.id));
  const valid = clean.filter((p) => known.has(p));
  if (valid.length && inheritWouldCycle(groups, groupId, valid)) {
    throw new ApiError(400, '身份组继承关系不能形成环，且继承层级最多 5 级', 'INHERIT_CYCLE');
  }
  const now = nowSec();
  const stmts = [db.prepare('DELETE FROM role_group_inherits WHERE group_id = ?').bind(groupId)];
  for (const pid of valid) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO role_group_inherits (group_id, parent_group_id, created_at) VALUES (?, ?, ?)').bind(groupId, pid, now));
  }
  await db.batch(stmts);
  return valid;
}

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

/** 写入授权事件（尽力而为，失败不影响主流程） */
export async function logRoleEvent(env, { actor, action, group, target, detail = '' }) {
  try {
    const createdAt = nowSec();
    const actorName = String(actor?.displayName || actor?.display_name || actor?.username || '').slice(0, 60);
    const targetName = String(target?.displayName || target?.display_name || target?.username || '').slice(0, 60);
    const eventDetail = String(detail || '').slice(0, 300);
    const db = rbacDb(env);
    if (db) {
      await db
        .prepare(
          'INSERT INTO role_events (actor_id, actor_name, action, group_id, group_name, target_user_id, target_user_name, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          actor?.id || null,
          actorName,
          String(action || '').slice(0, 48),
          group?.id || null,
          String(group?.name || '').slice(0, 40),
          target?.id || null,
          targetName,
          eventDetail,
          createdAt,
        )
        .run();
    }
    // v65：镜像到 Dev 账户 vaimod-events（D1 归档 + KV_EVENTS 热副本），未配置网关时为空操作
    await mirrorRoleEvent(env, {
      action,
      actorId: actor?.id || null,
      actorName,
      groupId: group?.id || null,
      groupName: String(group?.name || '').slice(0, 40),
      targetUserId: target?.id || null,
      targetUserName: targetName,
      detail: eventDetail,
      createdAt,
    });
  } catch {
    /* ignore */
  }
}

export async function listRoleEvents(env, limit = 60) {
  const db = rbacDb(env);
  if (!db) return [];
  try {
    const n = Math.max(1, Math.min(200, Number(limit) || 60));
    const rows = await db.prepare('SELECT * FROM role_events ORDER BY id DESC LIMIT ?').bind(n).all();
    return (rows.results || []).map((r) => ({
      id: r.id,
      actorId: r.actor_id || null,
      actorName: r.actor_name || '',
      action: r.action,
      groupId: r.group_id || null,
      groupName: r.group_name || '',
      targetUserId: r.target_user_id || null,
      targetUserName: r.target_user_name || '',
      detail: r.detail || '',
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// 身份组校验
// ---------------------------------------------------------------------------
export function validateGroupInput(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = cleanString(body.name ?? '', 24);
    if (name.length < 2) throw new ApiError(400, '身份组名称至少 2 个字符', 'BAD_GROUP_NAME');
    out.name = name;
  }
  if (!partial || body.description !== undefined) out.description = cleanString(body.description ?? '', 160);
  if (!partial || body.color !== undefined) {
    const c = cleanString(body.color ?? 'blue', 16);
    out.color = GROUP_COLORS.includes(c) ? c : 'blue';
  }
  if (!partial || body.badge !== undefined) out.badge = cleanString(body.badge ?? '', 2);
  if (!partial || body.permissions !== undefined) out.permissions = cleanPermList(body.permissions);
  if (!partial || body.inherits !== undefined) out.inherits = cleanInheritIds(body.inherits);
  if (!partial || body.priority !== undefined) {
    const n = Number(body.priority ?? 0);
    out.priority = Number.isFinite(n) ? Math.max(-999, Math.min(999, Math.trunc(n))) : 0;
  }
  return out;
}

export async function createGroup(env, actor, input) {
  const db = ensureRbac(env);
  const dup = await db.prepare('SELECT id FROM role_groups WHERE name = ? COLLATE NOCASE').bind(input.name).first();
  if (dup) throw new ApiError(409, '已存在同名身份组', 'GROUP_NAME_TAKEN');
  const id = randomId('rg_');
  const now = nowSec();
  await db
    .prepare(
      'INSERT INTO role_groups (id, name, description, color, badge, permissions, priority, is_system, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)',
    )
    .bind(
      id,
      input.name,
      input.description || '',
      input.color || 'blue',
      input.badge || '',
      JSON.stringify(input.permissions || []),
      input.priority || 0,
      actor.id,
      now,
      now,
    )
    .run();
  let inherited = [];
  if (input.inherits && input.inherits.length) {
    inherited = await setGroupInherits(env, id, input.inherits);
  }
  await bumpRbacCache(env);
  const group = await getGroup(env, id);
  await logRoleEvent(env, {
    actor,
    action: 'group.create',
    group,
    detail: `创建身份组，含 ${(input.permissions || []).length} 项权限${inherited.length ? `，继承 ${inherited.length} 个父组` : ''}`,
  });
  return group;
}

export async function updateGroupRow(env, actor, id, patch) {
  const db = ensureRbac(env);
  const row = await db.prepare('SELECT * FROM role_groups WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '身份组不存在', 'NOT_FOUND');
  if (patch.name && patch.name.toLowerCase() !== String(row.name).toLowerCase()) {
    const dup = await db.prepare('SELECT id FROM role_groups WHERE name = ? COLLATE NOCASE AND id != ?').bind(patch.name, id).first();
    if (dup) throw new ApiError(409, '已存在同名身份组', 'GROUP_NAME_TAKEN');
  }
  const sets = [];
  const vals = [];
  for (const key of ['name', 'description', 'color', 'badge', 'priority']) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      vals.push(patch[key]);
    }
  }
  if (patch.permissions !== undefined) {
    sets.push('permissions = ?');
    vals.push(JSON.stringify(patch.permissions));
  }
  if (!sets.length && patch.inherits === undefined) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  if (sets.length) {
    sets.push('updated_at = ?');
    vals.push(nowSec(), id);
    await db.prepare(`UPDATE role_groups SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
  }
  if (patch.inherits !== undefined) {
    await setGroupInherits(env, id, patch.inherits);
  }
  await bumpRbacCache(env);
  const group = await getGroup(env, id);
  const detailParts = [];
  if (patch.permissions !== undefined) detailParts.push(`权限 ${patch.permissions.length} 项`);
  if (patch.inherits !== undefined) detailParts.push(`继承 ${(group.inherits || []).length} 个父组`);
  await logRoleEvent(env, {
    actor,
    action: patch.inherits !== undefined && patch.permissions === undefined ? 'group.inherit' : 'group.update',
    group,
    detail: detailParts.length ? `更新身份组（${detailParts.join('，')}）` : '更新身份组信息',
  });
  return group;
}

export async function deleteGroupRow(env, actor, id) {
  const db = ensureRbac(env);
  const row = await db.prepare('SELECT * FROM role_groups WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '身份组不存在', 'NOT_FOUND');
  const group = await getGroup(env, id);
  const cnt = await db.prepare('SELECT COUNT(*) AS n FROM user_role_groups WHERE group_id = ?').bind(id).first();
  await db.prepare('DELETE FROM user_role_groups WHERE group_id = ?').bind(id).run();
  try {
    await db.prepare('DELETE FROM role_group_inherits WHERE group_id = ? OR parent_group_id = ?').bind(id, id).run();
  } catch {
    /* 旧库无继承表时忽略 */
  }
  await db.prepare('DELETE FROM role_groups WHERE id = ?').bind(id).run();
  await bumpRbacCache(env);
  await logRoleEvent(env, { actor, action: 'group.delete', group, detail: `删除身份组（移除 ${Number(cnt?.n || 0)} 名成员）` });
  return { deleted: true, removedMembers: Number(cnt?.n || 0) };
}

// ---------------------------------------------------------------------------
// 成员关系
// ---------------------------------------------------------------------------
export async function assignGroupToUser(env, actor, userId, groupId, { expiresAt = null, note = '' } = {}) {
  const db = ensureRbac(env);
  const group = await getGroup(env, groupId);
  if (!group) throw new ApiError(404, '身份组不存在', 'GROUP_NOT_FOUND');
  const user = await env.DB.prepare('SELECT id, username, display_name, role FROM users WHERE id = ?').bind(userId).first();
  if (!user) throw new ApiError(404, '用户不存在', 'USER_NOT_FOUND');
  if (user.role === 'security_admin') {
    throw new ApiError(400, '安全策略管理员已拥有全部权限，无需分配身份组', 'ROOT_PROTECTED');
  }
  let exp = null;
  if (expiresAt !== null && expiresAt !== undefined && expiresAt !== '') {
    const n = Number(expiresAt);
    if (!Number.isFinite(n) || n <= nowSec()) throw new ApiError(400, '过期时间必须晚于当前时间', 'BAD_EXPIRES');
    exp = Math.trunc(n);
  }
  const now = nowSec();
  const existing = await db.prepare('SELECT 1 AS x FROM user_role_groups WHERE user_id = ? AND group_id = ?').bind(userId, groupId).first();
  await db
    .prepare(
      `INSERT INTO user_role_groups (user_id, group_id, assigned_by, assigned_at, expires_at, note) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, group_id) DO UPDATE SET assigned_by = excluded.assigned_by, assigned_at = excluded.assigned_at, expires_at = excluded.expires_at, note = excluded.note`,
    )
    .bind(userId, groupId, actor.id, now, exp, cleanString(note ?? '', 100))
    .run();
  await logRoleEvent(env, {
    actor,
    action: existing ? 'group.reassign' : 'group.assign',
    group,
    target: user,
    detail: exp ? `分配身份组（到期 ${new Date(exp * 1000).toISOString().slice(0, 10)}）` : '分配身份组',
  });
  return { assigned: true, group, user: { id: user.id, username: user.username, displayName: user.display_name || user.username } };
}

export async function unassignGroupFromUser(env, actor, userId, groupId) {
  const db = ensureRbac(env);
  const group = await getGroup(env, groupId);
  const user = await env.DB.prepare('SELECT id, username, display_name FROM users WHERE id = ?').bind(userId).first();
  if (!user) throw new ApiError(404, '用户不存在', 'USER_NOT_FOUND');
  const r = await db.prepare('DELETE FROM user_role_groups WHERE user_id = ? AND group_id = ?').bind(userId, groupId).run();
  if (!r.meta || !Number(r.meta.changes || 0)) throw new ApiError(404, '该用户不在这个身份组中', 'NOT_MEMBER');
  await logRoleEvent(env, { actor, action: 'group.unassign', group, target: user, detail: '移除身份组' });
  return { removed: true };
}

/** 批量查询用户所属身份组（未过期） → Map<userId, Array<{id,name,color,badge,expiresAt,note}>> */
export async function groupsByUserIds(env, userIds) {
  const out = new Map();
  const db = rbacDb(env);
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!db || !ids.length) return out;
  try {
    const marks = ids.map(() => '?').join(', ');
    const rows = await db
      .prepare(`SELECT user_id, group_id, expires_at, note, assigned_at FROM user_role_groups WHERE user_id IN (${marks})`)
      .bind(...ids)
      .all();
    const groups = await listGroups(env);
    const gmap = new Map(groups.map((g) => [g.id, g]));
    const now = nowSec();
    for (const r of rows.results || []) {
      if (r.expires_at && Number(r.expires_at) <= now) continue;
      const g = gmap.get(r.group_id);
      if (!g) continue;
      if (!out.has(r.user_id)) out.set(r.user_id, []);
      out.get(r.user_id).push({
        id: g.id,
        name: g.name,
        color: g.color,
        badge: g.badge,
        expiresAt: r.expires_at || null,
        note: r.note || '',
        assignedAt: r.assigned_at || null,
      });
    }
  } catch {
    /* ignore */
  }
  return out;
}

export async function listGroupMembers(env, groupId) {
  const db = ensureRbac(env);
  const rows = await db
    .prepare('SELECT user_id, assigned_by, assigned_at, expires_at, note FROM user_role_groups WHERE group_id = ? ORDER BY assigned_at DESC LIMIT 500')
    .bind(groupId)
    .all();
  const list = rows.results || [];
  const ids = [...new Set(list.map((r) => r.user_id).filter(Boolean))];
  const users = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const marks = chunk.map(() => '?').join(', ');
    const urows = await env.DB.prepare(`SELECT id, username, display_name, avatar, role FROM users WHERE id IN (${marks})`).bind(...chunk).all();
    for (const u of urows.results || []) users.set(u.id, u);
  }
  const now = nowSec();
  return list
    .map((r) => {
      const u = users.get(r.user_id);
      return {
        userId: r.user_id,
        username: u?.username || '',
        displayName: u?.display_name || u?.username || '（已删除用户）',
        avatar: u?.avatar || '',
        role: u?.role || '',
        assignedBy: r.assigned_by || null,
        assignedAt: r.assigned_at,
        expiresAt: r.expires_at || null,
        expired: !!(r.expires_at && Number(r.expires_at) <= now),
        note: r.note || '',
      };
    })
    .filter((m) => m.username);
}

// ---------------------------------------------------------------------------
// 用户级权限覆盖
// ---------------------------------------------------------------------------
export async function listOverrides(env, userId) {
  const db = rbacDb(env);
  if (!db) return [];
  try {
    const rows = await db.prepare('SELECT perm_key, effect, reason, created_by, created_at FROM permission_overrides WHERE user_id = ? ORDER BY perm_key').bind(userId).all();
    return (rows.results || []).map((r) => ({
      key: r.perm_key,
      effect: r.effect === 'deny' ? 'deny' : 'allow',
      reason: r.reason || '',
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

export async function replaceOverrides(env, actor, userId, list) {
  const db = ensureRbac(env);
  const user = await env.DB.prepare('SELECT id, username, display_name, role FROM users WHERE id = ?').bind(userId).first();
  if (!user) throw new ApiError(404, '用户不存在', 'USER_NOT_FOUND');
  if (user.role === 'security_admin') {
    throw new ApiError(400, '安全策略管理员拥有全部权限，不能设置权限覆盖', 'ROOT_PROTECTED');
  }
  const parsed = [];
  for (const o of Array.isArray(list) ? list.slice(0, 400) : []) {
    const key = String(o?.key || '').trim();
    const effect = o?.effect === 'deny' ? 'deny' : 'allow';
    if (!key) continue;
    parsed.push({ key, effect, reason: cleanString(o?.reason ?? '', 100) });
  }
  const now = nowSec();
  const stmts = [db.prepare('DELETE FROM permission_overrides WHERE user_id = ?').bind(userId)];
  for (const o of parsed) {
    stmts.push(
      db
        .prepare('INSERT INTO permission_overrides (user_id, perm_key, effect, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(userId, o.key, o.effect, o.reason, actor.id, now),
    );
  }
  await db.batch(stmts);
  await logRoleEvent(env, {
    actor,
    action: 'override.set',
    target: user,
    detail: parsed.length ? `设置 ${parsed.length} 项用户级权限覆盖` : '清空用户级权限覆盖',
  });
  return parsed;
}

// ---------------------------------------------------------------------------
// 身份组授权码（KV_INVITE）
// ---------------------------------------------------------------------------
const CODE_KEY_PREFIX = 'inv:';

function codeHash(code) {
  return sha256Hex(String(code || '').trim().toUpperCase());
}

export function normalizeCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export async function createInviteCode(env, actor, group, { expiresInSec = 7 * 86400, maxUses = 1, note = '', grantDays = 0 } = {}) {
  const kv = kvInvite(env);
  if (!kv) throw new ApiError(503, '授权码存储（KV_INVITE）未绑定', 'KV_UNAVAILABLE');
  const ttl = Math.max(300, Math.min(90 * 86400, Number(expiresInSec) || 7 * 86400));
  const uses = Math.max(1, Math.min(1000, Number(maxUses) || 1));
  const grant = Math.max(0, Math.min(3650, Math.trunc(Number(grantDays) || 0)));
  // 16 位（去易混字符）授权码，形如 XXXX-XXXX-XXXX-XXXX
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let raw = '';
  for (let i = 0; i < 16; i++) raw += alphabet[Math.floor(Math.random() * alphabet.length)];
  const code = raw.replace(/(.{4})(?=.)/g, '$1-');
  const hash = await sha256Hex(raw);
  const now = nowSec();
  const meta = {
    groupId: group.id,
    groupName: group.name,
    createdBy: actor.id,
    createdByName: actor.displayName || actor.display_name || actor.username || '',
    createdAt: now,
    expiresAt: now + ttl,
    maxUses: uses,
    uses: 0,
    grantDays: grant,
    note: cleanString(note ?? '', 100),
  };
  await kv.put(CODE_KEY_PREFIX + hash, JSON.stringify(meta), { expirationTtl: ttl, metadata: meta });
  await logRoleEvent(env, {
    actor,
    action: 'code.create',
    group,
    detail: `生成授权码（${uses} 次可用，${Math.round(ttl / 3600)} 小时有效${grant ? `，加入后 ${grant} 天到期` : ''}）`,
  });
  return { code, hash: hash.slice(0, 12), ...meta };
}

export async function listInviteCodes(env) {
  const kv = kvInvite(env);
  if (!kv) return [];
  try {
    const res = await kv.list({ prefix: CODE_KEY_PREFIX, limit: 200 });
    const out = [];
    for (const k of res.keys || []) {
      const meta = k.metadata || (await kv.get(k.name, 'json')) || {};
      out.push({
        id: k.name.slice(CODE_KEY_PREFIX.length).slice(0, 12),
        groupId: meta.groupId || '',
        groupName: meta.groupName || '',
        createdByName: meta.createdByName || '',
        createdAt: meta.createdAt || null,
        expiresAt: meta.expiresAt || (k.expiration ? k.expiration * 1000 : null),
        maxUses: Number(meta.maxUses || 1),
        uses: Number(meta.uses || 0),
        grantDays: Number(meta.grantDays || 0),
        note: meta.note || '',
      });
    }
    return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return [];
  }
}

export async function revokeInviteCode(env, actor, hashPrefix, group) {
  const kv = kvInvite(env);
  if (!kv) throw new ApiError(503, '授权码存储（KV_INVITE）未绑定', 'KV_UNAVAILABLE');
  const pre = String(hashPrefix || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  if (pre.length < 6) throw new ApiError(400, '授权码标识不正确', 'BAD_CODE_ID');
  const res = await kv.list({ prefix: CODE_KEY_PREFIX + pre, limit: 20 });
  const keys = (res.keys || []).filter((k) => k.name.startsWith(CODE_KEY_PREFIX + pre));
  if (!keys.length) throw new ApiError(404, '授权码不存在或已过期', 'CODE_NOT_FOUND');
  for (const k of keys) {
    const meta = k.metadata || {};
    await kv.delete(k.name);
    await logRoleEvent(env, { actor, action: 'code.revoke', group: group || { name: meta.groupName || '' }, detail: '撤销授权码' });
  }
  return { revoked: keys.length };
}

export async function redeemInviteCode(env, actor, rawCode, targetUserId = '', targetUser = null) {
  const kv = kvInvite(env);
  if (!kv) throw new ApiError(503, '授权码存储（KV_INVITE）未绑定', 'KV_UNAVAILABLE');
  const norm = normalizeCode(rawCode);
  if (norm.length !== 16) throw new ApiError(400, '授权码格式不正确', 'BAD_CODE');
  const hash = await sha256Hex(norm);
  const key = CODE_KEY_PREFIX + hash;
  const meta = await kv.get(key, 'json');
  if (!meta || !meta.groupId) throw new ApiError(404, '授权码无效或已过期', 'CODE_INVALID');
  const now = nowSec();
  if (meta.expiresAt && Number(meta.expiresAt) <= now) {
    await kv.delete(key);
    throw new ApiError(410, '授权码已过期', 'CODE_EXPIRED');
  }
  if (Number(meta.uses || 0) >= Number(meta.maxUses || 1)) {
    await kv.delete(key);
    throw new ApiError(410, '授权码使用次数已用完', 'CODE_EXHAUSTED');
  }
  const group = await getGroup(env, meta.groupId);
  if (!group) throw new ApiError(404, '授权码对应的身份组已不存在', 'GROUP_NOT_FOUND');
  const grantDays = Math.max(0, Math.min(3650, Math.trunc(Number(meta.grantDays) || 0)));
  const result = await assignGroupToUser(env, actor, targetUserId || actor.id, meta.groupId, {
    note: `授权码兑换${meta.note ? ` · ${meta.note}` : ''}`,
    expiresAt: grantDays > 0 ? now + grantDays * 86400 : null,
  });
  const uses = Number(meta.uses || 0) + 1;
  if (uses >= Number(meta.maxUses || 1)) {
    await kv.delete(key);
  } else {
    const ttlLeft = Math.max(60, Number(meta.expiresAt || now + 3600) - now);
    await kv.put(key, JSON.stringify({ ...meta, uses }), {
      expirationTtl: ttlLeft,
      metadata: { ...meta, uses },
    });
  }
  await logRoleEvent(env, {
    actor,
    action: 'code.redeem',
    group,
    target: targetUser || actor,
    detail: `通过授权码加入身份组（第 ${uses}/${meta.maxUses || 1} 次使用）`,
  });
  return { ...result, group, uses, maxUses: Number(meta.maxUses || 1) };
}
