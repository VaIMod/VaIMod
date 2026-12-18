// VaIMod 插件集市 · 审核台前端
import { api, el, clear, fmtTime, fmtSize, roleLabel, statusLabel, toast, pluginLogoNode, pluginCoverNode } from './common.js';

const $ = (id) => document.getElementById(id);
$('yr').textContent = String(new Date().getFullYear());

const ROLE_RANK = { developer: 1, admin: 2, super_admin: 3, security_admin: 4 };
const state = {
  me: null,
  tab: 'plugins',
  status: '',
  q: '',
  usersPage: 1,
  usersQ: '',
  plugins: [],
  users: [],
  totalUsers: 0,
};

function skeletonRows(container, n = 4, height = 14) {
  clear(container);
  for (let i = 0; i < n; i++) {
    container.appendChild(
      el('div', { class: 'pm-mini-card pm-skel', 'aria-hidden': 'true' },
        el('div', { class: `pm-skel pm-skel-line${i % 2 ? ' pm-skel-short' : ''}` }),
        el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
      ),
    );
  }
}

function renderAuthArea() {
  const box = $('authArea');
  clear(box);
  if (!state.me) {
    box.appendChild(el('a', { class: 'pm-btn pm-btn-primary pm-btn-sm', href: '/PM/#login' }, '登录'));
    return;
  }
  const av = el('span', { class: 'pm-userbtn' });
  if (state.me.avatar) av.appendChild(el('img', { src: state.me.avatar, alt: '' }));
  else av.appendChild(el('span', { class: 'pm-avatar-fallback', text: (state.me.displayName || state.me.username).slice(0, 1) }));
  av.appendChild(el('span', { class: 'pm-userbtn-name', text: state.me.displayName || state.me.username }));
  av.appendChild(el('span', { class: 'pm-rolebadge', text: roleLabel(state.me.role) }));
  box.appendChild(av);
  box.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-ghost pm-btn-sm', onclick: logout }, '退出'));
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {
    /* ignore */
  }
  location.href = '/PM/';
}

function gate(title, desc, linkText, linkHref) {
  const box = $('gateBox');
  clear(box);
  box.append(
    el('h2', { text: title }),
    el('p', { class: 'pm-hint', text: desc }),
    el('a', { class: 'pm-btn pm-btn-primary', href: linkHref }, linkText),
  );
  box.hidden = false;
  $('adminApp').hidden = true;
}

// ---------------- 概览 ----------------
async function loadOverview() {
  try {
    const data = await api('/admin/overview');
    const s = data.stats;
    clear($('statsGrid'));
    const stats = [
      ['注册用户', s.users],
      ['插件总数', s.plugins],
      ['待审核', s.pending],
      ['已上线', s.live],
      ['累计下载', s.downloads],
    ];
    for (const [label, val] of stats) {
      $('statsGrid').appendChild(el('div', { class: 'pm-stat' }, el('div', { class: 'pm-stat-n', text: String(val) }), el('div', { class: 'pm-stat-l', text: label })));
    }
  } catch (err) {
    toast(`概览加载失败：${err.message || err}`, 'err');
  }
}

// ---------------- 插件列表 / 审核 ----------------
async function loadPlugins() {
  const box = $('adminPluginList');
  skeletonRows(box, 5);
  try {
    const params = new URLSearchParams();
    if (state.status) params.set('status', state.status);
    if (state.q) params.set('q', state.q);
    const data = await api('/admin/plugins?' + params.toString());
    state.plugins = data.items || [];
    renderPlugins();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

function renderPlugins() {
  const box = $('adminPluginList');
  clear(box);
  if (!state.plugins.length) {
    box.appendChild(el('p', { class: 'pm-hint', text: '当前筛选条件下没有插件。' }));
    return;
  }
  for (const p of state.plugins) {
    const card = el('div', { class: 'pm-mini-card' });
    const head = el('div', { class: 'pm-mini-head' });
    const titleWrap = el('span', { class: 'pm-admin-title' }, pluginLogoNode(p, 'pm-icon-sm'), el('strong', { text: p.name }));
    head.append(
      titleWrap,
      el('span', { class: `pm-badge pm-badge-${p.status}`, text: statusLabel(p.status) }),
    );
    card.appendChild(head);
    card.appendChild(
      el('div', { class: 'pm-card-meta', text: `@${p.slug} · 投稿 v${p.version}${p.liveVersion ? ` · 线上 v${p.liveVersion}` : ' · 未上线'} · 作者 ${p.ownerName || p.ownerUsername} · ${p.downloads} 次下载 · ${fmtSize(p.codeSize)}` }),
    );
    card.appendChild(el('p', { class: 'pm-card-desc', text: p.summary }));
    if (p.rejectReason) card.appendChild(el('p', { class: 'pm-reject', text: `审核备注：${p.rejectReason}` }));
    if (p.scan && p.scan.warnings && p.scan.warnings.length) {
      card.appendChild(el('p', { class: 'pm-hint', text: `扫描提示：${p.scan.warnings.join('；')}` }));
    }
    const btns = el('div', { class: 'pm-mini-btns' });
    btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => openReview(p.id) }, p.status === 'pending' ? '审核' : '查看 / 管理'));
    if (p.liveVersion) {
      btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => copy(`https://vaimod.pages.dev/PM/api/plugins/${encodeURIComponent(p.slug)}/plugin.js`) }, '复制 URL'));
    }
    card.appendChild(btns);
    box.appendChild(card);
  }
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  } catch {
    toast('复制失败', 'err');
  }
}

async function openReview(id) {
  const dlg = $('reviewDialog');
  const box = $('reviewContent');
  clear(box);
  skeletonRows(box, 3);
  if (!dlg.open) dlg.showModal();
  try {
    const data = await api('/admin/plugins/' + encodeURIComponent(id));
    const p = data.plugin;
    clear(box);
    const cover = pluginCoverNode(p, 'pm-cover pm-cover-detail');
    if (cover) box.appendChild(cover);
    const head = el('div', { class: 'pm-mini-head' });
    head.append(el('h2', { class: 'pm-admin-h2' }, pluginLogoNode(p, 'pm-icon-sm'), el('span', { text: p.name })), el('span', { class: `pm-badge pm-badge-${p.status}`, text: statusLabel(p.status) }));
    box.appendChild(head);
    box.appendChild(el('p', { class: 'pm-hint', text: `ID: ${p.id} · slug: ${p.slug} · 作者: ${p.ownerName || p.ownerUsername} (@${p.ownerUsername})` }));
    box.appendChild(el('p', { class: 'pm-hint', text: `投稿版本 v${p.version} · 线上版本 ${p.liveVersion ? 'v' + p.liveVersion : '未上线'} · 大小 ${fmtSize(p.codeSize)} · SHA-256 ${p.codeSha256}` }));
    box.appendChild(el('p', { class: 'pm-detail-summary', text: p.summary }));
    box.appendChild(el('p', { class: 'pm-meta-strong', text: `分类：${p.category} · 标签：${(p.tags || []).join(', ') || '无'} · 协议：${p.license || '未声明'}${p.homepage ? ' · 主页：' + p.homepage : ''}` }));
    if (p.description) box.appendChild(el('div', { class: 'pm-detail-desc', text: p.description }));
    if (p.changelog) box.appendChild(el('p', { class: 'pm-hint', text: `更新日志：${p.changelog}` }));

    const scan = p.scan || {};
    const scanBox = el('div', { class: 'pm-scanbox' });
    scanBox.appendChild(el('h3', { text: '静态安全扫描' }));
    if (scan.critical && scan.critical.length) {
      scanBox.appendChild(el('p', { class: 'pm-error', text: `高危（提交时已拦截）：${scan.critical.join('；')}` }));
      box.appendChild(scanBox);
    } else {
      scanBox.appendChild(el('p', { class: 'pm-hint', text: '未命中高危规则（eval / new Function / document.cookie / 动态 import 等）。' }));
      if (scan.warnings && scan.warnings.length) {
        scanBox.appendChild(el('p', { class: 'pm-reject', text: `需人工核对：${scan.warnings.join('；')}` }));
      } else {
        scanBox.appendChild(el('p', { class: 'pm-hint', text: '无风险提示。' }));
      }
    }
    box.appendChild(scanBox);

    box.appendChild(el('h3', { class: 'pm-detail-sub', text: '源码预览（' + fmtSize(new TextEncoder().encode(p.code || '').length) + '）' }));
    box.appendChild(el('pre', { class: 'pm-code', text: p.code || '' }));

    const noteLabel = el('label', { class: 'pm-field' }, el('span', { text: '审核备注（驳回/下架时必填）' }));
    const note = el('textarea', { rows: '2', maxlength: '500', placeholder: '填写驳回或下架原因…' });
    noteLabel.appendChild(note);
    box.appendChild(noteLabel);

    const actions = el('div', { class: 'pm-form-actions' });
    const act = async (action, extra = '') => {
      if (!confirm(`确定执行「${action}」操作？${extra}`)) return;
      try {
        await api(`/admin/plugins/${encodeURIComponent(p.id)}/review`, {
          method: 'POST',
          body: { action, note: note.value.trim() },
        });
        toast('操作成功');
        dlg.close();
        await Promise.all([loadPlugins(), loadOverview()]);
      } catch (err) {
        toast(err.message || '操作失败', 'err');
      }
    };
    if (p.status === 'pending' || p.status === 'rejected') {
      actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('approve') }, p.liveVersion ? '通过更新并上线' : '通过审核并上线'));
    }
    if (p.status !== 'rejected') {
      actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('reject', '（备注必填）') }, p.liveVersion ? '驳回本次更新' : '驳回'));
    }
    if (p.liveVersion && p.status !== 'offline') {
      actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('offline') }, '下架插件'));
    }
    if (p.liveVersion && p.status === 'offline') {
      actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('online') }, '重新上架'));
    }
    box.appendChild(actions);
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}
$('reviewClose').addEventListener('click', () => $('reviewDialog').close());
$('reviewDialog').addEventListener('click', (e) => {
  if (e.target === $('reviewDialog')) $('reviewDialog').close();
});

// ---------------- 用户 ----------------
async function loadUsers() {
  const box = $('userList');
  skeletonRows(box, 5);
  try {
    const params = new URLSearchParams();
    params.set('page', String(state.usersPage));
    if (state.usersQ) params.set('q', state.usersQ);
    const data = await api('/admin/users?' + params.toString());
    state.users = data.items || [];
    state.totalUsers = data.total || 0;
    renderUsers();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

function renderUsers() {
  const box = $('userList');
  clear(box);
  const myRank = ROLE_RANK[state.me.role] || 0;
  if (!state.users.length) {
    box.appendChild(el('p', { class: 'pm-hint', text: '没有找到用户。' }));
  }
  for (const u of state.users) {
    const card = el('div', { class: 'pm-mini-card pm-usercard' });
    const head = el('div', { class: 'pm-mini-head' });
    const left = el('div', { class: 'pm-userrow' });
    const av = el('span', { class: 'pm-avatar', style: 'width:32px;height:32px' });
    if (u.avatar) av.appendChild(el('img', { src: u.avatar, alt: '' }));
    else av.textContent = (u.displayName || u.username).slice(0, 1).toUpperCase();
    left.append(av, el('strong', { text: `${u.displayName || u.username}` }), el('span', { class: 'pm-hint', text: `@${u.username} · ${u.email}` }));
    head.append(left, el('span', { class: `pm-badge pm-badge-role-${u.role}`, text: roleLabel(u.role) }));
    card.appendChild(head);
    card.appendChild(
      el('div', { class: 'pm-card-meta', text: `插件 ${u.pluginCount} 个 · 注册于 ${fmtTime(u.createdAt)} · 最近登录 ${u.lastLoginAt ? fmtTime(u.lastLoginAt) : '从未'}${u.banned ? ' · 已封禁：' + (u.banReason || '无说明') : ''}` }),
    );

    const btns = el('div', { class: 'pm-mini-btns' });
    if (state.me.role === 'security_admin' && u.role !== 'security_admin' && u.id !== state.me.id) {
      const sel = el('select', { class: 'pm-select pm-select-sm', 'aria-label': '变更角色' });
      for (const [val, lab] of [['developer', '开发者'], ['admin', '管理员'], ['super_admin', '超级管理员']]) {
        const opt = el('option', { value: val, text: lab });
        if (u.role === val) opt.selected = true;
        sel.appendChild(opt);
      }
      btns.appendChild(el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-primary',
        onclick: async () => {
          if (!confirm(`将 @${u.username} 的角色改为「${roleLabel(sel.value)}」？该用户现有会话会被全部下线。`)) return;
          try {
            await api(`/admin/users/${encodeURIComponent(u.id)}/role`, { method: 'POST', body: { role: sel.value } });
            toast('角色已更新');
            await loadUsers();
          } catch (err) {
            toast(err.message || '操作失败', 'err');
          }
        },
      }, '变更角色'));
    }
    if (myRank >= ROLE_RANK.super_admin && u.role !== 'security_admin' && u.id !== state.me.id) {
      btns.appendChild(el('button', {
        type: 'button',
        class: `pm-btn pm-btn-sm ${u.banned ? '' : 'pm-btn-danger'}`,
        onclick: async () => {
          if (u.banned) {
            if (!confirm(`解除 @${u.username} 的封禁？`)) return;
            try {
              await api(`/admin/users/${encodeURIComponent(u.id)}/ban`, { method: 'POST', body: { banned: false } });
              toast('已解封');
              await loadUsers();
            } catch (err) {
              toast(err.message || '操作失败', 'err');
            }
          } else {
            const reason = prompt(`封禁 @${u.username} 的原因：`, '违反社区规范');
            if (reason === null) return;
            try {
              await api(`/admin/users/${encodeURIComponent(u.id)}/ban`, { method: 'POST', body: { banned: true, reason } });
              toast('已封禁');
              await loadUsers();
            } catch (err) {
              toast(err.message || '操作失败', 'err');
            }
          }
        },
      }, u.banned ? '解封' : '封禁'));
    }
    if (btns.childNodes.length) card.appendChild(btns);
    box.appendChild(card);
  }
  clear($('userPager'));
  const pages = Math.max(1, Math.ceil(state.totalUsers / 30));
  if (pages > 1) {
    const mk = (label, page, disabled) =>
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm', disabled, onclick: () => { state.usersPage = page; loadUsers(); } }, label);
    $('userPager').append(mk('← 上一页', state.usersPage - 1, state.usersPage <= 1), el('span', { class: 'pm-pageinfo', text: `第 ${state.usersPage} / ${pages} 页 · 共 ${state.totalUsers} 人` }), mk('下一页 →', state.usersPage + 1, state.usersPage >= pages));
  }
}

// ---------------- 审计日志 ----------------
async function loadAudit() {
  const box = $('auditList');
  skeletonRows(box, 5);
  try {
    const data = await api('/admin/audit?limit=150');
    clear(box);
    const items = data.items || [];
    if (!items.length) {
      box.appendChild(el('p', { class: 'pm-hint', text: '暂无审计记录。' }));
      return;
    }
    for (const a of items) {
      const card = el('div', { class: 'pm-mini-card pm-auditcard' });
      card.appendChild(el('div', { class: 'pm-mini-head' }, el('strong', { text: a.action }), el('span', { class: 'pm-hint', text: fmtTime(a.created_at) })));
      card.appendChild(el('div', { class: 'pm-card-meta', text: `${a.actor_username ? '@' + a.actor_username : '系统'} · ${a.target_type || '-'}:${a.target_id || '-'}${a.detail ? ' · ' + a.detail : ''}` }));
      box.appendChild(card);
    }
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

// ---------------- 交互绑定 ----------------
document.querySelectorAll('.pm-actab').forEach((b) => {
  b.addEventListener('click', () => {
    state.tab = b.dataset.actab;
    document.querySelectorAll('.pm-actab').forEach((x) => x.classList.toggle('on', x === b));
    $('tabPlugins').hidden = state.tab !== 'plugins';
    $('tabUsers').hidden = state.tab !== 'users';
    $('tabAudit').hidden = state.tab !== 'audit';
    if (state.tab === 'users') loadUsers();
    if (state.tab === 'audit') loadAudit();
  });
});
document.querySelectorAll('#statusChips .pm-chip').forEach((c) => {
  c.addEventListener('click', () => {
    state.status = c.dataset.status || '';
    state.q = $('adminSearchInput').value.trim();
    document.querySelectorAll('#statusChips .pm-chip').forEach((x) => x.classList.toggle('on', x === c));
    loadPlugins();
  });
});
$('adminSearchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  state.q = $('adminSearchInput').value.trim();
  loadPlugins();
});
$('userSearchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  state.usersQ = $('userSearchInput').value.trim();
  state.usersPage = 1;
  loadUsers();
});

async function init() {
  try {
    let meData;
    try {
      meData = await api('/auth/me');
    } catch {
      meData = { user: null };
    }
    state.me = meData.user || null;
    renderAuthArea();
    if (!state.me) {
      gate('需要管理员登录', '审核台仅对管理员开放。请先使用管理员账号登录插件集市。', '去登录 →', '/PM/#login');
      return;
    }
    if ((ROLE_RANK[state.me.role] || 0) < ROLE_RANK.admin) {
      gate('权限不足', '当前账号不是管理员，无法访问审核台。', '返回插件集市', '/PM/');
      return;
    }
    $('gateBox').hidden = true;
    $('adminApp').hidden = false;
    $('whoami').textContent = `当前登录：${state.me.displayName || state.me.username}（@${state.me.username}）· ${roleLabel(state.me.role)}`;
    $('roleLegend').textContent =
      state.me.role === 'security_admin'
        ? '你是安全策略管理员（系统唯一核心管理员）：可授予他人超级管理员 / 管理员，审核插件、封禁用户。'
        : state.me.role === 'super_admin'
          ? '超级管理员：可审核 / 上下架插件、封禁用户。'
          : '管理员：可审核 / 上下架插件、查看审计日志。';
    await Promise.all([loadOverview(), loadPlugins()]);
  } catch (err) {
    gate('审核台加载失败', err.message || String(err), '返回插件集市', '/PM/');
  }
}

init();
