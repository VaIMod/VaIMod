// 认证与账号路由：注册 / 登录 / 登出 / 当前用户 / 资料 / 改密
import { ApiError, json, ok, readJson, assertSameSite } from '../http.js';
import {
  validateUsername,
  validateEmail,
  validatePassword,
  validateDisplayName,
  validateAvatar,
  hashPassword,
  verifyPassword,
  verifyTurnstile,
  rateLimit,
  sha256Hex,
  randomId,
} from '../security.js';
import {
  createSession,
  destroySession,
  clearSessionCookie,
  sessionCookie,
  revokeUserSessions,
  getAuth,
  requireUser,
  publicUser,
  audit,
} from '../auth.js';

const DUMMY_HASH =
  'pbkdf2_sha256$60000$00000000000000000000000000000000$' + '00'.repeat(32);

async function findUserByLogin(env, identifier) {
  return env.DB.prepare(
    'SELECT * FROM users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE LIMIT 1',
  )
    .bind(identifier, identifier)
    .first();
}

export async function register(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  await rateLimit(env, request, 'register', 8, 3600);
  const body = await readJson(request, 450_000);
  const username = validateUsername(body.username);
  const email = validateEmail(body.email);
  const password = validatePassword(body.password);
  const displayName = validateDisplayName(body.displayName || username);
  const avatar = validateAvatar(body.avatar ?? null);
  await verifyTurnstile(env, request, body.turnstileToken);

  const now = Math.floor(Date.now() / 1000);
  const id = randomId('u_');
  const hash = await hashPassword(password);
  const insertUser = (roleExpr) =>
    env.DB.prepare(
      `INSERT INTO users (id, username, email, display_name, password_hash, avatar, bio, role, created_at, updated_at, last_login_at)
       SELECT ?, ?, ?, ?, ?, ?, '', ${roleExpr}, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE)`,
    )
      .bind(id, username, email, displayName, hash, avatar, now, now, now, username, email)
      .run();
  let res;
  try {
    res = await insertUser("CASE WHEN (SELECT COUNT(*) FROM users) = 0 THEN 'security_admin' ELSE 'developer' END");
  } catch (e) {
    const msg = String((e && e.message) || e);
    // 两个请求同时抢“首个账号”时，唯一部分索引 idx_users_single_security_admin 会拦下后者：
    // 此时退化为普通开发者重试一次（用户名/邮箱冲突仍由下面的 UNIQUE 分支处理）。
    if (/idx_users_single_security_admin|users\.role/i.test(msg)) {
      try {
        res = await insertUser("'developer'");
      } catch (e2) {
        const msg2 = String((e2 && e2.message) || e2);
        if (/UNIQUE/i.test(msg2)) throw new ApiError(409, '用户名或邮箱已被注册', 'DUPLICATE');
        console.error('[vaimod-pm] register retry failed:', msg2);
        throw new ApiError(500, '注册失败，请稍后再试', 'REGISTER_FAILED');
      }
    } else if (/UNIQUE/i.test(msg)) {
      throw new ApiError(409, '用户名或邮箱已被注册', 'DUPLICATE');
    } else {
      console.error('[vaimod-pm] register insert failed:', msg);
      throw new ApiError(500, '注册失败，请稍后再试', 'REGISTER_FAILED');
    }
  }
  if (!res.meta || Number(res.meta.changes || 0) < 1) {
    throw new ApiError(409, '用户名或邮箱已被注册', 'DUPLICATE');
  }
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  const sess = await createSession(env, request, row);
  await audit(env, request, id, 'auth.register', 'user', id, `role=${row.role}`);
  return json(
    { ok: true, user: publicUser(row), firstAdmin: row.role === 'security_admin' },
    201,
    { 'Set-Cookie': sessionCookie(request, sess.token) },
  );
}

export async function login(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  await rateLimit(env, request, 'login-ip', 20, 900);
  const body = await readJson(request, 20_000);
  const identifier = String(body.username || body.identifier || body.email || '').trim();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!identifier || identifier.length > 190 || !password || password.length > 256) {
    throw new ApiError(400, '请输入账号和密码', 'BAD_CREDENTIALS');
  }
  const failKey = `pm:loginfail:${(await sha256Hex(identifier.toLowerCase())).slice(0, 24)}`;
  let fails = 0;
  try {
    fails = Number((await env.KV.get(failKey)) || 0);
  } catch {
    fails = 0;
  }
  if (fails >= 8) {
    throw new ApiError(429, '登录失败次数过多，请 15 分钟后再试', 'LOCKED');
  }
  await verifyTurnstile(env, request, body.turnstileToken);

  const row = await findUserByLogin(env, identifier);
  let valid = false;
  if (row) valid = await verifyPassword(password, row.password_hash);
  else {
    await verifyPassword(password, DUMMY_HASH);
    valid = false;
  }
  if (!valid || !row) {
    try {
      await env.KV.put(failKey, String(fails + 1), { expirationTtl: 900 });
    } catch {
      /* ignore */
    }
    await audit(env, request, row ? row.id : null, 'auth.login_fail', 'user', row ? row.id : '', identifier.slice(0, 60));
    throw new ApiError(401, '账号或密码错误', 'INVALID_CREDENTIALS');
  }
  if (Number(row.banned) === 1) {
    throw new ApiError(403, '账号已被封禁，如有疑问请联系管理员', 'BANNED');
  }
  try {
    await env.KV.delete(failKey);
  } catch {
    /* ignore */
  }
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?')
    .bind(now, now, row.id)
    .run();
  const sess = await createSession(env, request, row);
  try {
    await env.KV.delete(`pm:user:${row.id}`);
  } catch {
    /* ignore */
  }
  await audit(env, request, row.id, 'auth.login', 'user', row.id, '');
  return json(
    { ok: true, user: publicUser({ ...row, last_login_at: now }) },
    200,
    { 'Set-Cookie': sessionCookie(request, sess.token) },
  );
}

export async function logout(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const auth = await getAuth(env, request);
  await destroySession(env, request);
  if (auth) await audit(env, request, auth.user.id, 'auth.logout', 'user', auth.user.id, '');
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(request) });
}

export async function me(ctx) {
  const auth = await getAuth(ctx.env, ctx.request);
  return ok({ user: auth ? publicUser(auth.user) : null });
}

export async function updateProfile(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'profile', 30, 3600);
  const body = await readJson(request, 400_000);
  const sets = [];
  const vals = [];
  if (body.displayName !== undefined) {
    sets.push('display_name = ?');
    vals.push(validateDisplayName(body.displayName));
  }
  if (body.avatar !== undefined) {
    sets.push('avatar = ?');
    vals.push(validateAvatar(body.avatar));
  }
  if (body.bio !== undefined) {
    const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 200) : '';
    sets.push('bio = ?');
    vals.push(bio);
  }
  if (sets.length === 0) throw new ApiError(400, '没有可更新的字段', 'NO_FIELDS');
  const now = Math.floor(Date.now() / 1000);
  sets.push('updated_at = ?');
  vals.push(now, user.id);
  await env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...vals)
    .run();
  try {
    await env.KV.delete(`pm:user:${user.id}`);
  } catch {
    /* ignore */
  }
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  await audit(env, request, user.id, 'auth.profile_update', 'user', user.id, sets.join(','));
  return ok({ user: publicUser(fresh) });
}

export async function changePassword(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user, tokenHash } = await requireUser(env, request);
  await rateLimit(env, request, 'password', 10, 3600);
  const body = await readJson(request, 10_000);
  const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const next = validatePassword(body.newPassword);
  const full = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
    .bind(user.id)
    .first();
  if (!full || !(await verifyPassword(current, full.password_hash))) {
    throw new ApiError(401, '当前密码不正确', 'BAD_PASSWORD');
  }
  const hash = await hashPassword(next);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .bind(hash, now, user.id)
    .run();
  await revokeUserSessions(env, user.id, tokenHash);
  await audit(env, request, user.id, 'auth.password_change', 'user', user.id, '');
  return ok({ message: '密码已更新' });
}
