// VaIMod 用户中心前端（v69）
// 页面：社区 / 帮助文档 / 积分 / 通知 / 工单 / 开放平台
// 接口：/PM/api/uc/*（会话 Cookie）；开放平台 v1 接口由 API Key 调用，文档见「开放平台 → 开发文档」
import { api, el, clear, fmtTime, toast, copyText } from './common.js';

const $ = (id) => document.getElementById(id);
const UC = document.body ? document.body.dataset.uc || '' : '';
const state = { me: null, perms: [], wildcard: false, adminAccess: false };

const STATUS_LABEL = {
  published: ['已发布', 'ok'], draft: ['草稿', 'muted'], hidden: ['已隐藏', 'warn'], deleted: ['已删除', 'err'],
  active: ['启用', 'ok'], on: ['上架', 'ok'], off: ['已下架', 'muted'], paused: ['已暂停', 'muted'],
  open: ['待处理', 'info'], pending: ['待处理', 'warn'], assigned: ['已指派', 'info'], resolved: ['已解决', 'ok'],
  closed: ['已关闭', 'muted'], approved: ['已通过', 'ok'], rejected: ['已驳回', 'err'], canceled: ['已取消', 'muted'],
  ended: ['已结束', 'muted'], revoked: ['已吊销', 'err'], enrolled: ['已报名', 'ok'], completed: ['已完成', 'ok'],
};
const TICKET_CATS = [['general', '综合咨询'], ['account', '账号与登录'], ['plugin', '插件与审核'], ['community', '社区与内容'], ['bug', '故障反馈'], ['other', '其他']];
const WORK_KINDS = [['plugin', '插件'], ['theme', '主题'], ['script', '脚本'], ['doc', '文档'], ['other', '其他']];
const POST_CATS = [['general', '综合讨论'], ['help', '求助'], ['share', '经验分享'], ['showcase', '作品展示'], ['bug', '问题反馈'], ['guide', '教程']];
const SCOPE_LABEL = { 'community.read': '读取社区内容', 'docs.read': '读取帮助文档' };

// ---------------- 基础组件 ----------------

function badge(text, kind = '') {
  return el('span', { class: 'uc-badge' + (kind ? ' is-' + kind : ''), text });
}
function statusBadge(status) {
  const def = STATUS_LABEL[status] || [status || '未知', 'muted'];
  return badge(def[0], def[1]);
}
function btn(label, cls, onclick, attrs = {}) {
  return el('button', { type: 'button', class: cls || 'pm-btn pm-btn-sm', onclick, ...attrs }, label);
}
function chip(label, active, onclick) {
  return el('button', { type: 'button', class: 'pm-chip' + (active ? ' on' : ''), onclick }, label);
}
function card(...children) {
  return el('div', { class: 'uc-card' }, ...children);
}
function emptyBox(text, action) {
  const box = el('div', { class: 'uc-empty' }, el('p', { class: 'pm-hint', text }));
  if (action) box.appendChild(action);
  return box;
}
function loadingBox(text = '加载中…') {
  return el('div', { class: 'uc-empty' }, el('p', { class: 'pm-hint', text }));
}
function errBox(msg) {
  return el('p', { class: 'pm-error uc-err', role: 'alert', text: msg });
}
function pageHead(title, desc, actions) {
  return el('div', { class: 'uc-head' },
    el('div', { class: 'uc-head-main' }, el('h2', { class: 'uc-title', text: title }), desc ? el('p', { class: 'pm-hint', text: desc }) : null),
    actions ? el('div', { class: 'uc-head-actions' }, actions) : null,
  );
}
function field(label, input, hint) {
  const wrap = el('label', { class: 'uc-field' }, el('span', { class: 'uc-field-label', text: label }), input);
  if (hint) wrap.appendChild(el('small', { class: 'uc-field-hint', text: hint }));
  return wrap;
}
function select(options, value) {
  const s = el('select', { class: 'uc-input' });
  for (const [v, label] of options) {
    const o = el('option', { value: v, text: label });
    if (v === value) o.selected = true;
    s.appendChild(o);
  }
  return s;
}
function fmtNum(n) {
  return Number(n || 0).toLocaleString('zh-CN');
}
function relTime(ts) {
  if (!ts) return '—';
  const diff = Math.floor(Date.now() / 1000) - Number(ts);
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  return fmtTime(ts).slice(0, 10);
}

// ---------------- 登录状态与导航 ----------------

async function loadMe() {
  try {
    const r = await api('/auth/me');
    state.me = r.user || null;
    state.perms = Array.isArray(r.permissions) ? r.permissions : [];
    state.wildcard = !!r.wildcard;
    state.adminAccess = !!(state.me && (state.wildcard || state.perms.includes('admin.access')));
  } catch {
    state.me = null;
  }
  renderAuth();
  renderNavActive();
}

function renderAuth() {
  const box = $('authArea');
  if (!box) return;
  clear(box);
  if (state.me) {
    const name = state.me.displayName || state.me.username;
    box.appendChild(el('span', { class: 'uc-userchip', title: state.me.username },
      el('span', { class: 'uc-avatar', text: name.slice(0, 1).toUpperCase() }),
      el('span', { class: 'uc-username', text: name }),
    ));
    if (state.adminAccess) box.appendChild(el('a', { class: 'pm-btn pm-btn-ghost pm-btn-sm', href: '/PM/AC/' }, '管理后台'));
    box.appendChild(btn('退出', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
      try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
      location.href = '/PM/';
    }));
  } else {
    box.appendChild(el('a', { class: 'pm-btn pm-btn-primary pm-btn-sm', href: '/PM/' }, '登录 / 注册'));
  }
}

function renderNavActive() {
  const path = location.pathname;
  document.querySelectorAll('.uc-nav a[data-nav]').forEach((a) => {
    const target = a.getAttribute('href') || '';
    a.classList.toggle('on', path === target || (target !== '/PM/' && path.startsWith(target)));
  });
}

function loginGate(host, message = '请先登录后再使用该功能。') {
  clear(host);
  host.appendChild(el('div', { class: 'uc-card uc-gate' },
    el('h2', { text: '需要登录' }),
    el('p', { class: 'pm-hint', text: message }),
    el('div', { class: 'uc-actions' },
      el('a', { class: 'pm-btn pm-btn-primary pm-btn-sm', href: '/PM/' }, '去插件集市登录'),
    ),
  ));
}

function openDialog(node) {
  const dlg = $('ucDialog');
  const body = $('ucDialogBody');
  if (!dlg || !body) return;
  clear(body);
  body.appendChild(node);
  if (dlg.showModal) { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } } else dlg.setAttribute('open', '');
  hydrateMath(body);
}
function closeDialog() {
  const dlg = $('ucDialog');
  if (!dlg) return;
  if (dlg.close) { try { dlg.close(); } catch { dlg.removeAttribute('open'); } } else dlg.removeAttribute('open');
}

function requireLogin() {
  if (state.me) return true;
  toast('请先登录', 'err');
  setTimeout(() => { location.href = '/PM/'; }, 700);
  return false;
}

function copyBtn(text) {
  return btn('复制', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
    try { await copyText(text); toast('已复制'); } catch { toast('复制失败，请手动选择文本复制', 'err'); }
  });
}

// =====================================================================
// Markdown + LaTeX 渲染（先转义 HTML，再套用 Markdown；公式由 KaTeX 渲染）
// =====================================================================

function escapeHtml(raw) {
  return String(raw == null ? '' : raw).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function mathHtml(tex, display) {
  const raw = escapeHtml(tex);
  return `<span class="uc-math${display ? ' is-display' : ''}" data-display="${display ? '1' : '0'}" data-tex="${raw}"><code class="uc-math-raw">${raw}</code></span>`;
}

let katexLoading = null;
function loadKatex() {
  if (typeof window !== 'undefined' && window.katex) return Promise.resolve(true);
  if (katexLoading) return katexLoading;
  katexLoading = new Promise((resolve) => {
    if (typeof document === 'undefined') { resolve(false); return; }
    if (!document.querySelector('link[data-uc-katex]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/PM/assets/vendor/katex/katex.min.css';
      link.setAttribute('data-uc-katex', '');
      document.head.appendChild(link);
    }
    const s = document.createElement('script');
    s.src = '/PM/assets/vendor/katex/katex.min.js';
    s.async = true;
    s.setAttribute('data-uc-katex', '');
    s.onload = () => resolve(!!(window && window.katex));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return katexLoading;
}

/** 把容器里尚未渲染的公式占位符交给 KaTeX；KaTeX 加载失败时保留原始 TeX 文本 */
function hydrateMath(root) {
  if (!root || !root.querySelectorAll) return;
  const pending = root.querySelectorAll('.uc-math:not([data-done])');
  if (!pending.length) return;
  loadKatex().then((has) => {
    if (!has || !window.katex) return;
    pending.forEach((n) => {
      if (n.dataset.done) return;
      n.dataset.done = '1';
      try {
        window.katex.render(n.getAttribute('data-tex') || '', n, { displayMode: n.dataset.display === '1', throwOnError: false });
      } catch {
        /* 渲染失败保留原始文本 */
      }
    });
  });
}

function renderInline(text) {
  const slots = [];
  const put = (html) => { slots.push(html); return '\u0000' + (slots.length - 1) + '\u0000'; };
  let s = escapeHtml(text);
  // 行内代码优先占位，避免其中的 $ 与 * 被当成公式或强调
  s = s.replace(/`([^`\n]+)`/g, (_, code) => put('<code>' + code + '</code>'));
  // 数学公式：$$...$$、\[...\]、\(...\)、$...$
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => put(mathHtml(tex.trim(), true)));
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => put(mathHtml(tex.trim(), true)));
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => put(mathHtml(tex.trim(), false)));
  s = s.replace(/(^|[^\\$])\$(?!\$)([^\n$]+?)\$(?!\$)/g, (m, pre, tex) => pre + put(mathHtml(tex.trim(), false)));
  // 链接（仅 http/https）
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => put('<a class="uc-link" href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'));
  // 强调
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, idx) => slots[Number(idx)]);
  return s;
}

function splitTableRow(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.trim());
}

function renderRich(raw) {
  const src = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const out = [];
  let para = [];
  const flushPara = () => {
    if (!para.length) return;
    out.push('<p>' + para.map((l) => renderInline(l)).join('<br>') + '</p>');
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // 围栏代码块 ``` 或 ~~~
    const fence = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/.exec(line);
    if (fence) {
      flushPara();
      const mark = fence[1];
      const lang = fence[2] || '';
      const buf = [];
      i++;
      const closeRe = mark === '```' ? /^\s*```\s*$/ : /^\s*~~~\s*$/;
      while (i < lines.length && !closeRe.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      out.push(`<pre class="uc-code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) { flushPara(); i++; continue; }
    // 独立公式块 $$ ... $$（可跨行）
    if (/^\s*\$\$/.test(line)) {
      flushPara();
      const buf = [];
      const first = line.replace(/^\s*\$\$/, '');
      if (/\$\$\s*$/.test(first) && first.trim().length) {
        buf.push(first.replace(/\$\$\s*$/, ''));
        i++;
      } else {
        if (first.trim()) buf.push(first);
        i++;
        while (i < lines.length && !/\$\$\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        if (i < lines.length) { buf.push(lines[i].replace(/\$\$\s*$/, '')); i++; }
      }
      out.push(mathHtml(buf.join('\n').trim(), true));
      continue;
    }
    // 标题
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flushPara();
      const lv = Math.min(h[1].length + 1, 5);
      out.push(`<h${lv}>${renderInline(h[2])}</h${lv}>`);
      i++;
      continue;
    }
    // 分割线
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); out.push('<hr>'); i++; continue; }
    // 引用
    if (/^\s*>\s?/.test(line)) {
      flushPara();
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push('<blockquote>' + renderRich(buf.join('\n')) + '</blockquote>');
      continue;
    }
    // 表格
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      flushPara();
      const headCells = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : 'left'));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(splitTableRow(lines[i])); i++; }
      const cell = (tag, txt, idx) => `<${tag}${aligns[idx] ? ` style="text-align:${aligns[idx]}"` : ''}>${renderInline(txt)}</${tag}>`;
      let html = '<div class="uc-table-wrap"><table><thead><tr>' + headCells.map((c, idx) => cell('th', c, idx)).join('') + '</tr></thead><tbody>';
      for (const r of rows) html += '<tr>' + headCells.map((_, idx) => cell('td', r[idx] || '', idx)).join('') + '</tr>';
      html += '</tbody></table></div>';
      out.push(html);
      continue;
    }
    // 列表
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      flushPara();
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''));
        i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>` + items.map((t) => `<li>${renderInline(t)}</li>`).join('') + `</${tag}>`);
      continue;
    }
    para.push(line);
    i++;
  }
  flushPara();
  return out.join('\n');
}

// =====================================================================
// 社区
// =====================================================================

const CS = { tab: 'posts', q: '', sort: 'latest', page: 1, category: '' };

async function initCommunity(host) {
  const tabs = [['posts', '讨论'], ['events', '活动'], ['polls', '投票'], ['works', '作品'], ['creator', '创作者'], ['mine', '我的']];
  const bar = el('div', { class: 'uc-tabs', role: 'tablist' });
  const body = el('div', { class: 'uc-view' });
  host.append(bar, body);
  const paint = () => {
    clear(bar);
    for (const [id, label] of tabs) {
      bar.appendChild(el('button', {
        type: 'button', role: 'tab', class: 'uc-tab' + (CS.tab === id ? ' on' : ''), 'aria-selected': String(CS.tab === id),
        onclick: () => { if (id === 'mine' && !requireLogin()) return; CS.tab = id; paint(); renderCommunityTab(body); },
      }, label));
    }
  };
  paint();
  await renderCommunityTab(body);
  const deepPost = new URLSearchParams(location.search).get('post');
  if (deepPost) openPostDetail(deepPost, () => renderCommunityPosts(body));
}

async function renderCommunityTab(body) {
  clear(body);
  body.appendChild(loadingBox());
  try {
    if (CS.tab === 'posts') await renderCommunityPosts(body);
    else if (CS.tab === 'events') await renderCommunityEvents(body);
    else if (CS.tab === 'polls') await renderCommunityPolls(body);
    else if (CS.tab === 'works') await renderCommunityWorks(body);
    else if (CS.tab === 'creator') await renderCommunityCreator(body);
    else if (CS.tab === 'mine') await renderCommunityMine(body);
  } catch (e) {
    clear(body);
    body.appendChild(errBox('加载失败：' + ((e && e.message) || e)));
  }
}

async function renderCommunityPosts(body) {
  const view = el('div');
  clear(body);
  body.appendChild(view);
  const draw = async () => {
    clear(view);
    view.appendChild(loadingBox());
    const qs = new URLSearchParams({ page: String(CS.page), limit: '10' });
    if (CS.q.trim()) qs.set('q', CS.q.trim());
    if (CS.category) qs.set('category', CS.category);
    qs.set('sort', CS.sort);
    const [data, cats] = await Promise.all([
      api('/uc/community/posts?' + qs.toString()),
      api('/uc/community/categories').catch(() => ({ items: [] })),
    ]);
    clear(view);
    const head = pageHead('讨论', '发帖和评论支持 Markdown 与 LaTeX 公式。发帖、评论按积分规则计分。',
      btn('发布帖子', 'pm-btn pm-btn-primary pm-btn-sm', () => openPostForm(draw)));
    const tools = el('div', { class: 'uc-toolbar' });
    const search = el('input', { class: 'uc-input uc-search', type: 'search', placeholder: '搜索标题、正文或作者', maxlength: 80 });
    if (CS.q) search.value = CS.q;
    const doSearch = () => { CS.q = search.value.trim(); CS.page = 1; draw(); };
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    const sortSel = select([['latest', '最新发布'], ['hot', '热门优先']], CS.sort);
    sortSel.addEventListener('change', () => { CS.sort = sortSel.value; CS.page = 1; draw(); });
    const catBar = el('div', { class: 'pm-chips uc-cats' });
    catBar.appendChild(chip('全部', !CS.category, () => { CS.category = ''; CS.page = 1; draw(); }));
    const catNames = Object.fromEntries(POST_CATS);
    for (const c of cats.items || []) {
      catBar.appendChild(chip(`${catNames[c.id] || c.id}（${c.count}）`, CS.category === c.id, () => { CS.category = c.id; CS.page = 1; draw(); }));
    }
    tools.append(search, btn('搜索', 'pm-btn pm-btn-sm', doSearch), sortSel);
    view.append(head, el('div', { class: 'uc-filterbar' }, tools, catBar));
    if (!data.items.length) {
      view.appendChild(emptyBox(CS.q || CS.category ? '没有找到匹配的帖子。' : '还没有帖子。', btn('发布帖子', 'pm-btn pm-btn-primary pm-btn-sm', () => openPostForm(draw))));
      return;
    }
    const list = el('div', { class: 'uc-list' });
    for (const p of data.items) list.appendChild(postCard(p, draw));
    view.appendChild(list);
    view.appendChild(pager(data.page, data.total, 10, (p) => { CS.page = p; draw(); }));
  };
  await draw();
}

function postCard(p, refresh) {
  const elc = el('article', { class: 'uc-card uc-postcard', tabindex: '0', role: 'button', onclick: () => openPostDetail(p.id, refresh) });
  const top = el('div', { class: 'uc-postcard-top' },
    p.pinned ? badge('置顶', 'info') : null,
    el('h3', { class: 'uc-postcard-title', text: p.title }),
  );
  const meta = el('div', { class: 'uc-meta' },
    el('span', { class: 'uc-post-author', text: '@' + (p.authorName || '匿名') }),
    el('span', { text: relTime(p.createdAt) }),
    el('span', { text: fmtNum(p.views) + ' 浏览' }),
    el('span', { text: fmtNum(p.likes) + ' 赞' }),
    el('span', { text: fmtNum(p.comments) + ' 评论' }),
  );
  const tags = el('div', { class: 'uc-tags' }, ...(p.tags || []).slice(0, 5).map((t) => el('span', { class: 'uc-tag', text: '#' + t })));
  elc.append(top, el('p', { class: 'uc-excerpt', text: p.excerpt || '' }), meta, (p.tags || []).length ? tags : null);
  return elc;
}

function openPostForm(onDone) {
  if (!requireLogin()) return;
  const title = el('input', { class: 'uc-input', maxlength: 120, placeholder: '标题（2-120 字）' });
  const cat = select(POST_CATS, 'general');
  const tags = el('input', { class: 'uc-input', maxlength: 120, placeholder: '用逗号分隔，最多 6 个' });
  const content = el('textarea', { class: 'uc-input uc-textarea-lg', rows: 12, maxlength: 20000, placeholder: '正文，支持 Markdown 与 LaTeX' });
  const msg = el('p', { class: 'pm-error', role: 'alert' });
  const form = el('form', { class: 'uc-form' });
  const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '发布帖子');
  form.append(
    el('h2', { class: 'uc-dialog-title', text: '发布新帖子' }),
    field('标题', title),
    el('div', { class: 'uc-form-row' }, field('分类', cat), field('标签', tags)),
    field('正文', content, 'Markdown：**加粗**、`代码`、```代码块```、- 列表、> 引用；LaTeX：行内 $E=mc^2$，独立公式 $$...$$'),
    msg,
    el('div', { class: 'uc-actions uc-dialog-actions' }, submit, btn('取消', 'pm-btn pm-btn-ghost', closeDialog)),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (title.value.trim().length < 2) { msg.textContent = '标题至少 2 个字符'; return; }
    if (!content.value.trim()) { msg.textContent = '正文不能为空'; return; }
    submit.disabled = true;
    try {
      const r = await api('/uc/community/posts', { method: 'POST', body: { title: title.value.trim(), body: content.value, category: cat.value, tags: tags.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) } });
      closeDialog();
      toast(r.points ? `已发布，积分 +${r.points}` : '已发布');
      onDone && onDone();
    } catch (err) {
      msg.textContent = (err && err.message) || '发布失败';
      submit.disabled = false;
    }
  });
  openDialog(form);
}

async function openPostDetail(id, refresh) {
  openDialog(loadingBox('加载帖子…'));
  let data;
  try {
    data = await api('/uc/community/posts/' + encodeURIComponent(id));
  } catch (e) {
    openDialog(errBox('加载失败：' + ((e && e.message) || e)));
    return;
  }
  const p = data.item;
  const wrap = el('div', { class: 'uc-detail' });
  wrap.append(
    el('div', { class: 'uc-detail-head' },
      el('h2', { class: 'uc-dialog-title', text: p.title }),
      el('div', { class: 'uc-meta' },
        el('span', { class: 'uc-post-author', text: '@' + (p.authorName || '匿名') }),
        el('span', { text: fmtTime(p.createdAt) }),
        el('span', { text: fmtNum(p.views) + ' 浏览' }),
        p.pinned ? badge('置顶', 'info') : null,
        p.locked ? badge('已锁定', 'warn') : null,
      ),
    ),
    el('div', { class: 'uc-postbody uc-md', html: renderRich(p.body || '') }),
    (p.tags || []).length ? el('div', { class: 'uc-tags' }, ...p.tags.map((t) => el('span', { class: 'uc-tag', text: '#' + t }))) : null,
  );
  const actions = el('div', { class: 'uc-actions' });
  const likeBtn = btn(`${data.liked ? '已赞' : '点赞'} ${fmtNum(p.likes)}`, 'pm-btn pm-btn-sm' + (data.liked ? ' pm-btn-primary' : ''), async () => {
    if (!requireLogin()) return;
    try {
      const r = await api(`/uc/community/posts/${encodeURIComponent(id)}/like`, { method: 'POST', body: {} });
      likeBtn.textContent = `${r.liked ? '已赞' : '点赞'} ${fmtNum(r.likes)}`;
      likeBtn.classList.toggle('pm-btn-primary', r.liked);
    } catch (e) { toast((e && e.message) || '操作失败', 'err'); }
  });
  const collectBtn = btn(data.collected ? '已收藏' : '收藏', 'pm-btn pm-btn-sm' + (data.collected ? ' pm-btn-primary' : ''), async () => {
    if (!requireLogin()) return;
    try {
      const r = await api(`/uc/community/posts/${encodeURIComponent(id)}/collect`, { method: 'POST', body: {} });
      collectBtn.textContent = r.collected ? '已收藏' : '收藏';
      collectBtn.classList.toggle('pm-btn-primary', r.collected);
      toast(r.collected ? '已收藏' : '已取消收藏');
    } catch (e) { toast((e && e.message) || '操作失败', 'err'); }
  });
  actions.appendChild(likeBtn);
  actions.appendChild(collectBtn);
  if (state.me) {
    actions.appendChild(btn('举报', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
      const reason = window.prompt('举报原因（广告、人身攻击、侵权等）');
      if (!reason || !reason.trim()) return;
      const detail = window.prompt('补充说明（可选）') || '';
      try {
        await api(`/uc/community/posts/${encodeURIComponent(id)}/report`, { method: 'POST', body: { reason: reason.trim(), detail } });
        toast('举报已提交');
      } catch (e) { toast((e && e.message) || '举报失败', 'err'); }
    }));
  }
  if (data.canDelete) {
    actions.appendChild(btn('删除帖子', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
      if (!window.confirm('确定删除这篇帖子？删除后无法恢复。')) return;
      try {
        await api('/uc/community/posts/' + encodeURIComponent(id), { method: 'DELETE' });
        closeDialog();
        toast('已删除');
        refresh && refresh();
      } catch (e) { toast((e && e.message) || '删除失败', 'err'); }
    }));
  }
  wrap.appendChild(actions);

  // 评论区
  const cmtBox = el('div', { class: 'uc-comments' });
  cmtBox.appendChild(el('h3', { class: 'uc-subtitle', text: `评论 ${data.comments.length}` }));
  if (!data.comments.length) cmtBox.appendChild(el('p', { class: 'pm-hint', text: '还没有评论。' }));
  for (const c of data.comments) {
    const item = el('div', { class: 'uc-comment' });
    item.append(
      el('div', { class: 'uc-comment-head' }, el('strong', { text: c.authorName || '匿名' }), el('span', { class: 'uc-meta', text: relTime(c.createdAt) }), c.mine ? badge('我', 'info') : null),
      el('div', { class: 'uc-comment-body uc-md', html: renderInline(c.body || '') }),
    );
    cmtBox.appendChild(item);
  }
  if (p.locked) {
    cmtBox.appendChild(el('p', { class: 'pm-hint', text: '帖子已锁定，不能继续评论。' }));
  } else if (state.me) {
    const replyBox = el('textarea', { class: 'uc-input', rows: 3, maxlength: 2000, placeholder: '评论内容，支持 Markdown 与 $LaTeX$' });
    const send = btn('发表评论', 'pm-btn pm-btn-primary pm-btn-sm', async () => {
      const text = replyBox.value.trim();
      if (!text) { toast('评论不能为空', 'err'); return; }
      send.disabled = true;
      try {
        const r = await api(`/uc/community/posts/${encodeURIComponent(id)}/comments`, { method: 'POST', body: { body: text } });
        toast(r.points ? `评论成功，积分 +${r.points}` : '评论成功');
        await openPostDetail(id, refresh);
      } catch (e) {
        toast((e && e.message) || '评论失败', 'err');
        send.disabled = false;
      }
    });
    cmtBox.append(el('div', { class: 'uc-replybox' }, replyBox, el('div', { class: 'uc-actions' }, send)));
  } else {
    cmtBox.appendChild(el('p', { class: 'pm-hint' }, '登录后可以评论。', el('a', { class: 'uc-link', href: '/PM/' }, '去登录')));
  }
  wrap.appendChild(cmtBox);
  openDialog(wrap);
}

async function renderCommunityEvents(body) {
  const data = await api('/uc/community/events');
  clear(body);
  body.appendChild(pageHead('活动', '线上或线下活动，报名后可在开始前取消。'));
  if (!data.items.length) { body.appendChild(emptyBox('暂时没有活动。')); return; }
  const list = el('div', { class: 'uc-grid' });
  for (const ev of data.items) {
    const bar = el('div', { class: 'uc-progress' }, el('span', { class: 'uc-progress-fill', style: `width:${ev.maxEnroll ? Math.min(100, Math.round((ev.enrolled / ev.maxEnroll) * 100)) : 0}%` }));
    const actions = el('div', { class: 'uc-actions' });
    if (ev.enrolledByMe) {
      actions.appendChild(btn('取消报名', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
        if (!requireLogin()) return;
        try { await api(`/uc/community/events/${encodeURIComponent(ev.id)}/enroll`, { method: 'DELETE' }); toast('已取消报名'); renderCommunityEvents(body); }
        catch (e) { toast((e && e.message) || '操作失败', 'err'); }
      }));
    } else if (ev.canEnroll) {
      actions.appendChild(btn('立即报名', 'pm-btn pm-btn-primary pm-btn-sm', async () => {
        if (!requireLogin()) return;
        try { await api(`/uc/community/events/${encodeURIComponent(ev.id)}/enroll`, { method: 'POST', body: {} }); toast('报名成功'); renderCommunityEvents(body); }
        catch (e) { toast((e && e.message) || '报名失败', 'err'); }
      }));
    } else {
      const reason = ev.status !== 'published' ? '已结束' : (ev.maxEnroll && ev.enrolled >= ev.maxEnroll ? '名额已满' : '报名已截止');
      actions.appendChild(el('span', { class: 'pm-hint', text: reason }));
    }
    list.appendChild(card(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: ev.title }), ev.enrolledByMe ? badge('已报名', 'ok') : statusBadge(ev.status)),
      ev.summary ? el('p', { class: 'uc-excerpt', text: ev.summary }) : null,
      el('div', { class: 'uc-meta' },
        el('span', { text: '开始：' + fmtTime(ev.startsAt) }),
        ev.location ? el('span', { text: '地点：' + ev.location }) : null,
        el('span', { text: `已报名 ${ev.enrolled}${ev.maxEnroll ? ' / ' + ev.maxEnroll : ''}` }),
      ),
      bar,
      actions,
    ));
  }
  body.appendChild(list);
}

async function renderCommunityPolls(body) {
  const data = await api('/uc/community/polls');
  clear(body);
  body.appendChild(pageHead('投票', '每个投票每个账号只能投一次。'));
  if (!data.items.length) { body.appendChild(emptyBox('暂时没有进行中的投票。')); return; }
  const list = el('div', { class: 'uc-list' });
  for (const poll of data.items) {
    const total = poll.total || 0;
    const opts = el('div', { class: 'uc-poll-opts' });
    poll.options.forEach((label, idx) => {
      const count = poll.counts[idx] || 0;
      const pct = total ? Math.round((count / total) * 100) : 0;
      const picked = poll.myVote === idx;
      const voted = poll.myVote >= 0;
      const row = el('button', { type: 'button', class: 'uc-poll-opt' + (picked ? ' picked' : ''), disabled: voted || !state.me, onclick: async () => {
        if (!requireLogin()) return;
        try {
          await api(`/uc/community/polls/${encodeURIComponent(poll.id)}/vote`, { method: 'POST', body: { option: idx } });
          toast('投票成功');
          renderCommunityPolls(body);
        } catch (e) { toast((e && e.message) || '投票失败', 'err'); }
      } });
      if (voted) row.appendChild(el('span', { class: 'uc-poll-bar', style: `width:${pct}%` }));
      row.append(el('span', { class: 'uc-poll-label', text: label + (picked ? '（我投的）' : '') }), el('span', { class: 'uc-poll-count', text: voted ? `${count} 票 · ${pct}%` : '' }));
      opts.appendChild(row);
    });
    list.appendChild(card(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: poll.question }), badge(`${total} 票`, 'muted')),
      opts,
      el('p', { class: 'pm-hint', text: poll.myVote >= 0 ? '你已投过票。' : (state.me ? '点击选项投票。' : '登录后可投票。') }),
      poll.closesAt ? el('p', { class: 'pm-hint', text: '截止时间：' + fmtTime(poll.closesAt) }) : null,
    ));
  }
  body.appendChild(list);
}

async function renderCommunityWorks(body) {
  const data = await api('/uc/community/works');
  clear(body);
  body.appendChild(pageHead('作品', '社区成员提交的插件、主题、脚本与文档，审核通过后公开显示。',
    state.me ? btn('提交作品', 'pm-btn pm-btn-primary pm-btn-sm', () => openWorkForm(() => renderCommunityWorks(body))) : null));
  if (!data.items.length) { body.appendChild(emptyBox('还没有公开作品。')); return; }
  const grid = el('div', { class: 'uc-grid' });
  for (const w of data.items) {
    grid.appendChild(card(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: w.title }), w.featured ? badge('推荐', 'info') : badge((WORK_KINDS.find((k) => k[0] === w.kind) || [, w.kind])[1], 'muted')),
      w.summary ? el('p', { class: 'uc-excerpt', text: w.summary }) : null,
      el('div', { class: 'uc-meta' }, el('span', { text: '@' + (w.authorName || '匿名') }), el('span', { text: fmtNum(w.likes) + ' 赞' }), el('span', { text: fmtNum(w.views) + ' 浏览' })),
      (w.tags || []).length ? el('div', { class: 'uc-tags' }, ...w.tags.map((t) => el('span', { class: 'uc-tag', text: '#' + t }))) : null,
    ));
  }
  body.appendChild(grid);
}

function openWorkForm(onDone) {
  const title = el('input', { class: 'uc-input', maxlength: 120, placeholder: '作品名称（2-120 字）' });
  const kind = select(WORK_KINDS, 'plugin');
  const cover = el('input', { class: 'uc-input', type: 'url', maxlength: 300, placeholder: '封面图 https://…（可选）' });
  const tags = el('input', { class: 'uc-input', maxlength: 120, placeholder: '标签，用逗号分隔' });
  const summary = el('textarea', { class: 'uc-input', rows: 5, maxlength: 1000, placeholder: '作品简介' });
  const msg = el('p', { class: 'pm-error', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '提交审核');
  const form = el('form', { class: 'uc-form' },
    el('h2', { class: 'uc-dialog-title', text: '提交作品' }),
    field('作品名称', title),
    el('div', { class: 'uc-form-row' }, field('类型', kind), field('封面图', cover)),
    field('标签', tags),
    field('简介', summary),
    msg,
    el('div', { class: 'uc-actions uc-dialog-actions' }, submit, btn('取消', 'pm-btn pm-btn-ghost', closeDialog)),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (title.value.trim().length < 2) { msg.textContent = '作品标题至少 2 个字符'; return; }
    submit.disabled = true;
    try {
      await api('/uc/community/works', { method: 'POST', body: { title: title.value.trim(), kind: kind.value, cover: cover.value.trim(), tags: tags.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean), summary: summary.value } });
      closeDialog();
      toast('已提交，等待审核');
      onDone && onDone();
    } catch (err) {
      msg.textContent = (err && err.message) || '提交失败';
      submit.disabled = false;
    }
  });
  openDialog(form);
}

async function renderCommunityCreator(body) {
  const data = await api('/uc/community/creator-app');
  clear(body);
  const latest = data.items && data.items[0];
  body.appendChild(pageHead('创作者认证', '通过认证后可以在社区展示作品，并获得创作者标识。'));
  if (latest) {
    body.appendChild(card(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: '我的申请' }), statusBadge(latest.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '领域：' + (latest.field || '—') }), el('span', { text: '提交于 ' + fmtTime(latest.createdAt) })),
      el('p', { class: 'uc-excerpt', text: latest.intro || '' }),
      latest.note ? el('p', { class: 'pm-hint', text: '审核备注：' + latest.note }) : null,
    ));
  }
  if (data.isCreator) {
    body.appendChild(card(el('h3', { class: 'uc-card-title', text: '已通过创作者认证' }), el('p', { class: 'pm-hint', text: '可以在「作品」中提交新作品，审核后公开展示。' })));
    return;
  }
  if (latest && latest.status === 'pending') {
    body.appendChild(card(el('p', { class: 'pm-hint', text: '申请正在审核中，请等待管理员处理。' })));
    return;
  }
  const fieldInput = el('input', { class: 'uc-input', maxlength: 60, placeholder: '例如：插件开发 / 教程写作 / 界面设计' });
  const introInput = el('textarea', { class: 'uc-input', rows: 5, maxlength: 2000, placeholder: '创作方向、代表作品与相关经历（至少 10 个字）' });
  const portfolioInput = el('textarea', { class: 'uc-input', rows: 3, maxlength: 3000, placeholder: '作品链接，每行一个 https://…（可选）' });
  const msg = el('p', { class: 'pm-error', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '提交申请');
  const form = el('form', { class: 'uc-form uc-card' },
    el('h3', { class: 'uc-card-title', text: '申请成为社区创作者' }),
    field('创作领域', fieldInput),
    field('个人介绍', introInput),
    field('作品链接', portfolioInput),
    msg,
    el('div', { class: 'uc-actions' }, submit),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (!fieldInput.value.trim()) { msg.textContent = '请填写创作领域'; return; }
    if (introInput.value.trim().length < 10) { msg.textContent = '个人介绍至少 10 个字'; return; }
    submit.disabled = true;
    try {
      await api('/uc/community/creator-app', { method: 'POST', body: { field: fieldInput.value.trim(), intro: introInput.value, portfolio: portfolioInput.value.split(/\n+/).map((s) => s.trim()).filter(Boolean) } });
      toast('申请已提交');
      renderCommunityCreator(body);
    } catch (err) {
      msg.textContent = (err && err.message) || '提交失败';
      submit.disabled = false;
    }
  });
  body.appendChild(form);
}

async function renderCommunityMine(body) {
  const data = await api('/uc/community/mine');
  clear(body);
  body.appendChild(pageHead('我的社区', '我发布的帖子和我收藏的帖子。'));
  const wrap = el('div', { class: 'uc-two-col' });
  const postsBox = el('div', { class: 'uc-panel' }, el('h3', { class: 'uc-subtitle', text: `我的帖子（${data.posts.length}）` }));
  if (!data.posts.length) postsBox.appendChild(el('p', { class: 'pm-hint', text: '你还没有发过帖子。' }));
  for (const p of data.posts) {
    const row = el('div', { class: 'uc-row' });
    row.append(
      el('div', { class: 'uc-row-main' },
        el('button', { type: 'button', class: 'uc-linkbtn', text: p.title, onclick: () => openPostDetail(p.id, () => renderCommunityMine(body)) }),
        el('div', { class: 'uc-meta' }, el('span', { text: relTime(p.createdAt) }), el('span', { text: fmtNum(p.likes) + ' 赞' }), el('span', { text: fmtNum(p.comments) + ' 评论' }), statusBadge(p.status)),
      ),
      btn('删除', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
        if (!window.confirm('确定删除这篇帖子？')) return;
        try { await api('/uc/community/posts/' + encodeURIComponent(p.id), { method: 'DELETE' }); toast('已删除'); renderCommunityMine(body); }
        catch (e) { toast((e && e.message) || '删除失败', 'err'); }
      }),
    );
    postsBox.appendChild(row);
  }
  const colsBox = el('div', { class: 'uc-panel' }, el('h3', { class: 'uc-subtitle', text: `我的收藏（${data.collections.length}）` }));
  if (!data.collections.length) colsBox.appendChild(el('p', { class: 'pm-hint', text: '你还没有收藏帖子。' }));
  for (const p of data.collections) {
    colsBox.appendChild(el('div', { class: 'uc-row' },
      el('div', { class: 'uc-row-main' },
        el('button', { type: 'button', class: 'uc-linkbtn', text: p.title, onclick: () => openPostDetail(p.id, () => renderCommunityMine(body)) }),
        el('div', { class: 'uc-meta' }, el('span', { text: '收藏于 ' + relTime(p.collectedAt) })),
      ),
    ));
  }
  wrap.append(postsBox, colsBox);
  body.appendChild(wrap);
}

function pager(page, total, limit, onGo) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const bar = el('div', { class: 'uc-pager' });
  if (pages <= 1) return bar;
  bar.appendChild(btn('上一页', 'pm-btn pm-btn-ghost pm-btn-sm', () => onGo(page - 1), { disabled: page <= 1 }));
  bar.appendChild(el('span', { class: 'pm-hint', text: `第 ${page} / ${pages} 页 · 共 ${total} 条` }));
  bar.appendChild(btn('下一页', 'pm-btn pm-btn-ghost pm-btn-sm', () => onGo(page + 1), { disabled: page >= pages }));
  return bar;
}

// =====================================================================
// 帮助文档
// =====================================================================

const HS = { q: '', category: '', page: 1 };

async function initHelp(host) {
  const view = el('div');
  host.appendChild(view);
  const drawList = async () => {
    clear(view);
    view.appendChild(loadingBox());
    const qs = new URLSearchParams({ page: String(HS.page), limit: '12' });
    if (HS.q) qs.set('q', HS.q);
    if (HS.category) qs.set('category', HS.category);
    const data = await api('/uc/docs?' + qs.toString());
    clear(view);
    const search = el('input', { class: 'uc-input uc-search', type: 'search', placeholder: '搜索文档', maxlength: 80 });
    if (HS.q) search.value = HS.q;
    const doSearch = () => { HS.q = search.value.trim(); HS.page = 1; drawList(); };
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    const cats = el('div', { class: 'pm-chips uc-cats' });
    cats.appendChild(chip('全部', !HS.category, () => { HS.category = ''; HS.page = 1; drawList(); }));
    for (const c of data.categories || []) cats.appendChild(chip(`${c.id}（${c.count}）`, HS.category === c.id, () => { HS.category = c.id; HS.page = 1; drawList(); }));
    view.append(el('div', { class: 'uc-filterbar' }, el('div', { class: 'uc-toolbar' }, search, btn('搜索', 'pm-btn pm-btn-sm', doSearch)), cats));
    if (!data.items.length) { view.appendChild(emptyBox('没有找到相关文档。')); return; }
    const list = el('div', { class: 'uc-list' });
    for (const d of data.items) {
      const item = el('article', { class: 'uc-card uc-doc-card', tabindex: '0', role: 'button', onclick: () => openDoc(d.id, drawList) });
      item.append(
        el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: d.title }), el('div', { class: 'uc-tags' }, d.pinned ? el('span', { class: 'uc-tag is-pin', text: '置顶' }) : null, el('span', { class: 'uc-tag', text: d.category }))),
        el('p', { class: 'uc-excerpt', text: d.summary || '' }),
        el('div', { class: 'uc-meta' }, d.author ? el('span', { text: d.author }) : null, el('span', { text: '更新于 ' + relTime(d.updatedAt) }), el('span', { text: fmtNum(d.views) + ' 浏览' })),
      );
      list.appendChild(item);
    }
    view.appendChild(list);
    view.appendChild(pager(data.page, data.total, 12, (p) => { HS.page = p; drawList(); }));
  };
  await drawList();
}

async function openDoc(key, onBack) {
  const view = $('ucApp');
  if (!view) return;
  clear(view);
  view.appendChild(loadingBox('加载文档…'));
  try {
    const data = await api('/uc/docs/' + encodeURIComponent(key));
    const d = data.item;
    clear(view);
    const back = btn('← 返回文档列表', 'pm-btn pm-btn-ghost pm-btn-sm', () => { clear(view); onBack && onBack(); });
    const bodyEl = el('div', { class: 'uc-doc-body uc-md', html: renderRich(d.body || '') });
    const article = el('article', { class: 'uc-card uc-doc-detail' });
    article.append(
      el('div', { class: 'uc-detail-head' },
        el('h2', { class: 'uc-title', text: d.title }),
        el('div', { class: 'uc-meta' }, el('span', { text: d.author || 'VaIMod 文档' }), el('span', { text: '更新于 ' + fmtTime(d.updatedAt) }), el('span', { text: fmtNum(d.views) + ' 浏览' })),
      ),
      (d.tags || []).length ? el('div', { class: 'uc-tags' }, ...d.tags.map((t) => el('span', { class: 'uc-tag', text: '#' + t }))) : null,
      bodyEl,
    );
    view.append(el('div', { class: 'uc-backbar' }, back), article);
    hydrateMath(bodyEl);
  } catch (e) {
    clear(view);
    view.append(errBox('加载失败：' + ((e && e.message) || e)), btn('← 返回文档列表', 'pm-btn pm-btn-ghost pm-btn-sm', () => { clear(view); onBack && onBack(); }));
  }
}

// =====================================================================
// 积分与任务
// =====================================================================

function stat(label, value) {
  return el('div', { class: 'uc-stat' }, el('div', { class: 'uc-stat-l', text: label }), el('div', { class: 'uc-stat-n', text: String(value) }));
}

const TASK_KINDS = { daily: '每日', weekly: '每周', once: '一次性', achievement: '成就' };

async function initPoints(host) {
  const view = el('div');
  host.appendChild(view);
  const draw = async () => {
    clear(view);
    view.appendChild(loadingBox());
    const [data, lb] = await Promise.all([
      api('/uc/points'),
      api('/uc/points/leaderboard?limit=20').catch(() => ({ items: [], me: null })),
    ]);
    clear(view);
    view.appendChild(el('div', { class: 'uc-stats' },
      stat('我的积分', fmtNum(data.points)),
      stat('经验值', fmtNum(data.exp)),
      stat('全站排名', '第 ' + data.rank + ' 名'),
    ));

    const two = el('div', { class: 'uc-two-col' });

    // 任务
    const tasks = el('div', { class: 'uc-panel' });
    tasks.appendChild(el('h3', { class: 'uc-subtitle', text: '激励任务' }));
    if (!data.tasks.length) tasks.appendChild(el('p', { class: 'pm-hint', text: '管理员还没有配置任务。' }));
    for (const t of data.tasks) {
      const row = el('div', { class: 'uc-row' });
      const main = el('div', { class: 'uc-row-main' });
      main.append(
        el('div', { class: 'uc-row-title' }, el('strong', { text: t.title }), badge(TASK_KINDS[t.kind] || t.kind, 'muted'), t.claimed ? badge('已领取', 'ok') : null),
        t.description ? el('p', { class: 'pm-hint', text: t.description }) : null,
        el('div', { class: 'uc-meta' }, t.rewardPoints ? el('span', { text: `+${t.rewardPoints} 积分` }) : null, t.rewardExp ? el('span', { text: `+${t.rewardExp} 经验` }) : null),
      );
      const claimBtn = btn(t.claimed ? '已领取' : '领取奖励', 'pm-btn pm-btn-sm' + (t.claimed ? ' pm-btn-ghost' : ' pm-btn-primary'), async () => {
        claimBtn.disabled = true;
        try {
          const r = await api(`/uc/points/tasks/${encodeURIComponent(t.id)}/claim`, { method: 'POST', body: {} });
          toast(`已领取：+${r.rewardPoints} 积分${r.rewardExp ? `，+${r.rewardExp} 经验` : ''}`);
          draw();
        } catch (e) { toast((e && e.message) || '领取失败', 'err'); claimBtn.disabled = false; }
      }, { disabled: t.claimed });
      row.append(main, claimBtn);
      tasks.appendChild(row);
    }
    two.appendChild(tasks);

    // 规则
    const rules = el('div', { class: 'uc-panel' });
    rules.appendChild(el('h3', { class: 'uc-subtitle', text: '积分规则' }));
    if (!data.rules.length) rules.appendChild(el('p', { class: 'pm-hint', text: '暂无启用的规则。' }));
    else rules.appendChild(el('div', { class: 'uc-rulelist' }, ...data.rules.map((r) => el('div', { class: 'uc-rule' }, el('span', { text: r.label }), el('span', { class: 'uc-delta is-plus', text: '+' + r.points })))));
    rules.appendChild(el('p', { class: 'pm-hint', text: '完成对应操作后自动到账。' }));
    two.appendChild(rules);
    view.appendChild(two);

    // 商城
    const shop = el('div', { class: 'uc-panel' });
    shop.appendChild(el('h3', { class: 'uc-subtitle', text: '积分商城' }));
    if (!data.shop.length) shop.appendChild(el('p', { class: 'pm-hint', text: '商城里还没有上架商品。' }));
    else {
      const grid = el('div', { class: 'uc-grid uc-shopgrid' });
      for (const s of data.shop) {
        const stockText = s.stock === -1 ? '不限量' : s.stock <= 0 ? '已售罄' : `库存 ${s.stock}`;
        const buyBtn = btn(s.soldOut ? '已售罄' : `兑换（${fmtNum(s.costPoints)} 积分）`, 'pm-btn pm-btn-primary pm-btn-sm', async () => {
          if (!window.confirm(`用 ${s.costPoints} 积分兑换「${s.name}」？`)) return;
          buyBtn.disabled = true;
          try {
            const r = await api(`/uc/points/shop/${encodeURIComponent(s.id)}/redeem`, { method: 'POST', body: {} });
            toast(`兑换成功：${r.itemName}，剩余 ${r.points} 积分`);
            draw();
          } catch (e) { toast((e && e.message) || '兑换失败', 'err'); buyBtn.disabled = false; }
        }, { disabled: s.soldOut || !s.canAfford });
        grid.appendChild(el('div', { class: 'uc-shopcard' },
          el('div', { class: 'uc-shopcard-top' }, el('h4', { class: 'uc-card-title', text: s.name }), badge(stockText, 'muted')),
          s.description ? el('p', { class: 'uc-excerpt', text: s.description }) : null,
          el('div', { class: 'uc-shopcard-foot' },
            el('div', {}, el('div', { class: 'uc-shop-price', text: fmtNum(s.costPoints) + ' 积分' }), !s.canAfford && !s.soldOut ? el('div', { class: 'pm-hint', text: '积分不足' }) : null),
            buyBtn,
          ),
        ));
      }
      shop.appendChild(grid);
    }
    view.appendChild(shop);

    // 排行榜 + 记录
    const bottom = el('div', { class: 'uc-two-col' });
    const lbPanel = el('div', { class: 'uc-panel' });
    lbPanel.appendChild(el('h3', { class: 'uc-subtitle', text: '积分排行榜' }));
    if (!lb.items.length) lbPanel.appendChild(el('p', { class: 'pm-hint', text: '暂无排行数据。' }));
    else {
      const rows = el('div', { class: 'uc-lb' });
      for (const it of lb.items) {
        const mineCls = state.me && it.username === state.me.username ? ' is-me' : '';
        rows.appendChild(el('div', { class: 'uc-lb-row' + mineCls },
          el('span', { class: 'uc-lb-rank', text: '#' + it.rank }),
          el('span', { class: 'uc-lb-name', text: it.username }),
          el('span', { class: 'uc-lb-points', text: fmtNum(it.points) + ' 积分' }),
        ));
      }
      lbPanel.appendChild(rows);
      if (lb.me && lb.me.rank > lb.items.length) lbPanel.appendChild(el('p', { class: 'pm-hint', text: `我的排名：第 ${lb.me.rank} 名 · ${lb.me.points} 积分` }));
    }
    bottom.appendChild(lbPanel);

    const logs = el('div', { class: 'uc-panel' });
    logs.appendChild(el('h3', { class: 'uc-subtitle', text: '积分记录' }));
    if (!data.logs.length) logs.appendChild(el('p', { class: 'pm-hint', text: '还没有积分变动。' }));
    for (const l of data.logs) {
      logs.appendChild(el('div', { class: 'uc-row' },
        el('div', { class: 'uc-row-main' }, el('div', { class: 'uc-row-title', text: l.reason || '积分变动' }), el('div', { class: 'uc-meta' }, el('span', { text: fmtTime(l.createdAt) }), el('span', { text: '余额 ' + l.balanceAfter }))),
        el('span', { class: 'uc-delta ' + (l.delta >= 0 ? 'is-plus' : 'is-minus'), text: (l.delta >= 0 ? '+' : '') + l.delta }),
      ));
    }
    bottom.appendChild(logs);
    view.appendChild(bottom);
  };
  await draw();
}

// =====================================================================
// 通知
// =====================================================================

async function initNotifications(host) {
  const view = el('div');
  host.appendChild(view);
  const draw = async () => {
    clear(view);
    view.appendChild(loadingBox());
    const data = await api('/uc/notifications?page=1&limit=50');
    clear(view);
    view.appendChild(pageHead(`我的通知（未读 ${data.unread} 条）`, '全站公告和个人通知，已读状态按账号记录。',
      data.unread > 0 ? btn('全部标记已读', 'pm-btn pm-btn-sm', async () => {
        try {
          const r = await api('/uc/notifications/read-all', { method: 'POST', body: {} });
          toast(`已将 ${r.marked} 条标记为已读`);
          draw();
        } catch (e) { toast((e && e.message) || '操作失败', 'err'); }
      }) : null));
    if (!data.items.length) { view.appendChild(emptyBox('暂时没有通知。')); return; }
    const list = el('div', { class: 'uc-list' });
    for (const n of data.items) {
      const unread = !n.readAt;
      const node = el('article', { class: 'uc-card uc-notice' + (unread ? ' is-unread' : ''), tabindex: '0' });
      node.append(
        el('div', { class: 'uc-card-head' },
          el('h3', { class: 'uc-card-title' }, unread ? el('span', { class: 'uc-dot', 'aria-label': '未读' }) : null, el('span', { text: n.title || '通知' })),
          el('div', { class: 'uc-badges' }, n.broadcast ? badge('全站公告', 'info') : badge('个人通知', 'muted'), unread ? badge('未读', 'warn') : badge('已读', 'muted')),
        ),
        el('p', { class: 'uc-notice-body', text: n.body || '' }),
        el('div', { class: 'uc-meta' }, el('span', { text: fmtTime(n.createdAt) }), n.readAt ? el('span', { text: '已读于 ' + fmtTime(n.readAt) }) : (unread ? el('span', { class: 'uc-unread-tip', text: '点击标为已读' }) : null)),
      );
      if (unread) {
        node.addEventListener('click', async () => {
          try { await api(`/uc/notifications/${encodeURIComponent(n.id)}/read`, { method: 'POST', body: {} }); draw(); }
          catch (e) { toast((e && e.message) || '操作失败', 'err'); }
        });
      }
      list.appendChild(node);
    }
    view.appendChild(list);
  };
  await draw();
}

// =====================================================================
// 工单
// =====================================================================

async function initSupport(host) {
  viewSupportList(host, 1);

  async function viewSupportList(root, page) {
    clear(root);
    root.appendChild(loadingBox());
    let data;
    try {
      data = await api(`/uc/support/tickets?page=${page}&limit=10`);
    } catch (e) { clear(root); root.appendChild(errBox('加载失败：' + ((e && e.message) || e))); return; }
    clear(root);
    root.appendChild(pageHead('我的工单', '提交问题后客服会在这里回复。已关闭的工单回复后会重新打开。',
      btn('新建工单', 'pm-btn pm-btn-primary pm-btn-sm', () => viewSupportForm(root))));
    if (!data.items.length) {
      root.appendChild(emptyBox('你还没有提交过工单。', btn('新建工单', 'pm-btn pm-btn-primary pm-btn-sm', () => viewSupportForm(root))));
      return;
    }
    const list = el('div', { class: 'uc-list' });
    for (const t of data.items) {
      const cat = (TICKET_CATS.find((c) => c[0] === t.category) || [, t.category])[1];
      const node = el('article', { class: 'uc-card uc-ticketcard', tabindex: '0', role: 'button', onclick: () => viewSupportDetail(root, t.id) });
      node.append(
        el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: t.subject }), statusBadge(t.status)),
        el('p', { class: 'uc-excerpt', text: t.body || '' }),
        el('div', { class: 'uc-meta' }, el('span', { text: cat }), el('span', { text: '提交于 ' + relTime(t.createdAt) }), el('span', { text: `${t.replyCount || 0} 条回复` }), el('span', { text: '更新于 ' + relTime(t.updatedAt) })),
      );
      list.appendChild(node);
    }
    root.appendChild(list);
    root.appendChild(pager(data.page, data.total, 10, (p) => viewSupportList(root, p)));
  }

  function viewSupportForm(root) {
    clear(root);
    const subject = el('input', { class: 'uc-input', maxlength: 160, placeholder: '一句话说明问题（至少 4 个字）' });
    const cat = select(TICKET_CATS, 'general');
    const content = el('textarea', { class: 'uc-input', rows: 8, maxlength: 8000, placeholder: '问题发生的时间、现象与复现步骤（至少 5 个字）' });
    const msg = el('p', { class: 'pm-error', role: 'alert' });
    const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '提交工单');
    const form = el('form', { class: 'uc-form uc-card' },
      el('h3', { class: 'uc-card-title', text: '新建工单' }),
      field('工单标题', subject),
      field('问题分类', cat),
      field('详细描述', content),
      msg,
      el('div', { class: 'uc-actions' }, submit, btn('返回列表', 'pm-btn pm-btn-ghost', () => viewSupportList(root, 1))),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      msg.textContent = '';
      if (subject.value.trim().length < 4) { msg.textContent = '标题至少 4 个字符'; return; }
      if (content.value.trim().length < 5) { msg.textContent = '描述至少 5 个字符'; return; }
      submit.disabled = true;
      try {
        const r = await api('/uc/support/tickets', { method: 'POST', body: { subject: subject.value.trim(), category: cat.value, body: content.value } });
        toast('工单已提交');
        viewSupportDetail(root, r.id);
      } catch (err) {
        msg.textContent = (err && err.message) || '提交失败';
        submit.disabled = false;
      }
    });
    root.appendChild(form);
  }

  async function viewSupportDetail(root, id) {
    clear(root);
    root.appendChild(loadingBox('加载工单…'));
    let data;
    try {
      data = await api('/uc/support/tickets/' + encodeURIComponent(id));
    } catch (e) { clear(root); root.appendChild(errBox('加载失败：' + ((e && e.message) || e))); return; }
    clear(root);
    const t = data.item;
    const cat = (TICKET_CATS.find((c) => c[0] === t.category) || [, t.category])[1];
    root.appendChild(el('div', { class: 'uc-backbar' },
      btn('← 返回工单列表', 'pm-btn pm-btn-ghost pm-btn-sm', () => viewSupportList(root, 1)),
      t.status !== 'closed' ? btn('关闭工单', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
        if (!window.confirm('确定关闭这个工单？关闭后仍可以回复重新打开。')) return;
        try { await api(`/uc/support/tickets/${encodeURIComponent(id)}/close`, { method: 'POST', body: {} }); toast('工单已关闭'); viewSupportDetail(root, id); }
        catch (e) { toast((e && e.message) || '操作失败', 'err'); }
      }) : badge('已关闭', 'muted'),
    ));
    root.appendChild(el('div', { class: 'uc-card uc-ticket-head' },
      el('div', { class: 'uc-card-head' }, el('h2', { class: 'uc-title', text: t.subject }), statusBadge(t.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '分类：' + cat }), el('span', { text: '提交于 ' + fmtTime(t.createdAt) }), el('span', { text: '最近更新 ' + relTime(t.updatedAt) })),
    ));

    const thread = el('div', { class: 'uc-thread' });
    thread.appendChild(el('div', { class: 'uc-msg is-mine' },
      el('div', { class: 'uc-msg-head' }, el('strong', { text: (state.me && state.me.displayName) || (state.me && state.me.username) || '我' }), el('span', { text: fmtTime(t.createdAt) })),
      el('p', { class: 'uc-msg-body', text: t.body || '' }),
    ));
    for (const r of data.replies || []) {
      thread.appendChild(el('div', { class: 'uc-msg' + (r.mine ? ' is-mine' : ' is-staff') },
        el('div', { class: 'uc-msg-head' }, el('strong', { text: r.mine ? ((state.me && state.me.displayName) || (state.me && state.me.username) || '我') : (r.authorName || '客服') }), r.mine ? null : badge('客服', 'info'), el('span', { text: fmtTime(r.createdAt) })),
        el('p', { class: 'uc-msg-body', text: r.body || '' }),
      ));
    }
    root.appendChild(thread);

    if (t.status !== 'closed') {
      const replyBox = el('textarea', { class: 'uc-input', rows: 4, maxlength: 4000, placeholder: '补充说明或回复客服…' });
      const send = btn('发送回复', 'pm-btn pm-btn-primary', async () => {
        const text = replyBox.value.trim();
        if (!text) { toast('回复不能为空', 'err'); return; }
        send.disabled = true;
        try {
          await api(`/uc/support/tickets/${encodeURIComponent(id)}/replies`, { method: 'POST', body: { body: text } });
          toast('已回复');
          viewSupportDetail(root, id);
        } catch (e) {
          toast((e && e.message) || '发送失败', 'err');
          send.disabled = false;
        }
      });
      root.appendChild(el('div', { class: 'uc-card uc-replybox' }, replyBox, el('div', { class: 'uc-actions' }, send)));
    } else {
      root.appendChild(el('p', { class: 'pm-hint', text: '工单已关闭，如需继续处理请新建工单。' }));
    }
  }
}

// =====================================================================
// 开放平台：开发文档 / API Key / Webhook
// =====================================================================

const OPEN_DOCS = [
  {
    id: 'overview', nav: '概述', title: 'VaIMod 开放平台 API v1',
    md: [
      '用 API Key 读取 VaIMod 社区与帮助文档的公开数据。接口全部为 `GET`，返回 JSON。',
      '',
      '- Base URL：`https://vaimod.pages.dev/PM/api/v1`',
      '- 认证：请求头 `Authorization: Bearer <API Key>`',
      '- 时间字段：Unix 时间戳（秒）',
      '- 响应信封：成功 `{"ok": true, ...}`；失败 `{"ok": false, "error": "说明", "code": "错误码"}`',
      '',
      '可用接口：',
      '',
      '| 方法 | 路径 | 说明 |',
      '| --- | --- | --- |',
      '| GET | `/me` | 当前 Key 的信息与所属账号 |',
      '| GET | `/community/posts` | 帖子列表 |',
      '| GET | `/community/posts/:id` | 帖子正文与评论 |',
      '| GET | `/community/categories` | 帖子分类计数 |',
      '| GET | `/community/events` | 活动列表 |',
      '| GET | `/community/works` | 公开作品列表 |',
      '| GET | `/community/polls` | 进行中的投票及票数 |',
      '| GET | `/docs` | 帮助文档列表 |',
      '| GET | `/docs/:idOrSlug` | 帮助文档正文 |',
    ].join('\n'),
  },
  {
    id: 'auth', nav: '认证与限流', title: '认证与限流',
    md: [
      '### 创建 API Key',
      '',
      '打开「开放平台 → API Key → 创建 API Key」，填写名称与权限范围。创建后在列表中点击「显示」或「复制」即可拿到完整密钥（`vmk_` 开头）。',
      '',
      '### 权限范围（scopes）',
      '',
      '| Scope | 允许访问 |',
      '| --- | --- |',
      '| `community.read` | `/community/*` 下的全部接口 |',
      '| `docs.read` | `/docs` 与 `/docs/:idOrSlug` |',
      '',
      '创建时留空表示允许全部只读范围。Key 的 scopes 不含某个范围时，访问对应接口返回 `403 SCOPE_DENIED`。',
      '',
      '### 请求示例',
      '',
      '~~~bash',
      'curl -H "Authorization: Bearer vmk_your_key" \\',
      '  "https://vaimod.pages.dev/PM/api/v1/community/posts?limit=5&sort=latest"',
      '~~~',
      '',
      '### 限流',
      '',
      '每个 Key 每分钟最多 60 次请求，超出返回 `429 RATE_LIMITED`。Key 被轮换或吊销后旧密钥立即失效。',
    ].join('\n'),
  },
  {
    id: 'errors', nav: '错误码', title: '错误码',
    md: [
      '错误响应示例：',
      '',
      '~~~json',
      '{ "ok": false, "error": "该凭据没有 docs.read 权限范围", "code": "SCOPE_DENIED", "scope": "docs.read" }',
      '~~~',
      '',
      '| HTTP | code | 说明 |',
      '| --- | --- | --- |',
      '| 401 | `UNAUTHENTICATED` | 缺少 Authorization 头，或 Key 无效/已吊销 |',
      '| 403 | `SCOPE_DENIED` | Key 没有该接口需要的 scope |',
      '| 404 | `NOT_FOUND` | 资源不存在或未公开（草稿、隐藏、已删除的内容不返回） |',
      '| 405 | `METHOD_NOT_ALLOWED` | 使用了 GET 以外的方法 |',
      '| 429 | `RATE_LIMITED` | 超过每分钟 60 次 |',
      '| 502/503 | `DEV_STORE_UNAVAILABLE` | 存储节点暂时不可用，可稍后重试 |',
    ].join('\n'),
  },
  {
    id: 'posts', nav: '帖子接口', title: '帖子与分类',
    md: [
      '### GET /community/posts',
      '',
      '帖子列表，只返回已发布（`published`）的帖子。',
      '',
      '| 参数 | 位置 | 默认 | 说明 |',
      '| --- | --- | --- | --- |',
      '| `page` | query | 1 | 页码，1-500 |',
      '| `limit` | query | 20 | 每页条数，1-60 |',
      '| `q` | query | — | 匹配标题、正文或作者 |',
      '| `category` | query | — | 分类，如 `general` |',
      '| `sort` | query | `latest` | `latest` 最新 / `hot` 热门 |',
      '',
      '~~~bash',
      'curl -H "Authorization: Bearer vmk_your_key" \\',
      '  "https://vaimod.pages.dev/PM/api/v1/community/posts?category=general&sort=hot&limit=10"',
      '~~~',
      '',
      '~~~json',
      '{',
      '  "ok": true,',
      '  "items": [',
      '    {',
      '      "id": "post_abc123",',
      '      "authorName": "someuser",',
      '      "title": "帖子标题",',
      '      "excerpt": "正文前 180 个字符",',
      '      "category": "general",',
      '      "tags": ["教程"],',
      '      "pinned": false, "locked": false,',
      '      "likes": 3, "comments": 2, "views": 41,',
      '      "createdAt": 1797650000, "updatedAt": 1797650100',
      '    }',
      '  ],',
      '  "total": 1, "page": 1, "limit": 10',
      '}',
      '~~~',
      '',
      '### GET /community/posts/:id',
      '',
      '返回 `item`（含完整 `body`）与 `comments`。每次请求 `views` 加 1。',
      '',
      '~~~bash',
      'curl -H "Authorization: Bearer vmk_your_key" \\',
      '  "https://vaimod.pages.dev/PM/api/v1/community/posts/post_abc123"',
      '~~~',
      '',
      '### GET /community/categories',
      '',
      '~~~json',
      '{ "ok": true, "items": [ { "id": "general", "count": 12 }, { "id": "share", "count": 3 } ] }',
      '~~~',
    ].join('\n'),
  },
  {
    id: 'community-extra', nav: '活动 / 作品 / 投票', title: '活动、作品、投票',
    md: [
      '### GET /community/events',
      '',
      '返回已发布的活动（`items`），字段：`id`、`title`、`summary`、`cover`、`location`、`mode`、`startsAt`、`endsAt`、`enrollDeadline`、`maxEnroll`、`enrolled`、`status`、`createdAt`。',
      '',
      '### GET /community/works',
      '',
      '公开作品列表。可选 `limit`（1-60，默认 30）。字段：`id`、`authorName`、`title`、`summary`、`kind`、`cover`、`tags`、`likes`、`views`、`downloads`、`featured`、`createdAt`。',
      '',
      '### GET /community/polls',
      '',
      '进行中的投票及当前票数：',
      '',
      '~~~json',
      '{ "ok": true, "items": [ { "id": "poll_1", "question": "最常用哪个功能？", "options": ["社区", "文档"], "counts": [5, 2], "total": 7, "closesAt": 1797700000 } ] }',
      '~~~',
    ].join('\n'),
  },
  {
    id: 'docs', nav: '文档接口', title: '帮助文档',
    md: [
      '### GET /docs',
      '',
      '参数：`page`、`limit`（1-60，默认 20）、`q`（匹配标题/摘要/正文/标签）、`category`。',
      '',
      '### GET /docs/:idOrSlug',
      '',
      '按文档 id 或 slug 读取正文（`body` 为 Markdown 文本，可含 LaTeX 公式）。每次请求 `views` 加 1。',
      '',
      '~~~json',
      '{ "ok": true, "item": { "id": "doc_1", "title": "快速上手", "slug": "quick-start", "category": "guide", "body": "## 安装\\n...", "tags": [], "views": 10, "updatedAt": 1797650000 } }',
      '~~~',
    ].join('\n'),
  },
  {
    id: 'webhook', nav: 'Webhook', title: 'Webhook 事件',
    md: [
      '配置 Webhook 后，下面的事件发生时会向你的回调地址发送 `POST` 请求：',
      '',
      '| 事件 | 触发时机 |',
      '| --- | --- |',
      '| `community.post.created` | 你发布新帖子后（草稿不触发） |',
      '| `community.comment.created` | 你在帖子下发表评论后 |',
      '| `webhook.test` | 在开放平台点击「发送测试」 |',
      '',
      '创建 Webhook 时「订阅事件」留空表示接收该账号的全部事件。',
      '',
      '### 请求格式',
      '',
      '请求头：',
      '',
      '- `Content-Type: application/json`',
      '- `X-VaIMod-Event: community.post.created`',
      '- `X-VaIMod-Signature: sha256=<hex>`（用 Webhook 的签名 Secret 对原始请求体做 HMAC-SHA256）',
      '',
      '正文：',
      '',
      '~~~json',
      '{',
      '  "id": "evt_xxxxxxxxxxxx",',
      '  "event": "community.post.created",',
      '  "createdAt": 1797650000,',
      '  "data": {',
      '    "post": { "id": "post_abc123", "title": "帖子标题", "category": "general", "tags": [], "authorName": "someuser", "excerpt": "...", "url": "https://vaimod.pages.dev/PM/community/" }',
      '  }',
      '}',
      '~~~',
      '',
      '`community.comment.created` 的 `data` 为 `{ post: { id, url }, comment: { id, authorName, body } }`。',
      '',
      '### 校验签名（Node.js）',
      '',
      '~~~js',
      "const crypto = require('node:crypto');",
      '',
      'function verify(rawBody, signatureHeader, secret) {',
      "  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');",
      "  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader || ''));",
      '}',
      '~~~',
      '',
      '### 投递规则',
      '',
      '- 每条事件单次投递，超时 5 秒，失败不自动重试；可在「Webhook」页签点击「发送测试」检查连通性，列表会显示最近一次投递的 HTTP 状态码。',
      '- 回调地址必须是 `https://`。',
    ].join('\n'),
  },
];

const OS = { tab: 'docs' };

async function initOpen(host) {
  const view = el('div');
  host.appendChild(view);
  const draw = async () => {
    clear(view);
    view.appendChild(loadingBox());
    let ov = { keys: 0, webhooks: 0 };
    let keys = [];
    let hooks = [];
    try {
      const [o, k, w] = await Promise.all([
        api('/uc/open/overview'),
        api('/uc/open/keys'),
        api('/uc/open/webhooks'),
      ]);
      ov = o;
      keys = k.items || [];
      hooks = w.items || [];
    } catch (e) {
      clear(view);
      view.appendChild(errBox('加载失败：' + ((e && e.message) || e)));
      return;
    }
    clear(view);
    view.appendChild(el('div', { class: 'uc-stats uc-stats-3' },
      stat('有效 API Key', fmtNum(ov.keys)),
      stat('Webhook', fmtNum(ov.webhooks)),
      stat('接口数量', '9 个'),
    ));
    const tabs = el('div', { class: 'uc-tabs', role: 'tablist' });
    for (const [id, label] of [['docs', '开发文档'], ['keys', 'API Key'], ['webhooks', 'Webhook']]) {
      tabs.appendChild(el('button', { type: 'button', role: 'tab', class: 'uc-tab' + (OS.tab === id ? ' on' : ''), 'aria-selected': String(OS.tab === id), onclick: () => { OS.tab = id; draw(); } }, label));
    }
    view.appendChild(tabs);
    const panel = el('div', { class: 'uc-view' });
    view.appendChild(panel);
    if (OS.tab === 'docs') renderOpenDocs(panel);
    else if (OS.tab === 'keys') renderOpenKeys(panel, keys, draw);
    else renderOpenWebhooks(panel, hooks, draw);
  };
  await draw();
}

function renderOpenDocs(panel) {
  const layout = el('div', { class: 'uc-docs-layout' });
  const nav = el('aside', { class: 'uc-docs-nav', 'aria-label': '文档目录' });
  const body = el('div', { class: 'uc-docs-body' });
  const buttons = [];
  OPEN_DOCS.forEach((sec, idx) => {
    const secEl = el('section', { class: 'uc-doc-section', dataset: { doc: sec.id } });
    secEl.appendChild(el('h2', { class: 'uc-doc-h', text: sec.title }));
    secEl.appendChild(el('div', { class: 'uc-md', html: renderRich(sec.md) }));
    body.appendChild(secEl);
    const navBtn = el('button', { type: 'button', class: 'uc-docs-navitem' + (idx === 0 ? ' on' : ''), onclick: () => {
      buttons.forEach((b) => b.classList.remove('on'));
      navBtn.classList.add('on');
      if (secEl.scrollIntoView) secEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } }, sec.nav);
    buttons.push(navBtn);
    nav.appendChild(navBtn);
  });
  layout.append(nav, body);
  panel.appendChild(layout);
  hydrateMath(body);
}

function secretRow(label, value, masked = false) {
  const shown = el('code', { class: 'uc-secret', text: masked ? '••••••••••••' : value });
  const toggle = btn(masked ? '显示' : '隐藏', 'pm-btn pm-btn-ghost pm-btn-sm', () => {
    masked = !masked;
    shown.textContent = masked ? '••••••••••••' : value;
    toggle.textContent = masked ? '显示' : '隐藏';
  });
  return el('div', { class: 'uc-secret-row' }, el('span', { class: 'uc-secret-label', text: label }), shown, toggle, copyBtn(value));
}

function scopeSummary(scopes) {
  if (!scopes || !scopes.length) return el('span', { class: 'pm-hint', text: '未限定范围：可访问全部只读接口' });
  return el('div', { class: 'uc-tags' }, ...scopes.map((s) => el('span', { class: 'uc-tag', text: SCOPE_LABEL[s] ? `${s} · ${SCOPE_LABEL[s]}` : s })));
}

function renderOpenKeys(panel, items, refresh) {
  panel.appendChild(el('details', { class: 'uc-create', open: true },
    el('summary', { text: '＋ 创建 API Key' }),
    (() => {
      const name = el('input', { class: 'uc-input', maxlength: 80, placeholder: '名称（2-80 字），如：个人博客' });
      const scopes = el('input', { class: 'uc-input', maxlength: 300, placeholder: 'community.read, docs.read（留空表示全部）' });
      const msg = el('p', { class: 'pm-error', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, '创建 API Key');
      const form = el('form', { class: 'uc-form' },
        el('div', { class: 'uc-form-row' }, field('名称', name), field('权限范围', scopes, '可选值：community.read、docs.read，逗号分隔；留空 = 全部只读范围')),
        msg,
        el('div', { class: 'uc-actions' }, submit),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        msg.textContent = '';
        if (name.value.trim().length < 2) { msg.textContent = '名称至少 2 个字符'; return; }
        submit.disabled = true;
        try {
          await api('/uc/open/keys', { method: 'POST', body: { name: name.value.trim(), scopes: scopes.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) } });
          toast('API Key 已创建');
          refresh();
        } catch (err) { msg.textContent = (err && err.message) || '创建失败'; submit.disabled = false; }
      });
      return form;
    })(),
  ));
  if (!items.length) { panel.appendChild(emptyBox('还没有 API Key。先创建一个，再按「开发文档」调用接口。')); return; }
  const list = el('div', { class: 'uc-list' });
  for (const k of items) {
    const active = k.status === 'active';
    const cardEl = el('div', { class: 'uc-card' });
    cardEl.append(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: k.name }), active ? badge('有效', 'ok') : statusBadge(k.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '前缀 ' + k.prefix }), el('span', { text: '创建于 ' + fmtTime(k.createdAt) }), el('span', { text: k.lastUsedAt ? '最近使用 ' + fmtTime(k.lastUsedAt) : '从未使用' })),
      secretRow('API Key', k.secret, true),
      scopeSummary(k.scopes),
      el('div', { class: 'uc-actions' },
        active ? btn('轮换', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
          if (!window.confirm('轮换后旧 Key 立即失效，确定继续？')) return;
          try { await api(`/uc/open/keys/${encodeURIComponent(k.id)}/rotate`, { method: 'POST', body: {} }); toast('已轮换'); refresh(); }
          catch (e) { toast((e && e.message) || '操作失败', 'err'); }
        }) : null,
        active ? btn('吊销', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
          if (!window.confirm('吊销后无法恢复，确定继续？')) return;
          try { await api(`/uc/open/keys/${encodeURIComponent(k.id)}/revoke`, { method: 'POST', body: {} }); toast('已吊销'); refresh(); }
          catch (e) { toast((e && e.message) || '操作失败', 'err'); }
        }) : null,
        btn('删除', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
          if (!window.confirm(`确定删除 API Key「${k.name}」？`)) return;
          try { await api(`/uc/open/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' }); toast('已删除'); refresh(); }
          catch (e) { toast((e && e.message) || '删除失败', 'err'); }
        }),
      ),
    );
    list.appendChild(cardEl);
  }
  panel.appendChild(list);
}

function renderOpenWebhooks(panel, items, refresh) {
  panel.appendChild(el('details', { class: 'uc-create', open: true },
    el('summary', { text: '＋ 新建 Webhook' }),
    (() => {
      const name = el('input', { class: 'uc-input', maxlength: 80, placeholder: '名称（2-80 字）' });
      const url = el('input', { class: 'uc-input', type: 'url', maxlength: 300, placeholder: 'https://example.com/webhook' });
      const events = el('input', { class: 'uc-input', maxlength: 300, placeholder: 'community.post.created, community.comment.created' });
      const msg = el('p', { class: 'pm-error', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, '创建 Webhook');
      const form = el('form', { class: 'uc-form' },
        el('div', { class: 'uc-form-row' }, field('名称', name), field('回调地址', url, '必须是 https:// 地址')),
        field('订阅事件', events, '可用事件：community.post.created、community.comment.created、webhook.test；留空接收全部事件'),
        msg,
        el('div', { class: 'uc-actions' }, submit),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        msg.textContent = '';
        if (name.value.trim().length < 2) { msg.textContent = '名称至少 2 个字符'; return; }
        if (!/^https:\/\//i.test(url.value.trim())) { msg.textContent = '回调地址必须以 https:// 开头'; return; }
        submit.disabled = true;
        try {
          await api('/uc/open/webhooks', { method: 'POST', body: { name: name.value.trim(), url: url.value.trim(), events: events.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) } });
          toast('Webhook 已创建');
          refresh();
        } catch (err) { msg.textContent = (err && err.message) || '创建失败'; submit.disabled = false; }
      });
      return form;
    })(),
  ));
  if (!items.length) { panel.appendChild(emptyBox('还没有配置 Webhook。')); return; }
  const list = el('div', { class: 'uc-list' });
  for (const h of items) {
    const cardEl = el('div', { class: 'uc-card' });
    cardEl.append(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: h.name }), h.status === 'active' ? badge('启用', 'ok') : statusBadge(h.status)),
      el('div', { class: 'uc-meta' }, el('span', { class: 'uc-break', text: h.url })),
      secretRow('签名 Secret', h.secret, true),
      (h.events && h.events.length) ? el('div', { class: 'uc-tags' }, ...h.events.map((ev) => el('span', { class: 'uc-tag', text: ev }))) : el('p', { class: 'pm-hint', text: '未填写订阅事件：接收该账号的全部事件' }),
      el('div', { class: 'uc-meta' }, el('span', { text: '创建于 ' + fmtTime(h.createdAt) }), h.lastAt ? el('span', { text: `最近投递 HTTP ${h.lastStatus || 0} · ${fmtTime(h.lastAt)}` }) : el('span', { text: '尚未投递' })),
      el('div', { class: 'uc-actions' },
        btn('发送测试', 'pm-btn pm-btn-sm', async () => {
          try {
            const r = await api(`/uc/open/webhooks/${encodeURIComponent(h.id)}/test`, { method: 'POST', body: {} });
            toast(r.delivered ? `测试成功：HTTP ${r.status}，${r.ms}ms` : `投递失败：${r.error || 'HTTP ' + r.status}`, r.delivered ? 'ok' : 'err');
            refresh();
          } catch (e) { toast((e && e.message) || '测试失败', 'err'); }
        }),
        btn('删除', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
          if (!window.confirm(`确定删除 Webhook「${h.name}」？`)) return;
          try { await api(`/uc/open/webhooks/${encodeURIComponent(h.id)}`, { method: 'DELETE' }); toast('已删除'); refresh(); }
          catch (e) { toast((e && e.message) || '删除失败', 'err'); }
        }),
      ),
    );
    list.appendChild(cardEl);
  }
  panel.appendChild(list);
}

// =====================================================================
// 启动
// =====================================================================

const NEED_LOGIN_TEXT = {
  points: '积分、任务和商城需要登录后查看。',
  notifications: '通知需要登录后查看。',
  support: '工单需要登录后提交和查看。',
  open: 'API Key 与 Webhook 需要登录后管理。',
};

async function boot() {
  const host = $('ucApp');
  if (!host || !UC) return;
  await loadMe();
  const gateClose = $('ucDialogClose');
  if (gateClose) gateClose.addEventListener('click', closeDialog);
  const dlg = $('ucDialog');
  if (dlg) dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(); });
  if (!state.me && NEED_LOGIN_TEXT[UC]) {
    loginGate(host, NEED_LOGIN_TEXT[UC]);
    return;
  }
  clear(host);
  try {
    if (UC === 'community') await initCommunity(host);
    else if (UC === 'help') await initHelp(host);
    else if (UC === 'points') await initPoints(host);
    else if (UC === 'notifications') await initNotifications(host);
    else if (UC === 'support') await initSupport(host);
    else if (UC === 'open') await initOpen(host);
  } catch (e) {
    clear(host);
    host.appendChild(errBox('页面加载失败：' + ((e && e.message) || e)));
  }
}

boot();
