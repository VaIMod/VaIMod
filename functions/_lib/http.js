// HTTP 基础工具：统一 JSON 响应、错误、请求体读取、Cookie、客户端 IP 与安全头。

export class ApiError extends Error {
  constructor(status, message, code = '', details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details && typeof details === 'object' ? details : null;
  }
}

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const USERSCRIPT_ORIGINS = new Set([
  'https://www.ccw.site',
  'https://ccw.site',
  'http://127.0.0.1:8765',
  'http://localhost:8765',
]);

export function isUserScriptOrigin(origin) {
  return !!origin && USERSCRIPT_ORIGINS.has(origin);
}

export function getBearerToken(request) {
  const raw = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,200})$/i.exec(raw.trim());
  return m ? m[1] : '';
}

/** 独立管理后台来源白名单（vmacp.pages.dev；可用 ADMIN_ORIGINS 环境变量追加，逗号分隔） */
export function isAdminOrigin(origin, env) {
  if (!origin) return false;
  const allowed = new Set(['https://vmacp.pages.dev']);
  const extra = env && typeof env.ADMIN_ORIGINS === 'string' ? env.ADMIN_ORIGINS : '';
  for (const item of extra.split(',')) {
    const clean = item.trim().replace(/\/+$/, '');
    if (clean) allowed.add(clean);
  }
  return allowed.has(origin);
}

export function corsHeadersFor(request, env) {
  const origin = request.headers.get('Origin') || '';
  if (isAdminOrigin(origin, env)) {
    // 管理后台走 Bearer 令牌（不携带 Cookie），因此不开启 Allow-Credentials
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-PM-Client, If-None-Match',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    };
  }
  if (!isUserScriptOrigin(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-PM-Client, If-None-Match',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

export function json(data, status = 200, extra = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extra,
  });
  return new Response(JSON.stringify(data), { status, headers });
}

export function ok(data = {}) {
  return json({ ok: true, ...data });
}

export function fail(status, message, code = '', details = null) {
  const body = { ok: false, error: message, code };
  if (details && typeof details === 'object') Object.assign(body, details);
  return json(body, status);
}

export function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '0.0.0.0'
  );
}

export function getCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return part.slice(i + 1).trim();
      }
    }
  }
  return '';
}

export function serializeCookie(name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path || '/PM'}`);
  parts.push(`Max-Age=${opts.maxAge ?? 604800}`);
  parts.push(`SameSite=${opts.sameSite || 'Strict'}`);
  if (opts.secure !== false) parts.push('Secure');
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  return parts.join('; ');
}

export function securityHeaders(extra = {}) {
  return { ...SECURITY_HEADERS, ...extra };
}

/** 读取限长 JSON 请求体（防超大请求体打爆内存/CPU） */
export async function readJson(request, maxBytes = 400_000) {
  const ct = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    throw new ApiError(415, '请求体必须为 application/json', 'BAD_CONTENT_TYPE');
  }
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len && len > maxBytes) throw new ApiError(413, '请求体过大', 'PAYLOAD_TOO_LARGE');
  const text = await request.text();
  if (text.length > maxBytes) throw new ApiError(413, '请求体过大', 'PAYLOAD_TOO_LARGE');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'JSON 格式错误', 'BAD_JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiError(400, '请求体必须为对象', 'BAD_BODY');
  }
  return data;
}

/** 网页修改类请求的来源校验（强制同源 Origin + 客户端标记，配合 SameSite Cookie 防 CSRF） */
export function assertSameSite(request, url, env) {
  if ((request.headers.get('X-PM-Client') || '') !== 'web') {
    throw new ApiError(403, '缺少客户端标记', 'CSRF_GUARD');
  }
  const origin = request.headers.get('Origin');
  if (!origin) throw new ApiError(403, '缺少来源信息', 'BAD_ORIGIN');
  let o;
  try {
    o = new URL(origin);
  } catch {
    throw new ApiError(403, '来源非法', 'BAD_ORIGIN');
  }
  // 独立管理后台（跨站来源）：必须携带 Bearer 令牌（登录接口本身除外），
  // 且 CORS 预检只放行白名单来源；不依赖 Cookie，天然免疫跨站表单提交。
  if (isAdminOrigin(origin, env)) {
    const path = url.pathname.replace(/\/+$/, '');
    const isLogin = /^\/PM\/api\/auth\/(login|register)$/i.test(path);
    if (!isLogin && !getBearerToken(request)) {
      throw new ApiError(403, '管理后台请求缺少访问令牌', 'TOKEN_REQUIRED');
    }
    return;
  }
  if (o.protocol !== url.protocol || o.host !== url.host) {
    throw new ApiError(403, '跨站请求被拒绝', 'BAD_ORIGIN');
  }
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin') {
    throw new ApiError(403, '跨站请求被拒绝', 'BAD_ORIGIN');
  }
}

export function assertUserScript(request) {
  if ((request.headers.get('X-PM-Client') || '') !== 'userscript') {
    throw new ApiError(403, '仅限 VaIMod 客户端调用', 'CLIENT_ONLY');
  }
  if (!isUserScriptOrigin(request.headers.get('Origin'))) {
    throw new ApiError(403, '来源不受信任', 'BAD_ORIGIN');
  }
}

export function cleanString(v, maxLen, { trim = true } = {}) {
  if (typeof v !== 'string') return '';
  const s = trim ? v.trim() : v;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function parseIntRange(v, def, min, max) {
  if (v === null || v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
