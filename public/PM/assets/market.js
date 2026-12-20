import {
  api,
  el,
  clear,
  fmtTime,
  fmtSize,
  roleLabel,
  statusLabel,
  toast,
  copyText,
  pluginLogoNode,
  pluginCoverNode,
  currentTheme,
  safeImage,
  medalsRow,
  initialsOf,
  avatarNode,
  starsNode,
  API,
} from './common.js';

const $ = (id) => document.getElementById(id);
const DRAFT_KEY = 'vaimod_plugin_draft_v1';
const REMEMBER_KEY = 'vaimod_last_login';
const ANN_KEY = 'vaimod_ann_dismissed';

const state = {
  me: null,
  meta: null,
  query: '',
  category: '',
  sort: 'featured',
  page: 1,
  total: 0,
  loading: false,
  authTab: 'login',
  tsWidget: null,
  tsToken: '',
  tsTimer: null,
  tsMounting: false,
  myPlugins: [],
  editId: '',
  pendingAvatar: undefined,
  sessions: [],
  device: '',
  deviceBusy: false,
  media: [],
  mediaLoaded: false,
  mediaUsage: null,
  mediaLimits: null,
  shots: [],
  shotMax: 3,
  detailSlug: '',
  reviewView: null,
  reviewDraft: { rating: 5, content: '' },
  replyFor: '',
  replyText: '',
};

const els = {
  authArea: $('authArea'),
  searchForm: $('searchForm'),
  searchInput: $('searchInput'),
  statsRow: $('statsRow'),
  catChips: $('catChips'),
  sortSelect: $('sortSelect'),
  grid: $('pluginGrid'),
  pager: $('pager'),
  devGate: $('devGate'),
  devContent: $('devContent'),
  profileBox: $('profileBox'),
  sessionsBox: $('sessionsBox'),
  myPlugins: $('myPlugins'),
  pluginForm: $('pluginForm'),
  pluginFormTitle: $('pluginFormTitle'),
  pluginFormMsg: $('pluginFormMsg'),
  draftHint: $('draftHint'),
  clearDraftBtn: $('clearDraftBtn'),
  cancelEditBtn: $('cancelEditBtn'),
  categorySelect: $('categorySelect'),
  licenseSelect: $('licenseSelect'),
  shotsBox: $('shotsBox'),
  shotFile: $('shotFile'),
  mediaPickBtn: $('mediaPickBtn'),
  mediaLibBox: $('mediaLibBox'),
  mediaLibClose: $('mediaLibClose'),
  mediaLib: $('mediaLib'),
  authDialog: $('authDialog'),
  pluginDialog: $('pluginDialog'),
  authError: $('authError'),
  loginForm: $('loginForm'),
  registerForm: $('registerForm'),
  turnstileBox: $('turnstileBox'),
  turnstileRetry: $('turnstileRetry'),
  pluginDetail: $('pluginDetail'),
  deviceDialog: $('deviceDialog'),
  deviceBody: $('deviceBody'),
  deviceClose: $('deviceClose'),
  sessionsBox: $('sessionsBox'),
  profileDialog: $('profileDialog'),
  profileBody: $('profileBody'),
  profileClose: $('profileClose'),
};

$('yr').textContent = String(new Date().getFullYear());

function debounce(fn, ms) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// ---------------- 公告横幅 ----------------

function readDismissedAnn() {
  try {
    const raw = localStorage.getItem(ANN_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** 顶部公告条已下线：公告只在「公告」导航项上以小圆点提示，避免在导航下方出现突兀的横条 */
function renderAnnouncement() {
  const a = state.meta && state.meta.announcement;
  const link = document.querySelector('.pm-nav a[href="/PM/announcements/"]');
  if (!link) return;
  const dismissed = readDismissedAnn();
  const has = !!a && !dismissed.includes(a.id);
  link.classList.toggle('pm-nav-new', has);
  link.setAttribute('title', has && a ? '最新公告：' + a.title : '公告');
  link.setAttribute('aria-label', has && a ? '公告（有新公告）' : '公告');
}

// ---------------- 登录 / 注册 ----------------

function hasAdminAccess() {
  const me = state.me;
  if (!me) return false;
  if (me.role === 'admin' || me.role === 'super_admin' || me.role === 'security_admin') return true;
  const g = state.meGrant;
  return !!(g && (g.wildcard || (Array.isArray(g.permissions) && g.permissions.includes('admin.access'))));
}

function renderAuthArea() {
  clear(els.authArea);
  if (!state.me) {
    els.authArea.append(
      el('button', { class: 'pm-btn pm-btn-ghost pm-btn-sm', type: 'button', onclick: () => openAuth('login') }, '登录'),
      el('button', { class: 'pm-btn pm-btn-primary pm-btn-sm', type: 'button', onclick: () => openAuth('register') }, '注册'),
    );
    return;
  }
  const admin = hasAdminAccess();
  const av = el('button', { class: 'pm-userbtn', type: 'button', title: '账号资料', onclick: () => scrollToDev() });
  const avatarSrc = safeImage(state.me.avatar);
  if (avatarSrc) {
    av.appendChild(el('img', { src: avatarSrc, alt: '' }));
  } else {
    av.appendChild(el('span', { class: 'pm-avatar-fallback', text: initialsOf(state.me.displayName || state.me.username) }));
  }
  av.appendChild(el('span', { class: 'pm-userbtn-name', text: state.me.displayName || state.me.username }));
  av.appendChild(el('span', { class: 'pm-rolebadge', text: roleLabel(state.me.role) }));
  els.authArea.append(av);
  if (admin) {
    els.authArea.appendChild(el('a', { class: 'pm-btn pm-btn-ghost pm-btn-sm', href: '/PM/AC/' }, '审核台'));
  }
  els.authArea.appendChild(
    el('button', { class: 'pm-btn pm-btn-ghost pm-btn-sm', type: 'button', onclick: logout }, '退出'),
  );
}

function scrollToDev() {
  const node = document.getElementById('dev');
  if (node) node.scrollIntoView({ behavior: 'smooth' });
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {
    /* 即使请求失败也清本地状态 */
  }
  state.me = null;
  state.pendingAvatar = undefined;
  state.sessions = [];
  state.myPlugins = [];
  state.media = [];
  state.mediaLoaded = false;
  renderAuthArea();
  renderDev();
  toast('已退出登录');
}

function setTurnstileState(text, kind = '') {
  const box = $('turnstileState');
  if (!box) return;
  box.textContent = text;
  box.className = 'pm-turnstile-hint' + (kind ? ' ' + kind : '');
}

function retryTurnstile() {
  if (els.turnstileRetry) els.turnstileRetry.hidden = true;
  state.tsWidget = null;
  state.tsMounting = false;
  clearTimeout(state.tsTimer);
  mountTurnstile();
}

function resetTurnstile() {
  state.tsToken = '';
  if (state.tsWidget !== null && window.turnstile) {
    try {
      window.turnstile.reset(state.tsWidget);
    } catch {
      /* ignore */
    }
  }
  setTurnstileState('请完成人机验证');
}

/**
 * 挂载 Turnstile 人机验证（仅渲染一次，不随主题切换重建，避免黑框闪烁）。
 * 使用 interaction-only：多数情况下无感通过，仅在需要交互时展示验证框。
 */
function mountTurnstile() {
  clearTimeout(state.tsTimer);
  if (state.tsMounting) return;
  state.tsMounting = true;
  let attempts = 0;
  const tryMount = async () => {
    if (!els.authDialog.open) {
      state.tsMounting = false;
      return;
    }
    if (!state.meta) {
      try {
        state.meta = await api('/meta');
      } catch {
        /* retry below */
      }
    }
    const siteKey = state.meta && state.meta.siteKey;
    if (state.meta && state.meta.turnstileEnabled === false) {
      state.tsMounting = false;
      const wrap = document.querySelector('.pm-turnstile-wrap');
      if (wrap) wrap.hidden = true;
      setTurnstileState('人机验证已关闭', 'ok');
      return;
    }
    if (!siteKey) {
      state.tsMounting = false;
      setTurnstileState('人机验证不可用', 'err');
      return;
    }
    if (!window.turnstile) {
      attempts += 1;
      if (attempts > 80) {
        state.tsMounting = false;
        setTurnstileState('人机验证加载失败，请刷新页面重试', 'err');
        return;
      }
      state.tsTimer = setTimeout(tryMount, 250);
      return;
    }
    if (state.tsWidget !== null) {
      state.tsMounting = false;
      resetTurnstile();
      return;
    }
    try {
      setTurnstileState('正在验证…');
      state.tsWidget = window.turnstile.render(els.turnstileBox, {
        sitekey: siteKey,
        action: 'auth',
        theme: currentTheme(),
        size: 'flexible',
        appearance: 'interaction-only',
        'refresh-expired': 'auto',
        callback: (token) => {
          state.tsToken = token;
          setAuthError('');
          setTurnstileState('人机验证已通过', 'ok');
        },
        'expired-callback': () => {
          state.tsToken = '';
          setTurnstileState('验证已过期，正在重新验证…', 'err');
        },
        'timeout-callback': () => {
          state.tsToken = '';
          setTurnstileState('验证超时，请重试');
        },
        'error-callback': () => {
          state.tsToken = '';
          setTurnstileState('人机验证加载失败，请点击「重新加载人机验证」', 'err');
          if (els.turnstileRetry) els.turnstileRetry.hidden = false;
        },
      });
    } catch {
      state.tsWidget = null;
      state.tsTimer = setTimeout(tryMount, 400);
      return;
    }
    state.tsMounting = false;
  };
  tryMount();
}

function setAuthError(msg, kind = '') {
  els.authError.className = 'pm-error' + (kind ? ' ' + kind : '');
  if (!msg) {
    els.authError.hidden = true;
    els.authError.textContent = '';
    return;
  }
  els.authError.hidden = false;
  els.authError.textContent = msg;
}

function switchAuthTab(tab) {
  state.authTab = tab === 'register' ? 'register' : 'login';
  document.querySelectorAll('.pm-auth-tab').forEach((b) => {
    const on = b.dataset.authTab === state.authTab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  els.loginForm.hidden = state.authTab !== 'login';
  els.registerForm.hidden = state.authTab !== 'register';
  $('authTitle').textContent = state.authTab === 'login' ? '登录 VaIMod 账号' : '注册 VaIMod 账号';
  $('authSub').textContent =
    state.authTab === 'login'
      ? '一个账号通用于插件集市与 VaIMod 客户端。'
      : '填写账号信息并完成人机验证即可注册。';
  setAuthError('');
}

function openAuth(tab = 'login') {
  switchAuthTab(tab);
  if (!els.authDialog.open) els.authDialog.showModal();
  mountTurnstile();
  if (tab === 'login') {
    const input = $('loginUsername');
    if (input && !input.value) setTimeout(() => input.focus(), 30);
  }
}

function closeAuth() {
  if (els.authDialog.open) els.authDialog.close();
  clearTimeout(state.tsTimer);
  setAuthError('');
}

function rememberLoginName(name, remember) {
  try {
    if (remember) localStorage.setItem(REMEMBER_KEY, name);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {
    /* ignore */
  }
}

function prefillRemembered() {
  try {
    const saved = localStorage.getItem(REMEMBER_KEY);
    if (saved) {
      const input = $('loginUsername');
      if (input) input.value = saved;
    }
  } catch {
    /* ignore */
  }
}

document.querySelectorAll('.pm-auth-tab').forEach((b) => {
  b.addEventListener('click', () => switchAuthTab(b.dataset.authTab));
});
$('authClose').addEventListener('click', closeAuth);
els.authDialog.addEventListener('close', () => {
  resetTurnstile();
  setAuthError('');
});
els.authDialog.addEventListener('click', (e) => {
  if (e.target === els.authDialog) closeAuth();
});

document.querySelectorAll('[data-pass-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = $(btn.getAttribute('data-pass-toggle'));
    if (!target) return;
    const show = target.type === 'password';
    target.type = show ? 'text' : 'password';
    btn.textContent = show ? '隐藏' : '显示';
    btn.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  });
});

const loginPass = $('loginPassword');
const capsHint = $('capsHint');
if (loginPass && capsHint) {
  const checkCaps = (e) => {
    let on = false;
    try {
      on = typeof e.getModifierState === 'function' && e.getModifierState('CapsLock');
    } catch {
      on = false;
    }
    capsHint.hidden = !on;
  };
  loginPass.addEventListener('keyup', checkCaps);
  loginPass.addEventListener('keydown', checkCaps);
  loginPass.addEventListener('blur', () => {
    capsHint.hidden = true;
  });
}

const forgotBtn = $('forgotBtn');
const forgotTip = $('forgotTip');
if (forgotBtn && forgotTip) {
  forgotBtn.addEventListener('click', () => {
    forgotTip.hidden = !forgotTip.hidden;
  });
}

const registerPass = $('registerPassword');
const passBar = $('passBar');
const passHint = $('passHint');
if (registerPass && passBar) {
  registerPass.addEventListener('input', () => {
    const v = registerPass.value || '';
    let score = 0;
    if (v.length >= 8) score += 1;
    if (v.length >= 12) score += 1;
    if (/[A-Za-z]/.test(v) && /\d/.test(v)) score += 1;
    if (/[^A-Za-z0-9]/.test(v)) score += 1;
    const pct = Math.min(100, score * 25);
    passBar.style.width = pct + '%';
    passBar.dataset.score = String(score);
    if (passHint) {
      const ok = v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v);
      passHint.textContent = ok
        ? score >= 3
          ? '密码强度良好'
          : '密码符合要求'
        : '至少 8 位，同时包含字母与数字';
      passHint.classList.toggle('ok', ok);
    }
  });
}

async function onLoginSubmit(e) {
  e.preventDefault();
  const fd = new FormData(els.loginForm);
  setAuthError('');
  const username = String(fd.get('username') || '').trim();
  const password = String(fd.get('password') || '');
  if (!username || !password) {
    setAuthError('请输入账号和密码');
    return;
  }
  // 不再硬性拦截：服务端会判定是否命中「30 分钟内免重复验证」，未命中才返回需要验证
  const btn = $('loginBtn');
  btn.disabled = true;
  btn.textContent = '登录中…';
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { username, password, turnstileToken: state.tsToken },
    });
    state.me = data.user;
    state.meGrant = { wildcard: !!data.wildcard, permissions: data.permissions || [] };
    state.pendingAvatar = undefined;
    rememberLoginName(username, !!fd.get('remember'));
    els.loginForm.reset();
    closeAuth();
    renderAuthArea();
    renderDev();
    if (state.device) renderDevice();
    toast(`欢迎回来，${state.me.displayName || state.me.username}`);
  } catch (err) {
    const noTs = err && ['TURNSTILE_MISSING', 'TURNSTILE_FAIL', 'TURNSTILE_ACTION', 'TURNSTILE_HOST'].includes(err.code);
    setAuthError(noTs ? '请完成人机验证后重试' : err.message || '登录失败', err && err.code === 'BANNED' ? 'pm-banned' : '');
    resetTurnstile();
  } finally {
    btn.disabled = false;
    btn.textContent = '登录';
  }
}

async function onRegisterSubmit(e) {
  e.preventDefault();
  const fd = new FormData(els.registerForm);
  setAuthError('');
  const password = String(fd.get('password') || '');
  if (password !== String(fd.get('confirm') || '')) {
    setAuthError('两次输入的密码不一致');
    return;
  }
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    setAuthError('密码至少 8 位，且需同时包含字母与数字');
    return;
  }
  const btn = $('registerBtn');
  btn.disabled = true;
  btn.textContent = '注册中…';
  const avatarUrl = String(fd.get('avatar') || '').trim();
  if (avatarUrl && !/^https:\/\/[^\s"'<>]+$/i.test(avatarUrl)) {
    setAuthError('头像 URL 必须以 https:// 开头');
    btn.disabled = false;
    btn.textContent = '注册并登录';
    return;
  }
  try {
    const data = await api('/auth/register', {
      method: 'POST',
      body: {
        username: String(fd.get('username') || '').trim(),
        email: String(fd.get('email') || '').trim(),
        displayName: String(fd.get('displayName') || '').trim(),
        password,
        avatar: avatarUrl || undefined,
        turnstileToken: state.tsToken,
      },
    });
    state.me = data.user;
    state.meGrant = { wildcard: !!data.wildcard, permissions: data.permissions || [] };
    state.pendingAvatar = undefined;
    els.registerForm.reset();
    closeAuth();
    renderAuthArea();
    renderDev();
    if (state.device) renderDevice();
    toast(data.firstAdmin ? '注册成功，你已成为首位安全策略管理员' : '注册成功，已自动登录');
  } catch (err) {
    const noTs = err && ['TURNSTILE_MISSING', 'TURNSTILE_FAIL', 'TURNSTILE_ACTION', 'TURNSTILE_HOST'].includes(err.code);
    setAuthError(noTs ? '请完成人机验证后重试' : err.message || '注册失败');
    resetTurnstile();
  } finally {
    btn.disabled = false;
    btn.textContent = '注册并登录';
  }
}

if (els.turnstileRetry) els.turnstileRetry.addEventListener('click', retryTurnstile);

els.loginForm.addEventListener('submit', onLoginSubmit);
els.registerForm.addEventListener('submit', onRegisterSubmit);

// ---------------- 集市列表 ----------------

function renderStats() {
  clear(els.statsRow);
  const s = (state.meta && state.meta.stats) || { plugins: 0, users: 0 };
  els.statsRow.append(
    el('span', {}, el('b', { text: String(s.plugins) }), ' 个已上线插件'),
    el('span', {}, el('b', { text: String(s.users) }), ' 位注册开发者'),
    el('span', {}, '全部插件经人工审核 · 静态安全扫描'),
  );
}

function renderChips() {
  clear(els.catChips);
  const cats = ['', ...((state.meta && state.meta.categories) || ['工具', '变量', '视觉', '数据', '网络', '安全', '其他'])];
  for (const c of cats) {
    els.catChips.appendChild(
      el(
        'button',
        {
          type: 'button',
          class: 'pm-chip' + (state.category === c ? ' on' : ''),
          'aria-pressed': state.category === c ? 'true' : 'false',
          onclick: () => {
            state.category = c;
            state.page = 1;
            renderChips();
            loadPlugins();
          },
        },
        c || '全部',
      ),
    );
  }
}

function pluginCard(p) {
  const card = el('article', { class: 'pm-card' });
  const cover = pluginCoverNode(p, 'pm-cover pm-cover-card');
  if (cover) card.appendChild(cover);
  const top = el('div', { class: 'pm-card-top' });
  top.appendChild(pluginLogoNode(p));
  const titleWrap = el('div', { class: 'pm-card-titlewrap' });
  const cardMeta = el('div', { class: 'pm-card-meta' });
  cardMeta.append(`v${p.version} · `);
  if (p.authorUsername) {
    cardMeta.appendChild(
      el('button', {
        type: 'button',
        class: 'pm-author-link',
        title: `查看 ${p.author} 的主页`,
        onclick: (e) => {
          e.stopPropagation();
          showPublicProfile(p.authorUsername);
        },
      }, p.author),
    );
  } else {
    cardMeta.appendChild(p.author || 'unknown');
  }
  if (p.category) cardMeta.append(` · ${p.category}`);
  const ratingRow = el('div', { class: 'pm-card-rating' });
  ratingRow.append(
    starsNode(p.ratingAvg || 0),
    el('span', { class: 'pm-hint', text: p.ratingCount ? `${Number(p.ratingAvg || 0).toFixed(1)}（${p.ratingCount}）` : '暂无评价' }),
  );
  titleWrap.append(el('h3', { class: 'pm-card-title', text: p.name }), cardMeta, ratingRow);
  top.appendChild(titleWrap);
  card.appendChild(top);
  card.appendChild(el('p', { class: 'pm-card-desc', text: p.summary }));
  if (p.tags && p.tags.length) {
    const tags = el('div', { class: 'pm-tags' });
    p.tags.slice(0, 4).forEach((t) => tags.appendChild(el('span', { class: 'pm-tag', text: t })));
    card.appendChild(tags);
  }
  const url = p.installUrl || `${location.origin}/PM/api/plugins/${encodeURIComponent(p.slug)}/plugin.js`;
  const foot = el('div', { class: 'pm-card-foot' });
  foot.appendChild(el('span', { class: 'pm-dl', text: `${p.downloads || 0} 次下载` }));
  const btns = el('div', { class: 'pm-card-btns' });
  btns.append(
    el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => showPluginDetail(p.slug) }, '详情 / 评价'),
    el('button', {
      type: 'button',
      class: 'pm-btn pm-btn-sm pm-btn-primary',
      onclick: () => copyUrl(url),
    }, '复制 URL'),
  );
  foot.appendChild(btns);
  card.appendChild(foot);
  card.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    showPluginDetail(p.slug);
  });
  return card;
}

async function copyUrl(url) {
  try {
    await copyText(url);
    toast('插件 URL 已复制，可粘贴到 VaIMod 主面板「插件集市」安装');
  } catch {
    toast('复制失败，请手动复制', 'err');
  }
}

async function loadPlugins() {
  if (state.loading) return;
  state.loading = true;
  els.grid.setAttribute('aria-busy', 'true');
  clear(els.pager);
  if (!els.grid.childElementCount) {
    els.grid.appendChild(el('div', { class: 'pm-loading', text: '正在加载插件…' }));
  }
  try {
    const params = new URLSearchParams();
    if (state.query) params.set('q', state.query);
    if (state.category) params.set('category', state.category);
    params.set('sort', state.sort);
    params.set('page', String(state.page));
    params.set('limit', '12');
    const data = await api('/plugins?' + params.toString());
    state.total = data.total || 0;
    const items = data.items || [];
    clear(els.grid);
    if (items.length === 0) {
      els.grid.appendChild(
        el('div', { class: 'pm-empty' },
          el('span', { class: 'pm-empty-glyph', html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 4.5 7.4v9.2L12 20.8l7.5-4.2V7.4L12 3.2Z"/><path d="M4.8 7.5 12 11.6l7.2-4.1M12 11.6v8.9"/></svg>' }),
          el('p', { text: state.query ? `没有找到与「${state.query}」匹配的插件` : '集市里还没有已上线的插件' }),
        ),
      );
    } else {
      items.forEach((p) => els.grid.appendChild(pluginCard(p)));
    }
    renderPager();
  } catch (err) {
    clear(els.grid);
    els.grid.appendChild(
      el('div', { class: 'pm-empty' },
        el('p', { text: `加载失败：${err.message || err}` }),
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => loadPlugins() }, '重试'),
      ),
    );
  } finally {
    state.loading = false;
    els.grid.setAttribute('aria-busy', 'false');
  }
}

function renderPager() {
  clear(els.pager);
  const pages = Math.max(1, Math.ceil(state.total / 12));
  if (pages <= 1) return;
  const mk = (label, page, disabled) =>
    el('button', { type: 'button', class: 'pm-btn pm-btn-sm', disabled, onclick: () => { state.page = page; loadPlugins(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, label);
  els.pager.append(mk('← 上一页', state.page - 1, state.page <= 1), el('span', { class: 'pm-pageinfo', text: `第 ${state.page} / ${pages} 页 · 共 ${state.total} 个` }), mk('下一页 →', state.page + 1, state.page >= pages));
}

// ---------------- 插件详情 + 评价 ----------------

function linkBtn(label, url) {
  return el('a', { class: 'pm-link pm-detail-link', href: url, target: '_blank', rel: 'noopener noreferrer' }, label);
}

function renderPluginDetail(p) {
  clear(els.pluginDetail);
  const detailCover = pluginCoverNode(p, 'pm-cover pm-cover-detail');
  if (detailCover) els.pluginDetail.appendChild(detailCover);
  const head = el('div', { class: 'pm-detail-head' });
  head.appendChild(pluginLogoNode(p, 'pm-icon-lg'));
  const hw = el('div', {});
  const detailMeta = el('div', { class: 'pm-card-meta' });
  detailMeta.append(`v${p.version} · `);
  if (p.authorUsername) {
    detailMeta.appendChild(
      el('button', {
        type: 'button',
        class: 'pm-author-link',
        title: `查看 ${p.author} 的主页`,
        onclick: () => showPublicProfile(p.authorUsername),
      }, p.author),
    );
  } else {
    detailMeta.appendChild(p.author || 'unknown');
  }
  detailMeta.append(`${p.category ? ' · ' + p.category : ''} · ${p.downloads} 次下载`);
  const ratingRow = el('div', { class: 'pm-card-rating' });
  ratingRow.append(
    starsNode(p.ratingAvg || 0),
    el('span', { class: 'pm-hint', text: p.ratingCount ? `${Number(p.ratingAvg || 0).toFixed(1)} 分 · ${p.ratingCount} 条评价` : '暂无评价，来写第一条吧' }),
  );
  hw.append(el('h2', { class: 'pm-detail-title', text: p.name }), detailMeta, ratingRow);
  head.appendChild(hw);
  els.pluginDetail.appendChild(head);
  els.pluginDetail.appendChild(el('p', { class: 'pm-detail-summary', text: p.summary }));

  if (p.screenshotUrls && p.screenshotUrls.length) {
    const gallery = el('div', { class: 'pm-shot-gallery' });
    p.screenshotUrls.forEach((u, i) => {
      gallery.appendChild(
        el('a', { class: 'pm-shot-thumb', href: u, target: '_blank', rel: 'noopener noreferrer', title: `查看截图 ${i + 1}` },
          el('img', { src: u, alt: `${p.name} 截图 ${i + 1}`, loading: 'lazy' }),
        ),
      );
    });
    els.pluginDetail.appendChild(gallery);
  }

  const url = p.installUrl || `${location.origin}/PM/api/plugins/${encodeURIComponent(p.slug)}/plugin.js`;
  const urlRow = el('div', { class: 'pm-urlrow' });
  urlRow.append(
    el('code', { class: 'pm-url', text: url }),
    el('button', { type: 'button', class: 'pm-btn pm-btn-primary pm-btn-sm', onclick: () => copyUrl(url) }, '复制 URL'),
  );
  els.pluginDetail.appendChild(urlRow);
  els.pluginDetail.appendChild(
    el('p', { class: 'pm-hint', text: '安装方式：在 VaIMod 面板中打开「插件集市」标签页，粘贴上面的 URL 安装，或直接搜索插件名称。插件集市默认关闭，可在设置 → 标签页中开启。' }),
  );

  if (p.scan) {
    const level = p.scan.level || 'clean';
    const levelText =
      level === 'blocked' ? '源码未通过静态扫描' : level === 'review' ? '存在需要人工核对的项目' : '静态扫描未发现风险项';
    const scanBox = el('div', { class: 'pm-scan-summary' + (level !== 'clean' ? ' warn' : '') },
      el('strong', { text: '安全扫描' }),
      el('span', { text: levelText }),
    );
    if (p.scan.warnings && p.scan.warnings.length) {
      scanBox.appendChild(el('p', { class: 'pm-hint', text: p.scan.warnings.join('；') }));
    }
    els.pluginDetail.appendChild(scanBox);
  }
  if (p.sha256) {
    els.pluginDetail.appendChild(el('p', { class: 'pm-hint pm-mono', text: `SHA-256 ${p.sha256}` }));
  }
  if (p.description) {
    const desc = el('div', { class: 'pm-detail-desc' });
    desc.textContent = p.description;
    els.pluginDetail.appendChild(desc);
  }

  const meta = el('div', { class: 'pm-detail-meta' });
  if (p.tags && p.tags.length) {
    const tags = el('div', { class: 'pm-tags' });
    p.tags.forEach((t) => tags.appendChild(el('span', { class: 'pm-tag', text: t })));
    meta.appendChild(tags);
  }
  const infoParts = [`协议：${p.license || '未声明'}`];
  if (p.minVersion) infoParts.push(`最低 VaIMod v${p.minVersion}`);
  infoParts.push(`更新于 ${fmtTime(p.updatedAt)}`);
  meta.appendChild(el('div', { class: 'pm-hint', text: infoParts.join(' · ') }));
  const links = el('div', { class: 'pm-detail-links' });
  if (p.homepage) links.appendChild(linkBtn('项目主页', p.homepage));
  if (p.repoUrl) links.appendChild(linkBtn('源码仓库', p.repoUrl));
  if (p.demoUrl) links.appendChild(linkBtn('在线演示', p.demoUrl));
  if (links.childElementCount) meta.appendChild(links);
  els.pluginDetail.appendChild(meta);

  if (p.versions && p.versions.length) {
    els.pluginDetail.appendChild(el('h3', { class: 'pm-detail-sub', text: '版本记录' }));
    const list = el('ul', { class: 'pm-versionlist' });
    p.versions.forEach((v) => {
      list.appendChild(
        el('li', {},
          el('b', { text: `v${v.version}` }),
          el('span', { class: 'pm-hint', text: ` · ${fmtTime(v.createdAt)} · ${fmtSize(v.size)} · SHA-256 ${String(v.sha256 || '').slice(0, 12)}…` }),
          v.changelog ? el('div', { class: 'pm-hint', text: v.changelog }) : '',
        ),
      );
    });
    els.pluginDetail.appendChild(list);
  }

  const reviewsMount = el('div', { class: 'pm-reviews', id: 'reviewsMount' });
  els.pluginDetail.appendChild(reviewsMount);
}

function renderReviewSummary(summary) {
  const wrap = el('div', { class: 'pm-review-summary' });
  const left = el('div', { class: 'pm-review-score' });
  left.append(
    el('strong', { text: Number(summary.ratingAvg || 0).toFixed(1) }),
    starsNode(summary.ratingAvg || 0),
    el('span', { class: 'pm-hint', text: `${summary.ratingCount || 0} 条评价` }),
  );
  const dist = el('div', { class: 'pm-rating-dist' });
  const total = Math.max(1, Number(summary.ratingCount || 0));
  for (let star = 5; star >= 1; star--) {
    const n = (summary.distribution && summary.distribution[star]) || 0;
    const row = el('div', { class: 'pm-rating-row' });
    row.append(
      el('span', { class: 'pm-rating-label', text: `${star} 星` }),
      el('span', { class: 'pm-rating-track' }, el('span', { class: 'pm-rating-fill', style: `width:${Math.round((n / total) * 100)}%` })),
      el('span', { class: 'pm-rating-count', text: String(n) }),
    );
    dist.appendChild(row);
  }
  wrap.append(left, dist);
  return wrap;
}

function findMyReview(view) {
  return (view.items || []).find((r) => r.mine) || null;
}

function renderReviews() {
  const mount = $('reviewsMount');
  if (!mount) return;
  clear(mount);
  const view = state.reviewView;
  if (!view) {
    mount.appendChild(el('p', { class: 'pm-hint', text: '正在加载评价…' }));
    return;
  }
  mount.appendChild(el('h3', { class: 'pm-detail-sub', text: `插件评价（${view.total || 0}）` }));
  mount.appendChild(renderReviewSummary(view.summary || {}));

  const mine = findMyReview(view);
  if (state.me) {
    if (mine) state.reviewDraft.rating = Number(mine.rating || state.reviewDraft.rating || 5);
    const form = el('form', { class: 'pm-review-form' });
    form.appendChild(
      el('div', { class: 'pm-review-form-head' },
        el('strong', { text: mine ? '修改我的评价' : '写下你的评价' }),
        el('span', { class: 'pm-hint', text: `以 ${state.me.displayName || state.me.username} 的身份发布` }),
      ),
    );
    const picker = el('div', { class: 'pm-star-picker', role: 'radiogroup', 'aria-label': '评分' });
    const starBtns = [];
    const paintStars = () => {
      starBtns.forEach((b, i) => {
        b.classList.toggle('on', i < state.reviewDraft.rating);
        b.setAttribute('aria-checked', String(i + 1 === state.reviewDraft.rating));
      });
    };
    for (let i = 1; i <= 5; i++) {
      const b = el('button', { type: 'button', class: 'pm-star-btn', role: 'radio', 'aria-label': `${i} 星`, text: '★' });
      b.addEventListener('click', () => {
        state.reviewDraft.rating = i;
        paintStars();
      });
      starBtns.push(b);
      picker.appendChild(b);
    }
    paintStars();
    const ta = el('textarea', {
      rows: '3',
      maxlength: '500',
      placeholder: '说说使用体验、功能亮点或改进建议（最多 500 字，可选）',
      'aria-label': '评价内容',
    });
    ta.value = mine ? mine.content || '' : state.reviewDraft.content || '';
    ta.addEventListener('input', () => {
      state.reviewDraft.content = ta.value;
    });
    const actions = el('div', { class: 'pm-review-actions' });
    const submit = el('button', { type: 'submit', class: 'pm-btn pm-btn-primary pm-btn-sm' }, mine ? '更新评价' : '发布评价');
    actions.appendChild(submit);
    if (mine) {
      const del = el('button', { type: 'button', class: 'pm-btn pm-btn-ghost pm-btn-sm pm-btn-danger' }, '删除我的评价');
      del.addEventListener('click', async () => {
        if (!confirm('确定删除你对这个插件的评价？')) return;
        try {
          await api(`/plugins/${encodeURIComponent(view.slug)}/reviews/mine`, { method: 'DELETE' });
          state.reviewDraft = { rating: 5, content: '' };
          toast('评价已删除');
          await loadReviews(view.slug, 1, false);
          await refreshDetailRating(view.slug);
        } catch (err) {
          toast(err.message || '删除失败', 'err');
        }
      });
      actions.appendChild(del);
    }
    form.append(picker, ta, actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.reviewDraft.rating) {
        toast('请选择 1-5 星评分', 'err');
        return;
      }
      submit.disabled = true;
      submit.textContent = '提交中…';
      try {
        await api(`/plugins/${encodeURIComponent(view.slug)}/reviews`, {
          method: 'POST',
          body: { rating: state.reviewDraft.rating, content: (state.reviewDraft.content || '').trim() },
        });
        toast(mine ? '评价已更新' : '评价已发布');
        await loadReviews(view.slug, 1, false);
        await refreshDetailRating(view.slug);
      } catch (err) {
        toast(err.message || '提交失败', 'err');
      } finally {
        submit.disabled = false;
        submit.textContent = mine ? '更新评价' : '发布评价';
      }
    });
    mount.appendChild(form);
  } else {
    const loginHint = el('div', { class: 'pm-review-login' },
      el('span', { class: 'pm-hint', text: '登录后可以给插件评分并撰写评价。' }),
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => openAuth('login') }, '登录后评价'),
    );
    mount.appendChild(loginHint);
  }

  if (!view.items.length) {
    mount.appendChild(el('p', { class: 'pm-hint pm-review-empty', text: '还没有人评价这个插件，成为第一个评价者吧。' }));
    return;
  }

  const list = el('div', { class: 'pm-review-list' });
  for (const r of view.items) {
    const item = el('article', { class: 'pm-review' + (r.mine ? ' is-mine' : '') });
    const head = el('div', { class: 'pm-review-head' });
    head.appendChild(avatarNode(r.user, 30));
    const who = el('div', { class: 'pm-review-who' });
    const nameLine = el('div', { class: 'pm-review-name' });
    if (r.user && r.user.username) {
      nameLine.appendChild(
        el('button', {
          type: 'button',
          class: 'pm-author-link',
          onclick: () => showPublicProfile(r.user.username),
        }, r.user.displayName || r.user.username),
      );
    } else {
      nameLine.appendChild(el('strong', { text: (r.user && r.user.displayName) || '已注销用户' }));
    }
    if (r.mine) nameLine.appendChild(el('span', { class: 'pm-tag pm-tag-on', text: '我的评价' }));
    const timeLine = el('div', { class: 'pm-review-time' });
    timeLine.append(
      starsNode(r.rating),
      el('span', { class: 'pm-hint', text: ` · ${fmtTime(r.updatedAt || r.createdAt)}${r.updatedAt && r.createdAt && r.updatedAt > r.createdAt ? '（已编辑）' : ''}` }),
    );
    who.append(nameLine, timeLine);
    head.appendChild(who);
    item.appendChild(head);
    if (r.content) item.appendChild(el('p', { class: 'pm-review-content', text: r.content }));
    if (r.reply) {
      const rep = el('div', { class: 'pm-review-reply' });
      rep.append(
        el('strong', { text: '开发者回复' }),
        el('span', { text: r.reply }),
        r.replyAt ? el('span', { class: 'pm-hint', text: ` · ${fmtTime(r.replyAt)}` }) : '',
      );
      item.appendChild(rep);
    }
    const canManage = r.mine || (view.summary && view.summary.canReply);
    if (canManage) {
      const acts = el('div', { class: 'pm-review-item-actions' });
      if (view.summary && view.summary.canReply) {
        const open = state.replyFor === r.id;
        acts.appendChild(
          el('button', {
            type: 'button',
            class: 'pm-btn pm-btn-sm pm-btn-ghost',
            onclick: () => {
              state.replyFor = open ? '' : r.id;
              state.replyText = open ? '' : r.reply || '';
              renderReviews();
            },
          }, open ? '取消回复' : r.reply ? '修改回复' : '回复'),
        );
      }
      if (r.mine && !r.reply) {
        // 删除按钮已在表单区提供
      }
      if (acts.childElementCount) item.appendChild(acts);
      if (view.summary && view.summary.canReply && state.replyFor === r.id) {
        const rform = el('form', { class: 'pm-reply-form' });
        const rta = el('textarea', { rows: '2', maxlength: '500', placeholder: '以开发者 / 管理员身份回复该评价（留空保存即清除回复）', 'aria-label': '回复内容' });
        rta.value = state.replyText || '';
        rta.addEventListener('input', () => {
          state.replyText = rta.value;
        });
        const rbtn = el('button', { type: 'submit', class: 'pm-btn pm-btn-sm pm-btn-primary' }, '保存回复');
        rform.append(rta, el('div', { class: 'pm-review-actions' }, rbtn));
        rform.addEventListener('submit', async (e) => {
          e.preventDefault();
          rbtn.disabled = true;
          rbtn.textContent = '保存中…';
          try {
            const nextReply = (state.replyText || '').trim();
            await api(`/reviews/${encodeURIComponent(r.id)}/reply`, {
              method: 'POST',
              body: { reply: nextReply },
            });
            state.replyFor = '';
            state.replyText = '';
            toast(nextReply ? '回复已保存' : '回复已清除');
            await loadReviews(view.slug, 1, false);
          } catch (err) {
            toast(err.message || '回复失败', 'err');
          } finally {
            rbtn.disabled = false;
            rbtn.textContent = '保存回复';
          }
        });
        item.appendChild(rform);
      }
    }
    list.appendChild(item);
  }
  mount.appendChild(list);

  if ((view.items || []).length < (view.total || 0)) {
    const more = el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost pm-review-more' }, `加载更多评价（已显示 ${view.items.length} / ${view.total}）`);
    more.addEventListener('click', async () => {
      more.disabled = true;
      more.textContent = '加载中…';
      try {
        await loadReviews(view.slug, (view.page || 1) + 1, true);
      } catch (err) {
        toast(err.message || '加载失败', 'err');
      }
    });
    mount.appendChild(more);
  }
}

async function loadReviews(slug, page = 1, append = false) {
  if (!append) {
    state.reviewView = { slug, items: [], total: 0, page: 1, limit: 10, summary: {}, loading: true };
    state.reviewDraft = { rating: 5, content: '' };
    renderReviews();
  }
  try {
    const data = await api(`/plugins/${encodeURIComponent(slug)}/reviews?page=${page}&limit=10`);
    const cur = state.reviewView && state.reviewView.slug === slug ? state.reviewView : null;
    const items = append && cur ? [...cur.items, ...(data.items || [])] : data.items || [];
    state.reviewView = {
      slug,
      items,
      total: Number(data.total || 0),
      page: Number(data.page || page),
      limit: Number(data.limit || 10),
      summary: data.summary || {},
    };
    if (!append) {
      const mine = findMyReview(state.reviewView);
      if (mine) state.reviewDraft = { rating: Number(mine.rating || 5), content: mine.content || '' };
    }
    renderReviews();
  } catch (err) {
    if (!append) {
      state.reviewView = { slug, items: [], total: 0, page: 1, limit: 10, summary: {}, error: err.message || '加载评价失败' };
    }
    renderReviews();
    if (state.reviewView && state.reviewView.error) {
      const mount = $('reviewsMount');
      if (mount) mount.appendChild(el('p', { class: 'pm-error', text: `加载评价失败：${state.reviewView.error}` }));
    }
  }
}

async function refreshDetailRating(slug) {
  try {
    const data = await api('/plugins/' + encodeURIComponent(slug));
    const p = data.plugin;
    if (state.detailSlug !== slug) return;
    const view = state.reviewView;
    if (view && p) {
      view.summary = { ...(view.summary || {}), ratingAvg: p.ratingAvg, ratingCount: p.ratingCount };
    }
    // 更新详情头部评分行，不重建整个评价区
    const head = els.pluginDetail.querySelector('.pm-detail-head .pm-card-rating');
    if (head) {
      clear(head);
      head.append(
        starsNode(p.ratingAvg || 0),
        el('span', { class: 'pm-hint', text: p.ratingCount ? `${Number(p.ratingAvg || 0).toFixed(1)} 分 · ${p.ratingCount} 条评价` : '暂无评价，来写第一条吧' }),
      );
    }
  } catch {
    /* ignore */
  }
}

async function showPluginDetail(slug) {
  state.detailSlug = slug;
  state.reviewView = null;
  state.replyFor = '';
  state.replyText = '';
  clear(els.pluginDetail);
  els.pluginDetail.appendChild(el('p', { class: 'pm-hint pm-detail-loading', text: '正在加载插件详情…' }));
  if (!els.pluginDialog.open) els.pluginDialog.showModal();
  try {
    const data = await api('/plugins/' + encodeURIComponent(slug));
    if (state.detailSlug !== slug) return;
    renderPluginDetail(data.plugin);
    state.reviewDraft = { rating: 5, content: '' };
    await loadReviews(slug, 1, false);
  } catch (err) {
    clear(els.pluginDetail);
    els.pluginDetail.appendChild(el('p', { class: 'pm-error', text: `加载插件详情失败：${err.message || err}` }));
  }
}

$('pluginClose').addEventListener('click', () => {
  els.pluginDialog.close();
  loadPlugins();
});
els.pluginDialog.addEventListener('click', (e) => {
  if (e.target === els.pluginDialog) {
    els.pluginDialog.close();
    loadPlugins();
  }
});

// ---------------- 开发者中心 / 资料 / 会话 ----------------

function renderDev() {
  const logged = !!state.me;
  els.devContent.hidden = !logged;
  els.devGate.hidden = logged;
  if (!logged) {
    clear(els.devGate);
    if (els.sessionsBox) clear(els.sessionsBox);
    state.sessions = [];
    els.devGate.append(
      el('h3', { text: '登录后进入开发者中心' }),
      el('p', { class: 'pm-hint', text: '注册账号并通过 Cloudflare Turnstile 人机验证，即可上传插件、管理头像与密码，等待管理员审核上线。' }),
      el('div', { class: 'pm-inline-btns' },
        el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => openAuth('login') }, '登录'),
        el('button', { type: 'button', class: 'pm-btn pm-btn-ghost', onclick: () => openAuth('register') }, '注册开发者账号'),
      ),
    );
    return;
  }
  renderProfile();
  loadMyPlugins();
  loadSessions();
}

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
let webpSupport = null;

function canWebp() {
  if (webpSupport !== null) return webpSupport;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    webpSupport = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    webpSupport = false;
  }
  return webpSupport;
}

function dataUrlBytes(u) {
  const b64 = u.slice(u.indexOf(',') + 1);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) reject(new Error('图片尺寸无效'));
      else resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法解析'));
    };
    img.src = url;
  });
}

/**
 * 把图片处理为固定尺寸 DataURL：
 *   mode='contain'：完整保留内容并居中（Logo 256×256，透明/深色底）
 *   mode='cover'  ：居中裁剪铺满（封面与截图）
 * 优先 WebP（体积小），浏览器不支持时回退 JPEG；逐级降质直到 ≤ maxBytes。
 */
async function prepareImage(file, { w, h, mode, maxBytes }) {
  const img = await loadImageFile(file);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器不支持画布处理');
  const useWebp = canWebp();
  const transparent = mode === 'contain' && useWebp;
  if (!transparent) {
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (mode === 'cover') {
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const sw = w / scale;
    const sh = h / scale;
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, w, h);
  } else {
    const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const dw = Math.max(1, Math.round(img.naturalWidth * scale));
    const dh = Math.max(1, Math.round(img.naturalHeight * scale));
    ctx.drawImage(img, Math.round((w - dw) / 2), Math.round((h - dh) / 2), dw, dh);
  }
  const mime = useWebp ? 'image/webp' : 'image/jpeg';
  const qualities = [0.9, 0.82, 0.74, 0.66, 0.58, 0.5, 0.42, 0.34];
  let last = '';
  for (const q of qualities) {
    const out = canvas.toDataURL(mime, q);
    last = out;
    if (dataUrlBytes(out) <= maxBytes) return out;
  }
  throw new Error(`压缩后仍有 ${Math.ceil(dataUrlBytes(last) / 1024)}KB，超过限制，请换一张更简洁的图片`);
}

function renderProfile() {
  clear(els.profileBox);
  const u = state.me;
  const row = el('div', { class: 'pm-profile-row' });
  const currentAvatar = state.pendingAvatar !== undefined ? state.pendingAvatar : u.avatar;
  const avatarSrc = safeImage(currentAvatar);
  const avatarBox = el('div', { class: 'pm-avatar-preview' + (avatarSrc ? '' : ' pm-avatar-empty') });
  if (avatarSrc) avatarBox.appendChild(el('img', { src: avatarSrc, alt: '头像' }));
  else avatarBox.textContent = initialsOf(u.displayName || u.username);
  row.appendChild(avatarBox);

  const fields = el('div', { class: 'pm-profile-fields' });
  const nameRow = el('div', { class: 'pm-profile-name' });
  nameRow.append(
    el('span', { text: u.displayName || u.username }),
    el('span', { class: `pm-badge pm-badge-role-${u.role}`, text: roleLabel(u.role) }),
  );
  fields.append(nameRow, el('div', { class: 'pm-hint', text: `@${u.username} · ${u.email}` }));
  const medals = medalsRow(u.medals, { compact: true });
  if (medals) fields.appendChild(medals);
  else fields.appendChild(el('div', { class: 'pm-hint', text: '暂未获得勋章' }));

  const uploadRow = el('div', { class: 'pm-avatar-actions' });
  const fileInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', class: 'pm-file' });
  const urlInput = el('input', { type: 'url', maxlength: '500', class: 'pm-url-input', placeholder: '或填写头像 URL（https://…）' });
  uploadRow.appendChild(fileInput);
  uploadRow.appendChild(urlInput);
  if (state.pendingAvatar !== undefined) {
    uploadRow.append(
      el('span', { class: 'pm-hint pm-pending', text: '新头像待保存' }),
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', onclick: () => { state.pendingAvatar = undefined; renderProfile(); } }, '取消更换'),
    );
  }
  fields.appendChild(uploadRow);
  fields.appendChild(el('div', { class: 'pm-hint', text: '支持 PNG / JPEG / WebP / GIF，自动居中裁剪为 256×256 并压缩到 200KB 内。' }));
  row.appendChild(fields);
  els.profileBox.appendChild(row);

  urlInput.addEventListener('change', () => {
    const v = readImageUrl(urlInput);
    if (!v) {
      urlInput.value = '';
      return;
    }
    state.pendingAvatar = v;
    renderProfile();
    toast('头像链接已更新，点击保存资料后生效');
  });

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (!IMAGE_TYPES.includes(f.type)) {
      toast('仅支持 PNG / JPEG / WebP / GIF', 'err');
      fileInput.value = '';
      return;
    }
    if (f.size > 8 * 1024 * 1024) {
      toast('原图不能超过 8MB', 'err');
      fileInput.value = '';
      return;
    }
    try {
      toast('正在处理头像…');
      const dataUrl = await prepareImage(f, { w: 256, h: 256, mode: 'cover', maxBytes: 200 * 1024 });
      state.pendingAvatar = dataUrl;
      renderProfile();
      toast('头像已更新，点击保存资料后生效');
    } catch (err) {
      toast(err.message || '头像处理失败', 'err');
    } finally {
      fileInput.value = '';
    }
  });

  const form = el('form', { class: 'pm-form pm-form-mini' });
  const nameLabel = el('label', { class: 'pm-field' }, el('span', { text: '昵称' }));
  const nameInput = el('input', { maxlength: '24', required: true, value: u.displayName || '' });
  nameLabel.appendChild(nameInput);
  const bioLabel = el('label', { class: 'pm-field' }, el('span', { text: '简介（可选，200 字内）' }));
  const bioInput = el('textarea', { rows: '2', maxlength: '200' });
  bioInput.value = u.bio || '';
  bioLabel.appendChild(bioInput);
  const saveBtn = el('button', { type: 'submit', class: 'pm-btn pm-btn-sm pm-btn-primary' }, '保存资料');
  form.append(nameLabel, bioLabel, saveBtn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    saveBtn.disabled = true;
    try {
      const body = { displayName: nameInput.value.trim(), bio: bioInput.value };
      if (state.pendingAvatar !== undefined) body.avatar = state.pendingAvatar;
      const data = await api('/auth/profile', { method: 'PATCH', body });
      state.me = data.user;
      state.pendingAvatar = undefined;
      toast('资料已保存');
      renderAuthArea();
      renderProfile();
    } catch (err) {
      toast(err.message || '保存失败', 'err');
    } finally {
      saveBtn.disabled = false;
    }
  });
  els.profileBox.appendChild(form);
}

const WEB_SESSION_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
const DEVICE_SESSION_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>';

function renderSessions() {
  const box = els.sessionsBox;
  if (!box) return;
  clear(box);
  const list = state.sessions || [];
  const head = el('div', { class: 'pm-sessions-head' });
  head.appendChild(el('span', { class: 'pm-hint', text: list.length ? `共 ${list.length} 个有效会话` : '暂无登录设备信息' }));
  if (list.some((s) => !s.current)) {
    head.appendChild(
      el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', onclick: () => revokeSessions('others') }, '退出其他设备'),
    );
  }
  box.appendChild(head);
  for (const s of list) {
    const item = el('div', { class: 'pm-session' + (s.current ? ' is-current' : '') });
    const ic = el('span', { class: 'pm-session-ic', 'aria-hidden': 'true', html: s.client === 'device' ? DEVICE_SESSION_SVG : WEB_SESSION_SVG });
    const text = el('div', { class: 'pm-session-text' });
    const line = el('div', { class: 'pm-session-name' });
    line.append(
      el('strong', { text: s.deviceName || (s.client === 'device' ? 'VaIMod 客户端' : '浏览器') }),
      el('span', { class: 'pm-tag', text: s.client === 'device' ? '客户端' : '网页' }),
    );
    if (s.current) line.appendChild(el('span', { class: 'pm-tag pm-tag-on', text: '当前会话' }));
    text.append(line, el('div', { class: 'pm-hint', text: `登录于 ${fmtTime(s.createdAt)} · 有效期至 ${fmtTime(s.expiresAt)}` }));
    item.append(ic, text);
    if (!s.current) {
      item.appendChild(
        el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-ghost', onclick: () => revokeSessions('one', s.id) }, '下线'),
      );
    }
    box.appendChild(item);
  }
}

async function loadSessions() {
  try {
    const data = await api('/auth/sessions');
    state.sessions = data.items || [];
  } catch {
    state.sessions = [];
  }
  renderSessions();
}

async function revokeSessions(mode, id) {
  const tip = mode === 'others' ? '确定退出其他所有设备的登录？' : '确定下线该设备？';
  if (!confirm(tip)) return;
  try {
    const data = await api('/auth/sessions/revoke', {
      method: 'POST',
      body: mode === 'one' ? { mode: 'one', id } : { mode },
    });
    if (data.signedOut) {
      state.me = null;
      state.sessions = [];
      state.pendingAvatar = undefined;
      renderAuthArea();
      renderDev();
      return;
    }
    toast(mode === 'others' ? '其他设备已全部下线' : '已下线该设备');
    await loadSessions();
  } catch (err) {
    toast(err.message || '操作失败', 'err');
  }
}

async function showPublicProfile(username) {
  if (!els.profileDialog) return;
  clear(els.profileBody);
  els.profileBody.appendChild(el('p', { class: 'pm-hint', text: '正在加载用户主页…' }));
  if (!els.profileDialog.open) els.profileDialog.showModal();
  try {
    const data = await api('/profile/' + encodeURIComponent(username));
    const p = data.profile;
    clear(els.profileBody);
    const head = el('div', { class: 'pm-pub-head' });
    const avatarSrc = safeImage(p.avatar);
    const avatarBox = el('div', { class: 'pm-avatar-preview pm-avatar-md' + (avatarSrc ? '' : ' pm-avatar-empty') });
    if (avatarSrc) avatarBox.appendChild(el('img', { src: avatarSrc, alt: '' }));
    else avatarBox.textContent = initialsOf(p.displayName || p.username);
    const hw = el('div', { class: 'pm-pub-text' });
    hw.append(
      el('div', { class: 'pm-pub-name', text: p.displayName || p.username }),
      el('div', { class: 'pm-hint', text: `@${p.username} · ${roleLabel(p.role)} · 加入于 ${fmtTime(p.createdAt)}` }),
    );
    const medals = medalsRow(p.medals);
    if (medals) hw.appendChild(medals);
    head.append(avatarBox, hw);
    els.profileBody.appendChild(head);
    if (p.bio) els.profileBody.appendChild(el('p', { class: 'pm-pub-bio', text: p.bio }));
    els.profileBody.appendChild(el('h3', { class: 'pm-detail-sub', text: `已上线插件（${(p.plugins || []).length}）` }));
    if (!(p.plugins || []).length) {
      els.profileBody.appendChild(el('p', { class: 'pm-hint', text: '该作者还没有已上线的插件。' }));
    } else {
      const list = el('div', { class: 'pm-pub-plugins' });
      for (const it of p.plugins) {
        list.appendChild(
          el('button', {
            type: 'button',
            class: 'pm-pub-plugin',
            onclick: () => {
              els.profileDialog.close();
              showPluginDetail(it.slug);
            },
          },
          pluginLogoNode(it, 'pm-icon-sm'),
          el('span', { class: 'pm-pub-plugin-name', text: it.name }),
          el('span', { class: 'pm-hint', text: `v${it.version} · ${it.downloads} 次下载${it.ratingCount ? ` · ${Number(it.ratingAvg || 0).toFixed(1)}★` : ''}` }),
          ),
        );
      }
      els.profileBody.appendChild(list);
    }
  } catch (err) {
    clear(els.profileBody);
    els.profileBody.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

if (els.profileDialog) {
  const closeProfile = () => els.profileDialog.close();
  if (els.profileClose) els.profileClose.addEventListener('click', closeProfile);
  els.profileDialog.addEventListener('click', (e) => {
    if (e.target === els.profileDialog) closeProfile();
  });
}

$('passwordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const fd = new FormData(form);
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    await api('/auth/password', {
      method: 'POST',
      body: {
        currentPassword: String(fd.get('currentPassword') || ''),
        newPassword: String(fd.get('newPassword') || ''),
      },
    });
    form.reset();
    toast('密码已更新，其他设备会话已失效');
    await loadSessions();
  } catch (err) {
    toast(err.message || '修改密码失败', 'err');
  } finally {
    btn.disabled = false;
  }
});

// ---------------- 我的插件 ----------------

async function loadMyPlugins() {
  clear(els.myPlugins);
  els.myPlugins.appendChild(el('p', { class: 'pm-hint', text: '正在加载我的插件…' }));
  try {
    const data = await api('/dev/plugins');
    state.myPlugins = data.items || [];
    renderMyPlugins();
  } catch (err) {
    clear(els.myPlugins);
    els.myPlugins.appendChild(el('p', { class: 'pm-error', text: `加载失败：${err.message || err}` }));
  }
}

function renderMyPlugins() {
  clear(els.myPlugins);
  if (!state.myPlugins.length) {
    els.myPlugins.appendChild(el('p', { class: 'pm-hint', text: '还没有提交过插件，填写下方表单上传第一个插件吧。' }));
    return;
  }
  for (const p of state.myPlugins) {
    const card = el('div', { class: 'pm-mini-card' });
    const head = el('div', { class: 'pm-mini-head' });
    const badgeState = p.shielded ? 'shielded' : p.unlisted ? 'offline' : p.status;
    const badgeText = p.shielded ? '已屏蔽' : p.unlisted ? '已自行下架' : statusLabel(p.status);
    head.append(
      el('strong', { text: p.name }),
      el('span', { class: `pm-badge pm-badge-${badgeState}`, text: badgeText }),
    );
    card.appendChild(head);
    card.appendChild(
      el('div', {
        class: 'pm-card-meta',
        text: `v${p.version}${p.liveVersion ? ` · 线上 v${p.liveVersion}` : ''} · ${p.downloads} 次下载 · ${fmtSize(p.codeSize)}`,
      }),
    );
    if (p.shielded && p.shieldReason) {
      card.appendChild(el('p', { class: 'pm-reject', text: `屏蔽原因：${p.shieldReason}（可在集市申请管理员复核）` }));
    } else if (p.rejectReason && p.status !== 'published') {
      card.appendChild(el('p', { class: 'pm-reject', text: `审核备注：${p.rejectReason}` }));
    }
    if (p.unlisted && p.status === 'published') {
      card.appendChild(el('p', { class: 'pm-hint', text: '已自行下架：集市列表、详情页与下载接口均已隐藏，可随时「重新投稿」再次进入审核，或彻底删除释放空间。' }));
    }
    if (p.scan && p.scan.warnings && p.scan.warnings.length) {
      card.appendChild(el('p', { class: 'pm-hint', text: `安全扫描提示：${p.scan.warnings.join('；')}` }));
    }
    const btns = el('div', { class: 'pm-mini-btns' });
    const canCopy = p.liveVersion && !p.shielded && !p.unlisted && p.status !== 'offline';
    if (canCopy) {
      btns.appendChild(
        el('button', {
          type: 'button',
          class: 'pm-btn pm-btn-sm pm-btn-primary',
          onclick: () => copyUrl(`${location.origin}/PM/api/plugins/${encodeURIComponent(p.slug)}/plugin.js`),
        }, '复制安装 URL'),
      );
    }
    if (p.shielded || p.status === 'offline') {
      btns.appendChild(el('span', { class: 'pm-hint', text: p.shielded ? '管理员已屏蔽，暂不可编辑' : '管理员已下架，暂不可提交新版本' }));
    } else {
      const needsResubmit = p.status === 'rejected' || (p.status === 'published' && p.unlisted);
      if (!needsResubmit) {
        btns.appendChild(
          el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => editPlugin(p) }, p.status === 'pending' ? '编辑内容' : '提交新版本'),
        );
      }
      if (p.status === 'pending') {
        btns.appendChild(el('span', { class: 'pm-hint', text: '审核中，可先编辑内容' }));
      } else if (needsResubmit) {
        btns.appendChild(
          el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-primary', onclick: () => resubmitPlugin(p) }, '重新投稿'),
        );
        btns.appendChild(
          el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => editPlugin(p) }, '修改后投稿'),
        );
      }
      if (p.status === 'published' && !p.unlisted && p.liveVersion) {
        btns.appendChild(
          el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-danger', onclick: () => unpublishPlugin(p) }, '下架'),
        );
      }
      if (!p.liveVersion || p.unlisted) {
        btns.appendChild(
          el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-danger', onclick: () => deletePlugin(p) }, '彻底删除'),
        );
      }
    }
    card.appendChild(btns);
    els.myPlugins.appendChild(card);
  }
}

async function unpublishPlugin(p) {
  if (!confirm(`确定下架插件「${p.name}」？\n下架后集市列表、详情页与下载接口将立即隐藏该插件，但保留版本与媒体资源，可随时重新投稿。`)) return;
  try {
    await api('/dev/plugins/' + encodeURIComponent(p.id) + '/unpublish', { method: 'POST', body: {} });
    toast('插件已下架（可随时重新投稿）');
    await loadMyPlugins();
  } catch (err) {
    toast(err.message || '下架失败', 'err');
  }
}

async function resubmitPlugin(p) {
  if (!confirm(`确定重新投稿插件「${p.name}」？\n将重新进行安全扫描并进入管理员审核队列。`)) return;
  try {
    await api('/dev/plugins/' + encodeURIComponent(p.id) + '/resubmit', { method: 'POST', body: {} });
    toast('已重新提交审核');
    await loadMyPlugins();
  } catch (err) {
    toast(err.message || '重新投稿失败', 'err');
  }
}

async function deletePlugin(p) {
  if (!confirm(`确定彻底删除插件「${p.name}」？\n投稿记录、全部版本、评价、该插件独占的媒体资源与缓存都会永久删除并释放空间，无法恢复。`)) return;
  try {
    const res = await api('/dev/plugins/' + encodeURIComponent(p.id), { method: 'DELETE' });
    toast(`已删除并释放 ${fmtSize(res.freedBytes || 0)}（媒体 ${res.mediaDeleted || 0} 张）`);
    if (state.editId === p.id) resetPluginForm();
    await Promise.all([loadMyPlugins(), loadMedia()]);
  } catch (err) {
    toast(err.message || '删除失败', 'err');
  }
}

// ---------------- 媒体库 ----------------

function mediaById(id) {
  return state.media.find((m) => m.id === id) || null;
}

function mediaUrl(id) {
  const v = String(id || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v) || v.startsWith('/')) return v;
  const m = mediaById(v);
  return m ? m.url : `${API}/media/${encodeURIComponent(v)}`;
}

async function loadMedia() {
  try {
    const data = await api('/dev/media');
    state.media = data.items || [];
    state.mediaUsage = data.usage || null;
    state.mediaLimits = data.limits || null;
    state.mediaLoaded = true;
  } catch {
    state.media = [];
  }
  renderMediaUsage();
  renderMediaLib();
  renderShots();
}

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
  const pct = lim.maxBytes ? Math.min(100, Math.round((Number(u.bytes || 0) / lim.maxBytes) * 100)) : 0;
  box.append(
    el('div', {
      class: 'pm-hint',
      text: `媒体库用量：${u.count}/${lim.maxCount} 张 · ${fmtSize(u.bytes)} / ${fmtSize(lim.maxBytes)}（单文件上限 ${fmtSize(lim.maxFileBytes)}）`,
    }),
    el('div', { class: 'pm-media-usage-bar' }, el('i', { style: `width:${pct}%` })),
  );
}

function toggleShot(id) {
  const max = state.shotMax || 3;
  const idx = state.shots.indexOf(id);
  if (idx >= 0) {
    state.shots.splice(idx, 1);
  } else {
    if (state.shots.length >= max) {
      toast(`最多选择 ${max} 张截图，请先移除一张`, 'err');
      return;
    }
    state.shots.push(id);
  }
  renderShots();
  renderMediaLib();
  saveDraftDebounced();
}

function renderMediaLib() {
  if (!els.mediaLib) return;
  clear(els.mediaLib);
  if (!state.mediaLoaded) {
    els.mediaLib.appendChild(el('p', { class: 'pm-hint', text: '正在加载媒体库…' }));
    return;
  }
  if (!state.media.length) {
    els.mediaLib.appendChild(el('p', { class: 'pm-hint', text: '媒体库还是空的，先上传截图或直接上传新图片。' }));
    return;
  }
  for (const m of state.media) {
    const on = state.shots.includes(m.id);
    const item = el('div', { class: 'pm-media-item' + (on ? ' is-on' : '') });
    const pick = el('button', {
      type: 'button',
      class: 'pm-media-pick',
      title: on ? '移出截图' : '设为插件截图',
      'aria-pressed': String(on),
      onclick: () => toggleShot(m.id),
    });
    pick.appendChild(el('img', { src: m.url, alt: m.name || '媒体图片', loading: 'lazy' }));
    if (on) pick.appendChild(el('span', { class: 'pm-media-check', text: '✓' }));
    const del = el('button', {
      type: 'button',
      class: 'pm-media-del',
      title: '删除图片',
      'aria-label': `删除 ${m.name || '图片'}`,
      onclick: async (e) => {
        e.stopPropagation();
        if (!confirm(`确定从媒体库删除「${m.name || m.id}」？已引用该截图的插件会同时移除该图。`)) return;
        try {
          const res = await api('/dev/media/' + encodeURIComponent(m.id), { method: 'DELETE' });
          state.media = state.media.filter((x) => x.id !== m.id);
          state.shots = state.shots.filter((x) => x !== m.id);
          if (state.mediaUsage) {
            state.mediaUsage = {
              count: Math.max(0, Number(state.mediaUsage.count || 0) - 1),
              bytes: Math.max(0, Number(state.mediaUsage.bytes || 0) - Number(m.size || res.freedBytes || 0)),
            };
          }
          toast(`图片已删除并释放 ${fmtSize(res.freedBytes || m.size || 0)}`);
          renderMediaUsage();
          renderMediaLib();
          renderShots();
        } catch (err) {
          toast(err.message || '删除失败', 'err');
        }
      },
    }, '×');
    item.append(pick, el('div', { class: 'pm-media-meta' },
      el('span', { text: m.name || '未命名' }),
      el('span', { class: 'pm-hint', text: fmtSize(m.size) }),
    ), del);
    els.mediaLib.appendChild(item);
  }
}

function renderShots() {
  const box = els.shotsBox;
  if (!box) return;
  clear(box);
  const max = state.shotMax || 3;
  if (!state.shots.length) {
    box.appendChild(el('p', { class: 'pm-hint', text: `还没有截图（最多 ${max} 张）。可上传新截图或从媒体库选择。` }));
    return;
  }
  state.shots.forEach((id, idx) => {
    const m = mediaById(id);
    const item = el('div', { class: 'pm-shot-item' });
    item.appendChild(el('img', { src: m ? m.url : mediaUrl(id), alt: `截图 ${idx + 1}`, loading: 'lazy' }));
    item.appendChild(el('span', { class: 'pm-shot-idx', text: `截图 ${idx + 1}` }));
    item.appendChild(
      el('button', {
        type: 'button',
        class: 'pm-shot-del',
        'aria-label': `移除截图 ${idx + 1}`,
        title: '移除',
        onclick: () => {
          state.shots.splice(idx, 1);
          renderShots();
          renderMediaLib();
          saveDraftDebounced();
        },
      }, '×'),
    );
    box.appendChild(item);
  });
}

// ---------------- 投稿表单 / 草稿 ----------------

function readFormFields() {
  const f = els.pluginForm;
  const val = (name) => (f.elements[name] ? String(f.elements[name].value || '') : '');
  return {
    name: val('name'),
    version: val('version'),
    slug: val('slug'),
    category: val('category'),
    tags: val('tags'),
    license: val('license'),
    homepage: val('homepage'),
    repoUrl: val('repoUrl'),
    demoUrl: val('demoUrl'),
    minVersion: val('minVersion'),
    logo: val('logo'),
    cover: val('cover'),
    summary: val('summary'),
    description: val('description'),
    changelog: val('changelog'),
    code: val('code'),
  };
}

function writeFormFields(data) {
  if (!data) return;
  const f = els.pluginForm;
  const set = (name, v) => {
    if (f.elements[name] && v !== undefined && v !== null) f.elements[name].value = String(v);
  };
  for (const key of ['name', 'version', 'slug', 'tags', 'license', 'homepage', 'repoUrl', 'demoUrl', 'minVersion', 'summary', 'description', 'changelog', 'code']) {
    set(key, data[key]);
  }
  if (data.category) {
    ensureOption(els.categorySelect, data.category);
    f.elements.category.value = data.category;
  }
  if (data.logo) f.elements.logo.value = data.logo;
  if (data.cover) f.elements.cover.value = data.cover;
  if (Array.isArray(data.screenshots)) state.shots = data.screenshots.slice(0, state.shotMax || 3);
}

function ensureOption(select, value) {
  if (!select || !value) return;
  const exists = [...select.options].some((o) => o.value === value);
  if (!exists) select.appendChild(el('option', { value, text: value }));
}

function setDraftHint(text) {
  if (els.draftHint) els.draftHint.textContent = text || '';
}

function readDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function saveDraftNow() {
  if (state.editId) return;
  const data = readFormFields();
  // 草稿过大时省略源码，避免超出 localStorage 配额
  if (data.code && data.code.length > 120_000) data.code = '';
  data.screenshots = state.shots.slice();
  data.savedAt = Math.floor(Date.now() / 1000);
  const empty = !data.name && !data.version && !data.summary && !data.description && !data.code && !data.tags && !state.shots.length && !data.logo && !data.cover;
  if (empty) {
    clearDraftStorage();
    return;
  }
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    setDraftHint(`草稿已自动保存 ${hh}:${mm}`);
    if (els.clearDraftBtn) els.clearDraftBtn.hidden = false;
  } catch {
    setDraftHint('草稿保存失败（存储空间不足）');
  }
}

const saveDraftDebounced = debounce(saveDraftNow, 600);

function clearDraftStorage() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
  setDraftHint('');
  if (els.clearDraftBtn) els.clearDraftBtn.hidden = true;
}

function restoreDraft() {
  if (state.editId) return;
  const draft = readDraft();
  if (!draft) return;
  writeFormFields(draft);
  renderAssetPreviews();
  renderShots();
  updateCodeMeta();
  if (els.clearDraftBtn) els.clearDraftBtn.hidden = false;
  setDraftHint('已恢复上次未提交的草稿');
}

function renderAssetPreviews() {
  const f = els.pluginForm;
  const logo = f.elements.logo ? f.elements.logo.value : '';
  const cover = f.elements.cover ? f.elements.cover.value : '';
  const lp = $('logoPreview');
  clear(lp);
  if (logo) lp.appendChild(el('img', { src: logo, alt: '插件 Logo 预览' }));
  else lp.appendChild(el('span', { class: 'pm-hint', text: '未上传' }));
  $('logoClear').hidden = !logo;
  const cp = $('coverPreview');
  clear(cp);
  if (cover) cp.appendChild(el('img', { src: cover, alt: '插件封面预览' }));
  else cp.appendChild(el('span', { class: 'pm-hint', text: '未上传' }));
  $('coverClear').hidden = !cover;
}

/** 直接填写图片 URL：仅允许 https */
function readImageUrl(input) {
  const v = String((input && input.value) || '').trim();
  if (!v) return '';
  if (!/^https:\/\/[^\s"'<>\\]{1,500}$/.test(v)) {
    toast('图片地址必须是 https 开头的链接', 'err');
    return '';
  }
  return v;
}

/** 绑定「上传文件 / 直接填 URL」两种来源，互相覆盖 */
function bindUrlAssetInput(urlId, hiddenName, clearId, label) {
  const urlInput = $(urlId);
  if (!urlInput) return;
  urlInput.addEventListener('input', () => {
    const v = urlInput.value.trim();
    if (!v) return;
    if (!/^https:\/\/[^\s"'<>\\]{1,500}$/.test(v)) return;
    els.pluginForm.elements[hiddenName].value = v;
    renderAssetPreviews();
    saveDraftDebounced();
  });
  urlInput.addEventListener('change', () => {
    const v = readImageUrl(urlInput);
    els.pluginForm.elements[hiddenName].value = v;
    renderAssetPreviews();
    saveDraftDebounced();
  });
}

function bindAssetInput(fileId, hiddenName, clearId, opts, label) {
  const input = $(fileId);
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      toast('仅支持 PNG / JPEG / WebP / GIF 图片', 'err');
      input.value = '';
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast('原图不能超过 8MB', 'err');
      input.value = '';
      return;
    }
    try {
      toast(`正在处理${label}…`);
      const dataUrl = await prepareImage(file, opts);
      els.pluginForm.elements[hiddenName].value = dataUrl;
      const urlInput = hiddenName === 'logo' ? $('logoUrl') : hiddenName === 'cover' ? $('coverUrl') : null;
      if (urlInput) urlInput.value = '';
      renderAssetPreviews();
      saveDraftDebounced();
      toast(`${label}已就绪（${Math.ceil(dataUrlBytes(dataUrl) / 1024)}KB）`);
    } catch (err) {
      toast(err.message || `${label}处理失败`, 'err');
    } finally {
      input.value = '';
    }
  });
  $(clearId).addEventListener('click', () => {
    els.pluginForm.elements[hiddenName].value = '';
    const urlInput = hiddenName === 'logo' ? $('logoUrl') : hiddenName === 'cover' ? $('coverUrl') : null;
    if (urlInput) urlInput.value = '';
    renderAssetPreviews();
    saveDraftDebounced();
  });
}

bindAssetInput('logoFile', 'logo', 'logoClear', { w: 256, h: 256, mode: 'contain', maxBytes: 64 * 1024 }, 'Logo');
bindAssetInput('coverFile', 'cover', 'coverClear', { w: 1200, h: 400, mode: 'cover', maxBytes: 192 * 1024 }, '封面');
bindUrlAssetInput('logoUrl', 'logo', 'logoClear', 'Logo');
bindUrlAssetInput('coverUrl', 'cover', 'coverClear', '封面');

if ($('shotUrlAdd')) {
  $('shotUrlAdd').addEventListener('click', () => {
    const input = $('shotUrl');
    const v = readImageUrl(input);
    if (!v) return;
    const max = state.shotMax || 3;
    if (state.shots.length >= max) {
      toast(`最多 ${max} 张截图`, 'err');
      return;
    }
    if (state.shots.includes(v)) return;
    state.shots.push(v);
    input.value = '';
    renderShots();
    renderMediaLib();
    saveDraftDebounced();
    toast('截图链接已添加');
  });
}

if (els.shotFile) {
  els.shotFile.addEventListener('change', async () => {
    const files = [...(els.shotFile.files || [])];
    els.shotFile.value = '';
    if (!files.length) return;
    const max = state.shotMax || 3;
    let added = 0;
    for (const file of files) {
      if (state.shots.length >= max) {
        toast(`最多 ${max} 张截图，已忽略多余文件`, 'err');
        break;
      }
      if (!IMAGE_TYPES.includes(file.type)) {
        toast(`「${file.name}」格式不支持`, 'err');
        continue;
      }
      if (file.size > 8 * 1024 * 1024) {
        toast(`「${file.name}」超过 8MB`, 'err');
        continue;
      }
      try {
        toast(`正在压缩截图「${file.name}」…`);
        const dataUrl = await prepareImage(file, { w: 1280, h: 720, mode: 'cover', maxBytes: 480 * 1024 });
        const res = await api('/dev/media', {
          method: 'POST',
          body: { data: dataUrl, kind: 'screenshot', name: file.name.slice(0, 80), width: 1280, height: 720 },
        });
        if (res.media) {
          state.media = [res.media, ...state.media.filter((m) => m.id !== res.media.id)];
          state.mediaLoaded = true;
          if (res.usage) state.mediaUsage = res.usage;
          state.shots.push(res.media.id);
          added += 1;
        }
      } catch (err) {
        toast(err.message || `「${file.name}」上传失败`, 'err');
      }
    }
    if (added) {
      toast(`已上传并加入 ${added} 张截图`);
      renderMediaUsage();
      renderShots();
      renderMediaLib();
      saveDraftDebounced();
    }
  });
}

if (els.mediaPickBtn) {
  els.mediaPickBtn.addEventListener('click', async () => {
    if (!els.mediaLibBox) return;
    const opening = els.mediaLibBox.hidden;
    els.mediaLibBox.hidden = !opening;
    els.mediaPickBtn.textContent = opening ? '收起媒体库' : '从媒体库选择';
    if (opening) {
      if (!state.mediaLoaded) renderMediaLib();
      if (!state.mediaLoaded || !state.media.length) await loadMedia();
      renderShots();
    }
  });
}
if (els.mediaLibClose) {
  els.mediaLibClose.addEventListener('click', () => {
    if (els.mediaLibBox) els.mediaLibBox.hidden = true;
    if (els.mediaPickBtn) els.mediaPickBtn.textContent = '从媒体库选择';
  });
}

function resetPluginForm() {
  state.editId = '';
  state.shots = [];
  const f = els.pluginForm;
  f.reset();
  f.elements.slug.disabled = false;
  f.elements.editId.value = '';
  els.pluginFormTitle.textContent = '上传新插件';
  els.cancelEditBtn.hidden = true;
  els.pluginFormMsg.textContent = '';
  els.pluginFormMsg.className = 'pm-form-msg';
  if (els.mediaLibBox) els.mediaLibBox.hidden = true;
  if (els.mediaPickBtn) els.mediaPickBtn.textContent = '从媒体库选择';
  renderAssetPreviews();
  renderShots();
  updateCodeMeta();
}

els.cancelEditBtn.addEventListener('click', () => {
  resetPluginForm();
  clearDraftStorage();
  restoreDraft();
});
$('newPluginBtn').addEventListener('click', () => {
  resetPluginForm();
  restoreDraft();
  els.pluginForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

function updateCodeMeta() {
  const codeInput = $('codeInput');
  const code = codeInput ? codeInput.value || '' : '';
  const size = new TextEncoder().encode(code).length;
  $('codeMeta').textContent = code ? `当前源码 ${fmtSize(size)} · ${code.length} 字符` : '尚未填写源码';
}

$('codeFile').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  if (f.size > 300 * 1024) {
    toast('源码文件不能超过 300KB', 'err');
    e.target.value = '';
    return;
  }
  els.pluginForm.elements.code.value = await f.text();
  updateCodeMeta();
  saveDraftDebounced();
  e.target.value = '';
});
els.pluginForm.elements.code.addEventListener('input', updateCodeMeta);

els.pluginForm.addEventListener('input', (e) => {
  if (e.target && e.target.name === 'code') return;
  if (state.editId) return;
  saveDraftDebounced();
});
els.pluginForm.addEventListener('change', (e) => {
  if (e.target && (e.target.type === 'file')) return;
  if (state.editId) return;
  saveDraftDebounced();
});

if (els.clearDraftBtn) {
  els.clearDraftBtn.addEventListener('click', () => {
    clearDraftStorage();
    resetPluginForm();
    toast('草稿已清空');
  });
}

function editPlugin(p) {
  state.editId = p.id;
  state.shots = Array.isArray(p.screenshots) ? p.screenshots.slice(0, state.shotMax || 3) : [];
  const f = els.pluginForm;
  f.elements.editId.value = p.id;
  f.elements.name.value = p.name || '';
  f.elements.version.value = p.version || '';
  f.elements.slug.value = p.slug || '';
  f.elements.slug.disabled = true;
  ensureOption(els.categorySelect, p.category || '工具');
  f.elements.category.value = p.category || '工具';
  f.elements.tags.value = (p.tags || []).join(', ');
  ensureOption(els.licenseSelect, p.license || '');
  f.elements.license.value = p.license || '';
  f.elements.homepage.value = p.homepage || '';
  f.elements.repoUrl.value = p.repoUrl || '';
  f.elements.demoUrl.value = p.demoUrl || '';
  f.elements.minVersion.value = p.minVersion || '';
  f.elements.logo.value = p.logo || '';
  f.elements.cover.value = p.cover || '';
  f.elements.summary.value = p.summary || '';
  f.elements.description.value = p.description || '';
  f.elements.changelog.value = p.changelog || '';
  f.elements.code.value = p.code || '';
  renderAssetPreviews();
  renderShots();
  updateCodeMeta();
  setDraftHint('');
  if (els.clearDraftBtn) els.clearDraftBtn.hidden = true;
  els.pluginFormTitle.textContent = `编辑插件：${p.name}`;
  els.cancelEditBtn.hidden = false;
  els.pluginFormMsg.textContent = '';
  els.pluginForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

els.pluginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = els.pluginForm;
  const msg = els.pluginFormMsg;
  msg.textContent = '';
  msg.className = 'pm-form-msg';
  const editId = f.elements.editId.value;
  const fields = readFormFields();
  const body = {
    name: fields.name.trim(),
    version: fields.version.trim(),
    slug: fields.slug.trim(),
    category: fields.category,
    tags: fields.tags,
    license: fields.license.trim(),
    homepage: fields.homepage.trim(),
    repoUrl: fields.repoUrl.trim(),
    demoUrl: fields.demoUrl.trim(),
    minVersion: fields.minVersion.trim(),
    logo: fields.logo || '',
    cover: fields.cover || '',
    summary: fields.summary.trim(),
    description: fields.description,
    changelog: fields.changelog.trim(),
    code: fields.code,
    screenshots: state.shots.slice(0, state.shotMax || 3),
  };
  if (!body.name || !body.version || !body.summary || !body.code) {
    msg.textContent = '请填写插件名称、版本号、简介与源码';
    msg.classList.add('err');
    return;
  }
  const btn = $('submitPluginBtn');
  btn.disabled = true;
  btn.textContent = '提交中…';
  try {
    const data = editId
      ? await api('/dev/plugins/' + encodeURIComponent(editId), { method: 'PUT', body })
      : await api('/dev/plugins', { method: 'POST', body });
    msg.textContent = '已提交，等待管理员审核';
    msg.classList.add('ok');
    toast(data.plugin && data.plugin.liveVersion ? '新版本已提交审核（线上版本继续运行）' : '插件已提交审核');
    clearDraftStorage();
    resetPluginForm();
    await loadMyPlugins();
  } catch (err) {
    msg.textContent = err.message || '提交失败';
    msg.classList.add('err');
    toast(err.message || '提交失败', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '提交审核';
  }
});

// ---------------- 设备授权弹窗 ----------------

function formatDeviceCode(code) {
  const raw = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.length === 8 ? raw.slice(0, 4) + '-' + raw.slice(4) : raw;
}

function renderDevice() {
  const box = els.deviceBody;
  if (!box || !state.device) return;
  clear(box);
  const code = formatDeviceCode(state.device);
  if (!state.me) {
    box.append(
      el('p', { class: 'pm-hint', text: '请先登录要授权的 VaIMod 账号，登录后再确认授权。' }),
      el('div', { class: 'pm-device-code', text: code }),
      el('div', { class: 'pm-inline-btns' },
        el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => openAuth('login') }, '登录'),
        el('button', { type: 'button', class: 'pm-btn', onclick: () => openAuth('register') }, '注册账号'),
      ),
    );
    return;
  }
  if (state.deviceBusy) {
    box.appendChild(el('p', { class: 'pm-hint', text: '正在处理…' }));
    return;
  }
  const name = state.me.displayName || state.me.username;
  box.append(
    el('p', { class: 'pm-hint', text: '确认把下方账号授权给 VaIMod 客户端？授权后客户端可使用该账号访问变量与云数据面板，并管理插件投稿。' }),
    el('div', { class: 'pm-device-account' },
      el('strong', { text: name }),
      el('span', { class: 'pm-hint', text: `@${state.me.username} · ${roleLabel(state.me.role)}` }),
    ),
    el('div', { class: 'pm-device-code', text: code }),
    el('div', { class: 'pm-inline-btns' },
      el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => decideDevice('approve') }, '授权登录'),
      el('button', { type: 'button', class: 'pm-btn pm-btn-ghost', onclick: () => decideDevice('deny') }, '拒绝'),
    ),
  );
}

async function decideDevice(decision) {
  if (!state.device || state.deviceBusy) return;
  state.deviceBusy = true;
  renderDevice();
  try {
    await api('/auth/device/approve', {
      method: 'POST',
      body: { userCode: state.device, decision },
    });
    clear(els.deviceBody);
    if (decision === 'approve') {
      els.deviceBody.append(
        el('div', { class: 'pm-device-done' },
          el('strong', { text: '已授权' }),
          el('p', { class: 'pm-hint', text: '可以关闭此窗口，回到客户端继续使用 VaIMod。' }),
        ),
        el('div', { class: 'pm-inline-btns' },
          el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => closeDeviceDialog() }, '完成并关闭'),
        ),
      );
    } else {
      els.deviceBody.append(
        el('div', { class: 'pm-device-done' },
          el('strong', { text: '已拒绝' }),
          el('p', { class: 'pm-hint', text: '客户端不会获得登录状态。' }),
        ),
        el('div', { class: 'pm-inline-btns' },
          el('button', { type: 'button', class: 'pm-btn', onclick: () => closeDeviceDialog() }, '关闭'),
        ),
      );
    }
    state.device = '';
  } catch (err) {
    clear(els.deviceBody);
    els.deviceBody.append(
      el('p', { class: 'pm-error', text: err.message || '操作失败，请重试' }),
      el('div', { class: 'pm-inline-btns' },
        el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => { state.deviceBusy = false; renderDevice(); } }, '重试'),
        el('button', { type: 'button', class: 'pm-btn pm-btn-ghost', onclick: () => closeDeviceDialog() }, '取消'),
      ),
    );
  } finally {
    state.deviceBusy = false;
  }
}

function clearDeviceParam() {
  try {
    const u = new URL(location.href);
    let changed = false;
    if (u.searchParams.has('device')) {
      u.searchParams.delete('device');
      changed = true;
    }
    if (u.hash && /device=/i.test(u.hash)) {
      u.hash = '';
      changed = true;
    }
    if (changed) history.replaceState(null, '', u.pathname + u.search + u.hash);
  } catch {
    /* ignore */
  }
}

function closeDeviceDialog() {
  if (els.deviceDialog && els.deviceDialog.open) els.deviceDialog.close();
  state.device = '';
  state.deviceBusy = false;
  clearDeviceParam();
}

function openDeviceDialog() {
  if (!state.device || !els.deviceDialog) return;
  renderDevice();
  if (!els.deviceDialog.open) els.deviceDialog.showModal();
}

if (els.deviceClose) els.deviceClose.addEventListener('click', closeDeviceDialog);
if (els.deviceDialog) {
  els.deviceDialog.addEventListener('click', (e) => {
    if (e.target === els.deviceDialog) closeDeviceDialog();
  });
  els.deviceDialog.addEventListener('close', () => {
    state.deviceBusy = false;
    clearDeviceParam();
  });
}

// ---------------- 搜索 / 排序 / 初始化 ----------------

els.searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  state.query = els.searchInput.value.trim();
  state.page = 1;
  loadPlugins();
  const d = document.getElementById('discover');
  if (d) d.scrollIntoView({ behavior: 'smooth' });
});

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (els.searchInput.value.trim() === state.query) return;
    state.query = els.searchInput.value.trim();
    state.page = 1;
    loadPlugins();
  }, 350);
});

els.sortSelect.addEventListener('change', () => {
  state.sort = els.sortSelect.value;
  state.page = 1;
  loadPlugins();
});

/** VMACP 一键登录：?otk= 一次性密钥换正式会话（单次有效）。返回登录用户或 null */
async function tryBridgeLogin() {
  const sp = new URLSearchParams(location.search);
  const key = sp.get('otk');
  if (!key) return null;
  sp.delete('otk');
  const rest = sp.toString();
  try {
    history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  } catch {
    /* ignore */
  }
  try {
    const data = await api('/auth/bridge/exchange', { method: 'POST', body: { key } });
    if (data && data.user) {
      toast(`已通过管理后台一键登录，${data.user.displayName || data.user.username}`);
      return data.user;
    }
    return null;
  } catch (err) {
    toast(`一键登录失败：${err && err.message ? err.message : '请回到管理后台重新发起'}`, 'err');
    return null;
  }
}

async function init() {
  const sp = new URLSearchParams(location.search);
  let qDevice = sp.get('device') || '';
  if (!qDevice && /device=([A-Za-z0-9-]+)/.test(location.hash || '')) {
    qDevice = /device=([A-Za-z0-9-]+)/.exec(location.hash)[1];
  }
  if (qDevice) state.device = formatDeviceCode(qDevice);
  try {
    const bridgeUser = await tryBridgeLogin();
    const [meta, meData] = await Promise.all([
      api('/meta'),
      api('/auth/me').catch(() => ({ user: null })),
    ]);
    state.meta = meta;
    state.shotMax = Number(meta.screenshotMax || 3) || 3;
    state.me = bridgeUser || meData.user || null;
    state.meGrant = meData && meData.user ? { wildcard: !!meData.wildcard, permissions: meData.permissions || [] } : null;
    if (meta.categories && meta.categories.length) {
      clear(els.categorySelect);
      meta.categories.forEach((c) => els.categorySelect.appendChild(el('option', { value: c, text: c })));
    }
    if (meta.licenses && meta.licenses.length) {
      clear(els.licenseSelect);
      els.licenseSelect.appendChild(el('option', { value: '', text: '未声明' }));
      meta.licenses.forEach((l) => els.licenseSelect.appendChild(el('option', { value: l, text: l })));
    }
    // 记住的账号优先回填，避免每次重复输入
    prefillRemembered();
    renderAnnouncement();
    renderStats();
    renderChips();
    renderAuthArea();
    renderDev();
    renderShots();
    await loadPlugins();
    if (state.me) await loadMyPlugins();
    if (!state.editId) restoreDraft();
    if (state.device) openDeviceDialog();
    if (location.hash === '#login') openAuth('login');
    if (location.hash === '#register') openAuth('register');
  } catch (err) {
    toast(`初始化失败：${err.message || err}`, 'err');
  }
}

init();
