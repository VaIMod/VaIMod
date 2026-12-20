// VaIMod 用户中心扩展功能前端（v68）
// 覆盖 6 个用户端页面：社区 / 帮助文档 / 积分与激励 / 通知中心 / 客服工单 / 开放平台
// 主站 public/PM/assets/user-modules.js，所有数据走 /PM/api/uc/*（经 Dev 账户网关访问 D1）。
import { api, el, clear, fmtTime, toast, copyText } from './common.js';

const $ = (id) => document.getElementById(id);
const UC = document.body ? document.body.dataset.uc || '' : '';
const state = { me: null, perms: [], wildcard: false, adminAccess: false };

const MENU = [
  ['community', '社区', '/PM/community/'],
  ['help', '帮助文档', '/PM/help/'],
  ['points', '积分', '/PM/points/'],
  ['notifications', '通知', '/PM/notifications/'],
  ['support', '工单', '/PM/support/'],
  ['open', '开放平台', '/PM/open/'],
];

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

// ---------------- 通用小组件 ----------------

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
    el('div', {}, el('h2', { class: 'uc-title', text: title }), desc ? el('p', { class: 'pm-hint', text: desc }) : null),
    actions ? el('div', { class: 'uc-head-actions' }, actions) : null,
  );
}
function field(label, input, hint) {
  const wrap = el('label', { class: 'uc-field' }, el('span', { class: 'uc-field-label', text: label }), input);
  if (hint) wrap.appendChild(el('small', { class: 'pm-hint', text: hint }));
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

// ---------------- 登录状态与公共元素 ----------------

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
    box.appendChild(el('span', { class: 'uc-userchip', title: state.me.username }, el('span', { class: 'uc-avatar', text: name.slice(0, 1).toUpperCase() }), el('span', { class: 'uc-username', text: name })));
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

function loginGate(host, message = '请先登录 VaIMod 账号后使用该功能。') {
  clear(host);
  host.appendChild(el('div', { class: 'uc-card uc-gate' },
    el('h2', { text: '需要登录' }),
    el('p', { class: 'pm-hint', text: message }),
    el('div', { class: 'uc-actions' },
      el('a', { class: 'pm-btn pm-btn-primary pm-btn-sm', href: '/PM/' }, '前往插件集市登录'),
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
}
function closeDialog() {
  const dlg = $('ucDialog');
  if (!dlg) return;
  if (dlg.close) { try { dlg.close(); } catch { dlg.removeAttribute('open'); } } else dlg.removeAttribute('open');
}

function requireLogin() {
  if (state.me) return true;
  toast('请先登录后再操作', 'err');
  setTimeout(() => { location.href = '/PM/'; }, 700);
  return false;
}

function copyBtn(text) {
  return btn('复制', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
    try { await copyText(text); toast('已复制'); } catch { toast('复制失败，请手动选择复制', 'err'); }
  });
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
      bar.appendChild(el('button', { type: 'button', role: 'tab', class: 'uc-tab' + (CS.tab === id ? ' on' : ''), 'aria-selected': String(CS.tab === id), onclick: () => { if (id === 'mine' && !requireLogin()) return; CS.tab = id; paint(); renderCommunityTab(body); } }, label));
    }
  };
  paint();
  await renderCommunityTab(body);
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
    const head = pageHead('社区讨论', '发帖、评论、点赞与收藏；优质内容更容易被管理员推荐到首页。',
      btn('发布帖子', 'pm-btn pm-btn-primary pm-btn-sm', () => openPostForm(draw)));
    const tools = el('div', { class: 'uc-toolbar' });
    const search = el('input', { class: 'uc-input uc-search', type: 'search', placeholder: '搜索标题、正文或作者…', maxlength: 80 });
    if (CS.q) search.value = CS.q;
    const doSearch = () => { CS.q = search.value.trim(); CS.page = 1; draw(); };
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    const sortSel = select([['latest', '最新发布'], ['hot', '热门优先']], CS.sort);
    sortSel.addEventListener('change', () => { CS.sort = sortSel.value; CS.page = 1; draw(); });
    tools.append(search, btn('搜索', 'pm-btn pm-btn-sm', doSearch), sortSel);
    const catBar = el('div', { class: 'pm-chips uc-cats' });
    catBar.appendChild(chip('全部', !CS.category, () => { CS.category = ''; CS.page = 1; draw(); }));
    const catNames = Object.fromEntries(POST_CATS);
    for (const c of cats.items || []) {
      catBar.appendChild(chip(`${catNames[c.id] || c.id}（${c.count}）`, CS.category === c.id, () => { CS.category = c.id; CS.page = 1; draw(); }));
    }
    view.append(head, tools, catBar);
    if (!data.items.length) {
      view.appendChild(emptyBox('这里还没有帖子，来发布第一篇吧。', btn('发布帖子', 'pm-btn pm-btn-primary pm-btn-sm', () => openPostForm(draw))));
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
    el('span', { text: '@' + (p.authorName || '匿名') }),
    el('span', { text: relTime(p.createdAt) }),
    el('span', { text: fmtNum(p.likes) + ' 赞' }),
    el('span', { text: fmtNum(p.comments) + ' 评论' }),
    el('span', { text: fmtNum(p.views) + ' 浏览' }),
  );
  const tags = el('div', { class: 'uc-tags' }, ...(p.tags || []).slice(0, 5).map((t) => el('span', { class: 'uc-tag', text: '#' + t })));
  elc.append(top, el('p', { class: 'uc-excerpt', text: p.excerpt || '' }), meta, tags);
  return elc;
}

async function refreshPostsList(body) {
  // 供发帖 / 删除后统一刷新
  await renderCommunityPosts(body);
}

function openPostForm(onDone) {
  if (!requireLogin()) return;
  const title = el('input', { class: 'uc-input', maxlength: 120, placeholder: '一句话说清主题（2-120 字）' });
  const cat = select(POST_CATS, 'general');
  const tags = el('input', { class: 'uc-input', maxlength: 120, placeholder: '用逗号分隔，最多 6 个，如：新手, 分享' });
  const content = el('textarea', { class: 'uc-input', rows: 10, maxlength: 20000, placeholder: '正文内容（支持换行）' });
  const msg = el('p', { class: 'pm-error', role: 'alert' });
  const form = el('form', { class: 'uc-form' });
  const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '发布帖子');
  form.append(
    el('h2', { class: 'uc-title', text: '发布新帖子' }),
    field('标题', title),
    field('分类', cat),
    field('标签', tags),
    field('正文', content),
    msg,
    el('div', { class: 'uc-actions' }, submit, btn('取消', 'pm-btn pm-btn-ghost', closeDialog)),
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
      toast(r.points ? `发布成功，积分 +${r.points}` : '发布成功');
      onDone && onDone();
    } catch (err) {
      msg.textContent = (err && err.message) || '发布失败';
    } finally {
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
      el('h2', { class: 'uc-title', text: p.title }),
      el('div', { class: 'uc-meta' },
        el('span', { text: '@' + (p.authorName || '匿名') }),
        el('span', { text: fmtTime(p.createdAt) }),
        el('span', { text: fmtNum(p.views) + ' 浏览' }),
        p.pinned ? badge('置顶', 'info') : null,
        p.locked ? badge('已锁定', 'warn') : null,
      ),
    ),
    el('pre', { class: 'uc-postbody', text: p.body || '' }),
    el('div', { class: 'uc-tags' }, ...(p.tags || []).map((t) => el('span', { class: 'uc-tag', text: '#' + t }))),
  );
  const actions = el('div', { class: 'uc-actions' });
  const likeBtn = btn(`${data.liked ? '❤ 已赞' : '♡ 点赞'}（${fmtNum(p.likes)}）`, 'pm-btn pm-btn-sm' + (data.liked ? ' pm-btn-primary' : ''), async () => {
    if (!requireLogin()) return;
    try {
      const r = await api(`/uc/community/posts/${encodeURIComponent(id)}/like`, { method: 'POST', body: {} });
      likeBtn.textContent = `${r.liked ? '❤ 已赞' : '♡ 点赞'}（${fmtNum(r.likes)}）`;
      likeBtn.classList.toggle('pm-btn-primary', r.liked);
    } catch (e) { toast((e && e.message) || '操作失败', 'err'); }
  });
  const collectBtn = btn(data.collected ? '★ 已收藏' : '☆ 收藏', 'pm-btn pm-btn-sm' + (data.collected ? ' pm-btn-primary' : ''), async () => {
    if (!requireLogin()) return;
    try {
      const r = await api(`/uc/community/posts/${encodeURIComponent(id)}/collect`, { method: 'POST', body: {} });
      collectBtn.textContent = r.collected ? '★ 已收藏' : '☆ 收藏';
      collectBtn.classList.toggle('pm-btn-primary', r.collected);
      toast(r.collected ? '已收藏' : '已取消收藏');
    } catch (e) { toast((e && e.message) || '操作失败', 'err'); }
  });
  actions.appendChild(likeBtn);
  actions.appendChild(collectBtn);
  if (state.me) {
    actions.appendChild(btn('举报', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
      const reason = window.prompt('举报原因（例如：广告、人身攻击、侵权、违规内容）');
      if (!reason || !reason.trim()) return;
      const detail = window.prompt('补充说明（可选）') || '';
      try {
        await api(`/uc/community/posts/${encodeURIComponent(id)}/report`, { method: 'POST', body: { reason: reason.trim(), detail } });
        toast('举报已提交，管理员会尽快处理');
      } catch (e) { toast((e && e.message) || '举报失败', 'err'); }
    }));
  }
  if (data.canDelete) {
    actions.appendChild(btn('删除帖子', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
      if (!window.confirm('确定删除这篇帖子？删除后无法恢复。')) return;
      try {
        await api('/uc/community/posts/' + encodeURIComponent(id), { method: 'DELETE' });
        closeDialog();
        toast('帖子已删除');
        refresh && refresh();
      } catch (e) { toast((e && e.message) || '删除失败', 'err'); }
    }));
  }
  wrap.appendChild(actions);

  // 评论区
  const cmtBox = el('div', { class: 'uc-comments' });
  cmtBox.appendChild(el('h3', { class: 'uc-subtitle', text: `评论（${data.comments.length}）` }));
  if (!data.comments.length) cmtBox.appendChild(el('p', { class: 'pm-hint', text: '还没有评论，来说两句吧。' }));
  for (const c of data.comments) {
    const item = el('div', { class: 'uc-comment' });
    item.append(
      el('div', { class: 'uc-meta' }, el('strong', { text: c.authorName || '匿名' }), el('span', { text: relTime(c.createdAt) }), c.mine ? badge('我', 'info') : null),
      el('p', { class: 'uc-comment-body', text: c.body }),
    );
    if (state.me && !c.mine) {
      item.appendChild(btn('回复', 'pm-btn pm-btn-ghost pm-btn-sm', () => { replyBox.value = `@${c.authorName} `; replyBox.focus(); }));
    }
    cmtBox.appendChild(item);
  }
  if (p.locked) {
    cmtBox.appendChild(el('p', { class: 'pm-hint', text: '该帖子已锁定，暂时不能评论。' }));
  } else if (state.me) {
    const replyBox = el('textarea', { class: 'uc-input', rows: 3, maxlength: 2000, placeholder: '写下你的评论…' });
    const send = btn('发表评论', 'pm-btn pm-btn-primary pm-btn-sm', async () => {
      const text = replyBox.value.trim();
      if (!text) { toast('评论内容不能为空', 'err'); return; }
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
    cmtBox.append(el('div', { class: 'uc-replybox' }, replyBox, send));
  } else {
    cmtBox.appendChild(el('p', { class: 'pm-hint' }, '登录后即可参与评论。', el('a', { class: 'uc-link', href: '/PM/' }, '去登录')));
  }
  wrap.appendChild(cmtBox);
  openDialog(wrap);
}

async function renderCommunityEvents(body) {
  const data = await api('/uc/community/events');
  clear(body);
  body.appendChild(pageHead('社区活动', '线上/线下活动报名；名额有限，报名后可在活动开始前取消。'));
  if (!data.items.length) { body.appendChild(emptyBox('暂时没有进行中的活动。')); return; }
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
      const reason = ev.status !== 'published' ? '活动已结束或不可报名' : (ev.maxEnroll && ev.enrolled >= ev.maxEnroll ? '名额已满' : '报名已截止');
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
  body.appendChild(pageHead('社区投票', '每个投票每个账号限投一次。'));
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
      el('p', { class: 'pm-hint', text: poll.myVote >= 0 ? '你已参与该投票，感谢参与！' : (state.me ? '点击选项即可投票。' : '登录后可投票。') }),
      poll.closesAt ? el('p', { class: 'pm-hint', text: '截止时间：' + fmtTime(poll.closesAt) }) : null,
    ));
  }
  body.appendChild(list);
}

async function renderCommunityWorks(body) {
  const data = await api('/uc/community/works');
  clear(body);
  body.appendChild(pageHead('社区作品', '展示社区成员制作的插件、主题、脚本与文档；管理员审核通过后公开显示。',
    state.me ? btn('提交作品', 'pm-btn pm-btn-primary pm-btn-sm', () => openWorkForm(() => renderCommunityWorks(body))) : null));
  if (!data.items.length) { body.appendChild(emptyBox('暂时还没有公开作品。')); return; }
  const grid = el('div', { class: 'uc-grid' });
  for (const w of data.items) {
    grid.appendChild(card(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: w.title }), w.featured ? badge('推荐', 'info') : badge((WORK_KINDS.find((k) => k[0] === w.kind) || [, w.kind])[1], 'muted')),
      w.summary ? el('p', { class: 'uc-excerpt', text: w.summary }) : null,
      el('div', { class: 'uc-meta' }, el('span', { text: '@' + (w.authorName || '匿名') }), el('span', { text: fmtNum(w.likes) + ' 赞' }), el('span', { text: fmtNum(w.views) + ' 浏览' })),
      el('div', { class: 'uc-tags' }, ...(w.tags || []).map((t) => el('span', { class: 'uc-tag', text: '#' + t }))),
    ));
  }
  body.appendChild(grid);
}

function openWorkForm(onDone) {
  const title = el('input', { class: 'uc-input', maxlength: 120, placeholder: '作品名称（2-120 字）' });
  const kind = select(WORK_KINDS, 'plugin');
  const cover = el('input', { class: 'uc-input', type: 'url', maxlength: 300, placeholder: '封面图 https 地址（可选）' });
  const tags = el('input', { class: 'uc-input', maxlength: 120, placeholder: '标签，逗号分隔' });
  const summary = el('textarea', { class: 'uc-input', rows: 5, maxlength: 1000, placeholder: '作品简介' });
  const msg = el('p', { class: 'pm-error', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '提交审核');
  const form = el('form', { class: 'uc-form' }, el('h2', { class: 'uc-title', text: '提交作品' }), field('作品名称', title), field('类型', kind), field('封面图', cover), field('标签', tags), field('简介', summary), msg, el('div', { class: 'uc-actions' }, submit, btn('取消', 'pm-btn pm-btn-ghost', closeDialog)));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (title.value.trim().length < 2) { msg.textContent = '作品标题至少 2 个字符'; return; }
    submit.disabled = true;
    try {
      await api('/uc/community/works', { method: 'POST', body: { title: title.value.trim(), kind: kind.value, cover: cover.value.trim(), tags: tags.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean), summary: summary.value } });
      closeDialog();
      toast('作品已提交，等待管理员审核');
      onDone && onDone();
    } catch (err) {
      msg.textContent = (err && err.message) || '提交失败';
    } finally {
      submit.disabled = false;
    }
  });
  openDialog(form);
}

async function renderCommunityCreator(body) {
  const data = await api('/uc/community/creator-app');
  clear(body);
  const latest = data.items && data.items[0];
  body.appendChild(pageHead('创作者认证', '通过认证后可在社区展示你的作品，并获得创作者身份标识。'));
  if (latest) {
    const box = card(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: '我的创作者申请' }), statusBadge(latest.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '领域：' + (latest.field || '—') }), el('span', { text: '提交于 ' + fmtTime(latest.createdAt) })),
      el('p', { class: 'uc-excerpt', text: latest.intro || '' }),
      latest.note ? el('p', { class: 'pm-hint', text: '审核备注：' + latest.note }) : null,
    );
    body.appendChild(box);
  }
  if (data.isCreator) {
    body.appendChild(card(el('h3', { class: 'uc-card-title', text: '你已是认证创作者' }), el('p', { class: 'pm-hint', text: '可以继续在「作品」中提交新作品，经审核后公开展示。' })));
    return;
  }
  if (latest && latest.status === 'pending') {
    body.appendChild(card(el('p', { class: 'pm-hint', text: '你的申请正在审核中，请耐心等待管理员处理。' })));
    return;
  }
  const fieldInput = el('input', { class: 'uc-input', maxlength: 60, placeholder: '例如：插件开发 / 教程写作 / 界面设计' });
  const introInput = el('textarea', { class: 'uc-input', rows: 5, maxlength: 2000, placeholder: '介绍你的创作方向、代表作品与经历（至少 10 个字）' });
  const portfolioInput = el('textarea', { class: 'uc-input', rows: 3, maxlength: 3000, placeholder: '作品链接（https://… 每行一个，可选）' });
  const msg = el('p', { class: 'pm-error', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '提交申请');
  const form = el('form', { class: 'uc-form uc-card' }, el('h3', { class: 'uc-card-title', text: '申请成为社区创作者' }), field('创作领域', fieldInput), field('个人介绍', introInput), field('作品链接', portfolioInput), msg, el('div', { class: 'uc-actions' }, submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (!fieldInput.value.trim()) { msg.textContent = '请填写创作领域'; return; }
    if (introInput.value.trim().length < 10) { msg.textContent = '个人介绍至少 10 个字'; return; }
    submit.disabled = true;
    try {
      await api('/uc/community/creator-app', { method: 'POST', body: { field: fieldInput.value.trim(), intro: introInput.value, portfolio: portfolioInput.value.split(/\n+/).map((s) => s.trim()).filter(Boolean) } });
      toast('申请已提交，等待管理员审核');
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
  body.appendChild(pageHead('我的社区', '我发布的帖子与收藏的内容。'));
  const wrap = el('div', { class: 'uc-two-col' });
  const postsBox = el('div', { class: 'uc-panel' }, el('h3', { class: 'uc-subtitle', text: `我的帖子（${data.posts.length}）` }));
  if (!data.posts.length) postsBox.appendChild(el('p', { class: 'pm-hint', text: '你还没有发布过帖子。' }));
  for (const p of data.posts) {
    const row = el('div', { class: 'uc-row' });
    row.append(
      el('div', { class: 'uc-row-main' }, el('button', { type: 'button', class: 'uc-linkbtn', text: p.title, onclick: () => openPostDetail(p.id, () => renderCommunityMine(body)) }), el('div', { class: 'uc-meta' }, el('span', { text: relTime(p.createdAt) }), el('span', { text: fmtNum(p.likes) + ' 赞' }), el('span', { text: fmtNum(p.comments) + ' 评论' }), statusBadge(p.status))),
      btn('删除', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
        if (!window.confirm('确定删除这篇帖子？')) return;
        try { await api('/uc/community/posts/' + encodeURIComponent(p.id), { method: 'DELETE' }); toast('已删除'); renderCommunityMine(body); }
        catch (e) { toast((e && e.message) || '删除失败', 'err'); }
      }),
    );
    postsBox.appendChild(row);
  }
  const colsBox = el('div', { class: 'uc-panel' }, el('h3', { class: 'uc-subtitle', text: `我的收藏（${data.collections.length}）` }));
  if (!data.collections.length) colsBox.appendChild(el('p', { class: 'pm-hint', text: '你还没有收藏任何帖子。' }));
  for (const p of data.collections) {
    colsBox.appendChild(el('div', { class: 'uc-row' }, el('div', { class: 'uc-row-main' }, el('button', { type: 'button', class: 'uc-linkbtn', text: p.title, onclick: () => openPostDetail(p.id, () => renderCommunityMine(body)) }), el('div', { class: 'uc-meta' }, el('span', { text: '收藏于 ' + relTime(p.collectedAt) })))));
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

function escapeHtml(raw) {
  return String(raw == null ? '' : raw).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderDocBody(text) {
  const safe = escapeHtml(text || '');
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inCode = false;
  let codeBuf = [];
  const inline = (s) => s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (inCode) { out.push('<pre class="uc-code"><code>' + codeBuf.join('\n') + '</code></pre>'); codeBuf = []; inCode = false; }
      else inCode = true;
      continue;
    }
    if (inCode) { codeBuf.push(line); continue; }
    const h = /^(#{1,4})\s+(.+)$/.exec(line);
    if (h) { const lv = Math.min(h[1].length + 1, 5); out.push(`<h${lv}>${inline(h[2])}</h${lv}>`); continue; }
    if (/^\s*[-*]\s+/.test(line)) { out.push('<p class="uc-doc-li">• ' + inline(line.replace(/^\s*[-*]\s+/, '')) + '</p>'); continue; }
    if (!line.trim()) { out.push('<div class="uc-doc-gap"></div>'); continue; }
    out.push('<p>' + inline(line) + '</p>');
  }
  if (inCode) out.push('<pre class="uc-code"><code>' + codeBuf.join('\n') + '</code></pre>');
  return out.join('');
}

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
    const search = el('input', { class: 'uc-input uc-search', type: 'search', placeholder: '搜索帮助文档标题、摘要或正文…', maxlength: 80 });
    if (HS.q) search.value = HS.q;
    const doSearch = () => { HS.q = search.value.trim(); HS.page = 1; drawList(); };
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    view.appendChild(el('div', { class: 'uc-toolbar' }, search, btn('搜索', 'pm-btn pm-btn-sm', doSearch)));
    const cats = el('div', { class: 'pm-chips uc-cats' });
    cats.appendChild(chip('全部', !HS.category, () => { HS.category = ''; HS.page = 1; drawList(); }));
    for (const c of data.categories || []) cats.appendChild(chip(`${c.id}（${c.count}）`, HS.category === c.id, () => { HS.category = c.id; HS.page = 1; drawList(); }));
    view.appendChild(cats);
    if (!data.items.length) { view.appendChild(emptyBox('没有找到相关文档。')); return; }
    const list = el('div', { class: 'uc-list' });
    for (const d of data.items) {
      const item = el('article', { class: 'uc-card uc-doc-card', tabindex: '0', role: 'button', onclick: () => openDoc(d.id, drawList) });
      item.append(
        el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: d.title }), el('div', { class: 'uc-tags' }, d.pinned ? el('span', { class: 'uc-tag', text: '置顶' }) : null, el('span', { class: 'uc-tag', text: d.category }))),
        el('p', { class: 'uc-excerpt', text: d.summary || '' }),
        el('div', { class: 'uc-meta' }, el('span', { text: d.author ? '作者：' + d.author : '' }), el('span', { text: '更新于 ' + relTime(d.updatedAt) }), el('span', { text: fmtNum(d.views) + ' 浏览' })),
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
    const article = el('article', { class: 'uc-card uc-doc-detail' });
    article.append(
      el('div', { class: 'uc-detail-head' }, el('h2', { class: 'uc-title', text: d.title }), el('div', { class: 'uc-meta' }, el('span', { text: d.author ? '作者：' + d.author : 'VaIMod 文档' }), el('span', { text: '更新于 ' + fmtTime(d.updatedAt) }), el('span', { text: fmtNum(d.views) + ' 浏览' }))),
      d.tags && d.tags.length ? el('div', { class: 'uc-tags' }, ...d.tags.map((t) => el('span', { class: 'uc-tag', text: '#' + t }))) : null,
      el('div', { class: 'uc-doc-body', html: renderDocBody(d.body) }),
    );
    view.append(el('div', { class: 'uc-backbar' }, back), article);
  } catch (e) {
    clear(view);
    view.append(errBox('加载失败：' + ((e && e.message) || e)), btn('← 返回文档列表', 'pm-btn pm-btn-ghost pm-btn-sm', () => { clear(view); onBack && onBack(); }));
  }
}

// =====================================================================
// 积分与激励
// =====================================================================

function stat(label, value) {
  return el('div', { class: 'uc-stat' }, el('div', { class: 'uc-stat-n', text: String(value) }), el('div', { class: 'uc-stat-l', text: label }));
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

    // 任务
    const tasks = el('div', { class: 'uc-panel' });
    tasks.appendChild(el('h3', { class: 'uc-subtitle', text: '激励任务' }));
    if (!data.tasks.length) tasks.appendChild(el('p', { class: 'pm-hint', text: '管理员尚未配置任务。' }));
    for (const t of data.tasks) {
      const row = el('div', { class: 'uc-row' });
      const main = el('div', { class: 'uc-row-main' });
      main.append(
        el('div', { class: 'uc-row-title' }, el('strong', { text: t.title }), badge(TASK_KINDS[t.kind] || t.kind, 'muted'), t.claimed ? badge('已领取', 'ok') : null),
        t.description ? el('p', { class: 'pm-hint', text: t.description }) : null,
        el('div', { class: 'uc-meta' }, t.rewardPoints ? el('span', { text: `+${t.rewardPoints} 积分` }) : null, t.rewardExp ? el('span', { text: `+${t.rewardExp} 经验` }) : null),
      );
      const claimBtn = btn(t.claimed ? '已领取' : '领取奖励', 'pm-btn pm-btn-sm' + (t.claimed ? ' pm-btn-ghost' : ' pm-btn-primary'), async () => {
        try {
          const r = await api(`/uc/points/tasks/${encodeURIComponent(t.id)}/claim`, { method: 'POST', body: {} });
          toast(`领取成功：+${r.rewardPoints} 积分${r.rewardExp ? `，+${r.rewardExp} 经验` : ''}`);
          draw();
        } catch (e) { toast((e && e.message) || '领取失败', 'err'); }
      }, { disabled: t.claimed });
      row.append(main, claimBtn);
      tasks.appendChild(row);
    }
    view.appendChild(tasks);

    // 商城
    const shop = el('div', { class: 'uc-panel' });
    shop.appendChild(el('h3', { class: 'uc-subtitle', text: '积分商城' }));
    if (!data.shop.length) shop.appendChild(el('p', { class: 'pm-hint', text: '积分商城暂时没有上架商品。' }));
    const grid = el('div', { class: 'uc-grid' });
    for (const s of data.shop) {
      const stockText = s.stock === -1 ? '不限量' : s.stock <= 0 ? '已售罄' : `库存 ${s.stock}`;
      const buyBtn = btn(s.soldOut ? '已售罄' : `兑换（${fmtNum(s.costPoints)} 积分）`, 'pm-btn pm-btn-primary pm-btn-sm', async () => {
        if (!window.confirm(`确定用 ${s.costPoints} 积分兑换「${s.name}」？`)) return;
        try {
          const r = await api(`/uc/points/shop/${encodeURIComponent(s.id)}/redeem`, { method: 'POST', body: {} });
          toast(`兑换成功：${r.itemName}，剩余 ${r.points} 积分`);
          draw();
        } catch (e) { toast((e && e.message) || '兑换失败', 'err'); }
      }, { disabled: s.soldOut || !s.canAfford });
      shop.appendChild(grid);
      grid.appendChild(el('div', { class: 'uc-shopcard' },
        el('div', { class: 'uc-card-head' }, el('h4', { class: 'uc-card-title', text: s.name }), badge(stockText, s.soldOut ? 'muted' : 'muted')),
        s.description ? el('p', { class: 'uc-excerpt', text: s.description }) : null,
        el('div', { class: 'uc-shop-price', text: fmtNum(s.costPoints) + ' 积分' }),
        buyBtn,
        !s.canAfford && !s.soldOut ? el('p', { class: 'pm-hint', text: '积分不足' }) : null,
      ));
    }
    view.appendChild(shop);

    // 排行榜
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
          el('span', { class: 'pm-hint', text: fmtNum(it.exp) + ' 经验' }),
        ));
      }
      lbPanel.appendChild(rows);
      if (lb.me && lb.me.rank > lb.items.length) {
        lbPanel.appendChild(el('p', { class: 'pm-hint', text: `我的排名：第 ${lb.me.rank} 名 · ${lb.me.points} 积分` }));
      }
    }
    view.appendChild(lbPanel);

    // 规则 + 记录
    const two = el('div', { class: 'uc-two-col' });
    const logs = el('div', { class: 'uc-panel' });
    logs.appendChild(el('h3', { class: 'uc-subtitle', text: '积分记录' }));
    if (!data.logs.length) logs.appendChild(el('p', { class: 'pm-hint', text: '还没有积分变动记录。' }));
    for (const l of data.logs) {
      logs.appendChild(el('div', { class: 'uc-row' },
        el('div', { class: 'uc-row-main' }, el('div', { text: l.reason || '积分变动' }), el('div', { class: 'uc-meta' }, el('span', { text: fmtTime(l.createdAt) }), el('span', { text: '余额 ' + l.balanceAfter }))),
        el('span', { class: 'uc-delta ' + (l.delta >= 0 ? 'is-plus' : 'is-minus'), text: (l.delta >= 0 ? '+' : '') + l.delta }),
      ));
    }
    const rules = el('div', { class: 'uc-panel' });
    rules.appendChild(el('h3', { class: 'uc-subtitle', text: '积分规则' }));
    rules.appendChild(el('p', { class: 'pm-hint', text: '完成以下行为会自动获得积分（由管理员配置）：' }));
    const ruleBox = el('div', { class: 'uc-tags' });
    for (const r of data.rules) ruleBox.appendChild(el('span', { class: 'uc-tag', text: `${r.label} +${r.points}` }));
    if (!data.rules.length) ruleBox.appendChild(el('span', { class: 'pm-hint', text: '暂无启用的规则' }));
    rules.appendChild(ruleBox);
    two.append(logs, rules);
    view.appendChild(two);
  };
  await draw();
}

// =====================================================================
// 通知中心
// =====================================================================

async function initNotifications(host) {
  const view = el('div');
  host.appendChild(view);
  const draw = async () => {
    clear(view);
    view.appendChild(loadingBox());
    const data = await api('/uc/notifications?page=1&limit=50');
    clear(view);
    view.appendChild(pageHead(`我的通知（未读 ${data.unread} 条）`, '站内通知与全站公告；已读状态按账号独立记录。',
      data.unread > 0 ? btn('全部标记已读', 'pm-btn pm-btn-sm', async () => {
        try {
          const r = await api('/uc/notifications/read-all', { method: 'POST', body: {} });
          toast(`已将 ${r.marked} 条通知标记为已读`);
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
          el('div', { class: 'uc-actions' }, n.broadcast ? badge('全站公告', 'info') : badge('个人通知', 'muted'), unread ? badge('未读', 'warn') : badge('已读', 'muted')),
        ),
        el('p', { class: 'uc-notice-body', text: n.body || '' }),
        el('div', { class: 'uc-meta' }, el('span', { text: fmtTime(n.createdAt) }), n.readAt ? el('span', { text: '已读于 ' + fmtTime(n.readAt) }) : null),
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
// 客服工单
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
    root.appendChild(pageHead('我的工单', '提交问题后客服会在此回复；已关闭的工单可重新回复以重新打开。',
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
        el('div', { class: 'uc-meta' }, el('span', { text: '分类：' + cat }), el('span', { text: '提交于 ' + relTime(t.createdAt) }), el('span', { text: `${t.replyCount || 0} 条回复` }), el('span', { text: '更新于 ' + relTime(t.updatedAt) })),
      );
      list.appendChild(node);
    }
    root.appendChild(list);
    root.appendChild(pager(data.page, data.total, 10, (p) => viewSupportList(root, p)));
  }

  function viewSupportForm(root) {
    clear(root);
    const subject = el('input', { class: 'uc-input', maxlength: 160, placeholder: '简要描述你的问题（至少 4 个字）' });
    const cat = select(TICKET_CATS, 'general');
    const content = el('textarea', { class: 'uc-input', rows: 8, maxlength: 8000, placeholder: '详细描述问题发生的时间、现象与复现步骤（至少 5 个字）' });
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
        if (!window.confirm('确定关闭这个工单？关闭后仍可回复重新打开。')) return;
        try { await api(`/uc/support/tickets/${encodeURIComponent(id)}/close`, { method: 'POST', body: {} }); toast('工单已关闭'); viewSupportDetail(root, id); }
        catch (e) { toast((e && e.message) || '操作失败', 'err'); }
      }) : badge('已关闭', 'muted'),
    ));
    const head = el('div', { class: 'uc-card uc-ticket-head' },
      el('div', { class: 'uc-card-head' }, el('h2', { class: 'uc-title', text: t.subject }), statusBadge(t.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '分类：' + cat }), el('span', { text: '提交于 ' + fmtTime(t.createdAt) }), el('span', { text: '最近更新 ' + relTime(t.updatedAt) })),
    );
    root.appendChild(head);

    const thread = el('div', { class: 'uc-thread' });
    thread.appendChild(el('div', { class: 'uc-msg is-mine' },
      el('div', { class: 'uc-meta' }, el('strong', { text: (state.me && state.me.displayName) || (state.me && state.me.username) || '我' }), el('span', { text: fmtTime(t.createdAt) })),
      el('p', { class: 'uc-msg-body', text: t.body || '' }),
    ));
    for (const r of data.replies || []) {
      thread.appendChild(el('div', { class: 'uc-msg' + (r.mine ? ' is-mine' : ' is-staff') },
        el('div', { class: 'uc-meta' }, el('strong', { text: r.mine ? ((state.me && state.me.displayName) || (state.me && state.me.username) || '我') : (r.authorName || '客服') }), r.mine ? null : badge('客服', 'info'), el('span', { text: fmtTime(r.createdAt) })),
        el('p', { class: 'uc-msg-body', text: r.body || '' }),
      ));
    }
    root.appendChild(thread);

    if (t.status !== 'closed') {
      const replyBox = el('textarea', { class: 'uc-input', rows: 4, maxlength: 4000, placeholder: '继续补充问题或回复客服…' });
      const send = btn('发送回复', 'pm-btn pm-btn-primary', async () => {
        const text = replyBox.value.trim();
        if (!text) { toast('回复内容不能为空', 'err'); return; }
        send.disabled = true;
        try {
          await api(`/uc/support/tickets/${encodeURIComponent(id)}/replies`, { method: 'POST', body: { body: text } });
          toast('回复已发送');
          viewSupportDetail(root, id);
        } catch (e) {
          toast((e && e.message) || '发送失败', 'err');
          send.disabled = false;
        }
      });
      root.appendChild(el('div', { class: 'uc-card uc-replybox' }, replyBox, send));
    } else {
      root.appendChild(el('p', { class: 'pm-hint', text: '该工单已关闭，如需再次处理请新建工单。' }));
    }
  }
}

// =====================================================================
// 开放平台
// =====================================================================

const OS = { tab: 'apps' };

async function initOpen(host) {
  const view = el('div');
  host.appendChild(view);
  const draw = async () => {
    clear(view);
    view.appendChild(loadingBox());
    const [ov, apps, hooks, keys, tokens] = await Promise.all([
      api('/uc/open/overview'),
      api('/uc/open/apps'),
      api('/uc/open/webhooks'),
      api('/uc/open/keys'),
      api('/uc/open/tokens'),
    ]);
    clear(view);
    view.appendChild(el('div', { class: 'uc-stats' },
      stat('OAuth 应用', fmtNum(ov.apps)),
      stat('Webhook', fmtNum(ov.webhooks)),
      stat('有效 API Key', fmtNum(ov.keys)),
      stat('有效令牌', fmtNum(ov.tokens)),
    ));
    const tabs = el('div', { class: 'uc-tabs', role: 'tablist' });
    for (const [id, label] of [['apps', '应用'], ['webhooks', 'Webhook'], ['keys', 'API Key'], ['tokens', 'CLI / API 令牌']]) {
      tabs.appendChild(el('button', { type: 'button', role: 'tab', class: 'uc-tab' + (OS.tab === id ? ' on' : ''), onclick: () => { OS.tab = id; draw(); } }, label));
    }
    view.appendChild(tabs);
    const panel = el('div');
    view.appendChild(panel);
    if (OS.tab === 'apps') renderOpenApps(panel, apps.items, draw);
    else if (OS.tab === 'webhooks') renderOpenWebhooks(panel, hooks.items, apps.items, draw);
    else if (OS.tab === 'keys') renderOpenKeys(panel, keys.items, draw);
    else renderOpenTokens(panel, tokens.items, draw);
  };
  await draw();
}

function secretRow(label, value, masked = false) {
  const shown = el('code', { class: 'uc-secret', text: masked ? '••••••••••••' : value });
  const toggle = btn(masked ? '显示' : '隐藏', 'pm-btn pm-btn-ghost pm-btn-sm', () => {
    masked = !masked;
    shown.textContent = masked ? '••••••••••••' : value;
    toggle.textContent = masked ? '显示' : '隐藏';
  });
  return el('div', { class: 'uc-secret-row' }, el('span', { class: 'pm-hint', text: label }), shown, toggle, copyBtn(value));
}

function renderOpenApps(panel, items, refresh) {
  panel.appendChild(el('details', { class: 'uc-create' },
    el('summary', { text: '＋ 创建 OAuth 应用' }),
    (() => {
      const name = el('input', { class: 'uc-input', maxlength: 80, placeholder: '应用名称（2-80 字）' });
      const desc = el('input', { class: 'uc-input', maxlength: 500, placeholder: '应用简介（可选）' });
      const redirect = el('input', { class: 'uc-input', type: 'url', maxlength: 300, placeholder: '回调地址 https://…（可选）' });
      const scopes = el('input', { class: 'uc-input', maxlength: 300, placeholder: '权限范围，逗号分隔，如：plugin.read, community.read' });
      const msg = el('p', { class: 'pm-error', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, '创建应用');
      const form = el('form', { class: 'uc-form' }, field('应用名称', name), field('应用简介', desc), field('回调地址', redirect), field('Scopes', scopes), msg, el('div', { class: 'uc-actions' }, submit));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        msg.textContent = '';
        if (name.value.trim().length < 2) { msg.textContent = '应用名称至少 2 个字符'; return; }
        submit.disabled = true;
        try {
          await api('/uc/open/apps', { method: 'POST', body: { name: name.value.trim(), description: desc.value, redirectUri: redirect.value.trim(), scopes: scopes.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) } });
          toast('应用已创建');
          refresh();
        } catch (err) { msg.textContent = (err && err.message) || '创建失败'; submit.disabled = false; }
      });
      return form;
    })(),
  ));
  if (!items.length) { panel.appendChild(emptyBox('你还没有创建 OAuth 应用。')); return; }
  const list = el('div', { class: 'uc-list' });
  for (const a of items) {
    const cardEl = el('div', { class: 'uc-card' });
    cardEl.append(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: a.name }), a.status === 'active' ? badge('启用', 'ok') : statusBadge(a.status)),
      a.description ? el('p', { class: 'uc-excerpt', text: a.description }) : null,
      secretRow('Client ID', a.clientId),
      secretRow('Client Secret', a.clientSecret, true),
      a.redirectUri ? el('div', { class: 'uc-meta' }, el('span', { text: '回调地址：' + a.redirectUri })) : null,
      a.scopes && a.scopes.length ? el('div', { class: 'uc-tags' }, ...a.scopes.map((s) => el('span', { class: 'uc-tag', text: s }))) : null,
      el('div', { class: 'uc-meta' }, el('span', { text: '创建于 ' + fmtTime(a.createdAt) })),
      el('div', { class: 'uc-actions' },
        btn('轮换密钥', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
          if (!window.confirm('确定重置 Client Secret？旧密钥会立即失效。')) return;
          try { const r = await api(`/uc/open/apps/${encodeURIComponent(a.id)}/rotate-secret`, { method: 'POST', body: {} }); toast('密钥已轮换：' + r.clientSecret.slice(0, 10) + '…'); refresh(); }
          catch (e) { toast((e && e.message) || '操作失败', 'err'); }
        }),
        btn('删除应用', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
          if (!window.confirm(`确定删除应用「${a.name}」？其绑定的 Webhook 也会一并删除。`)) return;
          try { await api(`/uc/open/apps/${encodeURIComponent(a.id)}`, { method: 'DELETE' }); toast('应用已删除'); refresh(); }
          catch (e) { toast((e && e.message) || '删除失败', 'err'); }
        }),
      ),
    );
    list.appendChild(cardEl);
  }
  panel.appendChild(list);
}

function renderOpenWebhooks(panel, items, apps, refresh) {
  panel.appendChild(el('details', { class: 'uc-create' },
    el('summary', { text: '＋ 新建 Webhook' }),
    (() => {
      const name = el('input', { class: 'uc-input', maxlength: 80, placeholder: 'Webhook 名称（2-80 字）' });
      const url = el('input', { class: 'uc-input', type: 'url', maxlength: 300, placeholder: '回调地址 https://…' });
      const appSel = select([['', '不绑定应用'], ...apps.map((a) => [a.id, a.name])], '');
      const events = el('input', { class: 'uc-input', maxlength: 300, placeholder: '订阅事件，逗号分隔，如：plugin.approved, community.post' });
      const msg = el('p', { class: 'pm-error', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, '创建 Webhook');
      const form = el('form', { class: 'uc-form' }, field('名称', name), field('回调地址', url), field('绑定应用', appSel), field('订阅事件', events), msg, el('div', { class: 'uc-actions' }, submit));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        msg.textContent = '';
        if (name.value.trim().length < 2) { msg.textContent = '名称至少 2 个字符'; return; }
        if (!/^https:\/\//i.test(url.value.trim())) { msg.textContent = '回调地址必须是 https:// 开头'; return; }
        submit.disabled = true;
        try {
          await api('/uc/open/webhooks', { method: 'POST', body: { name: name.value.trim(), url: url.value.trim(), appId: appSel.value, events: events.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) } });
          toast('Webhook 已创建');
          refresh();
        } catch (err) { msg.textContent = (err && err.message) || '创建失败'; submit.disabled = false; }
      });
      return form;
    })(),
  ));
  if (!items.length) { panel.appendChild(emptyBox('你还没有配置 Webhook。')); return; }
  const list = el('div', { class: 'uc-list' });
  for (const h of items) {
    const app = apps.find((a) => a.id === h.appId);
    const cardEl = el('div', { class: 'uc-card' });
    cardEl.append(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: h.name }), h.status === 'active' ? badge('启用', 'ok') : statusBadge(h.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '回调地址：' + h.url }), app ? el('span', { text: '绑定应用：' + app.name }) : null),
      secretRow('签名 Secret', h.secret, true),
      h.events && h.events.length ? el('div', { class: 'uc-tags' }, ...h.events.map((ev) => el('span', { class: 'uc-tag', text: ev }))) : el('p', { class: 'pm-hint', text: '未订阅具体事件（将接收全部事件）' }),
      el('div', { class: 'uc-meta' }, el('span', { text: '创建于 ' + fmtTime(h.createdAt) }), h.lastAt ? el('span', { text: `最近投递：${h.lastStatus || '失败'} · ${fmtTime(h.lastAt)}` }) : el('span', { text: '尚未投递' })),
      el('div', { class: 'uc-actions' },
        btn('发送测试', 'pm-btn pm-btn-sm', async () => {
          try {
            const r = await api(`/uc/open/webhooks/${encodeURIComponent(h.id)}/test`, { method: 'POST', body: {} });
            toast(r.delivered ? `测试成功（HTTP ${r.status}，${r.ms}ms）` : `投递失败：${r.error || 'HTTP ' + r.status}`, r.delivered ? 'ok' : 'err');
            refresh();
          } catch (e) { toast((e && e.message) || '测试失败', 'err'); }
        }),
        btn('删除', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
          if (!window.confirm(`确定删除 Webhook「${h.name}」？`)) return;
          try { await api(`/uc/open/webhooks/${encodeURIComponent(h.id)}`, { method: 'DELETE' }); toast('Webhook 已删除'); refresh(); }
          catch (e) { toast((e && e.message) || '删除失败', 'err'); }
        }),
      ),
    );
    list.appendChild(cardEl);
  }
  panel.appendChild(list);
}

function renderOpenKeys(panel, items, refresh) {
  panel.appendChild(el('details', { class: 'uc-create' },
    el('summary', { text: '＋ 创建 API Key' }),
    (() => {
      const name = el('input', { class: 'uc-input', maxlength: 80, placeholder: 'Key 名称（2-80 字）' });
      const scopes = el('input', { class: 'uc-input', maxlength: 300, placeholder: '权限范围，逗号分隔（可选）' });
      const msg = el('p', { class: 'pm-error', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, '创建 API Key');
      const form = el('form', { class: 'uc-form' }, field('名称', name), field('Scopes', scopes), msg, el('div', { class: 'uc-actions' }, submit));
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
  if (!items.length) { panel.appendChild(emptyBox('你还没有创建 API Key。')); return; }
  const list = el('div', { class: 'uc-list' });
  for (const k of items) {
    const cardEl = el('div', { class: 'uc-card' });
    const active = k.status === 'active';
    cardEl.append(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: k.name }), active ? badge('有效', 'ok') : statusBadge(k.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '前缀：' + k.prefix }), el('span', { text: '创建于 ' + fmtTime(k.createdAt) })),
      secretRow('API Key', k.secret, true),
      k.scopes && k.scopes.length ? el('div', { class: 'uc-tags' }, ...k.scopes.map((s) => el('span', { class: 'uc-tag', text: s }))) : null,
      el('div', { class: 'uc-actions' },
        active ? btn('轮换密钥', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
          if (!window.confirm('确定轮换该 API Key？旧密钥立即失效。')) return;
          try { await api(`/uc/open/keys/${encodeURIComponent(k.id)}/rotate`, { method: 'POST', body: {} }); toast('已轮换'); refresh(); }
          catch (e) { toast((e && e.message) || '操作失败', 'err'); }
        }) : null,
        active ? btn('吊销', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
          if (!window.confirm('确定吊销该 API Key？吊销后无法恢复。')) return;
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

function renderOpenTokens(panel, items, refresh) {
  panel.appendChild(el('details', { class: 'uc-create' },
    el('summary', { text: '＋ 创建 CLI / API 令牌' }),
    (() => {
      const name = el('input', { class: 'uc-input', maxlength: 80, placeholder: '令牌名称（2-80 字）' });
      const kind = select([['cli', 'CLI 令牌（vmcli_ 前缀）'], ['api', 'API 令牌（vmdk_ 前缀）']], 'cli');
      const scopes = el('input', { class: 'uc-input', maxlength: 300, placeholder: '权限范围，逗号分隔（可选）' });
      const msg = el('p', { class: 'pm-error', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, '创建令牌');
      const form = el('form', { class: 'uc-form' }, field('名称', name), field('类型', kind), field('Scopes', scopes), msg, el('div', { class: 'uc-actions' }, submit));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        msg.textContent = '';
        if (name.value.trim().length < 2) { msg.textContent = '名称至少 2 个字符'; return; }
        submit.disabled = true;
        try {
          await api('/uc/open/tokens', { method: 'POST', body: { name: name.value.trim(), kind: kind.value, scopes: scopes.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) } });
          toast('令牌已创建');
          refresh();
        } catch (err) { msg.textContent = (err && err.message) || '创建失败'; submit.disabled = false; }
      });
      return form;
    })(),
  ));
  if (!items.length) { panel.appendChild(emptyBox('你还没有创建 CLI / API 令牌。')); return; }
  const list = el('div', { class: 'uc-list' });
  for (const t of items) {
    const active = t.status === 'active';
    const cardEl = el('div', { class: 'uc-card' });
    cardEl.append(
      el('div', { class: 'uc-card-head' }, el('h3', { class: 'uc-card-title', text: t.name }), badge(t.kind === 'cli' ? 'CLI 令牌' : 'API 令牌', 'muted'), active ? badge('有效', 'ok') : statusBadge(t.status)),
      el('div', { class: 'uc-meta' }, el('span', { text: '前缀：' + t.prefix }), el('span', { text: '创建于 ' + fmtTime(t.createdAt) })),
      secretRow('令牌', t.token, true),
      t.scopes && t.scopes.length ? el('div', { class: 'uc-tags' }, ...t.scopes.map((s) => el('span', { class: 'uc-tag', text: s }))) : null,
      el('div', { class: 'uc-actions' },
        active ? btn('吊销', 'pm-btn pm-btn-ghost pm-btn-sm', async () => {
          if (!window.confirm('确定吊销该令牌？吊销后立即失效。')) return;
          try { await api(`/uc/open/tokens/${encodeURIComponent(t.id)}/revoke`, { method: 'POST', body: {} }); toast('已吊销'); refresh(); }
          catch (e) { toast((e && e.message) || '操作失败', 'err'); }
        }) : null,
        btn('删除', 'pm-btn pm-btn-danger pm-btn-sm', async () => {
          if (!window.confirm(`确定删除令牌「${t.name}」？`)) return;
          try { await api(`/uc/open/tokens/${encodeURIComponent(t.id)}`, { method: 'DELETE' }); toast('已删除'); refresh(); }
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
  points: '积分任务、商城与排行榜需要登录后查看。',
  notifications: '通知中心需要登录后查看你的站内通知。',
  support: '提交与查看客服工单需要先登录。',
  open: '开放平台的应用、Webhook、API Key 与令牌均按账号归属，请先登录。',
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
