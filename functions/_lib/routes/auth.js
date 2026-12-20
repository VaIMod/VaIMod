// 认证与账号路由：注册 / 登录 / 登出 / 当前用户 / 资料 / 改密
import { ApiError, json, ok, readJson, assertSameSite, assertUserScript, cleanString, isAdminOrigin } from '../http.js';
import {
  validateUsername,
  validateEmail,
  validatePassword,
  validateDisplayName,
  validateAvatar,
  hashPassword,
  verifyPassword,
  verifyTurnstile,
  verifyTurnstileWithGrace,
  rateLimit,
  sha256Hex,
  randomId,
  randomToken,
  randomBytes,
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
import { attachMedals } from '../medals.js';
import { requirePerm, resolvePermissions } from '../permissions.js';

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
  assertSameSite(request, ctx.url, ctx.env);
  await rateLimit(env, request, 'register', 8, 3600);
  const body = await readJson(request, 450_000);
  const username = validateUsername(body.username);
  const email = validateEmail(body.email);
  const password = validatePassword(body.password);
  const displayName = validateDisplayName(body.displayName || username);
  const avatar = validateAvatar(body.avatar ?? null);
  await verifyTurnstileWithGrace(env, request, body.turnstileToken, {
    scope: 'main',
    action: 'auth',
    kind: 'register',
    identifier: `${username}|${email}`,
  });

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
  assertSameSite(request, ctx.url, ctx.env);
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
  // 独立管理后台（vmacp.pages.dev）使用专属 Turnstile 组件与独立密钥；同源页面（/PM/、/PM/AC/）用主站组件。
  const fromAdminConsole = isAdminOrigin(request.headers.get('Origin') || '', env);
  await verifyTurnstileWithGrace(env, request, body.turnstileToken, {
    ...(fromAdminConsole ? { scope: 'admin', action: 'admin_login' } : { scope: 'main', action: 'auth' }),
    kind: 'login',
    identifier,
  });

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
    const reason = String(row.ban_reason || '').trim();
    await audit(env, request, row.id, 'auth.login_banned', 'user', row.id, '');
    throw new ApiError(
      403,
      reason ? `账号已被封禁：${reason}` : '账号已被封禁，如有疑问请联系管理员',
      'BANNED',
      { reason: reason || '' },
    );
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
  const outUser = await attachMedals(env, publicUser({ ...row, last_login_at: now }));
  const grant = await resolvePermissions(env, row);
  // 独立管理后台（vmacp.pages.dev）跨站访问时使用 Bearer 令牌；普通网页登录仍只用 HttpOnly Cookie。
  const payload = {
    ok: true,
    user: outUser,
    permissions: grant.permissions,
    wildcard: grant.wildcard,
    groups: grant.groups,
  };
  if (body.admin === true) payload.token = sess.token;
  return json(
    payload,
    200,
    { 'Set-Cookie': sessionCookie(request, sess.token) },
  );
}

export async function logout(ctx) {
  const { env, request } = ctx;
  const client = request.headers.get('X-PM-Client') || '';
  if (client === 'userscript') assertUserScript(request);
  else assertSameSite(request, ctx.url, ctx.env);
  const auth = await getAuth(env, request);
  await destroySession(env, request);
  if (auth) await audit(env, request, auth.user.id, 'auth.logout', 'user', auth.user.id, '');
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(request) });
}

export async function me(ctx) {
  const auth = await getAuth(ctx.env, ctx.request);
  if (!auth) {
    return json({ ok: false, error: '未登录', code: 'UNAUTHENTICATED', user: null }, 401);
  }
  const grant = await resolvePermissions(ctx.env, auth.user);
  return ok({
    user: await attachMedals(ctx.env, publicUser(auth.user)),
    client: auth.client,
    permissions: grant.permissions,
    wildcard: grant.wildcard,
    groups: grant.groups,
    overrides: grant.overrides,
  });
}

export async function listSessions(ctx) {
  const { env, request } = ctx;
  const { user, tokenHash } = await requireUser(env, request);
  const now = Math.floor(Date.now() / 1000);
  const rows = await env.DB.prepare(
    `SELECT token_hash, created_at, expires_at, client, device_name, last_seen_at
     FROM sessions WHERE user_id = ? AND expires_at > ?
     ORDER BY created_at DESC LIMIT 50`,
  )
    .bind(user.id, now)
    .all();
  const items = (rows.results || []).map((r) => ({
    id: String(r.token_hash).slice(0, 16),
    client: r.client === 'device' ? 'device' : 'web',
    deviceName: r.device_name || (r.client === 'device' ? 'VaIMod 客户端' : '浏览器'),
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at || r.created_at,
    expiresAt: r.expires_at,
    current: r.token_hash === tokenHash,
  }));
  return ok({ items });
}

export async function revokeSessions(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user, tokenHash } = await requireUser(env, request);
  await rateLimit(env, request, 'sessions-revoke', 40, 3600);
  const body = await readJson(request, 2000);
  const mode = String(body.mode || (body.id ? 'one' : ''));
  let targets = [];
  if (mode === 'others' || mode === 'all') {
    const rows =
      mode === 'all'
        ? await env.DB.prepare('SELECT token_hash FROM sessions WHERE user_id = ?').bind(user.id).all()
        : await env.DB.prepare('SELECT token_hash FROM sessions WHERE user_id = ? AND token_hash != ?')
            .bind(user.id, tokenHash)
            .all();
    targets = (rows.results || []).map((r) => r.token_hash);
  } else if (mode === 'one') {
    const id = cleanString(String(body.id ?? ''), 32).toLowerCase();
    if (!/^[0-9a-f]{8,64}$/.test(id)) throw new ApiError(400, '会话标识不正确', 'BAD_SESSION');
    const rows = await env.DB.prepare('SELECT token_hash FROM sessions WHERE user_id = ?')
      .bind(user.id)
      .all();
    targets = (rows.results || []).map((r) => r.token_hash).filter((h) => h.startsWith(id));
  } else {
    throw new ApiError(400, '缺少会话标识', 'BAD_SESSION');
  }
  let removed = 0;
  for (const hash of targets) {
    try {
      await env.KV.delete(`pm:sess:${hash}`);
    } catch {
      /* ignore */
    }
    try {
      const res = await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ? AND user_id = ?')
        .bind(hash, user.id)
        .run();
      removed += Number((res.meta && res.meta.changes) || 0);
    } catch {
      /* ignore */
    }
  }
  await audit(
    env,
    request,
    user.id,
    mode === 'one' ? 'auth.session_revoke' : 'auth.sessions_revoke',
    'user',
    user.id,
    `mode=${mode} count=${removed}`,
  );
  const signedOut = targets.includes(tokenHash);
  return json(
    { ok: true, removed, signedOut },
    200,
    signedOut ? { 'Set-Cookie': clearSessionCookie(request) } : {},
  );
}

export async function updateProfile(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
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
  return ok({ user: await attachMedals(env, publicUser(fresh)) });
}

export async function changePassword(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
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

// ---------------- VMACP → 主站一键登录（一次性桥接密钥） ----------------
// 管理后台（vmacp）持 Bearer 令牌时可申请 5 分钟一次性密钥，主站页面用 ?otk= 换取正式会话 Cookie。
// 密钥只存 SHA-256 摘要、单次有效，换取时需主站同源 web 客户端。
// 存储用 D1 bridge_keys（强一致）：KV 跨节点最终一致，刚写入马上在另一节点读取会读不到，导致「刚发起就失效」。

const BRIDGE_TTL = 300;

export async function bridgeCreate(ctx) {
  const { env, request } = ctx;
  const { user } = await requirePerm(env, request, 'admin.access');
  await rateLimit(env, request, 'auth-bridge', 10, 3600);
  const key = randomToken(24);
  const hash = await sha256Hex(key);
  const now = Math.floor(Date.now() / 1000);
  try {
    await env.DB.prepare(
      'INSERT INTO bridge_keys (key_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    )
      .bind(hash, user.id, now, now + BRIDGE_TTL)
      .run();
    // 顺手清理过期超过 1 小时的旧记录（避免表膨胀）
    await env.DB.prepare('DELETE FROM bridge_keys WHERE expires_at < ?').bind(now - 3600).run();
  } catch (e) {
    console.error('[vaimod-pm] bridge insert failed:', String((e && e.message) || e));
    throw new ApiError(503, '一键登录服务暂时不可用，请稍后再试', 'BRIDGE_FAIL');
  }
  const origin = String(env.MAIN_SITE_ORIGIN || 'https://vaimod.pages.dev').replace(/\/+$/, '');
  await audit(env, request, user.id, 'auth.bridge_create', 'user', user.id, '');
  return ok({ url: `${origin}/PM/?otk=${encodeURIComponent(key)}`, expiresIn: BRIDGE_TTL });
}

export async function bridgeExchange(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  if ((request.headers.get('X-PM-Client') || '') !== 'web') {
    throw new ApiError(403, '请在网页端完成一键登录', 'WEB_ONLY');
  }
  await rateLimit(env, request, 'auth-bridge-x', 30, 3600);
  const body = await readJson(request, 2000);
  const key = typeof body.key === 'string' ? body.key : '';
  if (key.length < 20 || key.length > 128) {
    throw new ApiError(400, '登录凭据无效', 'BAD_KEY');
  }
  const hash = await sha256Hex(key);
  const now = Math.floor(Date.now() / 1000);
  let rec = null;
  try {
    rec = await env.DB.prepare('SELECT * FROM bridge_keys WHERE key_hash = ?').bind(hash).first();
  } catch (e) {
    console.error('[vaimod-pm] bridge select failed:', String((e && e.message) || e));
    throw new ApiError(503, '一键登录服务暂时不可用，请稍后再试', 'BRIDGE_FAIL');
  }
  if (!rec || Number(rec.expires_at) <= now) {
    throw new ApiError(400, '登录凭据已失效，请回到管理后台重新发起', 'KEY_INVALID');
  }
  // 原子占用（used_at IS NULL 条件更新），并发请求只有一个能成功 → 单次有效
  let used = null;
  try {
    used = await env.DB.prepare('UPDATE bridge_keys SET used_at = ? WHERE key_hash = ? AND used_at IS NULL')
      .bind(now, hash)
      .run();
  } catch (e) {
    console.error('[vaimod-pm] bridge consume failed:', String((e && e.message) || e));
    throw new ApiError(503, '一键登录服务暂时不可用，请稍后再试', 'BRIDGE_FAIL');
  }
  if (!used || !used.meta || Number(used.meta.changes || 0) < 1) {
    throw new ApiError(400, '登录凭据已失效，请回到管理后台重新发起', 'KEY_INVALID');
  }
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(rec.user_id).first();
  if (!row) throw new ApiError(401, '账号不存在', 'NO_USER');
  if (Number(row.banned) === 1) {
    throw new ApiError(403, '账号已被封禁，无法一键登录', 'BANNED');
  }
  await env.DB.prepare('DELETE FROM bridge_keys WHERE key_hash = ?').bind(hash).run().catch(() => {});
  const sess = await createSession(env, request, row);
  await audit(env, request, row.id, 'auth.bridge_login', 'user', row.id, '');
  return json({ ok: true, user: publicUser(row) }, 200, {
    'Set-Cookie': sessionCookie(request, sess.token),
  });
}

// ---------------- 设备授权登录（VaIMod 客户端） ----------------
// 浏览器已登录用户在 /PM/?device=CODE 确认后，客户端用 deviceCode 换取 Bearer 令牌。
// 状态存 D1（强一致），令牌经 KV 短暂中转（5 分钟、一次性读取）。

const DEVICE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const DEVICE_TTL = 600;

function genUserCode() {
  const bytes = randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += DEVICE_ALPHABET[bytes[i] % DEVICE_ALPHABET.length];
  return s.slice(0, 4) + '-' + s.slice(4);
}

function normalizeUserCode(v) {
  const raw = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.length === 8 ? raw.slice(0, 4) + '-' + raw.slice(4) : '';
}

async function purgeExpiredGrants(env, now) {
  try {
    await env.DB.prepare('DELETE FROM device_grants WHERE expires_at < ?').bind(now - 3600).run();
  } catch {
    /* ignore */
  }
}

export async function deviceCode(ctx) {
  const { env, request } = ctx;
  assertUserScript(request);
  await rateLimit(env, request, 'device-code', 30, 3600);
  const now = Math.floor(Date.now() / 1000);
  const exp = now + DEVICE_TTL;
  await purgeExpiredGrants(env, now);
  const secret = randomToken(32);
  const hash = await sha256Hex(secret);
  let userCode = '';
  for (let i = 0; i < 6; i++) {
    const candidate = genUserCode();
    const exists = await env.DB.prepare('SELECT 1 FROM device_grants WHERE user_code = ?')
      .bind(candidate)
      .first();
    if (!exists) {
      userCode = candidate;
      break;
    }
  }
  if (!userCode) throw new ApiError(503, '授权码生成失败，请稍后重试', 'CODE_GEN_FAILED');
  await env.DB.prepare(
    'INSERT INTO device_grants (device_hash, user_code, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(hash, userCode, 'pending', now, exp)
    .run();
  return json({
    ok: true,
    deviceCode: secret,
    userCode,
    verificationUri: `${ctx.url.origin}/PM/?device=${encodeURIComponent(userCode)}`,
    expiresIn: DEVICE_TTL,
    interval: 3,
  });
}

export async function deviceApprove(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  if ((request.headers.get('X-PM-Client') || '') !== 'web') {
    throw new ApiError(403, '请在网页端确认授权', 'WEB_ONLY');
  }
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'device-approve', 60, 3600);
  const body = await readJson(request, 5000);
  const code = normalizeUserCode(body.userCode);
  if (!code) throw new ApiError(400, '授权码格式不正确', 'BAD_CODE');
  const decision = body.decision === 'deny' ? 'deny' : 'approve';
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare('SELECT * FROM device_grants WHERE user_code = ?')
    .bind(code)
    .first();
  if (!row || Number(row.expires_at) <= now) {
    if (row) {
      await env.DB.prepare('DELETE FROM device_grants WHERE device_hash = ?')
        .bind(row.device_hash)
        .run();
    }
    throw new ApiError(404, '授权码不存在或已过期，请在客户端重新获取', 'CODE_INVALID');
  }
  if (row.status !== 'pending') {
    throw new ApiError(409, '该授权码已经处理过', 'CODE_USED');
  }
  if (decision === 'deny') {
    await env.DB.prepare("UPDATE device_grants SET status = 'denied', approved_at = ? WHERE device_hash = ?")
      .bind(now, row.device_hash)
      .run();
    await audit(env, request, user.id, 'auth.device_deny', 'user', user.id, code);
    return ok({ status: 'denied' });
  }
  const sess = await createSession(env, request, user, { client: 'device', deviceName: 'VaIMod 客户端' });
  const deviceUser = await attachMedals(env, publicUser(user));
  try {
    await env.KV.put(
      `pm:device:tok:${row.device_hash}`,
      JSON.stringify({ token: sess.token, user: deviceUser }),
      { expirationTtl: DEVICE_TTL },
    );
  } catch {
    throw new ApiError(503, '授权服务暂时不可用，请稍后再试', 'KV_FAIL');
  }
  await env.DB.prepare(
    "UPDATE device_grants SET status = 'approved', user_id = ?, approved_at = ? WHERE device_hash = ?",
  )
    .bind(user.id, now, row.device_hash)
    .run();
  await audit(env, request, user.id, 'auth.device_approve', 'user', user.id, code);
  return ok({ status: 'approved', user: publicUser(user) });
}

export async function deviceToken(ctx) {
  const { env, request } = ctx;
  assertUserScript(request);
  await rateLimit(env, request, 'device-token', 400, 600);
  const body = await readJson(request, 5000);
  const secret = typeof body.deviceCode === 'string' ? body.deviceCode : '';
  if (secret.length < 40 || secret.length > 128) {
    throw new ApiError(400, '缺少设备授权码', 'BAD_DEVICE_CODE');
  }
  const hash = await sha256Hex(secret);
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare('SELECT * FROM device_grants WHERE device_hash = ?')
    .bind(hash)
    .first();
  if (!row) throw new ApiError(400, '授权已过期，请重新获取', 'EXPIRED');
  if (Number(row.expires_at) <= now) {
    await env.DB.prepare('DELETE FROM device_grants WHERE device_hash = ?').bind(hash).run();
    throw new ApiError(400, '授权已过期，请重新获取', 'EXPIRED');
  }
  if (row.status === 'pending') return ok({ status: 'pending' });
  if (row.status === 'denied') {
    await env.DB.prepare('DELETE FROM device_grants WHERE device_hash = ?').bind(hash).run();
    return ok({ status: 'denied' });
  }
  let payload = null;
  try {
    payload = await env.KV.get(`pm:device:tok:${hash}`, 'json');
  } catch {
    payload = null;
  }
  if (!payload || typeof payload.token !== 'string') {
    return ok({ status: 'pending' });
  }
  try {
    await env.KV.delete(`pm:device:tok:${hash}`);
  } catch {
    /* ignore */
  }
  await env.DB.prepare('DELETE FROM device_grants WHERE device_hash = ?').bind(hash).run();
  return ok({ status: 'approved', token: payload.token, user: payload.user });
}
