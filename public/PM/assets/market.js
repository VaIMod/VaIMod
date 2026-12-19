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
  skeletonCards,
  pluginLogoNode,
  pluginCoverNode,
  currentTheme,
  safeImage,
  medalsRow,
  initialsOf,
  API,
} from './common.js';

const $ = (id) => document.getElementById(id);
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
  myPlugins: [],
  editId: '',
  pendingAvatar: undefined,
  sessions: [],
  device: '',
  deviceBusy: false,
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
  myPlugins: $('myPlugins'),
  pluginForm: $('pluginForm'),
  pluginFormTitle: $('pluginFormTitle'),
  pluginFormMsg: $('pluginFormMsg'),
  cancelEditBtn: $('cancelEditBtn'),
  categorySelect: $('categorySelect'),
  authDialog: $('authDialog'),
  pluginDialog: $('pluginDialog'),
  authError: $('authError'),
  loginForm: $('loginForm'),
  registerForm: $('registerForm'),
  turnstileBox: $('turnstileBox'),
  pluginDetail: $('pluginDetail'),
  deviceDialog: $('deviceDialog'),
  deviceBody: $('deviceBody'),
  sessionsBox: $('sessionsBox'),
  profileDialog: $('profileDialog'),
  profileBody: $('profileBody'),
};

$('yr').textContent = String(new Date().getFullYear());

function skeletonGrid(n = 6) {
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

function renderAuthArea() {
  clear(els.authArea);
  if (!state.me) {
    els.authArea.append(
      el('button', { class: 'pm-btn pm-btn-ghost pm-btn-sm', type: 'button', onclick: () => openAuth('login') }, '登录'),
      el('button', { class: 'pm-btn pm-btn-primary pm-btn-sm', type: 'button', onclick: () => openAuth('register') }, '注册'),
    );
    return;
  }
  const admin = ['admin', 'super_admin', 'security_admin'].includes(state.me.role);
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
    els.authArea.appendChild(el('a', { class: 'pm-btn pm-btn-ghost pm-btn-sm', href: '/PM/AC' }, '审核台'));
  }
  els.authArea.appendChild(
    el('button', { class: 'pm-btn pm-btn-ghost pm-btn-sm', type: 'button', onclick: logout }, '退出'),
  );
}

function scrollToDev() {
  document.getElementById('dev').scrollIntoView({ behavior: 'smooth' });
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

let tsMountSeq = 0;

/**
 * 渲染人机验证组件。组件固定挂在登录/注册弹窗里（不在表单内部），
 * 因此切换标签页时不会跟着隐藏；若 meta 尚未加载完成会先补拉再挂载。
 */
function mountTurnstile() {
  clearTimeout(state.tsTimer);
  const seq = ++tsMountSeq;
  const tryMount = async (attempt = 0) => {
    if (seq !== tsMountSeq) return;
    if (!els.authDialog.open) return;
    if (!state.meta) {
      try {
        state.meta = await api('/meta');
      } catch {
        if (seq === tsMountSeq) state.tsTimer = setTimeout(() => tryMount(attempt + 1), 500);
        return;
      }
      if (seq !== tsMountSeq) return;
    }
    const siteKey = state.meta && state.meta.siteKey;
    if (!siteKey) {
      setAuthError('人机验证未配置，暂时无法登录或注册');
      setTurnstileState('人机验证不可用', 'err');
      return;
    }
    if (!window.turnstile) {
      if (attempt > 60) {
        setAuthError('人机验证脚本加载失败，请检查网络后刷新页面');
        setTurnstileState('加载失败', 'err');
        return;
      }
      setTurnstileState('正在加载人机验证…');
      state.tsTimer = setTimeout(() => tryMount(attempt + 1), 250);
      return;
    }
    if (state.tsWidget !== null) {
      try {
        window.turnstile.reset(state.tsWidget);
      } catch {
        /* ignore */
      }
      state.tsToken = '';
      setTurnstileState('请完成人机验证');
      return;
    }
    try {
      els.turnstileBox.innerHTML = '';
      setTurnstileState('正在加载人机验证…');
      state.tsWidget = window.turnstile.render(els.turnstileBox, {
        sitekey: siteKey,
        theme: currentTheme(),
        size: 'flexible',
        appearance: 'always',
        callback: (token) => {
          state.tsToken = token;
          setAuthError('');
          setTurnstileState('验证通过', 'ok');
        },
        'expired-callback': () => {
          state.tsToken = '';
          setTurnstileState('验证已过期，请重新验证', 'err');
        },
        'timeout-callback': () => {
          state.tsToken = '';
          setTurnstileState('验证超时，请重试', 'err');
        },
        'error-callback': () => {
          state.tsToken = '';
          setAuthError('人机验证加载失败，请刷新页面重试');
          setTurnstileState('加载失败，请刷新重试', 'err');
        },
      });
    } catch {
      state.tsWidget = null;
      state.tsTimer = setTimeout(() => tryMount(attempt + 1), 500);
    }
  };
  tryMount(0);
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
  document.querySelectorAll('.pm-auth-tab').forEach((b) => b.classList.toggle('on', b.dataset.authTab === state.authTab));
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
}

function closeAuth() {
  if (els.authDialog.open) els.authDialog.close();
  clearTimeout(state.tsTimer);
}

document.querySelectorAll('.pm-auth-tab').forEach((b) => {
  b.addEventListener('click', () => switchAuthTab(b.dataset.authTab));
});
$('authClose').addEventListener('click', closeAuth);
els.authDialog.addEventListener('close', () => {
  resetTurnstile();
  setAuthError('');
});

window.addEventListener('vaimod:themechange', () => {
  if (!els.authDialog.open || state.tsWidget === null) return;
  try {
    if (window.turnstile && window.turnstile.remove) window.turnstile.remove(state.tsWidget);
  } catch {
    /* ignore */
  }
  state.tsWidget = null;
  state.tsToken = '';
  els.turnstileBox.innerHTML = '';
  mountTurnstile();
});
els.authDialog.addEventListener('click', (e) => {
  if (e.target === els.authDialog) closeAuth();
});

async function onLoginSubmit(e) {
  e.preventDefault();
  const fd = new FormData(els.loginForm);
  setAuthError('');
  if (!state.tsToken) {
    setAuthError('请先完成上方人机验证');
    return;
  }
  const btn = $('loginBtn');
  btn.disabled = true;
  btn.textContent = '登录中…';
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: {
        username: String(fd.get('username') || ''),
        password: String(fd.get('password') || ''),
        turnstileToken: state.tsToken,
      },
    });
    state.me = data.user;
    state.pendingAvatar = undefined;
    els.loginForm.reset();
    closeAuth();
    renderAuthArea();
    renderDev();
    if (state.device) renderDevice();
    toast(`欢迎回来，${state.me.displayName || state.me.username}`);
  } catch (err) {
    setAuthError(err.message || '登录失败', err && err.code === 'BANNED' ? 'pm-banned' : '');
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
  if (!state.tsToken) {
    setAuthError('请先完成上方人机验证');
    return;
  }
  const password = String(fd.get('password') || '');
  if (password !== String(fd.get('confirm') || '')) {
    setAuthError('两次输入的密码不一致');
    return;
  }
  const btn = $('registerBtn');
  btn.disabled = true;
  btn.textContent = '注册中…';
  try {
    const data = await api('/auth/register', {
      method: 'POST',
      body: {
        username: String(fd.get('username') || ''),
        email: String(fd.get('email') || ''),
        displayName: String(fd.get('displayName') || ''),
        password,
        turnstileToken: state.tsToken,
      },
    });
    state.me = data.user;
    state.pendingAvatar = undefined;
    els.registerForm.reset();
    closeAuth();
    renderAuthArea();
    renderDev();
    if (state.device) renderDevice();
    toast('注册成功，已自动登录');
  } catch (err) {
    setAuthError(err.message || '注册失败');
    resetTurnstile();
  } finally {
    btn.disabled = false;
    btn.textContent = '注册并登录';
  }
}

els.loginForm.addEventListener('submit', onLoginSubmit);
els.registerForm.addEventListener('submit', onRegisterSubmit);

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
    const b = el(
      'button',
      {
        type: 'button',
        class: 'pm-chip' + (state.category === c ? ' on' : ''),
        onclick: () => {
          state.category = c;
          state.page = 1;
          renderChips();
          loadPlugins();
        },
      },
      c || '全部',
    );
    els.catChips.appendChild(b);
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
  titleWrap.append(el('h3', { class: 'pm-card-title', text: p.name }), cardMeta);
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
    el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => showPluginDetail(p.slug) }, '详情'),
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
  state.loading = true;
  els.grid.setAttribute('aria-busy', 'true');
  clear(els.grid);
  els.grid.appendChild(skeletonGrid(6));
  clear(els.pager);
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

async function showPluginDetail(slug) {
  clear(els.pluginDetail);
  els.pluginDetail.appendChild(skeletonCards(2));
  if (!els.pluginDialog.open) els.pluginDialog.showModal();
  try {
    const data = await api('/plugins/' + encodeURIComponent(slug));
    const p = data.plugin;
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
    hw.append(el('h2', { class: 'pm-detail-title', text: p.name }), detailMeta);
    head.appendChild(hw);
    els.pluginDetail.appendChild(head);
    els.pluginDetail.appendChild(el('p', { class: 'pm-detail-summary', text: p.summary }));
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
        level === 'blocked' ? '源码未通过安全扫描' : level === 'review' ? '存在需要人工核对的项目' : '静态扫描未发现风险项';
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
    if (p.description) els.pluginDetail.appendChild(el('div', { class: 'pm-detail-desc', text: p.description }));
    const meta = el('div', { class: 'pm-detail-meta' });
    if (p.tags && p.tags.length) {
      const tags = el('div', { class: 'pm-tags' });
      p.tags.forEach((t) => tags.appendChild(el('span', { class: 'pm-tag', text: t })));
      meta.appendChild(tags);
    }
    meta.appendChild(el('div', { class: 'pm-hint', text: `协议：${p.license || '未声明'} · 更新于 ${fmtTime(p.updatedAt)}` }));
    els.pluginDetail.appendChild(meta);
    if (p.versions && p.versions.length) {
      const vh = el('h3', { class: 'pm-detail-sub', text: '版本记录' });
      els.pluginDetail.appendChild(vh);
      const list = el('ul', { class: 'pm-versionlist' });
      p.versions.forEach((v) => {
        list.appendChild(
          el('li', {},
            el('b', { text: `v${v.version}` }),
            el('span', { class: 'pm-hint', text: ` · ${fmtTime(v.createdAt)} · ${fmtSize(v.size)} · SHA-256 ${v.sha256.slice(0, 12)}…` }),
            v.changelog ? el('div', { class: 'pm-hint', text: v.changelog }) : '',
          ),
        );
      });
      els.pluginDetail.appendChild(list);
    }
  } catch (err) {
    clear(els.pluginDetail);
    els.pluginDetail.appendChild(el('p', { class: 'pm-error', text: `加载插件详情失败：${err.message || err}` }));
  }
}
$('pluginClose').addEventListener('click', () => els.pluginDialog.close());
els.pluginDialog.addEventListener('click', (e) => {
  if (e.target === els.pluginDialog) els.pluginDialog.close();
});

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
  renderMyPlugins();
  loadSessions();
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
  uploadRow.appendChild(fileInput);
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
  els.profileBody.appendChild(skeletonCards(1));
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
          el('span', { class: 'pm-hint', text: `v${it.version} · ${it.downloads} 次下载` }),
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
  const closeBtn = $('profileClose');
  if (closeBtn) closeBtn.addEventListener('click', closeProfile);
  els.profileDialog.addEventListener('click', (e) => {
    if (e.target === els.profileDialog) closeProfile();
  });
}

$('passwordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  const btn = e.currentTarget.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    await api('/auth/password', {
      method: 'POST',
      body: {
        currentPassword: String(fd.get('currentPassword') || ''),
        newPassword: String(fd.get('newPassword') || ''),
      },
    });
    e.currentTarget.reset();
    toast('密码已更新，其他设备会话已失效');
  } catch (err) {
    toast(err.message || '修改密码失败', 'err');
  } finally {
    btn.disabled = false;
  }
});

async function loadMyPlugins() {
  clear(els.myPlugins);
  for (let i = 0; i < 3; i++) {
    els.myPlugins.appendChild(
      el('div', { class: 'pm-mini-card pm-skel', 'aria-hidden': 'true' },
        el('div', { class: 'pm-skel pm-skel-line' }),
        el('div', { class: 'pm-skel pm-skel-line pm-skel-short' }),
      ),
    );
  }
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
    head.append(
      el('strong', { text: p.name }),
      el('span', { class: `pm-badge pm-badge-${p.status}`, text: statusLabel(p.status) }),
    );
    card.appendChild(head);
    card.appendChild(
      el('div', { class: 'pm-card-meta', text: `v${p.version}${p.liveVersion ? ` · 线上 v${p.liveVersion}` : ''} · ${p.downloads} 次下载 · ${fmtSize(p.codeSize)}` }),
    );
    if (p.rejectReason && p.status !== 'published') {
      card.appendChild(el('p', { class: 'pm-reject', text: `审核备注：${p.rejectReason}` }));
    }
    if (p.scan && p.scan.warnings && p.scan.warnings.length) {
      card.appendChild(el('p', { class: 'pm-hint', text: `安全扫描提示：${p.scan.warnings.join('；')}` }));
    }
    const btns = el('div', { class: 'pm-mini-btns' });
    if (p.liveVersion) {
      btns.appendChild(
        el('button', {
          type: 'button',
          class: 'pm-btn pm-btn-sm pm-btn-primary',
          onclick: () => copyUrl(`${location.origin}/PM/api/plugins/${encodeURIComponent(p.slug)}/plugin.js`),
        }, '复制安装 URL'),
      );
    }
    btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm', onclick: () => editPlugin(p) }, p.status === 'rejected' ? '修改重提' : '编辑内容'));
    if (!p.liveVersion) {
      btns.appendChild(el('button', { type: 'button', class: 'pm-btn pm-btn-sm pm-btn-danger', onclick: () => deletePlugin(p) }, '删除'));
    }
    card.appendChild(btns);
    els.myPlugins.appendChild(card);
  }
}

async function deletePlugin(p) {
  if (!confirm(`确定删除插件「${p.name}」的待审核投稿？`)) return;
  try {
    await api('/dev/plugins/' + encodeURIComponent(p.id), { method: 'DELETE' });
    toast('已删除');
    if (state.editId === p.id) resetPluginForm();
    await loadMyPlugins();
  } catch (err) {
    toast(err.message || '删除失败', 'err');
  }
}

function editPlugin(p) {
  state.editId = p.id;
  const f = els.pluginForm;
  f.elements.editId.value = p.id;
  f.elements.name.value = p.name;
  f.elements.version.value = p.version;
  f.elements.slug.value = p.slug;
  f.elements.slug.disabled = true;
  f.elements.category.value = p.category || '工具';
  f.elements.tags.value = (p.tags || []).join(', ');
  f.elements.logo.value = p.logo || '';
  f.elements.cover.value = p.cover || '';
  renderAssetPreviews();
  f.elements.homepage.value = p.homepage || '';
  f.elements.license.value = p.license || '';
  f.elements.summary.value = p.summary;
  f.elements.description.value = p.description || '';
  f.elements.changelog.value = p.changelog || '';
  f.elements.code.value = p.code || '';
  updateCodeMeta();
  els.pluginFormTitle.textContent = `编辑插件：${p.name}`;
  els.cancelEditBtn.hidden = false;
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetPluginForm() {
  state.editId = '';
  const f = els.pluginForm;
  f.reset();
  f.elements.slug.disabled = false;
  f.elements.editId.value = '';
  els.pluginFormTitle.textContent = '上传新插件';
  els.cancelEditBtn.hidden = true;
  els.pluginFormMsg.textContent = '';
  renderAssetPreviews();
  updateCodeMeta();
}

els.cancelEditBtn.addEventListener('click', resetPluginForm);
$('newPluginBtn').addEventListener('click', () => {
  resetPluginForm();
  els.pluginForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

function updateCodeMeta() {
  const code = els.pluginForm.elements.code.value || '';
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
});
els.pluginForm.elements.code.addEventListener('input', updateCodeMeta);

els.pluginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = els.pluginForm;
  const msg = els.pluginFormMsg;
  msg.textContent = '';
  msg.className = 'pm-form-msg';
  const editId = f.elements.editId.value;
  const body = {
    name: f.elements.name.value.trim(),
    version: f.elements.version.value.trim(),
    slug: f.elements.slug.value.trim(),
    category: f.elements.category.value,
    tags: f.elements.tags.value,
    logo: f.elements.logo.value || '',
    cover: f.elements.cover.value || '',
    homepage: f.elements.homepage.value.trim(),
    license: f.elements.license.value.trim(),
    summary: f.elements.summary.value.trim(),
    description: f.elements.description.value,
    changelog: f.elements.changelog.value.trim(),
    code: f.elements.code.value,
  };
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
 *   mode='cover'  ：居中裁剪铺满（封面 1200×400，3:1）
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
      renderAssetPreviews();
      toast(`${label}已就绪（${Math.ceil(dataUrlBytes(dataUrl) / 1024)}KB）`);
    } catch (err) {
      toast(err.message || `${label}处理失败`, 'err');
    } finally {
      input.value = '';
    }
  });
  $(clearId).addEventListener('click', () => {
    els.pluginForm.elements[hiddenName].value = '';
    renderAssetPreviews();
  });
}

bindAssetInput('logoFile', 'logo', 'logoClear', { w: 256, h: 256, mode: 'contain', maxBytes: 64 * 1024 }, 'Logo');
bindAssetInput('coverFile', 'cover', 'coverClear', { w: 1200, h: 400, mode: 'cover', maxBytes: 192 * 1024 }, '封面');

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
          el('p', { class: 'pm-hint', text: '可以关闭此页面，回到 ccw.site 继续使用 VaIMod。' }),
        ),
        el('div', { class: 'pm-inline-btns' },
          el('button', { type: 'button', class: 'pm-btn pm-btn-primary', onclick: () => els.deviceDialog.close() }, '完成'),
        ),
      );
    } else {
      els.deviceBody.append(
        el('div', { class: 'pm-device-done' },
          el('strong', { text: '已拒绝' }),
          el('p', { class: 'pm-hint', text: '客户端不会获得登录状态。' }),
        ),
        el('div', { class: 'pm-inline-btns' },
          el('button', { type: 'button', class: 'pm-btn', onclick: () => els.deviceDialog.close() }, '关闭'),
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
      ),
    );
  } finally {
    state.deviceBusy = false;
  }
}

function openDeviceDialog() {
  if (!state.device || !els.deviceDialog) return;
  renderDevice();
  if (!els.deviceDialog.open) els.deviceDialog.showModal();
}

if (els.deviceClose) els.deviceClose.addEventListener('click', () => els.deviceDialog.close());
if (els.deviceDialog) {
  els.deviceDialog.addEventListener('click', (e) => {
    if (e.target === els.deviceDialog) els.deviceDialog.close();
  });
}

els.searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  state.query = els.searchInput.value.trim();
  state.page = 1;
  loadPlugins();
  document.getElementById('discover').scrollIntoView({ behavior: 'smooth' });
});
let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (els.searchInput.value.trim() === state.query) return;
    state.query = els.searchInput.value.trim();
    state.page = 1;
    loadPlugins();
  }, 300);
});
els.sortSelect.addEventListener('change', () => {
  state.sort = els.sortSelect.value;
  state.page = 1;
  loadPlugins();
});

async function init() {
  const qDevice = new URLSearchParams(location.search).get('device');
  if (qDevice) state.device = formatDeviceCode(qDevice);
  try {
    const [meta, meData] = await Promise.all([api('/meta'), api('/auth/me').catch(() => ({ user: null }))]);
    state.meta = meta;
    state.me = meData.user || null;
    if (meta.categories && meta.categories.length) {
      clear(els.categorySelect);
      meta.categories.forEach((c) => els.categorySelect.appendChild(el('option', { value: c, text: c })));
    }
    renderStats();
    renderChips();
    renderAuthArea();
    renderDev();
    await loadPlugins();
    if (state.me) await loadMyPlugins();
    if (state.device) openDeviceDialog();
    if (location.hash === '#login') openAuth('login');
    if (location.hash === '#register') openAuth('register');
  } catch (err) {
    toast(`初始化失败：${err.message || err}`, 'err');
  }
}

init();
