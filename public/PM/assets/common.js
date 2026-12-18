// VaIMod 插件集市公共前端工具（无第三方依赖）
export const API = '/PM/api';

// ---------------- 主题：浅色 / 深色 / 跟随系统（与官网共用 localStorage 键） ----------------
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
  constructor(status, message, code) {
    super(message || `HTTP ${status}`);
    this.status = status;
    this.code = code || '';
  }
}

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const opts = {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'X-PM-Client': 'web', ...headers },
  };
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
    throw new ApiClientError(res.status, (data && data.error) || `请求失败（HTTP ${res.status}）`, data && data.code);
  }
  return data;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v; // 仅用于静态骨架/可信图标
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
    }[status] || status
  );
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
          el('div', { class: 'pm-skel-col' },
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

export function avatarNode(user, size = 36) {
  const box = el('span', { class: 'pm-avatar', style: `width:${size}px;height:${size}px` });
  if (user && user.avatar && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(user.avatar)) {
    const img = el('img', { src: user.avatar, alt: '', loading: 'lazy' });
    box.appendChild(img);
  } else {
    box.textContent = String((user && (user.displayName || user.username)) || '?').slice(0, 1).toUpperCase();
  }
  return box;
}

export function installUrl(slug) {
  return `${location.origin}/PM/api/plugins/${encodeURIComponent(slug)}/plugin.js`;
}

const SAFE_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

/** 插件 Logo（图标）：优先展示上传的 Logo 图片，否则回退到 emoji / 默认图标 */
export function pluginLogoNode(p, extraClass = '') {
  const cls = `pm-icon${extraClass ? ' ' + extraClass : ''}${p && p.logo ? ' pm-icon-img' : ''}`;
  const box = el('div', { class: cls });
  if (p && typeof p.logo === 'string' && SAFE_IMAGE_RE.test(p.logo)) {
    box.appendChild(el('img', { src: p.logo, alt: `${p.name || '插件'} Logo`, loading: 'lazy' }));
  } else {
    box.textContent = (p && p.icon) || '🧩';
  }
  return box;
}

/** 插件封面：没有上传封面或格式不合法时返回 null（调用方不渲染封面区域） */
export function pluginCoverNode(p, cls = 'pm-cover') {
  if (!p || typeof p.cover !== 'string' || !SAFE_IMAGE_RE.test(p.cover)) return null;
  return el('div', { class: cls }, el('img', { src: p.cover, alt: `${p.name || '插件'} 封面`, loading: 'lazy' }));
}
