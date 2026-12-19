// 会话与鉴权：随机令牌 + SHA-256 摘要存储，D1 持久化 + KV 热缓存，HttpOnly Cookie。
import { ApiError, getCookie, getBearerToken, serializeCookie } from './http.js';
import { randomToken, sha256Hex, randomId } from './security.js';
import { auditDb } from './db.js';

export const SESSION_COOKIE = 'vaimod_pm_session';
export const SESSION_TTL_SEC = 7 * 24 * 3600;

export const ROLE_RANK = {
  developer: 1,
  admin: 2,
  super_admin: 3,
  security_admin: 4,
};

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name ?? row.displayName ?? row.username,
    avatar: row.avatar || null,
    bio: row.bio || '',
    role: row.role,
    banned: !!row.banned,
    createdAt: row.created_at ?? row.createdAt,
    lastLoginAt: row.last_login_at ?? null,
  };
}

export function sessionCookie(request, token, maxAge = SESSION_TTL_SEC) {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:';
  return serializeCookie(SESSION_COOKIE, token, {
    path: '/PM',
    maxAge,
    sameSite: 'Strict',
    secure,
    httpOnly: true,
  });
}

export function clearSessionCookie(request) {
  return sessionCookie(request, '', 0);
}

export function describeClient(request) {
  const ua = request.headers.get('User-Agent') || '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : '浏览器';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

export async function createSession(env, request, user, opts = {}) {
  const client = opts.client === 'device' ? 'device' : 'web';
  const deviceName = String(
    opts.deviceName || (client === 'device' ? 'VaIMod 客户端' : describeClient(request)),
  ).slice(0, 60);
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SESSION_TTL_SEC;
  const ipHash = (await sha256Hex(clientIp(request))).slice(0, 24);
  const uaHash = (await sha256Hex(request.headers.get('User-Agent') || '')).slice(0, 24);
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip_hash, ua_hash, client, device_name, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(tokenHash, user.id, now, exp, ipHash, uaHash, client, deviceName, now)
    .run();
  try {
    await env.KV.put(
      `pm:sess:${tokenHash}`,
      JSON.stringify({ uid: user.id, role: user.role, exp, client }),
      { expirationTtl: SESSION_TTL_SEC + 60 },
    );
  } catch {
    /* KV 故障回退 D1 查询 */
  }
  return { token, tokenHash, exp, client, deviceName };
}

export async function destroySession(env, request) {
  const token = getBearerToken(request) || getCookie(request, SESSION_COOKIE);
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  try {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  } catch {
    /* ignore */
  }
  try {
    await env.KV.delete(`pm:sess:${tokenHash}`);
  } catch {
    /* ignore */
  }
}

/** 撤销某用户的全部会话（改密 / 封禁 / 降权时调用） */
export async function revokeUserSessions(env, userId, keepTokenHash = '') {
  try {
    const list = await env.DB.prepare('SELECT token_hash FROM sessions WHERE user_id = ?')
      .bind(userId)
      .all();
    for (const row of list.results || []) {
      if (keepTokenHash && row.token_hash === keepTokenHash) continue;
      try {
        await env.KV.delete(`pm:sess:${row.token_hash}`);
      } catch {
        /* ignore */
      }
    }
    if (keepTokenHash) {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .bind(userId, keepTokenHash)
        .run();
    } else {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
    }
  } catch {
    /* ignore */
  }
  try {
    await env.KV.delete(`pm:user:${userId}`);
  } catch {
    /* ignore */
  }
}

async function loadUser(env, uid) {
  try {
    const cached = await env.KV.get(`pm:user:${uid}`, 'json');
    if (cached && cached.id) return cached;
  } catch {
    /* ignore */
  }
  let row;
  try {
    row = await env.DB.prepare(
      'SELECT id, username, email, display_name, avatar, bio, role, banned, created_at, last_login_at FROM users WHERE id = ?',
    )
      .bind(uid)
      .first();
  } catch {
    row = null;
  }
  if (row) {
    try {
      await env.KV.put(`pm:user:${uid}`, JSON.stringify(row), { expirationTtl: 300 });
    } catch {
      /* ignore */
    }
  }
  return row;
}

/** 解析当前会话；无效/过期/封禁一律返回 null */
export async function getAuth(env, request) {
  const token = getBearerToken(request) || getCookie(request, SESSION_COOKIE);
  if (!token || token.length < 20) return null;
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  let uid = '';
  let client = 'web';
  try {
    const cached = await env.KV.get(`pm:sess:${tokenHash}`, 'json');
    if (cached && cached.uid && Number(cached.exp) > now) {
      uid = cached.uid;
      client = cached.client === 'device' ? 'device' : 'web';
    } else if (cached) {
      try {
        await env.KV.delete(`pm:sess:${tokenHash}`);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* fallback D1 */
  }
  if (!uid) {
    let row;
    try {
      row = await env.DB.prepare('SELECT user_id, expires_at, client FROM sessions WHERE token_hash = ?')
        .bind(tokenHash)
        .first();
    } catch {
      return null;
    }
    if (!row || Number(row.expires_at) <= now) {
      if (row) {
        try {
          await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
        } catch {
          /* ignore */
        }
      }
      return null;
    }
    uid = row.user_id;
    client = row.client === 'device' ? 'device' : 'web';
    try {
      await env.KV.put(
        `pm:sess:${tokenHash}`,
        JSON.stringify({ uid, exp: row.expires_at, client }),
        { expirationTtl: Math.max(60, Number(row.expires_at) - now) },
      );
    } catch {
      /* ignore */
    }
  }
  const user = await loadUser(env, uid);
  if (!user || Number(user.banned) === 1) return null;
  return { user, tokenHash, client };
}

export async function requireUser(env, request, minRole = 'developer', opts = {}) {
  const auth = await getAuth(env, request);
  if (!auth) throw new ApiError(401, '请先登录', 'UNAUTHENTICATED');
  const rank = ROLE_RANK[auth.user.role] || 0;
  if (rank < ROLE_RANK[minRole]) throw new ApiError(403, '权限不足', 'FORBIDDEN');
  if (opts.web && auth.client !== 'web') {
    throw new ApiError(403, '该操作仅限网页端登录会话执行', 'WEB_SESSION_ONLY');
  }
  return auth;
}

export function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '0.0.0.0'
  );
}

export async function audit(env, request, actorId, action, targetType, targetId, detail = '') {
  try {
    const ipHash = (await sha256Hex(clientIp(request))).slice(0, 24);
    await auditDb(env).prepare(
      'INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        actorId || null,
        String(action || '').slice(0, 64),
        targetType ? String(targetType).slice(0, 32) : null,
        targetId ? String(targetId).slice(0, 80) : null,
        String(detail || '').slice(0, 500),
        ipHash,
        Math.floor(Date.now() / 1000),
      )
      .run();
  } catch {
    /* 审计失败不影响主流程 */
  }
}

export { randomId };
