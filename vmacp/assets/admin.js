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
  roles: { title: '身份组与权限', sub: '自定义身份组、成员分配、授权码与权限目录' },
  medals: { title: '勋章管理', sub: '定义与维护用户勋章' },
  announcements: { title: '公告管理', sub: '集市顶部公告横幅' },
  banners: { title: '首页 Banner', sub: '官网首页轮播图、标题与跳转链接' },
  audit: { title: '审计日志', sub: '后台敏感操作记录' },
  security: { title: '安全策略', sub: '人机验证组件开关与站点安全设置' },
  community: { title: '社区管理', sub: 'VaIMod 社区帖子、话题、活动、举报、申诉、创作者与作品' },
  content: { title: '文档与帮助', sub: '文档中心与帮助内容的编辑、发布与归档' },
  game: { title: '积分与激励', sub: '积分规则、任务、商城、排行榜与积分调整' },
  notify: { title: '通知与私信', sub: '向全站 / 角色 / 指定用户发送通知，管理模板与发送记录' },
  support: { title: '客服工单', sub: '工单处理、回复、指派、快捷回复与待办统计' },
  analytics: { title: '数据分析', sub: '用户、插件、社区与审计的综合趋势与报表导出' },
  integration: { title: '开放平台', sub: 'OAuth 应用、Webhook 与 API Key 管理' },
  developer: { title: '开发者工具', sub: 'CLI / API 令牌、插件模板、源码安全校验与 Webhook 测试' },
  system: { title: '系统运维', sub: '站点设置、功能开关、缓存清理、KV 查看、任务与快照' },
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
  'role.group.create': '创建身份组',
  'role.group.update': '更新身份组',
  'role.group.delete': '删除身份组',
  'role.group.copy': '复制身份组',
  'role.group.import': '导入身份组',
  'role.group.assign': '分配身份组',
  'role.group.unassign': '移除身份组成员',
  'role.group.code_create': '生成身份组授权码',
  'role.group.code_revoke': '撤销身份组授权码',
  'role.group.code_redeem': '兑换身份组授权码',
  'role.override.set': '设置用户权限覆盖',
  'role.override.clear': '清空用户权限覆盖',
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
  key:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="3.2"/><path d="m10.4 12.6 8-8M15 8l2.6 2.6M18 5l2 2"/></svg>',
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
  perms: new Set(),
  permPrefixes: [],
  wildcard: false,
  myGroups: [],
  catalog: null,
  permByKey: null,
  groups: [],
  groupsLoaded: false,
  roleCodes: [],
  roleEvents: [],
  roleMembers: [],
  roleMembersGroup: null,
  roleCodeShown: null,
  permOnlySelected: false,
  detailGrants: null,
};

const myRank = () => (state.me ? ROLE_RANK[state.me.role] || 0 : 0);

/** 权限判断：支持 `*` 与 `前缀.*` 通配（与后端 permAllows 保持一致） */
function permListAllows(list, key) {
  if (!list) return false;
  const has = (x) => (list instanceof Set ? list.has(x) : Array.isArray(list) && list.includes(x));
  if (!(list instanceof Set) && !Array.isArray(list)) return false;
  if (has('*') || has(key)) return true;
  for (const p of list) {
    if (typeof p === 'string' && p.endsWith('.*') && key.startsWith(p.slice(0, -1))) return true;
  }
  return false;
}
function setPerms(perms, wildcard) {
  const list = Array.isArray(perms) ? perms.slice() : [];
  state.wildcard = !!wildcard;
  state.perms = new Set(list);
  state.permPrefixes = list.filter((p) => typeof p === 'string' && p.endsWith('.*')).map((p) => p.slice(0, -1));
}
function hasPerm(key) {
  if (!key) return true;
  if (state.wildcard) return true;
  if (state.perms.has(key) || state.perms.has('*')) return true;
  return state.permPrefixes.some((pre) => key.startsWith(pre));
}
function hasAnyPerm(keys) {
  return (Array.isArray(keys) ? keys : [keys]).some((k) => hasPerm(k));
}
const canManageRoles = () => hasAnyPerm(['user.role.assign']);
const canManageMedals = () => hasAnyPerm(['medal.create', 'medal.update', 'medal.delete']);
const canGrantMedals = () => hasAnyPerm(['medal.grant', 'medal.revoke']);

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
  for (const grp of (state.myGroups || []).slice(0, 2)) {
    av.appendChild(el('span', { class: `ac-ub-group ac-gc-${grp.color || 'blue'}`, text: grp.name, title: grp.expiresAt ? `到期 ${fmtDate(grp.expiresAt)}` : grp.name }));
  }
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
      const canEnter = !!data.wildcard || permListAllows(data.permissions, 'admin.access');
      if (!canEnter) {
        setAdminToken(data.token);
        await api('/auth/logout', { method: 'POST' }).catch(() => null);
        setAdminToken('');
        throw new Error('当前账号没有管理后台访问权限');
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

const PAGE_PERMS = {
  dashboard: ['admin.dashboard.view'],
  plugins: ['plugin.view', 'moderation.view'],
  reviews: ['rating.view'],
  media: ['media.view.any', 'media.library.manage'],
  users: ['user.view', 'role.group.view'],
  roles: ['role.group.view'],
  medals: ['medal.view'],
  announcements: ['announcement.view'],
  banners: ['banner.view'],
  audit: ['audit.view'],
  security: ['security.settings.view'],
  community: ['community.post.view', 'community.feed.view', 'community.stats.view', 'community.report.view', 'community.topic.manage', 'community.event.manage', 'community.creator.verify', 'community.work.review'],
  content: ['content.doc.view', 'content.help.view'],
  game: ['game.point.view', 'game.task.view', 'game.shop.view', 'game.level.view'],
  notify: ['notify.inbox.view', 'notify.template.manage', 'notify.send', 'notify.broadcast', 'notify.stats.view'],
  support: ['support.ticket.view', 'support.ticket.create', 'support.feedback.view'],
  analytics: ['analytics.dashboard.view', 'analytics.report.view', 'analytics.metric.view', 'stats.overview'],
  integration: ['integration.app.view', 'integration.app.create', 'integration.webhook.create', 'integration.api.key.create'],
  developer: ['developer.api.key', 'developer.cli.token', 'developer.plugin.template', 'developer.plugin.validate', 'developer.webhook.test', 'developer.docs.view'],
  system: ['system.settings.view', 'system.status.page', 'system.logs.view', 'system.kv.inspect'],
};

function applyNavPerms() {
  const hasAccess = hasPerm('admin.access');
  document.querySelectorAll('.ac-navitem[data-nav]').forEach((b) => {
    const need = String(b.dataset.perm || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (b.dataset.module === '1') {
      b.hidden = !hasAccess || (need.length > 0 && !hasAnyPerm(need));
      return;
    }
    b.hidden = need.length > 0 && !hasAnyPerm(need);
  });
}

function firstAllowedPage() {
  for (const key of Object.keys(PAGE_PERMS)) {
    if (hasAnyPerm(PAGE_PERMS[key])) return key;
  }
  return '';
}

function setPage(name) {
  if (!PAGES[name] || (PAGE_PERMS[name] && !hasAnyPerm(PAGE_PERMS[name]))) {
    name = firstAllowedPage() || 'dashboard';
  }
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
  else if (name === 'roles') loadRoles();
  else if (name === 'medals') loadMedals();
  else if (name === 'announcements') loadAnnouncements();
  else if (name === 'banners') loadBanners();
  else if (name === 'audit') loadAudit();
  else if (name === 'security') loadSecurity();
  if (window.__vaimodAc && typeof window.__vaimodAc.onPage === 'function') window.__vaimodAc.onPage(name);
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
  { action: 'approve', label: '批量通过', cls: 'pm-btn-primary', perm: 'moderation.approve' },
  { action: 'reject', label: '批量驳回', cls: 'pm-btn-ghost', perm: 'moderation.reject' },
  { action: 'offline', label: '批量下架', cls: 'pm-btn-ghost', perm: 'moderation.offline' },
  { action: 'online', label: '批量上架', cls: 'pm-btn-ghost', perm: 'moderation.online' },
  { action: 'block', label: '批量屏蔽', cls: 'pm-btn-danger', perm: 'moderation.block' },
  { action: 'restore', label: '批量恢复', cls: 'pm-btn-ghost', perm: 'moderation.restore' },
  { action: 'delete', label: '批量彻底删除', cls: 'pm-btn-danger', perm: 'plugin.delete.any' },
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
  const canBatch = hasPerm('moderation.batch');
  for (const b of BATCH_BUTTONS) {
    if (!canBatch || !hasPerm(b.perm)) continue;
    actions.appendChild(
      el(
        'button',
        { type: 'button', class: `pm-btn pm-btn-sm ${b.cls || ''}`, disabled: count === 0, onclick: () => runBatch(b.action) },
        b.label,
      ),
    );
  }
  if (!actions.childNodes.length) {
    bar.hidden = true;
    return;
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
    if (!p.shielded && hasPerm('plugin.edit.any')) {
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
      if (hasPerm('moderation.restore')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('restore') }, '恢复插件（移出回收站）'));
      }
    } else {
      if (p.unlisted && p.liveVersion && hasPerm('moderation.online')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('online', '（清除作者下架标记，重新公开展示）') }, '恢复展示（重新上架）'));
      }
      if ((p.status === 'pending' || p.status === 'rejected') && hasPerm('moderation.approve')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('approve') }, p.liveVersion ? '通过更新并上线' : '通过审核并上线'));
      }
      if (p.status !== 'rejected' && hasPerm('moderation.reject')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('reject', '（备注必填）') }, p.liveVersion ? '驳回本次更新' : '驳回'));
      }
      if (p.liveVersion && p.status !== 'offline' && !p.unlisted && hasPerm('moderation.offline')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('offline') }, '下架插件'));
      }
      if (p.liveVersion && p.status === 'offline' && hasPerm('moderation.online')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => act('online') }, '重新上架'));
      }
      if (hasPerm('plugin.edit.any')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-ghost', onclick: () => openEditPlugin(p) }, '编辑信息'));
      }
      if (hasPerm('moderation.block')) {
        actions.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-danger', onclick: () => act('block', '（进入回收站，集市立即隐藏，备注必填）') }, '屏蔽审核（进回收站）'));
      }
      if (hasPerm('plugin.delete.any') && (!p.liveVersion || p.unlisted)) {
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
    if (actions.childNodes.length) box.appendChild(actions);
    else box.appendChild(el('p', { class: 'pm-hint', text: '当前账号在该插件上没有可执行的审核操作。' }));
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
  delBtn.hidden = !(hasPerm('plugin.delete.any') && (!p.liveVersion || p.unlisted));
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
  if (!hasPerm('user.role.assign')) return false;
  if (u.id === me.id || u.role === 'security_admin') return false;
  if (me.role === 'security_admin') return true;
  // 仅安全策略管理员可调整超级管理员 / 授予超级管理员
  if (ROLE_RANK[u.role] >= ROLE_RANK.super_admin) return false;
  // 基础管理员及以上仍遵守「不能调整同级或更高」；通过自定义身份组获得该权限的普通账号仅受上面的超级管理员约束
  const actorRank = myRank();
  if (actorRank >= ROLE_RANK.admin && actorRank <= ROLE_RANK[u.role]) return false;
  return true;
}

function roleChoices(u) {
  const me = state.me;
  if (!me) return [];
  const all = ['developer', 'admin', 'super_admin'];
  if (me.role === 'security_admin') return all;
  return all.filter((r) => ROLE_RANK[r] < ROLE_RANK.super_admin);
}

function canBanUser(u) {
  const me = state.me;
  if (!me || !u) return false;
  const need = u.banned ? 'user.unban' : 'user.ban';
  if (!hasPerm(need)) return false;
  if (u.id === me.id || u.role === 'security_admin') return false;
  if (u.role === 'super_admin' && me.role !== 'security_admin') return false;
  return true;
}

async function openUser(u) {
  state.detailUser = u;
  state.detailGrants = null;
  renderUserDialog();
  const dlg = $('userDialog');
  if (!dlg.open) dlg.showModal();
  loadUserGrants(u);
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
      el('div', { class: 'ac-ud-note', text: state.me.role === 'security_admin' ? '安全策略管理员可授予管理员与超级管理员。' : '可授予或收回管理员角色；授予或收回超级管理员仅限安全策略管理员操作。' }),
    );
  } else {
    let reason = '当前账号没有调整该用户角色的权限。';
    if (u.id === state.me.id) reason = '不能修改自己的角色。';
    else if (u.role === 'security_admin') reason = '安全策略管理员为系统唯一核心管理员，角色不可变更。';
    else if (u.role === 'super_admin' && state.me.role !== 'security_admin') reason = '仅安全策略管理员可调整超级管理员的角色。';
    else if (!canManageRoles()) reason = '调整角色需要「分配用户角色」权限。';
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
    banBox.appendChild(el('div', { class: 'ac-ud-note', text: hasAnyPerm(['user.ban', 'user.unban']) ? '当前账号不能封禁或解封该用户。' : '封禁与解封需要「封禁用户 / 解除封禁」权限。' }));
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
    medalBox.appendChild(el('div', { class: 'ac-ud-note', text: '授予或撤销勋章需要「授予勋章 / 撤销勋章」权限。' }));
  }
  grid.appendChild(medalBox);
  grid.appendChild(buildUserRbacBox(u));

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
    : '当前账号可以在用户管理中授予或撤销已有勋章；创建与编辑勋章需要「创建勋章 / 编辑勋章」权限。';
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

// ---------------- 身份组与权限（v65） ----------------

const GROUP_COLORS = ['blue', 'green', 'amber', 'red', 'purple', 'cyan', 'gray', 'gold', 'pink'];
const GROUP_COLOR_LABELS = { blue: '蓝', green: '绿', amber: '琥珀', red: '红', purple: '紫', cyan: '青', gray: '灰', gold: '金', pink: '粉' };
const ROLE_EVENT_LABELS = {
  'group.create': '创建身份组',
  'group.update': '更新身份组',
  'group.delete': '删除身份组',
  'group.assign': '分配身份组',
  'group.unassign': '移除身份组成员',
  'override.set': '设置权限覆盖',
  'code.create': '生成授权码',
  'code.revoke': '撤销授权码',
  'code.redeem': '兑换授权码',
  'group.reassign': '重新分配身份组',
  'group.inherit': '调整身份组继承',
  'group.bulk_assign': '批量分配身份组成员',
};

let catalogPromise = null;
let groupsPromise = null;

function colorDot(color) {
  const c = String(color || 'blue');
  if (c === 'gold') return 'amber';
  if (c === 'gray') return 'slate';
  return ['blue', 'green', 'amber', 'red', 'purple', 'cyan', 'pink', 'slate'].includes(c) ? c : 'blue';
}

function permLabelOf(key) {
  if (key === '*') return '全部权限';
  if (typeof key === 'string' && key.endsWith('.*')) {
    const pre = key.slice(0, -1);
    const grp = state.catalog && Array.isArray(state.catalog.groups) ? state.catalog.groups.find((x) => key.startsWith(x.id + '.')) : null;
    return grp ? `${grp.label}（全部）` : key;
  }
  const item = state.permByKey && state.permByKey.get(key);
  return item ? item.label : key;
}

function groupPermSet(gid, seen = new Set()) {
  const out = new Set();
  if (!gid || seen.has(gid)) return out;
  seen.add(gid);
  const g = (state.groups || []).find((x) => x.id === gid);
  if (!g) return out;
  for (const k of g.permissions || []) out.add(k);
  for (const pid of g.inherits || []) for (const k of groupPermSet(pid, seen)) out.add(k);
  return out;
}

function groupDescendantIds(gid) {
  const out = new Set([gid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const g of state.groups || []) {
      if (out.has(g.id)) continue;
      if ((g.inherits || []).some((p) => out.has(p))) {
        out.add(g.id);
        changed = true;
      }
    }
  }
  return out;
}

function draftEffectiveSet() {
  const draft = state.groupDraft;
  const out = new Set();
  if (!draft) return out;
  for (const k of draft.permissions) out.add(k);
  for (const pid of draft.inherits || []) for (const k of groupPermSet(pid, new Set([draft.id || '__draft__']))) out.add(k);
  return out;
}

function renderInheritPicker(selfId) {
  const box = $('groupInheritBox');
  if (!box) return;
  clear(box);
  const draft = state.groupDraft;
  if (!draft) return;
  const canInherit = hasPerm('role.group.inherit');
  const blocked = selfId ? groupDescendantIds(selfId) : new Set();
  const options = (state.groups || []).filter((g) => g.id !== selfId && !blocked.has(g.id));
  if (!options.length) {
    box.appendChild(el('span', { class: 'ac-inherit-empty', text: '暂无可继承的身份组，创建更多身份组后可在此选择父组' }));
    return;
  }
  if (!canInherit) {
    box.appendChild(el('span', { class: 'ac-inherit-empty', text: '当前账号没有「配置身份组继承」权限，继承关系只读' }));
  }
  for (const g of options) {
    const checked = draft.inherits.has(g.id);
    const cb = el('input', { type: 'checkbox', checked, disabled: !canInherit });
    const opt = el('label', { class: 'ac-inherit-opt' + (checked ? ' on' : '') },
      cb,
      el('span', { class: `ac-color-dot ac-tone-dot-${colorDot(g.color)}` }),
      el('span', { text: `${g.name}（${(g.permissions || []).length} 项）` }),
    );
    cb.addEventListener('change', () => {
      if (cb.checked) draft.inherits.add(g.id);
      else draft.inherits.delete(g.id);
      opt.classList.toggle('on', cb.checked);
      updatePermCount();
    });
    box.appendChild(opt);
  }
}

async function ensureCatalog() {
  if (state.catalog) return state.catalog;
  if (!catalogPromise) {
    catalogPromise = api('/admin/permissions')
      .then((data) => {
        state.catalog = data;
        state.permByKey = new Map((data.permissions || []).map((p) => [p.key, p]));
        return data;
      })
      .catch((err) => {
        catalogPromise = null;
        throw err;
      });
  }
  return catalogPromise;
}

async function ensureGroups(force = false) {
  if (!force && state.groupsLoaded) return state.groups;
  if (!force && groupsPromise) return groupsPromise;
  const p = api('/admin/role-groups')
    .then((data) => {
      state.groups = data.items || [];
      state.groupsLoaded = true;
      return state.groups;
    })
    .catch((err) => {
      if (groupsPromise === p) groupsPromise = null;
      throw err;
    });
  groupsPromise = p;
  return p;
}

async function refreshRoleGroupsQuietly() {
  try {
    await ensureGroups(true);
    if (state.page === 'roles') {
      renderRoleStats();
      renderRoleGroups();
      renderCodeForm();
    }
  } catch {
    /* ignore */
  }
}

async function loadRoles() {
  const listBox = $('roleGroupList');
  const hint = $('roleGroupHint');
  if (hint) hint.textContent = '正在加载…';
  skeletonLines(listBox, 3);
  if ($('newGroupBtn')) $('newGroupBtn').hidden = !hasPerm('role.group.create');
  if ($('exportGroupsBtn')) $('exportGroupsBtn').hidden = !hasPerm('role.group.export');
  if ($('importGroupsBtn')) {
    $('importGroupsBtn').hidden = !(hasPerm('role.group.permission.edit') && hasAnyPerm(['role.group.import', 'role.group.create']));
  }
  const redeemBox = $('roleRedeemBox');
  if (redeemBox) redeemBox.hidden = !hasPerm('role.group.assign');
  try {
    await Promise.all([ensureCatalog(), ensureGroups(true)]);
    renderRoleStats();
    renderRoleGroups();
    renderCodeForm();
    renderCodeShown();
    loadRoleCodes();
    loadRoleEvents();
    loadDevStore();
    const navBadge = $('navRoleCount');
    if (navBadge) {
      const n = state.groups.length;
      navBadge.textContent = String(n);
      navBadge.hidden = n === 0;
    }
  } catch (err) {
    clear(listBox);
    listBox.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: `加载失败：${err.message || err}` })));
    if (hint) hint.textContent = '加载失败';
  }
}

async function loadDevStore() {
  try {
    state.devStore = await api('/admin/dev-store');
  } catch {
    state.devStore = { configured: false, ok: false };
  }
  if (state.page === 'roles') renderRoleStats();
}

function renderRoleStats() {
  const box = $('roleStats');
  if (!box) return;
  clear(box);
  const totalPerms = state.catalog ? Number(state.catalog.total || 0) : 0;
  const members = (state.groups || []).reduce((n, g) => n + (Number(g.activeMemberCount ?? g.memberCount) || 0), 0);
  const cards = [
    { label: '身份组', value: (state.groups || []).length, icon: 'shield', tone: 'red' },
    { label: '可分配权限', value: totalPerms, icon: 'key', tone: 'blue' },
    { label: '身份组成员', value: members, icon: 'users', tone: 'purple' },
  ];
  const ds = state.devStore;
  if (ds && ds.configured && ds.ok) {
    cards.push({ label: `Dev 存储节点在线 · ${ds.dbs || 0} 库 / ${ds.kvs || 0} KV · ${ds.rows || 0} 行`, value: '在线', icon: 'box', tone: 'green' });
  } else if (ds && ds.configured) {
    cards.push({ label: 'Dev 存储节点不可达', value: '离线', icon: 'box', tone: 'amber' });
  }
  for (const c of cards) {
    box.appendChild(
      el('div', { class: 'ac-stat' },
        svgBox(c.icon, `ac-stat-ic ac-tone-${c.tone}`),
        el('div', { class: 'ac-stat-text' },
          el('div', { class: 'ac-stat-n', text: String(c.value) }),
          el('div', { class: 'ac-stat-l', text: c.label }),
        ),
      ),
    );
  }
}

function renderRoleGroups() {
  const box = $('roleGroupList');
  if (!box) return;
  clear(box);
  const hint = $('roleGroupHint');
  const total = (state.groups || []).length;
  if (hint) hint.textContent = total ? `共 ${total} 个身份组 · 权限总数 ${state.catalog ? state.catalog.total : 0} 项` : '';
  if (!total) {
    box.appendChild(
      el('div', { class: 'ac-empty' },
        el('p', { text: '还没有自定义身份组' }),
        hasPerm('role.group.create')
          ? el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => openGroupDialog(null) }, '新建第一个身份组')
          : null,
      ),
    );
    return;
  }
  for (const g of state.groups) {
    const card = el('div', { class: `ac-group-card ac-gc-${g.color || 'blue'}` });
    const badgeText = (g.badge || g.name.slice(0, 2)).slice(0, 2);
    const head = el('div', { class: 'ac-group-head' },
      el('span', { class: 'ac-group-badge', text: badgeText }),
      el('div', { class: 'ac-group-title' },
        el('strong', { text: g.name }),
        g.isSystem ? el('span', { class: 'pm-badge', text: '内置' }) : null,
      ),
      el('span', { class: 'ac-group-count', text: `${groupPermSet(g.id).size} 项权限` }),
    );
    card.appendChild(head);
    card.appendChild(el('p', { class: 'ac-group-desc', text: g.description || '暂无说明' }));
    const inheritedNames = (g.inherits || []).map((pid) => ((state.groups || []).find((x) => x.id === pid) || {}).name || pid);
    if (inheritedNames.length) {
      const inhBox = el('div', { class: 'ac-group-inherits' });
      inhBox.appendChild(el('span', { class: 'pm-hint', text: '继承自：' }));
      for (const nm of inheritedNames) inhBox.appendChild(el('span', { class: 'ac-inherit-chip', text: nm }));
      card.appendChild(inhBox);
    }
    const active = Number(g.activeMemberCount ?? g.memberCount ?? 0);
    const all = Number(g.memberCount ?? active);
    const meta = el('div', { class: 'ac-group-meta' },
      el('span', { text: `成员 ${active} 人${all > active ? `（含已过期 ${all - active}）` : ''}` }),
      el('span', { text: `优先级 ${g.priority ?? 0}` }),
    );
    card.appendChild(meta);
    const perms = [...groupPermSet(g.id)];
    const pv = el('div', { class: 'ac-group-perms' });
    for (const k of perms.slice(0, 6)) pv.appendChild(el('span', { class: 'ac-perm-chip', text: permLabelOf(k), title: k }));
    if (perms.length > 6) pv.appendChild(el('span', { class: 'ac-perm-chip ac-perm-more', text: `+${perms.length - 6}` }));
    if (!perms.length) pv.appendChild(el('span', { class: 'pm-hint', text: '未包含任何权限' }));
    card.appendChild(pv);
    const btns = el('div', { class: 'ac-group-btns' });
    if (hasPerm('role.group.update')) btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => openGroupDialog(g) }, '编辑权限'));
    btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => openMembersDialog(g) }, '成员'));
    if (hasPerm('role.group.code.create')) {
      btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => {
        const sel = $('codeGroupSelect');
        if (sel) {
          sel.value = g.id;
          sel.scrollIntoView({ block: 'center', behavior: 'smooth' });
          sel.focus({ preventScroll: true });
        }
      } }, '生成授权码'));
    }
    if (hasPerm('role.group.copy')) btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', onclick: () => copyGroup(g) }, '复制'));
    if (hasPerm('role.group.delete')) btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-danger', onclick: () => deleteGroup(g) }, '删除'));
    card.appendChild(btns);
    box.appendChild(card);
  }
}

async function copyGroup(g) {
  const input = window.prompt(`复制身份组「${g.name}」，请输入新名称（2-24 字符）`, `${g.name} 副本`.slice(0, 24));
  if (input === null) return;
  const name = input.trim();
  if (name.length < 2) {
    toast('名称至少 2 个字符', 'err');
    return;
  }
  try {
    await api(`/admin/role-groups/${encodeURIComponent(g.id)}/copy`, { method: 'POST', body: { name } });
    toast('已复制身份组');
    await loadRoles();
  } catch (err) {
    toast(err.message || '复制失败', 'err');
  }
}

async function deleteGroup(g) {
  const tip = g.memberCount
    ? `删除身份组「${g.name}」？\n将同时移除 ${g.memberCount} 名成员的身份组关系，且无法恢复。`
    : `删除身份组「${g.name}」？此操作无法恢复。`;
  if (!confirm(tip)) return;
  try {
    await api(`/admin/role-groups/${encodeURIComponent(g.id)}`, { method: 'DELETE' });
    toast('身份组已删除');
    await loadRoles();
  } catch (err) {
    toast(err.message || '删除失败', 'err');
  }
}

// ---------- 新建 / 编辑身份组 ----------

function renderGroupColors(selected) {
  const box = $('groupColors');
  if (!box) return;
  clear(box);
  for (const c of GROUP_COLORS) {
    const on = c === selected;
    const radio = el('input', { type: 'radio', name: 'color', value: c, checked: on });
    const opt = el('label', { class: 'ac-color-opt' + (on ? ' on' : '') },
      radio,
      el('span', { class: `ac-color-dot ac-tone-dot-${colorDot(c)}` }),
      el('span', { text: GROUP_COLOR_LABELS[c] || c }),
    );
    radio.addEventListener('change', () => {
      box.querySelectorAll('.ac-color-opt').forEach((x) => x.classList.toggle('on', x === opt));
    });
    box.appendChild(opt);
  }
}

function updatePermCount() {
  const box = $('permCount');
  if (!box || !state.groupDraft || !state.catalog) return;
  const eff = draftEffectiveSet().size;
  box.textContent = `已选 ${state.groupDraft.permissions.size} 项${eff > state.groupDraft.permissions.size ? `（含继承共 ${eff} 项）` : ''} / 共 ${state.catalog.total || 0} 项`;
}

function renderPermPicker() {
  const box = $('permPicker');
  if (!box) return;
  clear(box);
  const cat = state.catalog;
  const draft = state.groupDraft;
  if (!cat || !draft) return;
  const editable = !draft.id || hasPerm('role.group.permission.edit');
  const q = String(($('permSearch') && $('permSearch').value) || '').trim().toLowerCase();
  const onlySel = !!($('permOnlySelected') && $('permOnlySelected').checked);
  updatePermCount();
  if (!editable) {
    box.appendChild(el('p', { class: 'ac-hint', text: '当前账号没有「修改身份组权限」权限，权限选择只读。可编辑名称、说明与颜色。' }));
  }
  let shown = 0;
  for (const grp of cat.groups || []) {
    const perms = (cat.permissions || []).filter((p) => p.group === grp.id);
    let list = q
      ? perms.filter((p) => p.key.toLowerCase().includes(q) || String(p.label || '').toLowerCase().includes(q) || String(p.desc || '').toLowerCase().includes(q))
      : perms;
    if (onlySel) list = list.filter((p) => draft.permissions.has(p.key));
    if (!list.length) continue;
    shown += 1;
    const selInGroup = list.filter((p) => draft.permissions.has(p.key)).length;
    const groupBox = el('div', { class: 'ac-perm-group' });
    const allOn = list.every((p) => draft.permissions.has(p.key));
    const ghead = el('div', { class: 'ac-perm-group-head' },
      el('span', { class: `ac-perm-dot ac-tone-dot-${colorDot(grp.color)}` }),
      el('strong', { text: `${grp.label}（${list.length}${selInGroup ? ` · 已选 ${selInGroup}` : ''}）` }),
      el('span', { class: 'ac-hint', text: grp.desc || '' }),
    );
    if (editable) {
      ghead.appendChild(
        el('button', {
          type: 'button',
          class: 'ac-perm-toggle',
          onclick: (e) => {
            e.preventDefault();
            const on = !allOn;
            for (const p of list) {
              if (on) draft.permissions.add(p.key);
              else draft.permissions.delete(p.key);
            }
            renderPermPicker();
          },
        }, allOn ? '取消本组' : '全选本组'),
      );
    }
    groupBox.appendChild(ghead);
    const grid = el('div', { class: 'ac-perm-items' });
    for (const p of list) {
      const checked = draft.permissions.has(p.key);
      const id = 'perm_' + p.key.replace(/[^a-zA-Z0-9]/g, '_');
      const cb = el('input', { type: 'checkbox', id, checked, disabled: !editable });
      const label = el('label', { class: 'ac-perm-item' + (checked ? ' on' : ''), for: id, title: `${p.key}${p.desc ? ' · ' + p.desc : ''}` },
        cb,
        el('span', { class: 'ac-perm-item-text' },
          el('strong', { text: p.label || p.key }),
          el('em', { text: p.key }),
        ),
      );
      cb.addEventListener('change', () => {
        if (cb.checked) draft.permissions.add(p.key);
        else draft.permissions.delete(p.key);
        label.classList.toggle('on', cb.checked);
        updatePermCount();
      });
      grid.appendChild(label);
    }
    groupBox.appendChild(grid);
    box.appendChild(groupBox);
  }
  if (!shown) {
    box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: onlySel ? '还没有勾选任何权限' : q ? `没有匹配「${q}」的权限` : '权限目录为空' })));
  }
}

async function openGroupDialog(g) {
  try {
    await ensureCatalog();
  } catch (err) {
    toast(err.message || '权限目录加载失败', 'err');
    return;
  }
  const form = $('groupForm');
  form.reset();
  $('groupFormMsg').hidden = true;
  const isEdit = !!g;
  state.groupDraft = {
    id: isEdit ? g.id : '',
    permissions: new Set(isEdit ? g.permissions || [] : []),
    inherits: new Set(isEdit ? g.inherits || [] : []),
  };
  $('groupDialogTitle').textContent = isEdit ? `编辑身份组：${g.name}` : '新建身份组';
  form.elements.id.value = isEdit ? g.id : '';
  form.elements.name.value = isEdit ? g.name : '';
  form.elements.badge.value = isEdit ? g.badge || '' : '';
  form.elements.description.value = isEdit ? g.description || '' : '';
  form.elements.priority.value = String(isEdit ? g.priority ?? 0 : 0);
  renderGroupColors(isEdit ? g.color || 'blue' : 'blue');
  const tplSel = $('groupTemplateSelect');
  clear(tplSel);
  tplSel.appendChild(el('option', { value: '', text: '不使用模板' }));
  for (const t of state.catalog.templates || []) {
    tplSel.appendChild(el('option', { value: t.id, text: `${t.name}（${(t.permissions || []).length} 项权限）` }));
  }
  const canEditPerms = !isEdit || hasPerm('role.group.permission.edit');
  tplSel.disabled = !canEditPerms;
  $('permSearch').value = '';
  $('permClearBtn').disabled = !canEditPerms;
  if ($('permOnlySelected')) $('permOnlySelected').checked = false;
  renderInheritPicker(isEdit ? g.id : '');
  renderPermPicker();
  $('groupSaveBtn').disabled = false;
  const dlg = $('groupDialog');
  if (!dlg.open) dlg.showModal();
}

async function submitGroup(e) {
  e.preventDefault();
  const form = $('groupForm');
  const msg = $('groupFormMsg');
  msg.hidden = true;
  const btn = $('groupSaveBtn');
  const id = form.elements.id.value;
  const draft = state.groupDraft || { id: '', permissions: new Set() };
  const name = form.elements.name.value.trim();
  if (name.length < 2) {
    msg.textContent = '身份组名称至少 2 个字符';
    msg.hidden = false;
    return;
  }
  const colorEl = form.querySelector('input[name="color"]:checked');
  const body = {
    name,
    badge: form.elements.badge.value.trim(),
    description: form.elements.description.value.trim(),
    color: colorEl ? colorEl.value : 'blue',
    priority: Number(form.elements.priority.value || 0),
  };
  const editingPerms = !id || hasPerm('role.group.permission.edit');
  if (editingPerms) body.permissions = [...draft.permissions];
  if (!id || hasPerm('role.group.inherit')) body.inherits = [...(draft.inherits || [])];
  btn.disabled = true;
  try {
    if (id) await api('/admin/role-groups/' + encodeURIComponent(id), { method: 'PATCH', body });
    else await api('/admin/role-groups', { method: 'POST', body });
    $('groupDialog').close();
    toast(id ? '身份组已更新' : '身份组已创建');
    await loadRoles();
  } catch (err) {
    msg.textContent = err.message || '保存失败';
    msg.hidden = false;
    btn.disabled = false;
  }
}

// ---------- 成员分配 ----------

async function openMembersDialog(g) {
  state.roleMembersGroup = g;
  state.roleMembers = [];
  $('membersTitle').textContent = `身份组成员：${g.name}`;
  $('membersSub').textContent = `${(g.permissions || []).length} 项权限 · ${g.description || '暂无说明'}`;
  $('memberUserInput').value = '';
  $('memberNoteInput').value = '';
  $('memberExpireInput').value = '';
  $('memberMsg').hidden = true;
  const addBox = $('memberAddBox');
  if (addBox) addBox.hidden = !hasPerm('role.group.assign');
  const bulkBox = $('memberBulkBox');
  if (bulkBox) bulkBox.hidden = !hasPerm('role.group.assign');
  if ($('memberBulkInput')) $('memberBulkInput').value = '';
  if ($('memberBulkMsg')) $('memberBulkMsg').hidden = true;
  renderMemberList(true);
  const dlg = $('membersDialog');
  if (!dlg.open) dlg.showModal();
  await loadMembers(g);
}

async function loadMembers(g) {
  try {
    const data = await api(`/admin/role-groups/${encodeURIComponent(g.id)}/members`);
    if (state.roleMembersGroup !== g) return;
    state.roleMembers = data.items || [];
    renderMemberList();
  } catch (err) {
    if (state.roleMembersGroup !== g) return;
    clear($('memberList'));
    $('memberList').appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

function renderMemberList(loading = false) {
  const box = $('memberList');
  if (!box) return;
  clear(box);
  if (loading) {
    box.appendChild(el('p', { class: 'pm-hint', text: '正在加载成员…' }));
    return;
  }
  const items = state.roleMembers || [];
  if (!items.length) {
    box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: '该身份组还没有成员' })));
    return;
  }
  const g = state.roleMembersGroup;
  const canRemove = hasPerm('role.group.unassign');
  for (const m of items) {
    const row = el('div', { class: 'ac-member-row' });
    row.appendChild(avatarNode({ avatar: m.avatar, username: m.username, displayName: m.displayName }, 28));
    row.appendChild(
      el('div', { class: 'ac-member-text' },
        el('strong', { text: m.displayName || m.username }),
        el('span', { text: `@${m.username} · 角色 ${roleLabel(m.role)}${m.note ? ' · ' + m.note : ''}` }),
      ),
    );
    const expText = m.expiresAt ? (m.expired ? `已过期 ${fmtDate(m.expiresAt)}` : `到期 ${fmtDate(m.expiresAt)}`) : '永久有效';
    row.appendChild(el('span', { class: 'ac-member-exp' + (m.expired ? ' expired' : ''), text: expText }));
    if (canRemove && g) {
      row.appendChild(
        el('button', {
          type: 'button',
          class: 'pm-btn pm-btn-sm pm-btn-ghost',
          onclick: async () => {
            if (!confirm(`从身份组「${g.name}」移除 @${m.username}？`)) return;
            try {
              await api(`/admin/role-groups/${encodeURIComponent(g.id)}/members/${encodeURIComponent(m.userId)}`, { method: 'DELETE' });
              toast('已移除成员');
              await loadMembers(g);
              refreshRoleGroupsQuietly();
            } catch (err) {
              toast(err.message || '操作失败', 'err');
            }
          },
        }, '移除'),
      );
    }
    box.appendChild(row);
  }
}

async function addMember() {
  const g = state.roleMembersGroup;
  if (!g) return;
  const msg = $('memberMsg');
  msg.hidden = true;
  const who = $('memberUserInput').value.trim();
  if (!who) {
    msg.textContent = '请输入用户名（@name）或用户 ID';
    msg.hidden = false;
    return;
  }
  let expiresAt = null;
  const expVal = $('memberExpireInput').value;
  if (expVal) {
    const ts = Math.floor(new Date(expVal).getTime() / 1000);
    if (!Number.isFinite(ts) || ts * 1000 <= Date.now()) {
      msg.textContent = '到期时间必须晚于当前时间';
      msg.hidden = false;
      return;
    }
    expiresAt = ts;
  }
  const btn = $('memberAddBtn');
  btn.disabled = true;
  try {
    const res = await api(`/admin/role-groups/${encodeURIComponent(g.id)}/members`, {
      method: 'POST',
      body: { userId: who, expiresAt, note: $('memberNoteInput').value.trim() },
    });
    const uname = res && res.user && res.user.username ? '@' + res.user.username : who;
    toast(`已分配身份组「${g.name}」给 ${uname}`);
    $('memberUserInput').value = '';
    $('memberNoteInput').value = '';
    $('memberExpireInput').value = '';
    await loadMembers(g);
    refreshRoleGroupsQuietly();
  } catch (err) {
    msg.textContent = err.message || '分配失败';
    msg.hidden = false;
  } finally {
    btn.disabled = false;
  }
}

async function addMemberBulk() {
  const g = state.roleMembersGroup;
  if (!g) return;
  const msg = $('memberBulkMsg');
  msg.hidden = true;
  const raw = String($('memberBulkInput').value || '').trim();
  if (!raw) {
    msg.textContent = '请输入至少一个用户名或用户 ID';
    msg.hidden = false;
    return;
  }
  const usernames = [...new Set(raw.split(/[\n,，;；\s]+/).map((x) => x.trim()).filter(Boolean))];
  if (usernames.length > 100) {
    msg.textContent = '一次最多批量分配 100 个用户，请分批提交';
    msg.hidden = false;
    return;
  }
  const btn = $('memberBulkBtn');
  btn.disabled = true;
  try {
    const res = await api(`/admin/role-groups/${encodeURIComponent(g.id)}/members/bulk`, {
      method: 'POST',
      body: { usernames, note: $('memberNoteInput').value.trim() },
    });
    const failed = (res.failures || []).map((f) => `${f.username}（${f.reason}）`).join('；');
    toast(`批量分配完成：成功 ${res.assigned || 0} 人${res.failed ? `，失败 ${res.failed} 人` : ''}`, res.failed ? 'err' : 'ok');
    if (failed) {
      msg.textContent = `失败：${failed}`;
      msg.hidden = false;
    }
    $('memberBulkInput').value = '';
    await loadMembers(g);
    refreshRoleGroupsQuietly();
  } catch (err) {
    msg.textContent = err.message || '批量分配失败';
    msg.hidden = false;
  } finally {
    btn.disabled = false;
  }
}

// ---------- 授权码 ----------

function renderCodeForm() {
  const box = $('roleCodeForm');
  if (!box) return;
  clear(box);
  if (!hasPerm('role.group.code.create')) {
    box.appendChild(el('p', { class: 'ac-hint', text: '当前账号没有生成授权码的权限（需要「生成身份组授权码」）。' }));
    return;
  }
  if (!(state.groups || []).length) {
    box.appendChild(el('p', { class: 'ac-hint', text: '还没有身份组，请先创建身份组后再生成授权码。' }));
    return;
  }
  const sel = el('select', { id: 'codeGroupSelect', 'aria-label': '选择身份组' });
  for (const g of state.groups) sel.appendChild(el('option', { value: g.id, text: `${g.name}（${(g.permissions || []).length} 项权限）` }));
  const uses = el('input', { id: 'codeMaxUses', type: 'number', min: '1', max: '1000', value: '1', 'aria-label': '可用次数', title: '该授权码最多可被兑换的次数' });
  const exp = el('select', { id: 'codeExpires', 'aria-label': '有效期' },
    el('option', { value: '86400', text: '1 天有效' }),
    el('option', { value: '604800', text: '7 天有效', selected: true }),
    el('option', { value: '2592000', text: '30 天有效' }),
    el('option', { value: '7776000', text: '90 天有效' }),
  );
  const grant = el('select', { id: 'codeGrantDays', 'aria-label': '加入后有效期', title: '兑换后身份组资格的有效期' },
    el('option', { value: '0', text: '永久有效' }),
    el('option', { value: '7', text: '7 天后到期' }),
    el('option', { value: '30', text: '30 天后到期' }),
    el('option', { value: '90', text: '90 天后到期' }),
    el('option', { value: '365', text: '365 天后到期' }),
  );
  box.append(
    el('div', { class: 'ac-role-code-row' },
      el('label', { class: 'ac-role-code-field' }, el('span', { text: '身份组' }), sel),
      el('label', { class: 'ac-role-code-field ac-role-code-num' }, el('span', { text: '可用次数' }), uses),
      el('label', { class: 'ac-role-code-field ac-role-code-exp' }, el('span', { text: '有效期' }), exp),
      el('label', { class: 'ac-role-code-field ac-role-code-exp' }, el('span', { text: '加入后有效期' }), grant),
    ),
  );
  const note = el('input', { id: 'codeNote', maxlength: '100', placeholder: '备注（可选，仅管理员可见）', 'aria-label': '授权码备注' });
  const btn = el('button', { type: 'button', id: 'codeCreateBtn', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: createCode }, '生成授权码');
  box.append(
    el('div', { class: 'ac-role-code-row ac-role-code-note' }, note, btn),
  );
}

async function createCode() {
  const sel = $('codeGroupSelect');
  if (!sel) return;
  const btn = $('codeCreateBtn');
  btn.disabled = true;
  try {
    const data = await api(`/admin/role-groups/${encodeURIComponent(sel.value)}/codes`, {
      method: 'POST',
      body: {
        maxUses: Number(($('codeMaxUses') && $('codeMaxUses').value) || 1),
        expiresInSec: Number(($('codeExpires') && $('codeExpires').value) || 604800),
        note: ($('codeNote') && $('codeNote').value.trim()) || '',
        grantDays: Number(($('codeGrantDays') && $('codeGrantDays').value) || 0),
      },
    });
    state.roleCodeShown = { code: data.code, groupName: data.groupName, maxUses: data.maxUses, expiresAt: data.expiresAt, grantDays: data.grantDays || 0 };
    if ($('codeNote')) $('codeNote').value = '';
    toast('授权码已生成，请立即复制保存（仅本次显示）');
    renderCodeShown();
    loadRoleCodes();
    loadRoleEvents();
  } catch (err) {
    toast(err.message || '生成失败', 'err');
  } finally {
    btn.disabled = false;
  }
}

function renderCodeShown() {
  const box = $('roleCodeShown');
  if (!box) return;
  clear(box);
  const s = state.roleCodeShown;
  if (!s) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.append(
    el('div', { class: 'ac-code-shown-head' },
      el('strong', { text: `新授权码 · ${s.groupName}` }),
      el('span', { class: 'ac-hint', text: `可用 ${s.maxUses} 次${s.grantDays ? ` · 加入后 ${s.grantDays} 天到期` : ''} · ${fmtTime(s.expiresAt)} 到期 · 仅本次显示` }),
    ),
    el('div', { class: 'ac-code-shown-row' },
      el('code', { class: 'ac-code-value', text: s.code }),
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => copy(s.code) }, '复制授权码'),
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', onclick: () => { state.roleCodeShown = null; renderCodeShown(); } }, '隐藏'),
    ),
  );
}

async function loadRoleCodes() {
  const box = $('roleCodeList');
  if (!box) return;
  const head = () =>
    el('div', { class: 'ac-tr ac-th' },
      el('span', { text: '身份组' }),
      el('span', { text: '剩余 / 总数' }),
      el('span', { text: '到期' }),
      el('span', { class: 'ac-cell ac-right', text: '操作' }),
    );
  clear(box);
  box.appendChild(head());
  try {
    const data = await api('/admin/role-groups/codes');
    const items = data.items || [];
    clear(box);
    box.appendChild(head());
    if (!items.length) {
      box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: '暂无有效授权码' })));
      return;
    }
    const canRevoke = hasPerm('role.group.code.revoke');
    for (const c of items) {
      const remaining = Math.max(0, Number(c.maxUses || 0) - Number(c.uses || 0));
      box.appendChild(
        el('div', { class: 'ac-tr' },
          el('div', { class: 'ac-cell' },
            el('strong', { class: 'ac-ellipsis', text: c.groupName || '—' }),
            c.note ? el('span', { class: 'pm-hint ac-ellipsis', text: c.note }) : null,
          ),
          el('div', { class: 'ac-cell' }, el('span', { class: 'pm-badge', text: `${remaining} / ${c.maxUses}` })),
          el('div', { class: 'ac-cell' }, el('span', { class: 'ac-ellipsis pm-hint', text: `${fmtTime(c.expiresAt)}${c.grantDays ? ` · 加入后 ${c.grantDays} 天` : ''}` })),
          el('div', { class: 'ac-cell ac-right' },
            canRevoke
              ? el('button', {
                type: 'button',
                class: 'pm-btn pm-btn-sm pm-btn-danger',
                onclick: async () => {
                  if (!confirm('撤销该授权码？撤销后立即失效。')) return;
                  try {
                    await api('/admin/role-groups/codes/' + encodeURIComponent(c.id), { method: 'DELETE' });
                    toast('授权码已撤销');
                    loadRoleCodes();
                    loadRoleEvents();
                  } catch (err) {
                    toast(err.message || '撤销失败', 'err');
                  }
                },
              }, '撤销')
              : el('span', { class: 'pm-hint', text: '—' }),
          ),
        ),
      );
    }
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

async function redeemCode() {
  const input = $('redeemCodeInput');
  if (!input) return;
  const code = input.value.trim();
  if (!code) {
    toast('请输入授权码', 'err');
    return;
  }
  const targetEl = $('redeemTargetInput');
  const btn = $('redeemCodeBtn');
  btn.disabled = true;
  try {
    const data = await api('/admin/role-groups/codes/redeem', {
      method: 'POST',
      body: { code, userId: targetEl ? targetEl.value.trim() : '' },
    });
    toast(`已加入身份组「${data.group ? data.group.name : ''}」`);
    input.value = '';
    if (targetEl) targetEl.value = '';
    loadRoleCodes();
    loadRoleEvents();
    refreshRoleGroupsQuietly();
  } catch (err) {
    toast(err.message || '兑换失败', 'err');
  } finally {
    btn.disabled = false;
  }
}

async function loadRoleEvents() {
  const box = $('roleEventList');
  if (!box) return;
  clear(box);
  box.appendChild(el('p', { class: 'ac-hint', text: '加载中…' }));
  try {
    const data = await api('/admin/role-groups/events?limit=60');
    const items = data.items || [];
    clear(box);
    if (!items.length) {
      box.appendChild(el('div', { class: 'ac-empty' }, el('p', { text: '暂无权限变更记录' })));
      return;
    }
    for (const e of items) {
      const label = ROLE_EVENT_LABELS[e.action] || e.action;
      const scope = [e.groupName ? `「${e.groupName}」` : '', e.targetUserName ? `→ ${e.targetUserName}` : ''].filter(Boolean).join(' ');
      const metaText = [e.actorName || '', e.detail || ''].filter(Boolean).join(' · ');
      box.appendChild(
        el('div', { class: 'ac-feed-item' },
          el('span', { class: 'ac-feed-dot' }),
          el('div', { class: 'ac-feed-main' },
            el('div', { class: 'ac-feed-title', text: `${label}${scope ? ' · ' + scope : ''}` }),
            el('div', { class: 'ac-feed-meta', text: metaText || '—' }),
          ),
          el('span', { class: 'ac-feed-time', text: fmtTime(e.createdAt) }),
        ),
      );
    }
  } catch (err) {
    clear(box);
    box.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

// ---------- 导入 / 导出 ----------

async function exportGroups() {
  try {
    const data = await api('/admin/role-groups/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `vaimod-role-groups-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
    toast(`已导出 ${(data.groups || []).length} 个身份组`);
  } catch (err) {
    toast(err.message || '导出失败', 'err');
  }
}

async function importGroupsFromFile(file) {
  if (!file) return;
  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch {
    toast('JSON 文件解析失败', 'err');
    return;
  }
  const groups = Array.isArray(payload) ? payload : payload && Array.isArray(payload.groups) ? payload.groups : [];
  if (!groups.length) {
    toast('文件中没有可导入的身份组', 'err');
    return;
  }
  if (!confirm(`导入 ${groups.length} 个身份组？同名身份组会被跳过。`)) return;
  try {
    const data = await api('/admin/role-groups/import', { method: 'POST', body: { groups } });
    const skipped = data.skipped || [];
    toast(`导入完成：新建 ${data.created || 0} 个${skipped.length ? `，跳过 ${skipped.length} 个` : ''}`, skipped.length ? 'err' : 'ok');
    if (skipped.length) console.warn('[身份组导入跳过]', skipped);
    await loadRoles();
  } catch (err) {
    toast(err.message || '导入失败', 'err');
  }
}

// ---------- 用户详情：身份组 / 权限覆盖 ----------

async function loadUserGrants(u) {
  const fallback = { groups: [], overrides: [], effective: { count: 0, wildcard: false, permissions: [] } };
  if (!hasAnyPerm(['role.group.view', 'user.view'])) {
    state.detailGrants = { ...fallback, error: '当前账号没有查看用户权限信息的权限' };
    if (state.detailUser === u) renderUserDialog();
    return;
  }
  try {
    const jobs = [api(`/admin/users/${encodeURIComponent(u.id)}/grants`)];
    jobs.push(hasPerm('role.group.view') && !state.groupsLoaded ? ensureGroups().catch(() => null) : Promise.resolve(null));
    jobs.push(hasAnyPerm(['role.override.set', 'role.group.view']) && !state.catalog ? ensureCatalog().catch(() => null) : Promise.resolve(null));
    const [data] = await Promise.all(jobs);
    if (state.detailUser !== u) return;
    state.detailGrants = data;
    renderUserDialog();
  } catch (err) {
    if (state.detailUser !== u) return;
    state.detailGrants = { ...fallback, error: err.message || '加载失败' };
    renderUserDialog();
  }
}

async function saveOverrides(u, list, okMsg) {
  try {
    const data = await api(`/admin/users/${encodeURIComponent(u.id)}/overrides`, {
      method: 'PUT',
      body: { overrides: list.map((o) => ({ key: o.key, effect: o.effect, reason: o.reason || '' })) },
    });
    toast(okMsg);
    const g = state.detailGrants || { groups: [], overrides: [], effective: {} };
    g.overrides = data.overrides || [];
    g.effective = data.effective || g.effective;
    state.detailGrants = g;
    renderUserDialog();
    return true;
  } catch (err) {
    toast(err.message || '保存失败', 'err');
    return false;
  }
}

function buildUserRbacBox(u) {
  const box = el('div', { class: 'ac-ud-box span2 ac-grant-box' });
  box.appendChild(el('h4', { text: '身份组与权限' }));
  const g = state.detailGrants;
  if (!g) {
    box.appendChild(el('div', { class: 'ac-ud-note', text: '正在加载身份组与权限…' }));
    return box;
  }
  if (g.error) {
    box.appendChild(el('div', { class: 'ac-ud-note', text: `加载失败：${g.error}` }));
    box.appendChild(
      el('div', { class: 'ac-ud-row' },
        el('button', {
          type: 'button',
          class: 'pm-btn pm-btn-sm',
          onclick: () => {
            state.detailGrants = null;
            renderUserDialog();
            loadUserGrants(u);
          },
        }, '重试'),
      ),
    );
    return box;
  }
  const isRoot = u.role === 'security_admin';
  const groups = g.groups || [];
  const overrides = g.overrides || [];
  const effective = g.effective || { count: 0, wildcard: false };
  box.appendChild(
    el('div', {
      class: 'ac-ud-note',
      text: isRoot
        ? '安全策略管理员为系统根账号，默认拥有全部权限，无需分配身份组，也不能设置权限覆盖。'
        : effective.wildcard
          ? '有效权限：全部权限（通配）。身份组在角色默认权限之上叠加；用户级「拒绝」优先于身份组。'
          : `有效权限：${effective.count || 0} 项（角色默认 + 身份组 − 拒绝覆盖）。用户级「拒绝」优先于身份组。`,
    }),
  );
  const effList = Array.isArray(effective.permissions) ? effective.permissions : [];
  if (!isRoot && effList.length) {
    const det = el('details', { class: 'ac-grant-details' });
    det.appendChild(el('summary', { text: `查看有效权限明细（${effList.length} 项）` }));
    const wrapP = el('div', { class: 'ac-grant-perms' });
    const grps = (state.catalog && state.catalog.groups) || [{ id: '', label: '有效权限' }];
    for (const grp of grps) {
      const keys = grp.id ? effList.filter((k) => ((state.permByKey && state.permByKey.get(k) && state.permByKey.get(k).group) || k.split('.')[0]) === grp.id) : effList;
      if (!keys.length) continue;
      const row = el('div', { class: 'ac-grant-eff' });
      row.appendChild(el('strong', { text: `${grp.label}（${keys.length}）` }));
      const cap = grp.id ? 12 : 30;
      for (const k of keys.slice(0, cap)) row.appendChild(el('span', { class: 'ac-perm-chip', text: permLabelOf(k), title: k }));
      if (keys.length > cap) row.appendChild(el('span', { class: 'ac-perm-chip ac-perm-more', text: `+${keys.length - cap}` }));
      wrapP.appendChild(row);
    }
    det.appendChild(wrapP);
    box.appendChild(det);
  }
  if (isRoot) return box;

  const reloadGrants = () => {
    state.detailGrants = null;
    renderUserDialog();
    loadUserGrants(u);
  };

  // 已分配身份组
  box.appendChild(el('div', { class: 'ac-grant-sub', text: '已分配身份组' }));
  const chips = el('div', { class: 'ac-grant-chips' });
  if (!groups.length) chips.appendChild(el('span', { class: 'pm-hint', text: '未分配任何身份组（仅使用角色默认权限）' }));
  for (const gr of groups) {
    const chip = el('span', { class: `ac-group-chip ac-gc-${gr.color || 'blue'}` },
      el('span', { class: 'ac-group-dot' }),
      el('strong', { text: gr.name }),
      gr.badge ? el('em', { text: gr.badge }) : null,
      gr.expiresAt ? el('span', { class: 'ac-hint', text: `到期 ${fmtDate(gr.expiresAt)}` }) : null,
    );
    if (hasPerm('role.group.unassign')) {
      chip.appendChild(
        el('button', {
          type: 'button',
          class: 'ac-chip-x',
          title: `移除身份组「${gr.name}」`,
          'aria-label': `移除 ${gr.name}`,
          onclick: async () => {
            if (!confirm(`从 @${u.username} 移除身份组「${gr.name}」？`)) return;
            try {
              await api(`/admin/role-groups/${encodeURIComponent(gr.id)}/members/${encodeURIComponent(u.id)}`, { method: 'DELETE' });
              toast('已移除身份组');
              reloadGrants();
              refreshRoleGroupsQuietly();
            } catch (err) {
              toast(err.message || '操作失败', 'err');
            }
          },
        }, '×'),
      );
    }
    chips.appendChild(chip);
  }
  box.appendChild(chips);

  if (hasPerm('role.group.assign')) {
    const sel = el('select', { class: 'pm-select', 'aria-label': '选择要分配的身份组' });
    const assigned = new Set(groups.map((x) => x.id));
    const options = (state.groups || []).filter((rg) => !assigned.has(rg.id));
    if (!(state.groups || []).length) {
      sel.appendChild(el('option', { value: '', text: state.groupsLoaded ? '暂无可用身份组' : '正在加载身份组…' }));
    } else if (!options.length) {
      sel.appendChild(el('option', { value: '', text: '已分配全部身份组' }));
    } else {
      sel.appendChild(el('option', { value: '', text: '选择要分配的身份组…' }));
      for (const rg of options) sel.appendChild(el('option', { value: rg.id, text: `${rg.name}（${(rg.permissions || []).length} 项权限）` }));
    }
    const exp = el('input', { type: 'datetime-local', title: '到期时间（可选，留空为永久有效）', 'aria-label': '到期时间（可选）' });
    const addBtn = el('button', {
      type: 'button',
      class: 'pm-btn pm-btn-sm pm-btn-primary',
      onclick: async () => {
        if (!sel.value) {
          toast('请先选择身份组', 'err');
          return;
        }
        let expiresAt = null;
        if (exp.value) {
          const ts = Math.floor(new Date(exp.value).getTime() / 1000);
          if (!Number.isFinite(ts) || ts * 1000 <= Date.now()) {
            toast('到期时间必须晚于当前时间', 'err');
            return;
          }
          expiresAt = ts;
        }
        addBtn.disabled = true;
        try {
          await api(`/admin/role-groups/${encodeURIComponent(sel.value)}/members`, { method: 'POST', body: { userId: u.id, expiresAt } });
          toast('已分配身份组');
          reloadGrants();
          refreshRoleGroupsQuietly();
        } catch (err) {
          toast(err.message || '分配失败', 'err');
          addBtn.disabled = false;
        }
      },
    }, '分配身份组');
    box.appendChild(el('div', { class: 'ac-ud-row' }, sel, exp, addBtn));
  }

  // 用户级权限覆盖
  box.appendChild(el('div', { class: 'ac-grant-sub', text: `用户级权限覆盖（${overrides.length} 项，拒绝优先）` }));
  const ovBox = el('div', { class: 'ac-ov-list' });
  if (!overrides.length) ovBox.appendChild(el('span', { class: 'pm-hint', text: '暂无用户级覆盖' }));
  for (const o of overrides) {
    const item = el('span', { class: 'ac-ov-item' },
      el('span', { class: `ac-ov-effect ${o.effect === 'deny' ? 'deny' : 'allow'}`, text: o.effect === 'deny' ? '拒绝' : '允许' }),
      el('strong', { text: permLabelOf(o.key) }),
      el('em', { text: o.key }),
      o.reason ? el('span', { class: 'ac-hint', text: o.reason }) : null,
    );
    if (hasPerm('role.override.set') && hasPerm('role.override.clear')) {
      item.appendChild(
        el('button', {
          type: 'button',
          class: 'ac-chip-x',
          title: `移除权限覆盖 ${o.key}`,
          'aria-label': `移除 ${o.key} 覆盖`,
          onclick: () => saveOverrides(u, overrides.filter((x) => x.key !== o.key), '已移除权限覆盖'),
        }, '×'),
      );
    }
    ovBox.appendChild(item);
  }
  box.appendChild(ovBox);

  if (hasPerm('role.override.set')) {
    const permSel = el('select', { class: 'pm-select', 'aria-label': '选择权限项' });
    permSel.appendChild(el('option', { value: '', text: '选择权限项…' }));
    if (state.catalog && Array.isArray(state.catalog.groups)) {
      for (const grp of state.catalog.groups) {
        const list = (state.catalog.permissions || []).filter((p) => p.group === grp.id);
        if (!list.length) continue;
        const og = el('optgroup', { label: grp.label });
        for (const p of list) og.appendChild(el('option', { value: p.key, text: `${p.label}（${p.key}）` }));
        permSel.appendChild(og);
      }
    }
    const effSel = el('select', { class: 'pm-select', 'aria-label': '覆盖效果' },
      el('option', { value: 'allow', text: '允许（强制授予）' }),
      el('option', { value: 'deny', text: '拒绝（优先扣除）' }),
    );
    const reason = el('input', { maxlength: '100', placeholder: '原因（可选）', 'aria-label': '覆盖原因' });
    const saveBtn = el('button', {
      type: 'button',
      class: 'pm-btn pm-btn-sm',
      onclick: async () => {
        if (!permSel.value) {
          toast('请选择权限项', 'err');
          return;
        }
        const entry = { key: permSel.value, effect: effSel.value, reason: reason.value.trim() };
        const next = overrides.filter((x) => x.key !== entry.key).concat([entry]);
        saveBtn.disabled = true;
        const ok = await saveOverrides(u, next, '已保存权限覆盖');
        if (!ok) saveBtn.disabled = false;
      },
    }, '添加 / 更新覆盖');
    box.appendChild(el('div', { class: 'ac-ud-row' }, permSel, effSel, reason, saveBtn));
    if (hasPerm('role.override.clear') && overrides.length) {
      box.appendChild(
        el('div', { class: 'ac-ud-row' },
          el('button', {
            type: 'button',
            class: 'pm-btn pm-btn-sm pm-btn-danger',
            onclick: async () => {
              if (!confirm(`清空 @${u.username} 的全部用户级权限覆盖？`)) return;
              try {
                await api(`/admin/users/${encodeURIComponent(u.id)}/overrides`, { method: 'DELETE' });
                toast('已清空权限覆盖');
                reloadGrants();
              } catch (err) {
                toast(err.message || '操作失败', 'err');
              }
            },
          }, '清空全部覆盖'),
        ),
      );
    }
  } else if (overrides.length) {
    box.appendChild(el('div', { class: 'ac-ud-note', text: '需要「设置用户级权限覆盖」权限才能修改覆盖。' }));
  }
  return box;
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
$('newGroupBtn').addEventListener('click', () => openGroupDialog(null));
$('refreshRolesBtn').addEventListener('click', () => loadRoles());
$('exportGroupsBtn').addEventListener('click', exportGroups);
if ($('importGroupsBtn')) $('importGroupsBtn').addEventListener('click', () => $('importGroupsFile').click());
$('importGroupsFile').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (f) importGroupsFromFile(f);
});
$('groupClose').addEventListener('click', () => $('groupDialog').close());
$('groupCancelBtn').addEventListener('click', () => $('groupDialog').close());
$('groupDialog').addEventListener('click', (e) => {
  if (e.target === $('groupDialog')) $('groupDialog').close();
});
$('groupForm').addEventListener('submit', submitGroup);
$('permSearch').addEventListener('input', () => {
  if (state.groupDraft) renderPermPicker();
});
$('permClearBtn').addEventListener('click', () => {
  if (!state.groupDraft) return;
  if (state.groupDraft.id && !hasPerm('role.group.permission.edit')) {
    toast('当前账号没有「修改身份组权限」权限', 'err');
    return;
  }
  state.groupDraft.permissions.clear();
  renderPermPicker();
});
$('groupTemplateSelect').addEventListener('change', (e) => {
  const tpl = ((state.catalog && state.catalog.templates) || []).find((x) => x.id === e.target.value);
  if (!tpl || !state.groupDraft) return;
  if (state.groupDraft.id && !hasPerm('role.group.permission.edit')) {
    toast('当前账号没有「修改身份组权限」权限', 'err');
    e.target.value = '';
    return;
  }
  state.groupDraft.permissions = new Set(tpl.permissions || []);
  const form = $('groupForm');
  if (!state.groupDraft.id && !form.elements.name.value.trim()) {
    form.elements.name.value = tpl.name || '';
    form.elements.description.value = tpl.description || '';
    const radio = form.querySelector(`input[name="color"][value="${tpl.color || 'blue'}"]`);
    if (radio) {
      radio.checked = true;
      form.querySelectorAll('.ac-color-opt').forEach((x) => x.classList.toggle('on', x.contains(radio)));
    }
  }
  renderPermPicker();
});
$('membersClose').addEventListener('click', () => $('membersDialog').close());
$('membersCloseBtn').addEventListener('click', () => $('membersDialog').close());
$('membersDialog').addEventListener('click', (e) => {
  if (e.target === $('membersDialog')) $('membersDialog').close();
});
$('memberAddBtn').addEventListener('click', addMember);
if ($('memberBulkBtn')) $('memberBulkBtn').addEventListener('click', addMemberBulk);
if ($('permOnlySelected')) {
  $('permOnlySelected').addEventListener('change', () => {
    if (state.groupDraft) renderPermPicker();
  });
}
$('redeemCodeBtn').addEventListener('click', redeemCode);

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
  setPerms(meData.permissions || [], meData.wildcard);
  state.myGroups = meData.groups || [];
  renderAuthArea();
  if (!state.me) {
    gateLogin();
    return;
  }
  if (!hasPerm('admin.access')) {
    gate('权限不足', '当前账号没有管理后台访问权限。', '返回插件集市', MARKET_URL);
    return;
  }
  applyNavPerms();
  const firstPage = firstAllowedPage();
  if (!firstPage) {
    gate('暂无可用页面', '当前账号可以进入管理后台，但尚未分配任何页面权限，请联系安全策略管理员分配身份组或调整角色。', '返回插件集市', MARKET_URL);
    return;
  }
  $('gateBox').hidden = true;
  $('adminApp').hidden = false;
  $('acShell').classList.remove('ac-gated');
  const initial = (location.hash || '').replace('#', '');
  setPage(PAGES[initial] && (!PAGE_PERMS[initial] || hasAnyPerm(PAGE_PERMS[initial])) ? initial : firstPage);
}

window.__vaimodAc = {
  hasPerm,
  hasAnyPerm,
  applyNavPerms,
  go: (name) => setPage(name),
  reload: () => setPage(state.page),
  currentPage: () => state.page,
  onPage: null,
  ready: false,
};
init().then(() => {
  if (window.__vaimodAc) window.__vaimodAc.ready = true;
});
