// 独立公告页（/PM/announcements/）：读取公开公告列表 API 并分页渲染
const API = '/PM/api';
const LIMIT = 10;
const KIND_LABEL = { info: '通知', warn: '重要', success: '好消息' };

const listBox = document.getElementById('annList');
const pagerBox = document.getElementById('annPager');
const yr = document.getElementById('yr');
if (yr) yr.textContent = String(new Date().getFullYear());

const params = new URLSearchParams(location.search);
let page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);

function makeEl(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function fmtTime(ts) {
  const n = Number(ts);
  if (!n) return '—';
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { hour12: false });
}

function renderItem(a) {
  const kind = ['info', 'warn', 'success'].includes(a.kind) ? a.kind : 'info';
  const item = makeEl('article', `pm-annpage-item kind-${kind}`);
  const head = makeEl('div', 'pm-annpage-head');
  head.append(
    makeEl('span', `pm-badge pm-badge-kind-${kind}`, KIND_LABEL[kind]),
    makeEl('h2', 'pm-annpage-title', a.title || '未命名公告'),
  );
  item.appendChild(head);
  if (a.image) {
    const src = /^https?:\/\//i.test(a.image) || a.image.startsWith('/')
      ? a.image
      : `${API}/media/${encodeURIComponent(a.image)}`;
    const img = document.createElement('img');
    img.className = 'pm-annpage-img';
    img.src = src;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    item.appendChild(img);
  }
  if (a.content) item.appendChild(makeEl('div', 'pm-annpage-content', a.content));
  if (a.link) {
    const link = document.createElement('a');
    link.className = 'pm-btn pm-btn-sm pm-btn-ghost pm-annpage-link';
    link.href = a.link;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '查看详情 →';
    item.appendChild(link);
  }
  const meta = makeEl('div', 'pm-annpage-meta');
  meta.appendChild(makeEl('span', '', `发布时间：${fmtTime(a.createdAt)}`));
  if (a.expiresAt) meta.appendChild(makeEl('span', '', `有效期至：${fmtTime(a.expiresAt)}`));
  item.appendChild(meta);
  return item;
}

function renderPager(total) {
  pagerBox.innerHTML = '';
  const pages = Math.max(1, Math.ceil(total / LIMIT));
  if (pages <= 1) return;
  const prev = makeEl('button', 'pm-btn pm-btn-sm pm-btn-ghost', '上一页');
  prev.type = 'button';
  prev.disabled = page <= 1;
  prev.addEventListener('click', () => go(page - 1));
  const info = makeEl('span', 'pm-hint', `第 ${page} / ${pages} 页 · 共 ${total} 条公告`);
  const next = makeEl('button', 'pm-btn pm-btn-sm pm-btn-ghost', '下一页');
  next.type = 'button';
  next.disabled = page >= pages;
  next.addEventListener('click', () => go(page + 1));
  pagerBox.append(prev, info, next);
}

async function load() {
  listBox.innerHTML = '';
  const loading = makeEl('div', 'pm-annpage-empty', '正在加载公告…');
  listBox.appendChild(loading);
  try {
    const res = await fetch(`${API}/announcements?page=${page}&limit=${LIMIT}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok || !data || data.ok !== true) {
      throw new Error((data && data.error) || `请求失败（HTTP ${res.status}）`);
    }
    const items = Array.isArray(data.items) ? data.items : [];
    const total = Number(data.total || 0);
    listBox.innerHTML = '';
    if (!items.length) {
      if (page > 1) {
        page = 1;
        await load();
        return;
      }
      listBox.appendChild(makeEl('div', 'pm-annpage-empty', '当前没有生效中的公告。'));
      pagerBox.innerHTML = '';
      return;
    }
    for (const a of items) listBox.appendChild(renderItem(a));
    renderPager(total);
  } catch (err) {
    listBox.innerHTML = '';
    listBox.appendChild(makeEl('div', 'pm-annpage-empty', `公告加载失败：${err.message || '网络错误'}`));
    pagerBox.innerHTML = '';
  }
}

function go(nextPage) {
  page = Math.max(1, nextPage);
  const url = new URL(location.href);
  if (page > 1) url.searchParams.set('page', String(page));
  else url.searchParams.delete('page');
  history.replaceState(null, '', url);
  load().then(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

load();
