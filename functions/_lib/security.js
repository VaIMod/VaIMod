// 安全基础能力：哈希、密码、Turnstile、KV 限流、输入校验。
import { ApiError } from './http.js';

const enc = new TextEncoder();

export function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function randomToken(n = 32) {
  return toHex(randomBytes(n));
}

export function randomId(prefix = '') {
  return prefix + toHex(randomBytes(10));
}

export async function sha256Hex(input) {
  const data = typeof input === 'string' ? enc.encode(input) : input;
  return toHex(await crypto.subtle.digest('SHA-256', data));
}

/** 常量时间字符串比较（比较摘要，避免逐字符短路泄漏） */
export async function safeEqual(a, b) {
  const ha = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(a))));
  const hb = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(b))));
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

const PBKDF2_ITERATIONS = 100000;

/**
 * 密码存储：PBKDF2-HMAC-SHA256（随机盐 + 10 万轮迭代；旧 6 万轮哈希仍可校验）。
 * 存储格式：pbkdf2_sha256$<iterations>$<saltHex>$<hashHex>
 */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(bits)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 1000000) return false;
    const salt = fromHex(parts[2]);
    const expect = fromHex(parts[3]);
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
      'deriveBits',
    ]);
    const bits = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
        key,
        expect.length * 8,
      ),
    );
    if (bits.length !== expect.length) return false;
    let diff = 0;
    for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ expect[i];
    return diff === 0;
  } catch {
    return false;
  }
}

/** KV 滑动窗口限流（key 内不含原始 IP，只存 SHA-256 摘要） */
export async function rateLimit(env, request, bucket, limit, windowSec, ipOverride) {
  const ip = ipOverride || clientIpFromRequest(request);
  const windowStart = Math.floor(Date.now() / 1000 / windowSec);
  const ipHash = (await sha256Hex(ip)).slice(0, 24);
  const key = `pm:rl:${bucket}:${ipHash}:${windowStart}`;
  let n = 0;
  try {
    n = Number((await env.KV.get(key)) || 0);
  } catch {
    n = 0;
  }
  if (n >= limit) {
    throw new ApiError(429, '请求过于频繁，请稍后再试', 'RATE_LIMITED');
  }
  try {
    await env.KV.put(key, String(n + 1), { expirationTtl: Math.max(60, windowSec * 2) });
  } catch {
    /* KV 故障不阻断主流程，但 Turnstile 与账号逻辑仍生效 */
  }
}

function clientIpFromRequest(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '0.0.0.0'
  );
}

function splitHostList(raw, fallback) {
  const list = String(raw == null ? fallback : raw)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list;
}

/** 人机验证总开关（安全策略管理员可在后台开启/关闭）。KV 键：pm:cfg:turnstile = 'on' | 'off'（缺省 on） */
export async function turnstileDisabled(env) {
  try {
    return (await env.KV.get('pm:cfg:turnstile')) === 'off';
  } catch {
    return false; // KV 不可用时保持开启（fail-closed）
  }
}

/** 收集本环境可用的 Turnstile secret 候选（站点密钥与密钥装反时自动自适应） */
function turnstileSecretCandidates(env, scope) {
  const known = [env.TURNSTILE_SECRET_KEY, env.TURNSTILE_SECRET_KEY_ADMIN, env.TURNSTILE_SECRET_KEY_FALLBACK];
  const extra = [];
  try {
    for (const k of Object.keys(env || {})) {
      if (/^TURNSTILE_SECRET/i.test(k) && !known.includes(env[k])) extra.push(env[k]);
    }
  } catch {
    /* env 不可枚举时只用已知键 */
  }
  const all = [...known, ...extra].filter((s) => typeof s === 'string' && s.length > 10);
  // 去重 + 把当前 scope 的首选密钥排到最前
  const primary = scope === 'admin' ? env.TURNSTILE_SECRET_KEY_ADMIN : env.TURNSTILE_SECRET_KEY;
  return [...new Set(all)].sort((a, b) => (a === primary ? -1 : b === primary ? 1 : 0));
}

/**
 * Cloudflare Turnstile 服务端校验（多组件：主站 / 独立管理后台各用各的密钥）。
 * - scope: 'main'（主站登录/注册，env.TURNSTILE_SECRET_KEY）| 'admin'（vmacp 管理后台，env.TURNSTILE_SECRET_KEY_ADMIN）
 * - action: 期望的 Turnstile action（主站 'auth'，后台 'admin_login'）
 * - 正式密钥下强校验 action 与 hostname；Cloudflare 测试密钥（1x/2x/3x 开头）跳过严格匹配，便于本地/自动化测试
 * - 后台总开关关闭时直接跳过验证（返回 { skipped: true }）
 * - 密钥候选自动轮询：任一候选验证成功即通过，规避 sitekey/secret 装反导致的「配置异常」
 */
export async function verifyTurnstile(env, request, token, opts = {}) {
  if (await turnstileDisabled(env)) return { skipped: true };
  const scope = opts.scope === 'admin' ? 'admin' : 'main';
  const expectedAction =
    typeof opts.action === 'string' && opts.action ? opts.action : scope === 'admin' ? 'admin_login' : 'auth';
  const allowedHosts = splitHostList(
    scope === 'admin' ? env.TURNSTILE_ADMIN_HOSTS : env.TURNSTILE_HOSTS,
    scope === 'admin' ? 'vmacp.pages.dev' : 'vaimod.pages.dev',
  );
  const candidates = turnstileSecretCandidates(env, scope);
  if (!candidates.length) {
    throw new ApiError(503, '人机验证服务未配置', 'TURNSTILE_UNCONFIGURED');
  }
  if (!token || typeof token !== 'string' || token.length > 2048) {
    throw new ApiError(400, '请完成人机验证', 'TURNSTILE_MISSING');
  }
  const ip = clientIpFromRequest(request);
  let sawSecretError = false;
  let sawTransient = false;
  let sawTokenError = false;
  for (const secret of candidates) {
    const form = new FormData();
    form.append('secret', secret);
    form.append('response', token);
    if (ip && ip !== '0.0.0.0') form.append('remoteip', ip);
    let data = null;
    try {
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(10_000),
      });
      data = await res.json();
    } catch {
      // 网络抖动重试一次；仍失败则尝试下一个候选（或最终按暂时不可用处理）
      sawTransient = true;
      try {
        const res2 = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(10_000),
        });
        data = await res2.json();
      } catch {
        continue;
      }
    }
    if (data && data.success === true) {
      const isTestSecret = /^[123]x/i.test(String(secret));
      if (!isTestSecret) {
        if (expectedAction && String(data.action || '') !== expectedAction) {
          continue; // action 不匹配：换下一个候选密钥
        }
        const host = String(data.hostname || '').toLowerCase();
        if (allowedHosts.length && !allowedHosts.includes(host)) {
          continue; // hostname 不匹配：换下一个候选密钥
        }
      }
      return { ok: true };
    }
    const codes = data && Array.isArray(data['error-codes']) ? data['error-codes'] : [];
    if (codes.includes('invalid-input-secret')) {
      sawSecretError = true;
      console.error('[vaimod-pm] turnstile secret mismatch:', scope);
      continue; // 密钥与组件不配对 → 换下一个候选
    }
    if (codes.some((c) => ['internal-error', 'service-unavailable', 'bad-request'].includes(c))) {
      sawTransient = true;
      continue; // Cloudflare 侧瞬时异常 → 试下一个候选
    }
    // token 在该候选下无效（过期/重复/伪造/可能属于另一个组件）→ 继续尝试其余候选
    sawTokenError = true;
  }
  if (sawSecretError) {
    throw new ApiError(503, '人机验证服务配置异常，请联系管理员', 'TURNSTILE_MISCONFIGURED');
  }
  throw new ApiError(
    sawTransient ? 502 : 400,
    sawTransient ? '人机验证服务暂时不可用，请重试' : '人机验证未通过，请重试',
    'TURNSTILE_FAIL',
  );
}

/**
 * 人机验证 + 30 分钟宽免：
 * 同一账号（+ 同一 IP）在 30 分钟内验证通过一次后，后续登录不必重复拖动验证组件。
 * 宽免只跳过「人机验证」这一步，密码校验、失败次数限制、限流与审计全部照旧。
 */
export const TURNSTILE_GRACE_SEC = 1800;

export async function verifyTurnstileWithGrace(env, request, token, opts = {}) {
  if (await turnstileDisabled(env)) return { skipped: true };
  const kind = opts.kind || 'login';
  const identifier = String(opts.identifier || '').toLowerCase();
  const ip = clientIpFromRequest(request);
  let key = '';
  try {
    key = `pm:tsok:${kind}:${(await sha256Hex(`${identifier}|${ip}`)).slice(0, 24)}`;
  } catch {
    key = '';
  }
  if (key) {
    try {
      const cached = await env.KV.get(key);
      if (cached === '1') return { cached: true };
    } catch {
      /* KV 不可用：退化为每次都验证 */
    }
  }
  await verifyTurnstile(env, request, token, opts);
  if (key) {
    try {
      await env.KV.put(key, '1', { expirationTtl: TURNSTILE_GRACE_SEC });
    } catch {
      /* ignore */
    }
  }
  return { cached: false };
}

// ---------- 输入校验 ----------

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const VERSION_RE = /^\d+\.\d+\.\d+$/;

export function validateUsername(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!USERNAME_RE.test(s)) throw new ApiError(400, '用户名需为 3-20 位字母、数字或下划线', 'BAD_USERNAME');
  return s;
}

export function validateEmail(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(s)) throw new ApiError(400, '邮箱格式不正确', 'BAD_EMAIL');
  return s;
}

export function validatePassword(v) {
  if (typeof v !== 'string' || v.length < 8 || v.length > 128) {
    throw new ApiError(400, '密码长度需为 8-128 位', 'BAD_PASSWORD');
  }
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) {
    throw new ApiError(400, '密码需同时包含字母和数字', 'BAD_PASSWORD');
  }
  return v;
}

export function validateDisplayName(v) {
  const s = typeof v === 'string' ? v.trim().replace(/[\u0000-\u001f\u007f]/g, '') : '';
  if (s.length < 1 || s.length > 24) throw new ApiError(400, '昵称长度需为 1-24 个字符', 'BAD_NAME');
  return s;
}

const IMAGE_DATAURL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_AVATAR_BYTES = 256 * 1024;

/**
 * 通用位图 DataURL 校验（拒绝 SVG / 外链 / 非 base64）。
 * 解码后体积上限由调用方指定：头像 256KB、插件 Logo 64KB、插件封面 192KB。
 */
export function validateImageDataUrl(v, { maxBytes = 256 * 1024, label = '图片' } = {}) {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v !== 'string' || !IMAGE_DATAURL_RE.test(v)) {
    throw new ApiError(400, `${label}仅支持 PNG / JPEG / WebP / GIF 的 DataURL`, 'BAD_IMAGE');
  }
  const b64 = v.slice(v.indexOf(',') + 1);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const bytes = Math.floor((b64.length * 3) / 4) - pad;
  if (bytes > maxBytes) {
    throw new ApiError(400, `${label}不能超过 ${Math.round(maxBytes / 1024)}KB`, 'IMAGE_TOO_LARGE');
  }
  return v;
}

/** DataURL 头像：仅允许位图 base64，拒绝 SVG（可携带脚本），解码后不超过 256KB */
/** 外链图片地址：仅允许 https（图片由浏览器直连拉取，服务端不做代理，无 SSRF 面） */
export const IMAGE_URL_RE = /^https:\/\/[^\s"'<>\\]{1,500}$/;

export function validateImageUrl(v, label = '图片地址') {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (!IMAGE_URL_RE.test(s)) {
    throw new ApiError(400, `${label}必须是 https 开头的图片地址`, 'BAD_IMAGE_URL');
  }
  return s;
}

/** 头像：支持上传（DataURL）或直接给 https 图片地址 */
export function validateAvatar(v) {
  if (v === '' || v === null || v === undefined) return null;
  const raw = typeof v === 'string' ? v.trim() : '';
  if (/^https:\/\//i.test(raw)) return validateImageUrl(raw, '头像');
  const out = validateImageDataUrl(raw, { maxBytes: MAX_AVATAR_BYTES, label: '头像' });
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(out)) {
    throw new ApiError(400, '头像仅支持 PNG / JPEG / WebP / GIF 的 DataURL 或 https 图片地址', 'BAD_AVATAR');
  }
  return out;
}

export function validateHttpsUrl(v, { optional = true } = {}) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) {
    if (optional) return '';
    throw new ApiError(400, '缺少 URL', 'BAD_URL');
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new ApiError(400, 'URL 格式不正确', 'BAD_URL');
  }
  if (u.protocol !== 'https:') throw new ApiError(400, '仅支持 https URL', 'BAD_URL');
  if (s.length > 300) throw new ApiError(400, 'URL 过长', 'BAD_URL');
  return u.toString();
}
