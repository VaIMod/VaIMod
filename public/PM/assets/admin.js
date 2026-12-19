import {
  api,
  el,
  clear,
  fmtTime,
  fmtSize,
  roleLabel,
  statusLabel,
  toast,
  safeImage,
  pluginLogoNode,
  pluginCoverNode,
  medalNode,
  MEDAL_COLORS,
  MEDAL_COLOR_LABELS,
  initialsOf,
} from './common.js';

const $ = (id) => document.getElementById(id);

const ROLE_RANK = { developer: 1, admin: 2, super_admin: 3, security_admin: 4 };

const PAGES = {
  dashboard: { title: '概览', sub: '站点运行状况与近期动态' },
  plugins: { title: '插件审核', sub: '审核新插件与版本更新，管理上下线' },
  users: { title: '用户管理', sub: '角色、封禁与勋章' },
  medals: { title: '勋章管理', sub: '定义与维护用户勋章' },
  audit: { title: '审计日志', sub: '后台敏感操作记录' },
};

const ACTION_LABELS = {
  'plugin.approve': '通过插件审核',
  'plugin.reject': '驳回插件',
  'plugin.offline': '下架插件',
  'plugin.online': '重新上架插件',
  'plugin.submit': '提交插件',
  'plugin.update': '更新插件',
  'plugin.delete': '删除插件',
  'user.role': '调整用户角色',
  'user.ban': '封禁用户',
  'user.unban': '解除封禁',
  'medal.create': '新建勋章',
  'medal.update': '编辑勋章',
  'medal.delete': '删除勋章',
  'medal.grant': '授予勋章',
  'medal.revoke': '撤销勋章',
  'auth.register': '注册账号',
  'auth.login': '登录',
  'auth.logout': '退出登录',
  'auth.login_fail': '登录失败',
  'auth.login_banned': '封禁账号尝试登录',
  'auth.profile_update': '更新资料',
  'auth.password_change': '修改密码',
  'auth.device_approve': '授权客户端登录',
  'auth.device_deny': '拒绝客户端授权',
  'auth.session_revoke': '下线登录设备',
  'auth.sessions_revoke': '批量下线设备',
};

const ICONS = {
  users:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3.2 20a5.8 5.8 0 0 1 11.6 0"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M17.4 14.6A5.4 5.4 0 0 1 20.8 20"/></svg>',
  box:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 4.5 7.4v9.2L12 20.8l7.5-4.2V7.4L12 3.2Z"/><path d="M4.8 7.5 12 11.6l7.2-4.1M12 11.6v8.9"/></svg>',
  clock:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  download:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10"/><path d="m8 10.5 4 4 4-4"/><path d="M5 19.5h14"/></svg>',
  shield:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 5.8v5.4c0 4.3 2.9 7.6 7 9.8 4.1-2.2 7-5.5 7-9.8V5.8L12 3Z"/><path d="M9 12h6"/></svg>',
  medal:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="5"/><path d="M8.5 13.5 7 21l5-2.5L17 21l-1.5-7.5"/></svg>',
};

const state = {
  me: null,
  page: 'dashboard',
  status: '',
  q: '',
  plugins: [],
  users: [],
  usersQ: '',
  usersPage: 1,
  totalUsers: 0,
  medals: [],
  colors: MEDAL_COLORS.slice(),
  auditKind: '',
  detailUser: null,
  medalColor: 'blue',
};

const myRank = () => (state.me ? ROLE_RANK[state.me.role] || 0 : 0);
const canManageRoles = () => myRank() >= ROLE_RANK.super_admin;
const canManageMedals = () => myRank() >= ROLE_RANK.super_admin;
const canGrantMedals = () => myRank() >= ROLE_RANK.admin;

function svgBox(name, cls = 'ac-stat-ic') {
  const box = el('span', { class: cls, 'aria-hidden': 'true' });
  box.innerHTML = ICONS[name] || ICONS.box;
  return box;
}

function avatarNode(user, size = 32) {
  const box = el('span', { class: 'pm-avatar', style: `width:${size}px;height:${size}px` });
  const src = safeImage(user && user.avatar);
  if (src) box.appendChild(el('img', { src, alt: '' }));
  else box.textContent = initialsOf((user && (user.displayName || user.username)) || '?');
  return box;
}

function renderAuthArea() {
  const box = $('authArea');
  clear(box);
  if (!state.me) {
    box.appendChild(el('a', { class: 'pm-btn pm-btn-primary pm-btn-sm', href: '/PM/#login' }, '登录'));
    return;
  }
  const av = el('span', { class: 'pm-userbtn' });
  const src = safeImage(state.me.avatar);
  if (src) av.appendChild(el('img', { src, alt: '' }));
  else av.appendChild(el('span', { class: 'pm-avatar-fallback', text: initialsOf(state.me.displayName || state.me.username) }));
  av.append(
    el('span', { class: 'pm-userbtn-name', text: state.me.displayName || state.me.username }),
    el('span', { class: 'pm-rolebadge', text: roleLabel(state.me.role) }),
  );
  box.append(av, el('button', { type: 'button', class: 'pm-btn pm-btn-ghost pm-btn-sm', onclick: logout }, '退出'));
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
  $('acShell').classList.add('ac-gated');
}

function closeMobileNav() {
  $('acShell').classList.remove('mobile-open');
  $('acBackdrop').hidden = true;
}

function setPage(name) {
  if (!PAGES[name]) name = 'dashboard';
  state.page = name;
  document.querySelectorAll('.ac-navitem[data-nav]').forEach((b) => {
    b.classList.toggle('on', b.dataset.nav === name);
  });
  document.querySelectorAll('.ac-page').forEach((s) => {
    s.hidden = s.id !== 'page-' + name;
  });
  $('acPageTitle').textContent = PAGES[name].title;
  $('acPageSub').textContent = PAGES[name].sub;
  try {
    history.replaceState(null, '', '#' + name);
  } catch {
    /* ignore */
  }
  closeMobileNav();
  if (name === 'dashboard') loadOverview();
  else if (name === 'plugins') loadPlugins();
  else if (name === 'users') loadUsers();
  else if (name === 'medals') loadMedals();
  else if (name === 'audit') loadAudit();
}

function fmtDate(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('zh-CN');
}

function skeletonLines(container, n = 4) {
  clear(container);
  for (let i = 0; i < n; i++) {
    container.appendChild(
      el('div', { class: 'pm-mini-card pm-skel', 'aria-hidden': 'true' },
        el('div', { class: 'pm-skel pm-skel-line' }),
        el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
      ),
    );
  }
}

// ---------------- 概览 ----------------

function renderStats(s) {
  const box = $('statsGrid');
  clear(box);
  const cards = [
    { label: '注册用户', value: s.users, icon: 'users', tone: 'blue' },
    { label: '已上线插件', value: s.live, icon: 'box', tone: 'green' },
    { label: '待审核插件', value: s.pending, icon: 'clock', tone: 'amber' },
    { label: '累计下载', value: s.downloads, icon: 'download', tone: 'cyan' },
    { label: '已封禁账号', value: s.banned, icon: 'shield', tone: 'red' },
    { label: '勋章数量', value: s.medals, icon: 'medal', tone: 'purple' },
  ];
  for (const c of cards) {
    box.appendChild(
      el('div', { class: 'ac-stat' },
        svgBox(c.icon, `ac-stat-ic ac-tone-${c.tone}`),
        el('div', { class: 'ac-stat-text' },
          el('div', { class: 'ac-stat-n', text: String(c.value ?? 0) }),
          el('div', { class: 'ac-stat-l', text: c.label }),
        ),
      ),
    );
  }
}

function renderTrend(trend) {
  const box = $('trendChart');
  clear(box);
  if (!trend.length) {
    box.appendChild(el('span', { class: 'pm-hint', text: '暂无趋势数据' }));
    return;
  }
  let max = 1;
  for (const d of trend) max = Math.max(max, d.users || 0, d.plugins || 0);
  const days = Math.max(1, trend.length - 1);
  trend.forEach((d, i) => {
    const showLabel = trend.length <= 8 || i % Math.ceil(trend.length / 7) === 0 || i === trend.length - 1;
    const u = Math.max(0, Number(d.users || 0));
    const p = Math.max(0, Number(d.plugins || 0));
    const stack = el('div', { class: 'ac-bar-stack' });
    stack.append(
      el('span', {
        class: 'ac-bar ac-bar-users',
        style: `height:${u ? Math.max(4, (u / max) * 100) : 2}%`,
        title: `${d.date} 注册用户 ${u}`,
      }),
      el('span', {
        class: 'ac-bar ac-bar-plugins',
        style: `height:${p ? Math.max(4, (p / max) * 100) : 2}%`,
        title: `${d.date} 插件投稿 ${p}`,
      }),
    );
    box.appendChild(
      el('div', { class: 'ac-bar-col' },
        stack,
        el('span', { class: 'ac-bar-day', text: showLabel ? d.date.slice(5).replace('-', '/') : '' }),
      ),
    );
  });
  void days;
}

function feedItem(a) {
  return el('div', { class: 'ac-feed-item' },
    el('span', { class: 'ac-feed-dot', 'aria-hidden': 'true' }),
    el('div', { class: 'ac-feed-main' },
      el('div', { class: 'ac-feed-title', text: ACTION_LABELS[a.action] || a.action }),
      el('div', { class: 'ac-feed-meta', text: `${a.actor_username ? '@' + a.actor_username : '系统'}${a.detail ? ' · ' + a.detail : ''}` }),
    ),
    el('span', { class: 'ac-feed-time', text: fmtTime(a.created_at) }),
  );
}

function renderRecent(items) {
  const box = $('recentAudit');
  clear(box);
  if (!items.length) {
    box.appendChild(el('p', { class: 'pm-hint', text: '暂无操作记录' }));
    return;
  }
  items.forEach((a) => box.appendChild(feedItem(a)));
}

function renderPending(list) {
  const box = $('pendingPlugins');
  clear(box);
  if (!list.length) {
    box.appendChild(el('p', { class: 'pm-hint', text: '当前没有待审核的插件。' }));
    return;
  }
  for (const p of list) {
    box.appendChild(
      el('div', { class: 'ac-quick-item' },
        el('div', { class: 'ac-quick-text' },
          el('strong', { text: p.name }),
          el('span', { class: 'ac-hint', text: `v${p.version} · @${p.owner_username} · ${fmtTime(p.updated_at)}` }),
        ),
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => openReview(p.id) }, '审核'),
      ),
    );
  }
}

async function loadOverview() {
  if (!$('statsGrid').children.length) {
    clear($('statsGrid'));
    for (let i = 0; i < 6; i++) $('statsGrid').appendChild(el('div', { class: 'ac-stat pm-skel', 'aria-hidden': 'true' }));
  }
  try {
    const data = await api('/admin/overview');
    renderStats(data.stats || {});
    renderTrend(data.trend || []);
    renderRecent(data.recent || []);
    renderPending(data.pendingPlugins || []);
    const badge = $('navPending');
    const pending = Number((data.stats && data.stats.pending) || 0);
    badge.hidden = pending === 0;
    badge.textContent = String(pending);
  } catch (err) {
    toast(`概览加载失败：${err.message || err}`, 'err');
  }
}

// ---------------- 插件审核 ----------------

async function loadPlugins() {
  const box = $('adminPluginList');
  skeletonLines(box, 5);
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
    box.appendChild(
      el('div', { class: 'ac-empty' },
        el('p', { text: '当前筛选条件下没有插件' }),
      ),
    );
    return;
  }
  for (const p of state.plugins) {
    const card = el('div', { class: 'pm-mini-card' });
    const head = el('div', { class: 'pm-mini-head' });
    head.append(
      el('span', { class: 'pm-admin-title' }, pluginLogoNode(p, 'pm-icon-sm'), el('strong', { text: p.name })),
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
    btns.appendChild(
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => openReview(p.id) }, p.status === 'pending' ? '审核' : '查看 / 管理'),
    );
    if (p.liveVersion) {
      btns.appendChild(
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => copy(`https://vaimod.pages.dev/PM/api/plugins/${encodeURIComponent(p.slug)}/plugin.js`) }, '复制 URL'),
      );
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
  skeletonLines(box, 3);
  if (!dlg.open) dlg.showModal();
  try {
    const data = await api('/admin/plugins/' + encodeURIComponent(id));
    const p = data.plugin;
    clear(box);
    const cover = pluginCoverNode(p, 'pm-cover pm-cover-detail');
    if (cover) box.appendChild(cover);
    const head = el('div', { class: 'pm-mini-head' });
    head.append(
      el('h2', { class: 'pm-admin-h2' }, pluginLogoNode(p, 'pm-icon-sm'), el('span', { text: p.name })),
      el('span', { class: `pm-badge pm-badge-${p.status}`, text: statusLabel(p.status) }),
    );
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
    } else if (scan.warnings && scan.warnings.length) {
      scanBox.appendChild(el('p', { class: 'pm-hint', text: '未命中高危规则。' }));
      scanBox.appendChild(el('p', { class: 'pm-reject', text: `需人工核对：${scan.warnings.join('；')}` }));
    } else {
      scanBox.appendChild(el('p', { class: 'pm-hint', text: '未命中高危规则，无风险提示。' }));
    }
    box.appendChild(scanBox);

    box.appendChild(el('h3', { class: 'pm-detail-sub', text: '源码预览（' + fmtSize(new TextEncoder().encode(p.code || '').length) + '）' }));
    box.appendChild(el('pre', { class: 'pm-code', text: p.code || '' }));

    const noteLabel = el('label', { class: 'pm-field' }, el('span', { text: '审核备注（驳回 / 下架时必填）' }));
    const note = el('textarea', { rows: '2', maxlength: '500', placeholder: '填写驳回或下架原因' });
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

// ---------------- 用户管理 ----------------

async function loadUsers() {
  const box = $('userList');
  clear(box);
  box.appendChild(
    el('div', { class: 'ac-tr ac-th' },
      el('span', { text: '用户' }),
      el('span', { text: '角色' }),
      el('span', { text: '勋章' }),
      el('span', { text: '状态' }),
      el('span', { text: '注册时间' }),
      el('span', { class: 'ac-cell ac-right', text: '操作' }),
    ),
  );
  for (let i = 0; i < 4; i++) {
    box.appendChild(
      el('div', { class: 'ac-tr', 'aria-hidden': 'true' },
        el('div', { class: 'pm-skel pm-skel-line', style: 'height:30px;width:70%' }),
        el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
        el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
      ),
    );
  }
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
  box.appendChild(
    el('div', { class: 'ac-tr ac-th' },
      el('span', { text: '用户' }),
      el('span', { text: '角色' }),
      el('span', { text: '勋章' }),
      el('span', { text: '状态' }),
      el('span', { text: '注册时间' }),
      el('span', { class: 'ac-cell ac-right', text: '操作' }),
    ),
  );
  if (!state.users.length) {
    box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: '没有找到匹配的用户' })));
  }
  for (const u of state.users) {
    const userCell = el('div', { class: 'ac-user-cell' },
      avatarNode(u, 32),
      el('div', { class: 'ac-user-text' },
        el('strong', { text: u.displayName || u.username }),
        el('span', { text: `@${u.username} · ${u.email}` }),
      ),
    );
    const medalCell = el('div', { class: 'ac-cell' });
    const medals = u.medals || [];
    if (medals.length) {
      for (const m of medals.slice(0, 3)) medalCell.appendChild(medalNode(m));
      if (medals.length > 3) medalCell.appendChild(el('span', { class: 'pm-medal-more', text: `+${medals.length - 3}` }));
    } else {
      medalCell.appendChild(el('span', { class: 'pm-hint', text: '—' }));
    }
    const row = el('div', { class: 'ac-tr' },
      userCell,
      el('div', { class: 'ac-cell' }, el('span', { class: `pm-badge pm-badge-role-${u.role}`, text: roleLabel(u.role) })),
      medalCell,
      el('div', { class: 'ac-cell' },
        u.banned
          ? el('span', { class: 'pm-badge ac-badge-banned', text: '已封禁' })
          : el('span', { class: 'pm-badge pm-badge-published', text: '正常' }),
      ),
      el('div', { class: 'ac-cell' }, el('span', { class: 'ac-ellipsis pm-hint', text: fmtDate(u.createdAt) })),
      el('div', { class: 'ac-cell ac-right' },
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => openUser(u) }, '管理'),
      ),
    );
    box.appendChild(row);
  }
  clear($('userPager'));
  const pages = Math.max(1, Math.ceil(state.totalUsers / 30));
  if (pages > 1) {
    const mk = (label, page, disabled) =>
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm', disabled, onclick: () => { state.usersPage = page; loadUsers(); } }, label);
    $('userPager').append(
      mk('上一页', state.usersPage - 1, state.usersPage <= 1),
      el('span', { class: 'pm-pageinfo', text: `第 ${state.usersPage} / ${pages} 页 · 共 ${state.totalUsers} 人` }),
      mk('下一页', state.usersPage + 1, state.usersPage >= pages),
    );
  }
}

function canEditRole(u) {
  const me = state.me;
  if (!me || !u) return false;
  if (u.id === me.id || u.role === 'security_admin') return false;
  if (me.role === 'security_admin') return true;
  if (me.role === 'super_admin') return ROLE_RANK[u.role] < ROLE_RANK.super_admin;
  return false;
}

function roleChoices(u) {
  const me = state.me;
  if (!me) return [];
  if (me.role === 'security_admin') return ['developer', 'admin', 'super_admin'];
  return ['developer', 'admin'];
}

function canBanUser(u) {
  const me = state.me;
  if (!me || !u) return false;
  if (!canManageRoles()) return false;
  if (u.id === me.id || u.role === 'security_admin') return false;
  if (u.role === 'super_admin' && me.role !== 'security_admin') return false;
  return true;
}

async function openUser(u) {
  state.detailUser = u;
  renderUserDialog();
  const dlg = $('userDialog');
  if (!dlg.open) dlg.showModal();
  if (!state.medals.length) {
    try {
      const data = await api('/admin/medals');
      state.medals = data.items || [];
      if (state.detailUser === u) renderUserDialog();
    } catch {
      /* 勋章列表加载失败时保留当前对话框内容 */
    }
  }
}

async function refreshUsersQuietly() {
  try {
    const params = new URLSearchParams();
    params.set('page', String(state.usersPage));
    if (state.usersQ) params.set('q', state.usersQ);
    const data = await api('/admin/users?' + params.toString());
    state.users = data.items || [];
    state.totalUsers = data.total || 0;
    renderUsers();
  } catch {
    /* ignore */
  }
}

function renderUserDialog() {
  const box = $('userDetail');
  clear(box);
  const u = state.detailUser;
  if (!u) return;

  const head = el('div', { class: 'ac-ud-head' });
  head.append(
    avatarNode(u, 48),
    el('div', {},
      el('div', { class: 'ac-ud-name' },
        el('span', { text: u.displayName || u.username }),
        el('span', { class: `pm-badge pm-badge-role-${u.role}`, text: roleLabel(u.role) }),
        u.banned ? el('span', { class: 'pm-badge ac-badge-banned', text: '已封禁' }) : el('span', { class: 'pm-badge pm-badge-published', text: '正常' }),
      ),
      el('div', { class: 'ac-ud-meta', text: `@${u.username} · ${u.email} · 加入于 ${fmtTime(u.createdAt)} · 最近登录 ${u.lastLoginAt ? fmtTime(u.lastLoginAt) : '从未'}` }),
      el('div', { class: 'ac-ud-meta', text: `用户 ID：${u.id} · 投稿插件 ${u.pluginCount || 0} 个` }),
    ),
  );
  box.appendChild(head);

  const grid = el('div', { class: 'ac-ud-grid' });

  const roleBox = el('div', { class: 'ac-ud-box' });
  roleBox.appendChild(el('h4', { text: '角色与权限' }));
  if (canEditRole(u)) {
    const sel = el('select', { class: 'pm-select', 'aria-label': '目标角色' });
    for (const val of roleChoices(u)) {
      const opt = el('option', { value: val, text: roleLabel(val) });
      if (u.role === val) opt.selected = true;
      sel.appendChild(opt);
    }
    const save = el('button', {
      type: 'button',
      class: 'pm-btn pm-btn-sm pm-btn-primary',
      onclick: async () => {
        if (sel.value === u.role) {
          toast('角色没有变化');
          return;
        }
        if (!confirm(`将 @${u.username} 的角色改为「${roleLabel(sel.value)}」？该用户现有会话会全部下线。`)) return;
        save.disabled = true;
        try {
          const data = await api(`/admin/users/${encodeURIComponent(u.id)}/role`, { method: 'POST', body: { role: sel.value } });
          Object.assign(u, data.user);
          toast(`已将 @${u.username} 设为${roleLabel(u.role)}`);
          renderUserDialog();
          refreshUsersQuietly();
        } catch (err) {
          toast(err.message || '操作失败', 'err');
        } finally {
          save.disabled = false;
        }
      },
    }, '保存角色');
    roleBox.append(el('div', { class: 'ac-ud-row' }, sel, save));
    roleBox.appendChild(
      el('div', { class: 'ac-ud-note', text: state.me.role === 'security_admin' ? '安全策略管理员可授予管理员与超级管理员。' : '超级管理员可授予或收回管理员角色；授予超级管理员需由安全策略管理员操作。' }),
    );
  } else {
    let reason = '当前账号没有调整该用户角色的权限。';
    if (u.id === state.me.id) reason = '不能修改自己的角色。';
    else if (u.role === 'security_admin') reason = '安全策略管理员为系统唯一核心管理员，角色不可变更。';
    else if (u.role === 'super_admin' && state.me.role !== 'security_admin') reason = '仅安全策略管理员可调整超级管理员的角色。';
    else if (!canManageRoles()) reason = '调整角色需要超级管理员及以上权限。';
    roleBox.appendChild(el('div', { class: 'ac-ud-note', text: reason }));
  }
  grid.appendChild(roleBox);

  const banBox = el('div', { class: 'ac-ud-box' });
  banBox.appendChild(el('h4', { text: '封禁状态' }));
  if (u.banned) {
    banBox.appendChild(el('div', { class: 'ac-ud-note', text: `封禁原因：${u.banReason || '未填写'}` }));
    if (canBanUser(u)) {
      const unbanBtn = el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm',
        onclick: async () => {
          if (!confirm(`解除 @${u.username} 的封禁？`)) return;
          unbanBtn.disabled = true;
          try {
            const data = await api(`/admin/users/${encodeURIComponent(u.id)}/ban`, { method: 'POST', body: { banned: false } });
            Object.assign(u, data.user);
            toast('已解除封禁');
            renderUserDialog();
            refreshUsersQuietly();
          } catch (err) {
            toast(err.message || '操作失败', 'err');
          } finally {
            unbanBtn.disabled = false;
          }
        },
      }, '解除封禁');
      banBox.appendChild(el('div', { class: 'ac-ud-row' }, unbanBtn));
    } else {
      banBox.appendChild(el('div', { class: 'ac-ud-note', text: '当前账号无权解除该账号的封禁。' }));
    }
  } else if (canBanUser(u)) {
    const reasonInput = el('input', { maxlength: '200', placeholder: '封禁原因（登录时会展示给该用户）', 'aria-label': '封禁原因' });
    const banBtn = el('button', {
      type: 'button',
      class: 'pm-btn pm-btn-sm pm-btn-danger',
      onclick: async () => {
        const reason = reasonInput.value.trim() || '违反社区规范';
        if (!confirm(`封禁 @${u.username}？原因：${reason}`)) return;
        banBtn.disabled = true;
        try {
          const data = await api(`/admin/users/${encodeURIComponent(u.id)}/ban`, { method: 'POST', body: { banned: true, reason } });
          Object.assign(u, data.user);
          toast('已封禁');
          renderUserDialog();
          refreshUsersQuietly();
        } catch (err) {
          toast(err.message || '操作失败', 'err');
        } finally {
          banBtn.disabled = false;
        }
      },
    }, '封禁账号');
    banBox.append(reasonInput, el('div', { class: 'ac-ud-row' }, banBtn));
    banBox.appendChild(el('div', { class: 'ac-ud-note', text: '封禁后该用户所有会话立即失效，登录时会看到此处填写的原因。' }));
  } else {
    banBox.appendChild(el('div', { class: 'ac-ud-note', text: canManageRoles() ? '当前账号不能封禁该用户。' : '封禁与解封需要超级管理员及以上权限。' }));
  }
  grid.appendChild(banBox);

  const medalBox = el('div', { class: 'ac-ud-box span2' });
  medalBox.appendChild(el('h4', { text: '勋章' }));
  const own = el('div', { class: 'ac-medal-own' });
  const owned = u.medals || [];
  if (!owned.length) {
    own.appendChild(el('span', { class: 'pm-hint', text: '该用户暂未获得勋章' }));
  }
  const ownedIds = new Set(owned.map((m) => m.id));
  for (const m of owned) {
    const wrap = el('span', { class: 'ac-medal-own-item' }, medalNode(m));
    if (canGrantMedals()) {
      wrap.appendChild(
        el('button', {
          type: 'button',
          title: `撤销「${m.name}」`,
          'aria-label': `撤销 ${m.name}`,
          onclick: async () => {
            if (!confirm(`撤销 @${u.username} 的「${m.name}」勋章？`)) return;
            try {
              const data = await api(`/admin/users/${encodeURIComponent(u.id)}/medals`, { method: 'POST', body: { action: 'revoke', medalId: m.id } });
              u.medals = data.medals || [];
              toast('已撤销勋章');
              renderUserDialog();
              refreshUsersQuietly();
            } catch (err) {
              toast(err.message || '操作失败', 'err');
            }
          },
        }, '×'),
      );
    }
    own.appendChild(wrap);
  }
  medalBox.appendChild(own);

  if (canGrantMedals()) {
    const available = state.medals.filter((m) => !ownedIds.has(m.id));
    if (!state.medals.length) {
      medalBox.appendChild(el('div', { class: 'ac-ud-note', text: '还没有创建任何勋章，请先到「勋章管理」中新建。' }));
    } else if (!available.length) {
      medalBox.appendChild(el('div', { class: 'ac-ud-note', text: '该用户已拥有全部勋章。' }));
    } else {
      const sel = el('select', { class: 'pm-select', 'aria-label': '选择要授予的勋章' });
      for (const m of available) sel.appendChild(el('option', { value: m.id, text: m.name }));
      const noteInput = el('input', { maxlength: '100', placeholder: '授予说明（可选）', 'aria-label': '授予说明' });
      const grantBtn = el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-primary',
        onclick: async () => {
          grantBtn.disabled = true;
          try {
            const data = await api(`/admin/users/${encodeURIComponent(u.id)}/medals`, {
              method: 'POST',
              body: { action: 'grant', medalId: sel.value, note: noteInput.value.trim() },
            });
            u.medals = data.medals || [];
            toast('已授予勋章');
            renderUserDialog();
            refreshUsersQuietly();
          } catch (err) {
            toast(err.message || '操作失败', 'err');
          } finally {
            grantBtn.disabled = false;
          }
        },
      }, '授予勋章');
      medalBox.append(el('div', { class: 'ac-ud-row' }, sel, noteInput, grantBtn));
    }
  } else {
    medalBox.appendChild(el('div', { class: 'ac-ud-note', text: '授予或撤销勋章需要管理员及以上权限。' }));
  }
  grid.appendChild(medalBox);

  box.appendChild(grid);
}

// ---------------- 勋章管理 ----------------

async function loadMedals() {
  const box = $('medalList');
  skeletonLines(box, 3);
  try {
    const data = await api('/admin/medals');
    state.medals = data.items || [];
    if (Array.isArray(data.colors) && data.colors.length) state.colors = data.colors;
    renderMedals();
    renderMedalColors();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

function renderMedals() {
  const box = $('medalList');
  clear(box);
  const manage = canManageMedals();
  $('newMedalBtn').hidden = !manage;
  $('medalHint').textContent = manage
    ? '勋章会展示在用户的个人主页与资料卡中，可在用户管理中授予或撤销。'
    : '当前角色可以在用户管理中授予或撤销已有勋章；创建与编辑勋章需要超级管理员及以上权限。';
  if (!state.medals.length) {
    box.appendChild(
      el('div', { class: 'ac-empty', style: 'grid-column:1/-1' },
        el('p', { text: '还没有勋章' }),
        manage ? el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => openMedalDialog(null) }, '新建第一个勋章') : null,
      ),
    );
    return;
  }
  for (const m of state.medals) {
    const card = el('div', { class: 'ac-medal-card' });
    card.appendChild(el('div', { class: 'ac-medal-preview' }, medalNode(m)));
    card.appendChild(el('div', { class: 'ac-medal-name', text: m.name }));
    card.appendChild(el('div', { class: 'ac-medal-desc', text: m.description || '暂无说明' }));
    const meta = el('div', { class: 'ac-medal-meta' },
      el('span', { text: `已授予 ${m.grantedCount || 0} 人` }),
      el('span', { text: `排序 ${m.sort} · ${MEDAL_COLOR_LABELS[m.color] || m.color}` }),
    );
    card.appendChild(meta);
    if (manage) {
      const btns = el('div', { class: 'ac-medal-btns' });
      btns.append(
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => openMedalDialog(m) }, '编辑'),
        el('button', {
          type: 'button',
          class: 'pm-btn pm-btn-sm pm-btn-danger',
          onclick: async () => {
            const tip = m.grantedCount
              ? `删除勋章「${m.name}」？已授予的 ${m.grantedCount} 条记录会一并移除，且无法恢复。`
              : `删除勋章「${m.name}」？`;
            if (!confirm(tip)) return;
            try {
              await api('/admin/medals/' + encodeURIComponent(m.id), { method: 'DELETE' });
              toast('勋章已删除');
              await loadMedals();
            } catch (err) {
              toast(err.message || '删除失败', 'err');
            }
          },
        }, '删除'),
      );
      card.appendChild(btns);
    }
    box.appendChild(card);
  }
}

function renderMedalColors() {
  const box = $('medalColors');
  if (!box) return;
  clear(box);
  for (const c of state.colors) {
    const label = el('label', { class: 'ac-color-opt' + (state.medalColor === c ? ' on' : '') });
    const input = el('input', { type: 'radio', name: 'color', value: c });
    if (state.medalColor === c) input.checked = true;
    input.addEventListener('change', () => {
      state.medalColor = c;
      box.querySelectorAll('.ac-color-opt').forEach((x) => x.classList.toggle('on', x.contains(input) ? input.checked : false));
    });
    label.append(input, el('span', { class: `ac-color-dot ac-tone-dot-${c}` }), el('span', { text: MEDAL_COLOR_LABELS[c] || c }));
    box.appendChild(label);
  }
}

function openMedalDialog(medal) {
  const form = $('medalForm');
  form.reset();
  $('medalFormMsg').hidden = true;
  form.elements.id.value = medal ? medal.id : '';
  $('medalDialogTitle').textContent = medal ? `编辑勋章：${medal.name}` : '新建勋章';
  form.elements.name.value = medal ? medal.name : '';
  form.elements.description.value = medal ? medal.description || '' : '';
  form.elements.glyph.value = medal ? medal.glyph || '' : '';
  form.elements.sort.value = medal ? String(medal.sort || 0) : '0';
  state.medalColor = medal && state.colors.includes(medal.color) ? medal.color : state.colors[0] || 'blue';
  renderMedalColors();
  const dlg = $('medalDialog');
  if (!dlg.open) dlg.showModal();
}

async function submitMedal(e) {
  e.preventDefault();
  const form = $('medalForm');
  const msg = $('medalFormMsg');
  msg.hidden = true;
  const id = form.elements.id.value;
  const body = {
    name: form.elements.name.value.trim(),
    description: form.elements.description.value.trim(),
    color: state.medalColor,
    glyph: form.elements.glyph.value.trim(),
    sort: Number(form.elements.sort.value || 0),
  };
  const btn = $('medalSaveBtn');
  btn.disabled = true;
  try {
    if (id) await api('/admin/medals/' + encodeURIComponent(id), { method: 'PATCH', body });
    else await api('/admin/medals', { method: 'POST', body });
    toast(id ? '勋章已更新' : '勋章已创建');
    $('medalDialog').close();
    await loadMedals();
  } catch (err) {
    msg.hidden = false;
    msg.textContent = err.message || '保存失败';
  } finally {
    btn.disabled = false;
  }
}

// ---------------- 审计日志 ----------------

async function loadAudit() {
  const box = $('auditList');
  clear(box);
  box.appendChild(el('div', { class: 'ac-tr ac-th' }, el('span', { text: '时间' }), el('span', { text: '操作' }), el('span', { text: '操作者' }), el('span', { text: '详情' })));
  for (let i = 0; i < 4; i++) {
    box.appendChild(el('div', { class: 'ac-tr', 'aria-hidden': 'true' },
      el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
      el('div', { class: 'pm-skel pm-skel-line' }),
      el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
    ));
  }
  try {
    const params = new URLSearchParams();
    params.set('limit', '150');
    if (state.auditKind) params.set('kind', state.auditKind);
    const data = await api('/admin/audit?' + params.toString());
    const items = data.items || [];
    clear(box);
    box.appendChild(el('div', { class: 'ac-tr ac-th' }, el('span', { text: '时间' }), el('span', { text: '操作' }), el('span', { text: '操作者' }), el('span', { text: '详情' })));
    if (!items.length) {
      box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: '暂无审计记录' })));
      return;
    }
    for (const a of items) {
      box.appendChild(
        el('div', { class: 'ac-tr' },
          el('div', { class: 'ac-cell' }, el('span', { class: 'ac-ellipsis pm-hint', text: fmtTime(a.created_at) })),
          el('div', { class: 'ac-cell' },
            el('span', { class: 'pm-badge', text: ACTION_LABELS[a.action] || a.action }),
          ),
          el('div', { class: 'ac-cell' }, el('span', { class: 'ac-ellipsis', text: a.actor_username ? '@' + a.actor_username : '系统' })),
          el('div', { class: 'ac-cell' },
            el('span', { class: 'pm-hint', style: 'overflow-wrap:anywhere', text: `${a.target_type || '-'}:${a.target_id || '-'}${a.detail ? ' · ' + a.detail : ''}` }),
          ),
        ),
      );
    }
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

// ---------------- 事件绑定 ----------------

$('yr').textContent = String(new Date().getFullYear());

document.querySelectorAll('.ac-navitem[data-nav]').forEach((b) => {
  b.addEventListener('click', () => setPage(b.dataset.nav));
});
$('goAudit').addEventListener('click', () => setPage('audit'));
$('goPending').addEventListener('click', () => {
  state.status = 'pending';
  document.querySelectorAll('#statusChips .pm-chip').forEach((x) => x.classList.toggle('on', x.dataset.status === 'pending'));
  setPage('plugins');
});

$('acCollapse').addEventListener('click', () => {
  const shell = $('acShell');
  const collapsed = shell.classList.toggle('collapsed');
  try {
    localStorage.setItem('vaimod_ac_collapsed', collapsed ? '1' : '0');
  } catch {
    /* ignore */
  }
});
$('acMenu').addEventListener('click', () => {
  const shell = $('acShell');
  const open = shell.classList.toggle('mobile-open');
  $('acBackdrop').hidden = !open;
});
$('acBackdrop').addEventListener('click', closeMobileNav);

$('reviewClose').addEventListener('click', () => $('reviewDialog').close());
$('reviewDialog').addEventListener('click', (e) => {
  if (e.target === $('reviewDialog')) $('reviewDialog').close();
});
$('userClose').addEventListener('click', () => $('userDialog').close());
$('userDialog').addEventListener('click', (e) => {
  if (e.target === $('userDialog')) $('userDialog').close();
});
$('medalClose').addEventListener('click', () => $('medalDialog').close());
$('medalCancelBtn').addEventListener('click', () => $('medalDialog').close());
$('medalDialog').addEventListener('click', (e) => {
  if (e.target === $('medalDialog')) $('medalDialog').close();
});
$('medalForm').addEventListener('submit', submitMedal);
$('newMedalBtn').addEventListener('click', () => openMedalDialog(null));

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
document.querySelectorAll('#auditChips .pm-chip').forEach((c) => {
  c.addEventListener('click', () => {
    state.auditKind = c.dataset.kind || '';
    document.querySelectorAll('#auditChips .pm-chip').forEach((x) => x.classList.toggle('on', x === c));
    loadAudit();
  });
});

async function init() {
  try {
    if (localStorage.getItem('vaimod_ac_collapsed') === '1') $('acShell').classList.add('collapsed');
  } catch {
    /* ignore */
  }
  let meData;
  try {
    meData = await api('/auth/me');
  } catch {
    meData = { user: null };
  }
  state.me = meData.user || null;
  renderAuthArea();
  if (!state.me) {
    gate('需要管理员登录', '管理后台仅对管理员开放，请先使用管理员账号登录。', '去登录', '/PM/#login');
    return;
  }
  if (myRank() < ROLE_RANK.admin) {
    gate('权限不足', '当前账号不是管理员，无法访问管理后台。', '返回插件集市', '/PM/');
    return;
  }
  $('gateBox').hidden = true;
  $('adminApp').hidden = false;
  const initial = (location.hash || '').replace('#', '');
  setPage(PAGES[initial] ? initial : 'dashboard');
}

init();
