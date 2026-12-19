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
  API,
  IS_CROSS_API,
  apiOrigin,
  setAdminToken,
  getAdminToken,
} from './common.js';

const $ = (id) => document.getElementById(id);

const ROLE_RANK = { developer: 1, admin: 2, super_admin: 3, security_admin: 4 };
const MARKET_URL = IS_CROSS_API ? 'https://vaimod.pages.dev/PM/' : '/PM/';

const PAGES = {
  dashboard: { title: '概览', sub: '站点运行状况与近期动态' },
  plugins: { title: '插件审核', sub: '审核新插件与版本更新，管理上下线、屏蔽回收站与插件信息' },
  reviews: { title: '评价管理', sub: '插件评分与评价内容管理' },
  media: { title: '媒体管理', sub: '投稿截图与图片资源' },
  users: { title: '用户管理', sub: '角色、封禁与勋章' },
  medals: { title: '勋章管理', sub: '定义与维护用户勋章' },
  announcements: { title: '公告管理', sub: '集市顶部公告横幅' },
  banners: { title: '首页 Banner', sub: '官网首页轮播图、标题与跳转链接' },
  audit: { title: '审计日志', sub: '后台敏感操作记录' },
  security: { title: '安全策略', sub: '人机验证组件开关与站点安全设置' },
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
  'plugin.block': '屏蔽插件（回收站）',
  'plugin.restore': '恢复被屏蔽插件',
  'plugin.edit': '编辑插件信息',
  'plugin.delete_admin': '管理员删除插件',
  'plugin.unpublish': '开发者自行下架',
  'plugin.resubmit': '开发者重新投稿',
  'plugin.batch_approve': '批量通过插件',
  'plugin.batch_reject': '批量驳回插件',
  'plugin.batch_offline': '批量下架插件',
  'plugin.batch_online': '批量上架插件',
  'plugin.batch_block': '批量屏蔽插件',
  'plugin.batch_restore': '批量恢复插件',
  'plugin.batch_delete': '批量彻底删除插件',
  'review.create': '发布评价',
  'review.update': '修改评价',
  'review.delete': '删除自己的评价',
  'review.reply': '回复评价',
  'review.reply_clear': '清除评价回复',
  'review.remove': '管理员删除评价',
  'media.upload': '上传媒体',
  'media.delete': '删除自己的媒体',
  'media.remove': '管理员删除媒体',
  'banner.create': '新建首页 Banner',
  'banner.update': '编辑首页 Banner',
  'banner.delete': '删除首页 Banner',
  'announcement.create': '发布公告',
  'security.turnstile_toggle': '切换人机验证开关',
  'announcement.update': '编辑公告',
  'announcement.delete': '删除公告',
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
  star:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 17l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.6Z"/></svg>',
  image:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 17 4.6-4.4 3.4 3.2 2.8-2.6 4.2 3.8"/></svg>',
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
  banners: [],
  detailUser: null,
  medalColor: 'blue',
  reviews: [],
  reviewQ: '',
  reviewRating: '',
  reviewPage: 1,
  reviewTotal: 0,
  media: [],
  mediaQ: '',
  mediaKind: '',
  mediaPage: 1,
  mediaTotal: 0,
  mediaUsage: null,
  mediaLimits: null,
  selected: new Set(),
  unlistedCount: 0,
  anns: [],
  editPlugin: null,
  colorsReady: false,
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
    box.appendChild(el('span', { class: 'pm-hint', text: '未登录' }));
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
  setAdminToken('');
  location.href = MARKET_URL;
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

let tsLoader = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (tsLoader) return tsLoader;
  tsLoader = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile')));
    s.onerror = () => {
      tsLoader = null;
      reject(new Error('turnstile'));
    };
    document.head.appendChild(s);
  });
  return tsLoader;
}

/** 当前登录门禁的 Turnstile 实例；重绘门禁时先 remove，避免残留/重复渲染 */
let gateSeq = 0;
let loginTsWidget = null;
function removeLoginTsWidget() {
  if (loginTsWidget !== null && window.turnstile) {
    try {
      window.turnstile.remove(loginTsWidget);
    } catch {
      /* ignore */
    }
  }
  loginTsWidget = null;
}

/**
 * 管理员登录门禁：支持同源 Cookie 与独立后台（Bearer 令牌）两种模式。
 * Turnstile：主站同源后台用主站组件（action=auth），独立后台 vmacp 用专属组件（action=admin_login）。
 * 提交失败后 reset 并等待新 token（Turnstile token 单次有效）。
 */
function gateLogin(message = '') {
  const seq = ++gateSeq;
  removeLoginTsWidget();
  const box = $('gateBox');
  clear(box);
  let tsToken = '';
  let siteKey = '';
  const msg = el('p', { class: 'pm-error', role: 'alert', hidden: '' });
  let tsEnabled = true; // 后台安全策略可整体关闭人机验证
  const userInput = el('input', { name: 'username', autocomplete: 'username', maxlength: '190', required: '', placeholder: '用户名或邮箱' });
  const passInput = el('input', { name: 'password', type: 'password', autocomplete: 'current-password', maxlength: '256', required: '', placeholder: '密码' });
  const tsBox = el('div', { class: 'ac-tsbox' });
  const tsState = el('p', { class: 'ac-ts-state', role: 'status', 'aria-live': 'polite' }, '正在加载人机验证…');
  const tsRetry = el('button', { type: 'button', class: 'pm-btn pm-btn-ghost pm-btn-sm ac-ts-retry', hidden: '' }, '重新加载人机验证');
  const tsWrap = el('div', { class: 'ac-ts-wrap' }, tsBox, tsState, tsRetry);
  const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary' }, '登录管理后台');
  const form = el(
    'form',
    { class: 'pm-form ac-login-form' },
    el('h2', { text: '管理员登录' }),
    el('p', {
      class: 'pm-hint',
      text: message || '使用管理员账号登录。登录后会先完成人机验证与身份校验，通过后才加载后台数据。',
    }),
    el('label', { class: 'pm-field' }, el('span', { text: '账号' }), userInput),
    el('label', { class: 'pm-field' }, el('span', { text: '密码' }), passInput),
    tsWrap,
    el('div', { class: 'ac-ud-row' }, submit),
    msg,
  );
  box.appendChild(form);
  box.hidden = false;
  $('adminApp').hidden = true;
  $('acShell').classList.add('ac-gated');

  const expectedAction = IS_CROSS_API ? 'admin_login' : 'auth';

  const setTsState = (text, kind = '') => {
    tsState.textContent = text;
    tsState.className = 'ac-ts-state' + (kind ? ' ' + kind : '');
  };

  const mountWidget = async () => {
    if (seq !== gateSeq) return;
    tsRetry.hidden = true;
    if (!siteKey) {
      setTsState('人机验证配置缺失，暂时无法登录，请联系管理员', 'err');
      return;
    }
    setTsState('正在加载人机验证…');
    let ts;
    try {
      ts = await loadTurnstile();
    } catch {
      if (seq !== gateSeq) return;
      setTsState('人机验证加载失败，请检查网络后重试', 'err');
      tsRetry.hidden = false;
      return;
    }
    if (seq !== gateSeq) return;
    removeLoginTsWidget();
    tsBox.textContent = '';
    try {
      loginTsWidget = ts.render(tsBox, {
        sitekey: siteKey,
        action: expectedAction,
        theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
        size: 'flexible',
        callback: (t) => {
          if (seq !== gateSeq) return;
          tsToken = t;
          setTsState('人机验证已通过', 'ok');
          tsRetry.hidden = true;
        },
        'expired-callback': () => {
          if (seq !== gateSeq) return;
          tsToken = '';
          setTsState('人机验证已过期，正在重新验证…', 'warn');
        },
        'timeout-callback': () => {
          if (seq !== gateSeq) return;
          tsToken = '';
          setTsState('人机验证超时，请点击重试', 'err');
          tsRetry.hidden = false;
        },
        'error-callback': () => {
          if (seq !== gateSeq) return;
          tsToken = '';
          setTsState('人机验证加载失败，请点击重试', 'err');
          tsRetry.hidden = false;
        },
      });
      setTsState('请完成人机验证');
    } catch {
      if (seq !== gateSeq) return;
      loginTsWidget = null;
      setTsState('人机验证渲染失败，请点击重试', 'err');
      tsRetry.hidden = false;
    }
  };

  const resolveSiteKey = () => {
    if (IS_CROSS_API) {
      try {
        siteKey = String(window.VAIMOD_TURNSTILE_SITE_KEY || '').trim();
      } catch {
        siteKey = '';
      }
    }
    if (siteKey) return Promise.resolve(siteKey);
    return api('/meta', { auth: false })
      .then((meta) => {
        // 后台安全策略关闭人机验证时，登录不再要求完成验证
        tsEnabled = !(meta && meta.turnstileEnabled === false);
        if (!tsEnabled) {
          siteKey = '';
          return '';
        }
        // 独立后台必须使用专属验证组件；同源后台用主站组件。两处不能混用 sitekey/secret。
        siteKey = IS_CROSS_API
          ? String((meta && meta.adminSiteKey) || '').trim()
          : String((meta && meta.siteKey) || '').trim();
        return siteKey;
      })
      .catch(() => {
        siteKey = '';
        return '';
      });
  };

  resolveSiteKey().then(() => {
    if (seq !== gateSeq) return;
    if (!tsEnabled) {
      tsWrap.hidden = true;
      setTsState('人机验证已关闭', 'ok');
      return;
    }
    if (!siteKey) setTsState('无法加载人机验证配置，请检查网络后重试', 'err');
    else mountWidget();
  });

  tsRetry.addEventListener('click', () => {
    if (seq !== gateSeq) return;
    if (siteKey) {
      mountWidget();
      return;
    }
    setTsState('正在加载人机验证…');
    resolveSiteKey().then(() => {
      if (seq !== gateSeq) return;
      mountWidget();
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.hidden = true;
    const identifier = userInput.value.trim();
    const password = passInput.value;
    if (!identifier || !password) {
      msg.textContent = '请输入账号和密码';
      msg.hidden = false;
      return;
    }
    if (!tsToken && tsEnabled) {
      msg.textContent = '请先完成人机验证';
      msg.hidden = false;
      return;
    }
    submit.disabled = true;
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        auth: false,
        body: { username: identifier, password, turnstileToken: tsToken, admin: true },
      });
      if (!data || !data.token) throw new Error('服务端未返回访问令牌');
      const role = data.user && data.user.role;
      if (!['admin', 'super_admin', 'security_admin'].includes(role)) {
        setAdminToken(data.token);
        await api('/auth/logout', { method: 'POST' }).catch(() => null);
        setAdminToken('');
        throw new Error('当前账号没有管理员权限');
      }
      setAdminToken(data.token);
      location.reload();
    } catch (err) {
      msg.textContent = err.message || '登录失败';
      msg.hidden = false;
      submit.disabled = false;
      tsToken = '';
      if (window.turnstile && loginTsWidget !== null) {
        try {
          window.turnstile.reset(loginTsWidget);
          setTsState('请重新完成人机验证（验证码单次有效）');
        } catch {
          /* ignore */
        }
      }
    }
  });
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
  else if (name === 'reviews') loadReviews();
  else if (name === 'media') loadMedia();
  else if (name === 'users') loadUsers();
  else if (name === 'medals') loadMedals();
  else if (name === 'announcements') loadAnnouncements();
  else if (name === 'banners') loadBanners();
  else if (name === 'audit') loadAudit();
  else if (name === 'security') loadSecurity();
}

// ---------------- 安全策略 ----------------

async function loadSecurity() {
  const badge = $('tsToggleState');
  if (!badge) return;
  badge.textContent = '读取中…';
  const msg = $('tsToggleMsg');
  if (msg) msg.hidden = true;
  try {
    const data = await api('/admin/settings/security');
    const on = !!(data && data.turnstileEnabled);
    badge.textContent = on ? '当前：已开启' : '当前：已关闭';
    badge.style.color = on ? '' : 'var(--warn-text, #d29922)';
    const offBtn = $('tsTurnOff');
    const onBtn = $('tsTurnOn');
    if (offBtn) offBtn.disabled = !on;
    if (onBtn) onBtn.disabled = on;
  } catch (err) {
    badge.textContent = '读取失败';
    if (msg) {
      msg.textContent = `加载失败：${err.message || err}`;
      msg.hidden = false;
    }
  }
}

async function setTurnstileEnabled(enabled) {
  const msg = $('tsToggleMsg');
  if (msg) msg.hidden = true;
  const onBtn = $('tsTurnOn');
  const offBtn = $('tsTurnOff');
  if (onBtn) onBtn.disabled = true;
  if (offBtn) offBtn.disabled = true;
  try {
    await api('/admin/settings/security', { method: 'PUT', body: { turnstileEnabled: enabled } });
    toast(enabled ? '人机验证已开启' : '人机验证已关闭');
  } catch (err) {
    if (msg) {
      msg.textContent = err.message || '保存失败';
      msg.hidden = false;
    }
  }
  await loadSecurity();
}

// ---------------- 一键登录主站 ----------------

async function goMainLogin() {
  const btn = $('goMainLogin');
  if (!btn) return;
  btn.disabled = true;
  try {
    const data = await api('/auth/bridge', { method: 'POST' });
    if (!data || !data.url) throw new Error('服务端未返回登录地址');
    window.open(data.url, '_blank', 'noopener');
    toast('已在新标签页打开主站并自动登录');
  } catch (err) {
    toast(err.message || '一键登录失败', 'err');
  }
  btn.disabled = false;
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
    { label: '插件评价', value: s.reviews, icon: 'star', tone: 'amber' },
    { label: '媒体图片', value: s.media, icon: 'image', tone: 'cyan' },
    { label: '屏蔽回收站', value: s.shielded, icon: 'shield', tone: 'red' },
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
    if (state.status === 'trash') params.set('trash', '1');
    else if (state.status) params.set('status', state.status);
    if (state.q) params.set('q', state.q);
    const data = await api('/admin/plugins?' + params.toString());
    state.plugins = data.items || [];
    state.unlistedCount = Number(data.unlistedCount || 0);
    state.selected.clear();
    renderPlugins();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

const BATCH_BUTTONS = [
  { action: 'approve', label: '批量通过', cls: 'pm-btn-primary' },
  { action: 'reject', label: '批量驳回', cls: 'pm-btn-ghost' },
  { action: 'offline', label: '批量下架', cls: 'pm-btn-ghost' },
  { action: 'online', label: '批量上架', cls: 'pm-btn-ghost' },
  { action: 'block', label: '批量屏蔽', cls: 'pm-btn-danger' },
  { action: 'restore', label: '批量恢复', cls: 'pm-btn-ghost' },
  { action: 'delete', label: '批量彻底删除', cls: 'pm-btn-danger', superOnly: true },
];

function renderBatchBar() {
  const bar = $('pluginBatchBar');
  if (!bar) return;
  clear(bar);
  const count = state.selected.size;
  const total = state.plugins.length;
  bar.hidden = false;
  const allBox = el('input', {
    type: 'checkbox',
    checked: total > 0 && count === total,
    'aria-label': '全选当前列表',
    onchange: (e) => {
      if (e.target.checked) state.plugins.forEach((p) => state.selected.add(p.id));
      else state.selected.clear();
      renderPlugins();
    },
  });
  const actions = el('div', { class: 'ac-batch-actions' });
  for (const b of BATCH_BUTTONS) {
    if (b.superOnly && myRank() < ROLE_RANK.super_admin) continue;
    actions.appendChild(
      el(
        'button',
        { type: 'button', class: `pm-btn pm-btn-sm ${b.cls || ''}`, disabled: count === 0, onclick: () => runBatch(b.action) },
        b.label,
      ),
    );
  }
  bar.append(
    el('label', { class: 'ac-batch-all' }, allBox, el('span', { text: `全选（${total}）` })),
    el('span', { class: 'ac-batch-count', text: `已选 ${count} 个${state.unlistedCount ? ` · 作者自行下架 ${state.unlistedCount} 个` : ''}` }),
    actions,
  );
}

async function runBatch(action) {
  const ids = [...state.selected];
  if (!ids.length) {
    toast('请先选择要操作的插件', 'err');
    return;
  }
  let note = '';
  if (action === 'reject' || action === 'block') {
    const label = action === 'reject' ? '驳回原因' : '屏蔽原因';
    const input = window.prompt(`请输入${label}（将应用于选中的 ${ids.length} 个插件，必填）`, '');
    if (input === null) return;
    note = input.trim();
    if (!note) {
      toast(`请填写${label}`, 'err');
      return;
    }
  }
  if (action === 'delete') {
    if (!confirm(`确定彻底删除选中的 ${ids.length} 个插件？\n将永久删除投稿记录、全部版本、评价、独占媒体资源与缓存，无法恢复。`)) return;
  } else if (action === 'offline' || action === 'block') {
    if (!confirm(`确定对选中的 ${ids.length} 个插件执行「${ACTION_LABELS['plugin.' + action] || action}」？`)) return;
  }
  try {
    const data = await api('/admin/plugins/batch', { method: 'POST', body: { ids, action, note } });
    let msg = `批量操作完成：成功 ${data.okCount} 个，失败 ${data.failCount} 个`;
    if (action === 'delete' && data.freedBytes) msg += `，释放 ${fmtSize(data.freedBytes)}`;
    toast(msg, data.failCount ? 'err' : 'ok');
    if (data.failCount) {
      const fails = (data.results || []).filter((r) => !r.ok);
      if (fails.length) {
        console.warn('[批量操作失败明细]', fails);
        const detail = fails.slice(0, 2).map((f) => f.error).join('；');
        setTimeout(() => toast(`失败 ${fails.length} 项：${detail}`, 'err'), 1400);
      }
    }
    state.selected.clear();
    await Promise.all([loadPlugins(), loadOverview()]);
  } catch (err) {
    toast(err.message || '批量操作失败', 'err');
  }
}

function renderPlugins() {
  const box = $('adminPluginList');
  clear(box);
  renderBatchBar();
  const trash = state.status === 'trash';
  if (!state.plugins.length) {
    box.appendChild(
      el('div', { class: 'ac-empty' },
        el('p', { text: trash ? '回收站为空，没有被屏蔽的插件' : '当前筛选条件下没有插件' }),
      ),
    );
    return;
  }
  for (const p of state.plugins) {
    const card = el('div', { class: 'pm-mini-card' + (state.selected.has(p.id) ? ' ac-picked' : '') });
    const pick = el('input', {
      type: 'checkbox',
      class: 'ac-pick',
      checked: state.selected.has(p.id),
      'aria-label': `选择插件 ${p.name}`,
      onchange: (e) => {
        if (e.target.checked) state.selected.add(p.id);
        else state.selected.delete(p.id);
        card.classList.toggle('ac-picked', e.target.checked);
        renderBatchBar();
      },
    });
    const head = el('div', { class: 'pm-mini-head' });
    const badgeState = p.shielded ? 'shielded' : p.unlisted ? 'offline' : p.status;
    const badgeText = p.shielded ? '已屏蔽' : p.unlisted ? '作者已下架' : statusLabel(p.status);
    head.append(
      el('span', { class: 'pm-admin-title' }, pick, pluginLogoNode(p, 'pm-icon-sm'), el('strong', { text: p.name })),
      el('span', { class: `pm-badge pm-badge-${badgeState}`, text: badgeText }),
    );
    card.appendChild(head);
    card.appendChild(
      el('div', {
        class: 'pm-card-meta',
        text: `@${p.slug} · 投稿 v${p.version}${p.liveVersion ? ` · 线上 v${p.liveVersion}` : ' · 未上线'}${p.unlisted ? ' · 已被开发者自行下架（公众不可见）' : ''} · 作者 ${p.ownerName || p.ownerUsername} · ${p.downloads} 次下载 · ${fmtSize(p.codeSize)}`,
      }),
    );
    card.appendChild(el('p', { class: 'pm-card-desc', text: p.summary }));
    if (p.shielded) {
      card.appendChild(el('p', { class: 'pm-reject', text: `屏蔽原因：${p.shieldReason || '未填写'} · 屏蔽时间 ${fmtTime(p.shieldedAt)}` }));
    } else if (p.rejectReason) {
      card.appendChild(el('p', { class: 'pm-reject', text: `审核备注：${p.rejectReason}` }));
    }
    if (p.scan && p.scan.warnings && p.scan.warnings.length) {
      card.appendChild(el('p', { class: 'pm-hint', text: `扫描提示：${p.scan.warnings.join('；')}` }));
    }
    const btns = el('div', { class: 'pm-mini-btns' });
    btns.appendChild(
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => openReview(p.id) }, p.shielded ? '查看 / 恢复' : p.status === 'pending' ? '审核' : '查看 / 管理'),
    );
    if (!p.shielded) {
      btns.appendChild(
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => openEditPlugin(p) }, '编辑信息'),
      );
    }
    if (p.liveVersion && !p.shielded) {
      btns.appendChild(
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => copy(`${apiOrigin()}/PM/api/plugins/${encodeURIComponent(p.slug)}/plugin.js`) }, '复制 URL'),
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
  box.appendChild(el('p', { class: 'pm-hint', text: '正在加载插件详情…' }));
  if (!dlg.open) dlg.showModal();
  try {
    const data = await api('/admin/plugins/' + encodeURIComponent(id));
    const p = data.plugin;
    clear(box);
    const cover = pluginCoverNode(p, 'pm-cover pm-cover-detail');
    if (cover) box.appendChild(cover);
    const head = el('div', { class: 'pm-mini-head' });
    const rBadgeState = p.shielded ? 'shielded' : p.unlisted ? 'offline' : p.status;
    const rBadgeText = p.shielded ? '已屏蔽（回收站）' : p.unlisted ? '作者已下架' : statusLabel(p.status);
    head.append(
      el('h2', { class: 'pm-admin-h2' }, pluginLogoNode(p, 'pm-icon-sm'), el('span', { text: p.name })),
      el('span', { class: `pm-badge pm-badge-${rBadgeState}`, text: rBadgeText }),
    );
    box.appendChild(head);
    box.appendChild(el('p', { class: 'pm-hint', text: `ID: ${p.id} · slug: ${p.slug} · 插件 id: ${p.pluginId || '—'} · 作者: ${p.ownerName || p.ownerUsername} (@${p.ownerUsername})` }));
    box.appendChild(el('p', { class: 'pm-hint', text: `投稿版本 v${p.version} · 线上版本 ${p.liveVersion ? 'v' + p.liveVersion : '未上线'}${p.unlisted ? '（作者已下架，公众不可见）' : ''} · 评分 ${Number(p.ratingAvg || 0).toFixed(1)}（${p.ratingCount || 0} 条）· 评价 ${p.reviewCount || 0} · 大小 ${fmtSize(p.codeSize)}` }));
    box.appendChild(el('p', { class: 'pm-hint pm-mono', text: `SHA-256 ${p.codeSha256}` }));
    box.appendChild(el('p', { class: 'pm-detail-summary', text: p.summary }));
    const infoParts = [`分类：${p.category}`, `标签：${(p.tags || []).join(', ') || '无'}`, `协议：${p.license || '未声明'}`];
    if (p.minVersion) infoParts.push(`最低 VaIMod v${p.minVersion}`);
    if (p.homepage) infoParts.push(`主页：${p.homepage}`);
    if (p.repoUrl) infoParts.push(`仓库：${p.repoUrl}`);
    if (p.demoUrl) infoParts.push(`演示：${p.demoUrl}`);
    box.appendChild(el('p', { class: 'pm-meta-strong', text: infoParts.join(' · ') }));
    if (p.shielded) {
      box.appendChild(el('p', { class: 'pm-reject', text: `已屏蔽：${p.shieldReason || '未填写原因'} · 操作者 ${p.shieldedBy || '—'} · 时间 ${fmtTime(p.shieldedAt)}` }));
    }
    if (p.screenshots && p.screenshots.length) {
      const gallery = el('div', { class: 'pm-shot-gallery' });
      p.screenshots.forEach((mid, i) => {
        gallery.appendChild(
          el('a', { class: 'pm-shot-thumb', href: `${apiOrigin()}/PM/api/media/${encodeURIComponent(mid)}`, target: '_blank', rel: 'noopener noreferrer', title: `查看截图 ${i + 1}` },
            el('img', { src: `${apiOrigin()}/PM/api/media/${encodeURIComponent(mid)}`, alt: `截图 ${i + 1}`, loading: 'lazy' }),
          ),
        );
      });
      box.appendChild(gallery);
    }
    if (p.description) {
      const desc = el('div', { class: 'pm-detail-desc', text: p.description });
      box.appendChild(desc);
    }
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

    if (p.versions && p.versions.length) {
      box.appendChild(el('h3', { class: 'pm-detail-sub', text: '历史版本' }));
      const ul = el('ul', { class: 'pm-versionlist' });
      p.versions.slice(0, 10).forEach((v) => {
        ul.appendChild(el('li', {}, el('b', { text: `v${v.version}` }), el('span', { class: 'pm-hint', text: ` · ${fmtTime(v.created_at)} · ${fmtSize(v.code_size)}` })));
      });
      box.appendChild(ul);
    }

    const noteLabel = el('label', { class: 'pm-field' }, el('span', { text: '审核 / 屏蔽备注（驳回、下架、屏蔽时必填）' }));
    const note = el('textarea', { rows: '2', maxlength: '500', placeholder: '填写驳回、下架或屏蔽原因' });
    noteLabel.appendChild(note);
    box.appendChild(noteLabel);

    const actions = el('div', { class: 'pm-form-actions' });
    const act = async (action, extra = '') => {
      if (action === 'block' && !note.value.trim()) {
        toast('屏蔽审核需要填写屏蔽原因', 'err');
        note.focus();
        return;
      }
      if (action === 'reject' && !note.value.trim()) {
        toast('驳回需要填写驳回原因', 'err');
        note.focus();
        return;
      }
      if (!confirm(`确定执行「${ACTION_LABELS['plugin.' + action] || action}」操作？${extra}`)) return;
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
    if (p.shielded) {
      actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('restore') }, '恢复插件（移出回收站）'));
    } else {
      if (p.unlisted && p.liveVersion) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('online', '（清除作者下架标记，重新公开展示）') }, '恢复展示（重新上架）'));
      }
      if (p.status === 'pending' || p.status === 'rejected') {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('approve') }, p.liveVersion ? '通过更新并上线' : '通过审核并上线'));
      }
      if (p.status !== 'rejected') {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('reject', '（备注必填）') }, p.liveVersion ? '驳回本次更新' : '驳回'));
      }
      if (p.liveVersion && p.status !== 'offline' && !p.unlisted) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('offline') }, '下架插件'));
      }
      if (p.liveVersion && p.status === 'offline') {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('online') }, '重新上架'));
      }
      actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-ghost', onclick: () => openEditPlugin(p) }, '编辑信息'));
      actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('block', '（进入回收站，集市立即隐藏，备注必填）') }, '屏蔽审核（进回收站）'));
      if (myRank() >= ROLE_RANK.super_admin && (!p.liveVersion || p.unlisted)) {
        actions.appendChild(
          el('button', {
            type: 'button',
            class: 'pm-btn pm-btn-danger',
            onclick: async () => {
              if (!confirm(`确定彻底删除插件「${p.name}」？\n投稿记录、全部版本、评价、独占媒体资源与缓存将一并删除并释放空间，无法恢复。`)) return;
              try {
                const res = await api('/admin/plugins/' + encodeURIComponent(p.id), { method: 'DELETE' });
                toast(`插件已彻底删除，释放 ${fmtSize(res.freedBytes || 0)}（媒体 ${res.mediaDeleted || 0} 张）`);
                dlg.close();
                await Promise.all([loadPlugins(), loadOverview()]);
              } catch (err) {
                toast(err.message || '删除失败', 'err');
              }
            },
          }, '彻底删除（释放空间）'),
        );
      }
    }
    box.appendChild(actions);
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

// ---------------- 插件信息编辑 ----------------

async function ensureMetaOptions() {
  if (state.colorsReady) return;
  try {
    const meta = await api('/meta');
    const catSel = $('editPluginCategory');
    clear(catSel);
    (meta.categories || []).forEach((c) => catSel.appendChild(el('option', { value: c, text: c })));
    const licSel = $('editPluginLicense');
    clear(licSel);
    licSel.appendChild(el('option', { value: '', text: '未声明' }));
    (meta.licenses || []).forEach((l) => licSel.appendChild(el('option', { value: l, text: l })));
    state.colorsReady = true;
  } catch {
    /* ignore */
  }
}

async function openEditPlugin(p) {
  await ensureMetaOptions();
  state.editPlugin = p;
  const form = $('editPluginForm');
  form.reset();
  $('editPluginMsg').hidden = true;
  form.elements.id.value = p.id;
  $('editPluginTitle').textContent = `编辑插件信息：${p.name}`;
  const set = (name, v) => {
    if (form.elements[name]) form.elements[name].value = v || '';
  };
  set('name', p.name);
  set('summary', p.summary);
  set('tags', (p.tags || []).join(', '));
  set('license', p.license || '');
  set('homepage', p.homepage || '');
  set('repoUrl', p.repoUrl || '');
  set('demoUrl', p.demoUrl || '');
  set('minVersion', p.minVersion || '');
  set('description', p.description || '');
  set('changelog', p.changelog || '');
  const cat = $('editPluginCategory');
  if (p.category && ![...cat.options].some((o) => o.value === p.category)) {
    cat.appendChild(el('option', { value: p.category, text: p.category }));
  }
  cat.value = p.category || '工具';
  const delBtn = $('editPluginDeleteBtn');
  delBtn.hidden = !(myRank() >= ROLE_RANK.super_admin && (!p.liveVersion || p.unlisted));
  const dlg = $('editPluginDialog');
  if (!dlg.open) dlg.showModal();
}

async function submitEditPlugin(e) {
  e.preventDefault();
  const form = $('editPluginForm');
  const msg = $('editPluginMsg');
  msg.hidden = true;
  const id = form.elements.id.value;
  const btn = $('editPluginSaveBtn');
  btn.disabled = true;
  try {
    const body = {
      name: form.elements.name.value.trim(),
      summary: form.elements.summary.value.trim(),
      category: form.elements.category.value,
      tags: form.elements.tags.value,
      license: form.elements.license.value,
      homepage: form.elements.homepage.value.trim(),
      repoUrl: form.elements.repoUrl.value.trim(),
      demoUrl: form.elements.demoUrl.value.trim(),
      minVersion: form.elements.minVersion.value.trim(),
      description: form.elements.description.value,
      changelog: form.elements.changelog.value.trim(),
    };
    await api('/admin/plugins/' + encodeURIComponent(id), { method: 'PATCH', body });
    toast('插件信息已更新');
    $('editPluginDialog').close();
    await Promise.all([loadPlugins(), loadOverview()]);
  } catch (err) {
    msg.hidden = false;
    msg.textContent = err.message || '保存失败';
  } finally {
    btn.disabled = false;
  }
}

async function deleteEditPlugin() {
  const p = state.editPlugin;
  if (!p) return;
  if (!confirm(`确定彻底删除插件「${p.name}」？\n投稿记录、全部版本、评价、独占媒体资源与缓存将一并删除并释放空间，无法恢复。`)) return;
  try {
    const res = await api('/admin/plugins/' + encodeURIComponent(p.id), { method: 'DELETE' });
    toast(`插件已彻底删除，释放 ${fmtSize(res.freedBytes || 0)}（媒体 ${res.mediaDeleted || 0} 张）`);
    $('editPluginDialog').close();
    await Promise.all([loadPlugins(), loadOverview()]);
  } catch (err) {
    toast(err.message || '删除失败', 'err');
  }
}

// ---------------- 评价管理 ----------------

async function loadReviews() {
  const box = $('reviewList');
  clear(box);
  box.appendChild(el('div', { class: 'ac-tr ac-th' },
    el('span', { text: '插件 / 用户' }), el('span', { text: '评分' }), el('span', { text: '评价内容' }), el('span', { text: '时间' }), el('span', { text: '操作' }),
  ));
  box.appendChild(el('p', { class: 'pm-hint', style: 'padding:22px;text-align:center', text: '正在加载评价…' }));
  try {
    const params = new URLSearchParams();
    params.set('page', String(state.reviewPage || 1));
    if (state.reviewQ) params.set('q', state.reviewQ);
    if (state.reviewRating) params.set('rating', state.reviewRating);
    const data = await api('/admin/reviews?' + params.toString());
    state.reviews = data.items || [];
    state.reviewTotal = Number(data.total || 0);
    renderReviews();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', style: 'padding:22px', text: `加载失败：${err.message || err}` }));
  }
}

function renderReviews() {
  const box = $('reviewList');
  clear(box);
  box.appendChild(el('div', { class: 'ac-tr ac-th' },
    el('span', { text: '插件 / 用户' }), el('span', { text: '评分' }), el('span', { text: '评价内容' }), el('span', { text: '时间' }), el('span', { text: '操作' }),
  ));
  if (!state.reviews.length) {
    box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: '当前条件下没有评价' })));
    return;
  }
  for (const r of state.reviews) {
    const left = el('div', { class: 'ac-cell', style: 'flex-direction:column;align-items:flex-start;gap:2px' });
    left.append(
      el('strong', { class: 'ac-ellipsis', text: r.plugin.name || '（已删除）' }),
      el('span', { class: 'ac-hint', text: `@${r.user.username || r.user.displayName}${r.user.role ? ` · ${roleLabel(r.user.role)}` : ''}` }),
    );
    if (r.plugin.slug) {
      left.appendChild(el('span', { class: 'ac-action-code', text: `/${r.plugin.slug}` }));
    }
    const content = el('div', { class: 'ac-cell', style: 'flex-direction:column;align-items:flex-start;gap:2px' });
    content.appendChild(el('span', { class: 'ac-review-content', text: r.content || '（仅评分，无文字）' }));
    if (r.reply) content.appendChild(el('span', { class: 'ac-reply', text: `开发者回复：${r.reply}` }));
    const acts = el('div', { class: 'ac-cell' });
    acts.appendChild(
      el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-danger',
        onclick: async () => {
          if (!confirm(`确定删除 ${r.user.displayName || r.user.username} 对「${r.plugin.name}」的评价？插件评分会重新计算。`)) return;
          try {
            await api('/admin/reviews/' + encodeURIComponent(r.id), { method: 'DELETE' });
            toast('评价已删除');
            await loadReviews();
          } catch (err) {
            toast(err.message || '删除失败', 'err');
          }
        },
      }, '删除评价'),
    );
    box.appendChild(
      el('div', { class: 'ac-tr' },
        left,
        el('div', { class: 'ac-cell' }, el('span', { class: 'pm-badge', text: `${r.rating} 星` })),
        content,
        el('div', { class: 'ac-cell' }, el('span', { class: 'ac-hint', text: fmtTime(r.updatedAt || r.createdAt) })),
        acts,
      ),
    );
  }
  renderPagerInto($('reviewPager'), state.reviewTotal, state.reviewPage, 20, (p) => {
    state.reviewPage = p;
    loadReviews();
  });
}

function renderPagerInto(box, total, page, limit, onChange) {
  if (!box) return;
  clear(box);
  const pages = Math.max(1, Math.ceil(Number(total || 0) / limit));
  if (pages <= 1) return;
  box.append(
    el('button', { type: 'button', class: 'pm-btn pm-btn-sm', disabled: page <= 1, onclick: () => onChange(page - 1) }, '← 上一页'),
    el('span', { class: 'pm-pageinfo', text: `第 ${page} / ${pages} 页 · 共 ${total} 条` }),
    el('button', { type: 'button', class: 'pm-btn pm-btn-sm', disabled: page >= pages, onclick: () => onChange(page + 1) }, '下一页 →'),
  );
}

// ---------------- 媒体管理 ----------------

async function loadMedia() {
  const box = $('mediaGrid');
  clear(box);
  box.appendChild(el('p', { class: 'pm-hint', style: 'grid-column:1/-1;text-align:center;padding:22px', text: '正在加载媒体…' }));
  try {
    const params = new URLSearchParams();
    params.set('page', String(state.mediaPage || 1));
    if (state.mediaQ) params.set('q', state.mediaQ);
    if (state.mediaKind) params.set('kind', state.mediaKind);
    const data = await api('/admin/media?' + params.toString());
    state.media = data.items || [];
    state.mediaTotal = Number(data.total || 0);
    state.mediaUsage = data.usage || null;
    state.mediaLimits = data.limits || null;
    renderMediaUsage();
    renderMedia();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', style: 'grid-column:1/-1;padding:22px', text: `加载失败：${err.message || err}` }));
  }
}

const MEDIA_KIND_LABELS = { screenshot: '截图', cover: '封面', logo: '图标', other: '其它' };

function renderMediaUsage() {
  const box = $('mediaUsage');
  if (!box) return;
  clear(box);
  const u = state.mediaUsage;
  const lim = state.mediaLimits;
  if (!u || !lim) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const bytesPct = lim.bytesPerUser ? Math.min(100, Math.round((Number(u.bytes || 0) / lim.bytesPerUser) * 100)) : 0;
  const countPct = lim.perUser ? Math.min(100, Math.round((u.count / lim.perUser) * 100)) : 0;
  box.append(
    el('div', { class: 'ac-usage-item' },
      el('div', { class: 'ac-usage-head' },
        el('span', { text: '全站媒体用量' }),
        el('span', { class: 'ac-hint', text: `${u.count} 张 · ${fmtSize(u.bytes)}${u.legacyCount ? ` · 旧库兼容 ${u.legacyCount} 张` : ''}${u.legacy ? '（当前显示旧内容库数据）' : ''}` }),
      ),
      el('div', { class: 'ac-usage-bar' }, el('i', { style: `width:${bytesPct}%` })),
    ),
    el('div', { class: 'ac-usage-item' },
      el('div', { class: 'ac-usage-head' },
        el('span', { text: '存储方式' }),
        el('span', { class: 'ac-hint', text: `D1 元数据 vaimod-media + KV 二进制 KV_MEDIA · 单用户上限 ${lim.perUser} 张 / ${fmtSize(lim.bytesPerUser)} · 单文件 ${fmtSize(lim.maxBytes)}` }),
      ),
      el('div', { class: 'ac-usage-bar' }, el('i', { style: `width:${countPct}%` })),
    ),
  );
}

function renderMedia() {
  const box = $('mediaGrid');
  clear(box);
  if (!state.media.length) {
    box.appendChild(el('div', { class: 'ac-empty', style: 'grid-column:1/-1' }, el('p', { text: '没有找到媒体图片' })));
    return;
  }
  for (const m of state.media) {
    const card = el('div', { class: 'ac-media-card' });
    card.appendChild(
      el('a', { class: 'ac-media-thumb', href: m.url, target: '_blank', rel: 'noopener noreferrer', title: '查看原图' },
        el('img', { src: m.url, alt: m.name || '媒体图片', loading: 'lazy' }),
      ),
    );
    const body = el('div', { class: 'ac-media-body' });
    body.appendChild(el('div', { class: 'ac-media-name', text: m.name || '未命名', title: m.name || '' }));
    body.appendChild(el('span', { class: 'ac-hint', text: `${MEDIA_KIND_LABELS[m.kind] || m.kind} · ${fmtSize(m.size)}${m.width && m.height ? ` · ${m.width}×${m.height}` : ''}${m.legacy ? ' · 旧库兼容' : ''}` }));
    body.appendChild(el('span', { class: 'ac-hint', text: `上传者 @${m.ownerUsername || '未知'} · ${fmtTime(m.createdAt)}` }));
    if (m.pluginName) body.appendChild(el('span', { class: 'ac-hint', text: `关联插件：${m.pluginName}` }));
    const btns = el('div', { class: 'ac-media-btns' });
    btns.append(
      el('a', { class: 'pm-btn pm-btn-sm pm-btn-ghost', href: m.url, target: '_blank', rel: 'noopener noreferrer' }, '查看'),
      el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-danger',
        onclick: async () => {
          if (!confirm(`确定删除图片「${m.name || m.id}」？\n将同时释放 KV 中的二进制（${fmtSize(m.size)}）并从引用它的插件截图中移除，且无法恢复。`)) return;
          try {
            await api('/admin/media/' + encodeURIComponent(m.id), { method: 'DELETE' });
            toast('图片已删除并释放空间');
            await loadMedia();
          } catch (err) {
            toast(err.message || '删除失败', 'err');
          }
        },
      }, '删除'),
    );
    body.appendChild(btns);
    card.appendChild(body);
    box.appendChild(card);
  }
  renderPagerInto($('mediaPager'), state.mediaTotal, state.mediaPage, 24, (p) => {
    state.mediaPage = p;
    loadMedia();
  });
}

// ---------------- 公告管理 ----------------

function fmtLocalInput(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function loadAnnouncements() {
  const box = $('annList');
  clear(box);
  box.appendChild(el('p', { class: 'pm-hint', style: 'padding:22px;text-align:center', text: '正在加载公告…' }));
  try {
    const data = await api('/admin/announcements');
    state.anns = data.items || [];
    renderAnnouncements();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

function renderAnnouncements() {
  const box = $('annList');
  clear(box);
  if (!state.anns.length) {
    box.appendChild(
      el('div', { class: 'ac-empty' },
        el('p', { text: '还没有公告，点击右上角「新建公告」发布第一条' }),
      ),
    );
    return;
  }
  const now = Math.floor(Date.now() / 1000);
  for (const a of state.anns) {
    const item = el('div', { class: 'ac-ann-item' });
    const top = el('div', { class: 'ac-ann-top' });
    const expired = a.expiresAt && a.expiresAt <= now;
    const kindLabel = a.kind === 'warn' ? '重要提醒' : a.kind === 'success' ? '好消息' : '普通通知';
    top.append(
      el('span', { class: `pm-badge pm-badge-kind-${a.kind}` , text: kindLabel }),
      el('strong', { class: 'ac-ann-title', text: a.title }),
      el('span', { class: 'pm-badge ' + (a.active && !expired ? 'pm-badge-published' : 'pm-badge-kind-off'), text: !a.active ? '已停用' : expired ? '已过期' : '展示中' }),
    );
    item.appendChild(top);
    if (a.content) item.appendChild(el('div', { class: 'ac-ann-content', text: a.content }));
    const meta = el('div', { class: 'ac-ann-meta' });
    meta.appendChild(el('span', { text: `创建于 ${fmtTime(a.createdAt)}` }));
    meta.appendChild(el('span', { text: a.expiresAt ? `过期时间 ${fmtTime(a.expiresAt)}` : '长期有效' }));
    item.appendChild(meta);
    const btns = el('div', { class: 'ac-ann-btns' });
    btns.append(
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => openAnnDialog(a) }, '编辑'),
      el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-ghost',
        onclick: async () => {
          try {
            await api('/admin/announcements/' + encodeURIComponent(a.id), { method: 'PATCH', body: { active: !a.active } });
            toast(a.active ? '公告已停用' : '公告已启用');
            await loadAnnouncements();
          } catch (err) {
            toast(err.message || '操作失败', 'err');
          }
        },
      }, a.active ? '停用' : '启用'),
      el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-danger',
        onclick: async () => {
          if (!confirm(`确定删除公告「${a.title}」？`)) return;
          try {
            await api('/admin/announcements/' + encodeURIComponent(a.id), { method: 'DELETE' });
            toast('公告已删除');
            await loadAnnouncements();
          } catch (err) {
            toast(err.message || '删除失败', 'err');
          }
        },
      }, '删除'),
    );
    item.appendChild(btns);
    box.appendChild(item);
  }
}

function openAnnDialog(ann) {
  const form = $('annForm');
  form.reset();
  $('annFormMsg').hidden = true;
  form.elements.id.value = ann ? ann.id : '';
  $('annDialogTitle').textContent = ann ? `编辑公告：${ann.title}` : '新建公告';
  form.elements.title.value = ann ? ann.title : '';
  form.elements.content.value = ann ? ann.content || '' : '';
  form.elements.kind.value = ann ? ann.kind || 'info' : 'info';
  form.elements.image.value = ann ? ann.image || '' : '';
  form.elements.imageUrl.value = ann && /^https:///////i.test(String(ann.image || '')) ? ann.image : '';
  form.elements.link.value = ann ? ann.link || '' : '';
  showImagePreview($('annImagePreview'), mediaImgUrl(ann ? ann.image : ''));
  form.elements.active.checked = ann ? !!ann.active : true;
  form.elements.expiresAt.value = ann && ann.expiresAt ? fmtLocalInput(ann.expiresAt) : '';
  const dlg = $('annDialog');
  if (!dlg.open) dlg.showModal();
}

async function submitAnn(e) {
  e.preventDefault();
  const form = $('annForm');
  const msg = $('annFormMsg');
  msg.hidden = true;
  const id = form.elements.id.value;
  const expVal = form.elements.expiresAt.value;
  const expiresAt = expVal ? Math.floor(new Date(expVal).getTime() / 1000) : null;
  if (expVal && (!Number.isFinite(expiresAt) || expiresAt === null)) {
    msg.hidden = false;
    msg.textContent = '过期时间格式不正确';
    return;
  }
  let image = form.elements.image.value;
  const file = form.elements.imageFile.files && form.elements.imageFile.files[0];
  const body = {
    title: form.elements.title.value.trim(),
    content: form.elements.content.value,
    kind: form.elements.kind.value,
    image: image || '',
    link: form.elements.link.value.trim(),
    active: form.elements.active.checked,
    expiresAt,
  };
  const btn = $('annSaveBtn');
  btn.disabled = true;
  try {
    if (file) body.image = await uploadImage(file, 'other');
    if (id) await api('/admin/announcements/' + encodeURIComponent(id), { method: 'PATCH', body });
    else await api('/admin/announcements', { method: 'POST', body });
    toast(id ? '公告已更新' : '公告已发布');
    $('annDialog').close();
    await loadAnnouncements();
  } catch (err) {
    msg.hidden = false;
    msg.textContent = err.message || '保存失败';
  } finally {
    btn.disabled = false;
  }
}

// ---------------- 首页 Banner 管理 ----------------

/** 直接填写图片 URL：仅允许 https */
function readImageUrlField(input) {
  const v = String((input && input.value) || '').trim();
  if (!v) return '';
  if (!/^https:\/\//i.test(v)) {
    toast('图片地址必须是 https 开头的链接', 'err');
    return '';
  }
  return v;
}

/** 上传图片到媒体库，返回媒体 id（服务端存 D1+KV） */
async function uploadImage(file, kind = 'other') {
  if (!file) return '';
  if (file.size > 1024 * 1024) throw new Error('图片不能超过 1MB');
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('图片读取失败'));
    fr.readAsDataURL(file);
  });
  const res = await api('/admin/media', { method: 'POST', body: { dataUrl, kind, name: file.name || 'image' } });
  return (res && res.id) || '';
}

/** 媒体 id / 绝对地址 → 可显示的图片地址 */
function mediaImgUrl(ref) {
  const v = String(ref || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (v.startsWith('/')) return apiOrigin() + v;
  if (v.startsWith('md_')) return `${apiOrigin()}/PM/api/media/${encodeURIComponent(v)}`;
  return '';
}

function showImagePreview(box, url) {
  if (!box) return;
  clear(box);
  if (!url) {
    box.hidden = true;
    return;
  }
  const img = el('img', { class: 'ac-img-preview-img', alt: '', src: url });
  const del = el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', onclick: () => {
    const form = box.closest('form');
    const hidden = form && form.querySelector('input[name="image"]');
    if (hidden) hidden.value = '';
    const urlInput = form && form.querySelector('input[name="imageUrl"]');
    if (urlInput) urlInput.value = '';
    box.hidden = true;
    clear(box);
  } }, '移除图片');
  box.append(img, del);
  box.hidden = false;
}

async function loadBanners() {
  const box = $('bannerList');
  clear(box);
  box.appendChild(el('p', { class: 'pm-hint', style: 'padding:22px;text-align:center', text: '正在加载 Banner…' }));
  try {
    const data = await api('/admin/banners');
    state.banners = data.items || [];
    renderBanners();
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

function renderBanners() {
  const box = $('bannerList');
  clear(box);
  if (!state.banners.length) {
    box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: '还没有 Banner，点击右上角「新建 Banner」创建第一条' })));
    return;
  }
  for (const b of state.banners) {
    const item = el('div', { class: 'ac-ann-item' });
    const top = el('div', { class: 'ac-ann-top' });
    top.append(
      el('span', { class: 'pm-badge ' + (b.active ? 'pm-badge-published' : 'pm-badge-kind-off'), text: b.active ? '展示中' : '已停用' }),
      el('strong', { class: 'ac-ann-title', text: b.title || '(无标题)' }),
      el('span', { class: 'pm-badge pm-badge-kind-info', text: `排序 ${b.sort}` }),
    );
    item.appendChild(top);
    const url = mediaImgUrl(b.image);
    if (url) {
      const wrap = el('div', { class: 'ac-img-preview' });
      wrap.appendChild(el('img', { class: 'ac-img-preview-img', alt: '', src: url }));
      item.appendChild(wrap);
    }
    if (b.subtitle) item.appendChild(el('div', { class: 'ac-ann-content', text: b.subtitle }));
    if (b.link) {
      const link = el('a', { class: 'ac-ann-content', href: b.link, target: '_blank', rel: 'noopener noreferrer', text: '跳转：' + b.link });
      item.appendChild(link);
    }
    const meta = el('div', { class: 'ac-ann-meta' });
    meta.appendChild(el('span', { text: `创建于 ${fmtTime(b.createdAt)}` }));
    item.appendChild(meta);
    const btns = el('div', { class: 'ac-ann-btns' });
    btns.append(
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => openBannerDialog(b) }, '编辑'),
      el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-ghost',
        onclick: async () => {
          try {
            await api('/admin/banners/' + encodeURIComponent(b.id), { method: 'PATCH', body: { active: !b.active } });
            toast(b.active ? 'Banner 已停用' : 'Banner 已启用');
            await loadBanners();
          } catch (err) {
            toast(err.message || '操作失败', 'err');
          }
        },
      }, b.active ? '停用' : '启用'),
      el('button', {
        type: 'button',
        class: 'pm-btn pm-btn-sm pm-btn-danger',
        onclick: async () => {
          if (!confirm('确定删除该 Banner？')) return;
          try {
            await api('/admin/banners/' + encodeURIComponent(b.id), { method: 'DELETE' });
            toast('Banner 已删除');
            await loadBanners();
          } catch (err) {
            toast(err.message || '删除失败', 'err');
          }
        },
      }, '删除'),
    );
    item.appendChild(btns);
    box.appendChild(item);
  }
}

function openBannerDialog(banner) {
  const form = $('bannerForm');
  form.reset();
  $('bannerFormMsg').hidden = true;
  form.elements.id.value = banner ? banner.id : '';
  $('bannerDialogTitle').textContent = banner ? `编辑 Banner：${banner.title || '(无标题)'}` : '新建 Banner';
  form.elements.title.value = banner ? banner.title || '' : '';
  form.elements.subtitle.value = banner ? banner.subtitle || '' : '';
  form.elements.link.value = banner ? banner.link || '' : '';
  form.elements.sort.value = banner ? String(banner.sort || 0) : '0';
  form.elements.active.checked = banner ? !!banner.active : true;
  form.elements.image.value = banner ? banner.image || '' : '';
  form.elements.imageUrl.value = banner && /^https:///////i.test(String(banner.image || '')) ? banner.image : '';
  showImagePreview($('bannerImagePreview'), mediaImgUrl(banner ? banner.image : ''));
  const dlg = $('bannerDialog');
  if (!dlg.open) dlg.showModal();
}

async function submitBanner(e) {
  e.preventDefault();
  const form = $('bannerForm');
  const msg = $('bannerFormMsg');
  msg.hidden = true;
  const id = form.elements.id.value;
  let image = form.elements.image.value;
  const file = form.elements.imageFile.files && form.elements.imageFile.files[0];
  const btn = $('bannerSaveBtn');
  btn.disabled = true;
  try {
    if (file) image = await uploadImage(file, 'cover');
    const body = {
      title: form.elements.title.value.trim(),
      subtitle: form.elements.subtitle.value.trim(),
      image: image || '',
      link: form.elements.link.value.trim(),
      sort: Number(form.elements.sort.value || 0),
      active: form.elements.active.checked,
    };
    if (id) await api('/admin/banners/' + encodeURIComponent(id), { method: 'PATCH', body });
    else await api('/admin/banners', { method: 'POST', body });
    toast(id ? 'Banner 已更新' : 'Banner 已创建');
    $('bannerDialog').close();
    await loadBanners();
  } catch (err) {
    msg.hidden = false;
    msg.textContent = err.message || '保存失败';
  } finally {
    btn.disabled = false;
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
if ($('tsTurnOn')) $('tsTurnOn').addEventListener('click', () => setTurnstileEnabled(true));
if ($('tsTurnOff')) $('tsTurnOff').addEventListener('click', () => setTurnstileEnabled(false));
if ($('goMainLogin')) $('goMainLogin').addEventListener('click', goMainLogin);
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
$('annClose').addEventListener('click', () => $('annDialog').close());
$('annCancelBtn').addEventListener('click', () => $('annDialog').close());
$('annDialog').addEventListener('click', (e) => {
  if (e.target === $('annDialog')) $('annDialog').close();
});
$('annForm').addEventListener('submit', submitAnn);
$('newAnnBtn').addEventListener('click', () => openAnnDialog(null));

$('bannerClose').addEventListener('click', () => $('bannerDialog').close());
$('bannerCancelBtn').addEventListener('click', () => $('bannerDialog').close());
$('bannerDialog').addEventListener('click', (e) => {
  if (e.target === $('bannerDialog')) $('bannerDialog').close();
});
$('bannerForm').addEventListener('submit', submitBanner);
$('newBannerBtn').addEventListener('click', () => openBannerDialog(null));
$('bannerForm').elements.imageFile.addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const id = await uploadImage(file, 'cover');
    $('bannerForm').elements.image.value = id;
    $('bannerForm').elements.imageUrl.value = '';
    showImagePreview($('bannerImagePreview'), mediaImgUrl(id));
  } catch (err) {
    toast(err.message || '图片上传失败', 'err');
  }
});
$('annForm').elements.imageUrl.addEventListener('change', (e) => {
  const v = readImageUrlField(e.target);
  $('annForm').elements.image.value = v;
  showImagePreview($('annImagePreview'), mediaImgUrl(v));
});
$('bannerForm').elements.imageUrl.addEventListener('change', (e) => {
  const v = readImageUrlField(e.target);
  $('bannerForm').elements.image.value = v;
  showImagePreview($('bannerImagePreview'), mediaImgUrl(v));
});
$('annForm').elements.imageFile.addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const id = await uploadImage(file, 'other');
    $('annForm').elements.image.value = id;
    $('annForm').elements.imageUrl.value = '';
    showImagePreview($('annImagePreview'), mediaImgUrl(id));
  } catch (err) {
    toast(err.message || '图片上传失败', 'err');
  }
});

$('editPluginClose').addEventListener('click', () => $('editPluginDialog').close());
$('editPluginCancelBtn').addEventListener('click', () => $('editPluginDialog').close());
$('editPluginDialog').addEventListener('click', (e) => {
  if (e.target === $('editPluginDialog')) $('editPluginDialog').close();
});
$('editPluginForm').addEventListener('submit', submitEditPlugin);
$('editPluginDeleteBtn').addEventListener('click', deleteEditPlugin);

$('reviewSearchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  state.reviewQ = $('reviewSearchInput').value.trim();
  state.reviewPage = 1;
  loadReviews();
});
document.querySelectorAll('#reviewRatingChips .pm-chip').forEach((c) => {
  c.addEventListener('click', () => {
    state.reviewRating = c.dataset.rating || '';
    state.reviewPage = 1;
    document.querySelectorAll('#reviewRatingChips .pm-chip').forEach((x) => x.classList.toggle('on', x === c));
    loadReviews();
  });
});
$('mediaSearchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  state.mediaQ = $('mediaSearchInput').value.trim();
  state.mediaPage = 1;
  loadMedia();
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
document.querySelectorAll('#auditChips .pm-chip').forEach((c) => {
  c.addEventListener('click', () => {
    state.auditKind = c.dataset.kind || '';
    document.querySelectorAll('#auditChips .pm-chip').forEach((x) => x.classList.toggle('on', x === c));
    loadAudit();
  });
});

async function init() {
  // 验证账户前保持门禁态：隐藏后台内容与侧栏，避免管理员界面在网络校验期间闪现
  $('adminApp').hidden = true;
  $('gateBox').hidden = false;
  $('acShell').classList.add('ac-gated');
  try {
    if (localStorage.getItem('vaimod_ac_collapsed') === '1') $('acShell').classList.add('collapsed');
  } catch {
    /* ignore */
  }
  // 媒体类型筛选
  const mediaKind = $('mediaKind');
  if (mediaKind) {
    mediaKind.addEventListener('change', () => {
      state.mediaKind = mediaKind.value;
      state.mediaPage = 1;
      loadMedia();
    });
  }
  window.addEventListener('vaimod:auth-expired', () => {
    state.me = null;
    gateLogin('登录已过期或已在其它设备退出，请重新登录。');
  });

  let meData;
  try {
    meData = await api('/auth/me');
  } catch {
    meData = { user: null };
  }
  state.me = meData.user || null;
  if (!state.me && getAdminToken()) setAdminToken('');
  renderAuthArea();
  if (!state.me) {
    gateLogin();
    return;
  }
  if (myRank() < ROLE_RANK.admin) {
    gate('权限不足', '当前账号不是管理员，无法访问管理后台。', '返回插件集市', MARKET_URL);
    return;
  }
  $('gateBox').hidden = true;
  $('adminApp').hidden = false;
  $('acShell').classList.remove('ac-gated');
  const initial = (location.hash || '').replace('#', '');
  setPage(PAGES[initial] ? initial : 'dashboard');
}

init();
