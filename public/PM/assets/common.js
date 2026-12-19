// 独立管理后台（vmacp.pages.dev）可在加载本脚本前设置 window.VAIMOD_API_BASE 指向主站 API
const API_BASE_OVERRIDE = (() => {
  try {
    const raw = typeof window !== 'undefined' && window.VAIMOD_API_BASE ? String(window.VAIMOD_API_BASE) : '';
    return raw.replace(/\/+$/, '');
  } catch {
    return '';
  }
})();

export const API = API_BASE_OVERRIDE || '/PM/api';
export const IS_CROSS_API = /^https?:\/\//i.test(API_BASE_OVERRIDE);

/** 独立后台跨站访问时保存 Bearer 令牌（普通同源网页仍走 HttpOnly Cookie） */
export const ADMIN_TOKEN_KEY = 'vaimod_admin_token';
export function getAdminToken() {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}
export function setAdminToken(token) {
  try {
    if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
    else localStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}
/** 主站 API 的源（用于拼接媒体地址等跨站资源） */
export function apiOrigin() {
  try {
    return new URL(API, location.href).origin;
  } catch {
    return location.origin;
  }
}

const THEME_KEY = 'vaimod-theme';
const lightMedia = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-color-scheme: light)')
  : null;

function readThemePref() {
  let pref = 'system';
  try {
    pref = localStorage.getItem(THEME_KEY) || 'system';
  } catch {
    pref = 'system';
  }
  return pref === 'light' || pref === 'dark' ? pref : 'system';
}

export function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function applyTheme(pref, persist) {
  const resolved = pref === 'light' || pref === 'dark' ? pref : lightMedia && lightMedia.matches ? 'light' : 'dark';
  const root = document.documentElement;
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-theme-pref', pref);
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, pref);
    } catch {
      /* ignore */
    }
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'light' ? '#f6f8fa' : '#0d1117');
  document.querySelectorAll('[data-theme-set]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('data-theme-set') === pref));
  });
  try {
    window.dispatchEvent(new CustomEvent('vaimod:themechange', { detail: { theme: resolved, pref } }));
  } catch {
    /* ignore */
  }
}

function initTheme() {
  applyTheme(readThemePref(), false);
  document.querySelectorAll('[data-theme-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme(btn.getAttribute('data-theme-set') || 'system', true);
    });
  });
  if (lightMedia) {
    const onChange = () => {
      if (readThemePref() === 'system') applyTheme('system', false);
    };
    if (lightMedia.addEventListener) lightMedia.addEventListener('change', onChange);
    else if (lightMedia.addListener) lightMedia.addListener(onChange);
  }
}

initTheme();

export class ApiClientError extends Error {
  constructor(status, message, code, data) {
    super(message || `HTTP ${status}`);
    this.status = status;
    this.code = code || '';
    this.data = data || null;
    this.reason = data && typeof data.reason === 'string' ? data.reason : '';
  }
}

export async function api(path, { method = 'GET', body, headers = {}, auth = true } = {}) {
  const token = auth ? getAdminToken() : '';
  const opts = {
    method,
    credentials: IS_CROSS_API ? 'omit' : 'same-origin',
    cache: 'no-store',
    headers: { 'X-PM-Client': 'web', ...headers },
  };
  if (token) opts.headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(API + path, opts);
  } catch {
    throw new ApiClientError(0, '网络连接失败，请检查网络后重试', 'NETWORK');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.ok === false) {
    if (res.status === 401 && token && !path.startsWith('/auth/login')) {
      // 令牌过期 / 会话被下线：清除本地令牌并通知页面重新登录
      setAdminToken('');
      try {
        window.dispatchEvent(new CustomEvent('vaimod:auth-expired'));
      } catch {
        /* ignore */
      }
    }
    throw new ApiClientError(
      res.status,
      (data && data.error) || `请求失败（HTTP ${res.status}）`,
      data && data.code,
      data,
    );
  }
  return data;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'disabled' || k === 'checked' || k === 'selected' || k === 'open' || k === 'required') {
      if (v) node.setAttribute(k, '');
    } else node.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

export function clear(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild);
}

export function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { hour12: false });
}

export function fmtSize(n) {
  const num = Number(n || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / 1024 / 1024).toFixed(2)} MB`;
}

export function roleLabel(role) {
  return (
    {
      security_admin: '安全策略管理员',
      super_admin: '超级管理员',
      admin: '管理员',
      developer: '开发者',
    }[role] || role
  );
}

export function statusLabel(status) {
  return (
    {
      pending: '待审核',
      published: '已上线',
      rejected: '已驳回',
      offline: '已下架',
      shielded: '已屏蔽',
    }[status] || status
  );
}

/** 星级文本：4.6 -> "★★★★★" 的近似展示（四舍五入到整星） */
export function starText(rating) {
  const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
}

/** 精确星级节点：支持半星（宽度裁剪） */
export function starsNode(rating, extraClass = '') {
  const value = Math.max(0, Math.min(5, Number(rating) || 0));
  const wrap = el('span', { class: `pm-stars${extraClass ? ' ' + extraClass : ''}`, 'aria-label': `${value.toFixed(1)} 星`, role: 'img' });
  wrap.append(
    el('span', { class: 'pm-stars-bg', text: '★★★★★' }),
    el('span', { class: 'pm-stars-fg', style: `width:${(value / 5) * 100}%`, text: '★★★★★' }),
  );
  return wrap;
}

let toastTimer = null;
export function toast(message, kind = 'ok') {
  let box = document.getElementById('pmToast');
  if (!box) {
    box = el('div', { id: 'pmToast', class: 'pm-toast', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(box);
  }
  box.textContent = message;
  box.classList.toggle('pm-toast-err', kind === 'err');
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 2800);
}

export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0;opacity:0' });
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('copy failed');
}

export function skeletonCards(n = 6) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    frag.appendChild(
      el(
        'div',
        { class: 'pm-card pm-skel', 'aria-hidden': 'true' },
        el('div', { class: 'pm-skel-row' },
          el('div', { class: 'pm-skel pm-skel-icon' }),
          el('div', { class: 'pm-skel pm-skel-col' },
            el('div', { class: 'pm-skel pm-skel-title' }),
            el('div', { class: 'pm-skel pm-skel-meta' }),
          ),
        ),
        el('div', { class: 'pm-skel pm-skel-line' }),
        el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
        el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
        el('div', { class: 'pm-skel pm-skel-btn' }),
      ),
    );
  }
  return frag;
}

export function brandNode(href = 'https://vaimod.pages.dev/') {
  const wrap = el('div', { class: 'pm-brand' });
  const a = el('a', { href, 'aria-label': 'VaIMod 官网' });
  a.innerHTML =
    '<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="pmlg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4493f8"/><stop offset="1" stop-color="#1f6feb"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#pmlg)"/><path d="M9 10.5 L16 22 L23 10.5" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="23" cy="10.5" r="2" fill="#fff"/></svg><span class="bt">Va<b>I</b>Mod</span>';
  wrap.append(a, el('span', { class: 'pm-brand-sub', text: '插件集市' }));
  return wrap;
}

const SAFE_IMAGE_RE = /^(data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}|https:\/\/[^\s"'<>\\]{1,500})$/;
export function safeImage(s) {
  return typeof s === 'string' && SAFE_IMAGE_RE.test(s) ? s : '';
}

export function avatarNode(user, size = 36) {
  const box = el('span', { class: 'pm-avatar', style: `width:${size}px;height:${size}px` });
  const src = user ? safeImage(user.avatar) : '';
  if (src) {
    const img = el('img', { src, alt: '', loading: 'lazy' });
    img.referrerPolicy = 'no-referrer';
    box.appendChild(img);
  } else {
    box.textContent = String((user && (user.displayName || user.username)) || '?').slice(0, 1).toUpperCase();
  }
  return box;
}

export function installUrl(slug) {
  return `${location.origin}/PM/api/plugins/${encodeURIComponent(slug)}/plugin.js`;
}

const GLYPH_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 4.5 7.4v9.2L12 20.8l7.5-4.2V7.4L12 3.2Z"/><path d="M4.8 7.5 12 11.6l7.2-4.1M12 11.6v8.9"/></svg>';

export function pluginLogoNode(p, extraClass = '') {
  const src = p ? safeImage(p.logo) : '';
  const box = el('div', { class: `pm-icon${extraClass ? ' ' + extraClass : ''}${src ? ' pm-icon-img' : ''}` });
  if (src) {
    const img = el('img', { src, alt: `${p.name || '插件'} Logo`, loading: 'lazy' });
    img.referrerPolicy = 'no-referrer';
    box.appendChild(img);
  } else if (p && typeof p.icon === 'string' && /^[A-Za-z0-9\u4e00-\u9fa5]{1,2}$/.test(p.icon)) {
    box.textContent = p.icon;
  } else {
    box.appendChild(el('span', { class: 'pm-icon-glyph', html: GLYPH_SVG }));
  }
  return box;
}

export function pluginCoverNode(p, cls = 'pm-cover') {
  const src = p ? safeImage(p.cover) : '';
  if (!src) return null;
  const img = el('img', { src, alt: `${p.name || '插件'} 封面`, loading: 'lazy' });
  img.referrerPolicy = 'no-referrer';
  return el('div', { class: cls }, img);
}

const MEDAL_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="5"/><path d="M8.5 13.5 7 21l5-2.5L17 21l-1.5-7.5"/></svg>';

export const MEDAL_COLORS = ['blue', 'green', 'amber', 'red', 'purple', 'cyan', 'pink', 'slate'];

export const MEDAL_COLOR_LABELS = {
  blue: '科技蓝',
  green: '翡翠绿',
  amber: '琥珀金',
  red: '绯红',
  purple: '星云紫',
  cyan: '青色',
  pink: '樱粉',
  slate: '石墨',
};

export function medalColor(color) {
  return MEDAL_COLORS.includes(color) ? color : 'blue';
}

export function medalNode(medal) {
  const m = medal || {};
  const color = medalColor(m.color);
  const box = el('span', {
    class: `pm-medal pm-medal-${color}`,
    title: m.description ? `${m.name}：${m.description}` : m.name || '',
  });
  const ic = el('span', { class: 'pm-medal-ic', 'aria-hidden': 'true' });
  const glyph = typeof m.glyph === 'string' && /^[A-Za-z0-9\u4e00-\u9fa5]{1,2}$/.test(m.glyph) ? m.glyph : '';
  if (glyph) ic.textContent = glyph;
  else ic.innerHTML = MEDAL_SVG;
  box.append(ic, el('span', { class: 'pm-medal-name', text: m.name || '' }));
  return box;
}

export function medalsRow(medals, opts = {}) {
  const list = Array.isArray(medals) ? medals : [];
  if (!list.length) return null;
  const max = opts.max || list.length;
  const wrap = el('span', { class: 'pm-medals' + (opts.compact ? ' pm-medals-compact' : '') });
  list.slice(0, max).forEach((m) => wrap.appendChild(medalNode(m)));
  if (list.length > max) {
    wrap.appendChild(el('span', { class: 'pm-medal-more', text: `+${list.length - max}` }));
  }
  return wrap;
}

export function initialsOf(name) {
  const s = String(name || '?').trim();
  return s ? s.slice(0, 1).toUpperCase() : '?';
}
