(function () {
  'use strict';

  var THEME_KEY = 'vaimod-theme';
  var media = null;
  try {
    media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  } catch (e) {
    media = null;
  }

  function readPref() {
    var saved = 'system';
    try {
      saved = localStorage.getItem(THEME_KEY) || 'system';
    } catch (e) {
      saved = 'system';
    }
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  }

  function resolveTheme(pref) {
    if (pref === 'light' || pref === 'dark') return pref;
    return media && media.matches ? 'light' : 'dark';
  }

  function paintTheme(pref, persist) {
    var theme = resolveTheme(pref);
    var root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-theme-pref', pref);
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, pref);
      } catch (e) {
              }
    }
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      metas[i].setAttribute('content', theme === 'light' ? '#f6f8fa' : '#0d1117');
    }
    var btns = document.querySelectorAll('[data-theme-set]');
    for (var j = 0; j < btns.length; j++) {
      btns[j].setAttribute('aria-pressed', String(btns[j].getAttribute('data-theme-set') === pref));
    }
    try {
      window.dispatchEvent(new CustomEvent('vaimod:themechange', { detail: { theme: theme, pref: pref } }));
    } catch (e) {
          }
  }

  paintTheme(readPref(), false);

  var switches = document.querySelectorAll('[data-theme-set]');
  for (var k = 0; k < switches.length; k++) {
    switches[k].addEventListener('click', function (ev) {
      var btn = ev.currentTarget;
      paintTheme(btn.getAttribute('data-theme-set') || 'system', true);
    });
  }
  if (media) {
    var onSystemChange = function () {
      if (readPref() === 'system') paintTheme('system', false);
    };
    if (media.addEventListener) media.addEventListener('change', onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);
  }

  var yr = document.getElementById('yr');
  if (yr) yr.textContent = '© ' + new Date().getFullYear() + ' · MAXKORE@GITHUB';

  var header = document.querySelector('header.top');
  if (header) {
    var onScroll = function () {
      header.classList.toggle('scrolled', (window.scrollY || window.pageYOffset || 0) > 8);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var els = document.querySelectorAll('.rv');
  if (reduced || !('IntersectionObserver' in window)) {
    for (var i = 0; i < els.length; i++) els[i].classList.add('in');
  } else {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
    );
    for (var j = 0; j < els.length; j++) io.observe(els[j]);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '0';
        ta.style.left = '0';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        ok ? resolve() : reject(new Error('copy failed'));
      } catch (e) {
        reject(e);
      }
    });
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target;
    var btn = t && t.closest ? t.closest('[data-copy],[data-copy-text]') : null;
    if (!btn) return;
    var sel = btn.getAttribute('data-copy');
    var el = sel ? document.querySelector(sel) : null;
    var text = ((el ? el.textContent : btn.getAttribute('data-copy-text')) || '').trim();
    if (!text) return;
    copyText(text)
      .then(function () {
        var old = btn.getAttribute('data-label') || btn.textContent;
        btn.setAttribute('data-label', old);
        btn.classList.add('copied');
        btn.textContent = '已复制';
        clearTimeout(btn.__copyTimer);
        btn.__copyTimer = setTimeout(function () {
          btn.classList.remove('copied');
          btn.textContent = old;
        }, 1600);
      })
      .catch(function () {
              });
  });

  // ---- 首页滚动 Banner（后台「首页 Banner 管理」配置）----
  (function initHeroBanner() {
    var box = document.getElementById('heroBanner');
    if (!box || !window.fetch) return;
    function bannerImg(ref) {
      var v = String(ref || '').trim();
      if (!v) return '';
      if (/^https?:\/\//i.test(v)) return v;
      if (v.indexOf('/') === 0) return v;
      return '/PM/api/media/' + encodeURIComponent(v);
    }
    fetch('/PM/api/banners', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var items = (data && data.items) || [];
        if (!items.length) return;
        box.innerHTML = '';
        var slides = [];
        var dots = [];
        items.forEach(function (it, i) {
          var slide = document.createElement('a');
          slide.className = 'hb-slide';
          if (it.link) {
            slide.href = it.link;
            slide.target = '_blank';
            slide.rel = 'noopener noreferrer';
          }
          var img = document.createElement('img');
          img.className = 'hb-img';
          img.src = bannerImg(it.image);
          img.alt = it.title || '';
          img.loading = i === 0 ? 'eager' : 'lazy';
          img.referrerPolicy = 'no-referrer';
          slide.appendChild(img);
          if (it.title || it.subtitle) {
            var cap = document.createElement('span');
            cap.className = 'hb-cap';
            if (it.title) {
              var t = document.createElement('strong');
              t.textContent = it.title;
              cap.appendChild(t);
            }
            if (it.subtitle) {
              var st = document.createElement('span');
              st.textContent = it.subtitle;
              cap.appendChild(st);
            }
            slide.appendChild(cap);
          }
          slide.addEventListener('click', function (e) {
            if (!it.link) e.preventDefault();
          });
          slides.push(slide);
          box.appendChild(slide);
        });
        var bar = document.createElement('div');
        bar.className = 'hb-bar';
        items.forEach(function (it, i) {
          var dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'hb-dot';
          dot.setAttribute('aria-label', '第 ' + (i + 1) + ' 张：' + (it.title || 'Banner'));
          dot.addEventListener('click', function () { go(i, true); });
          dots.push(dot);
          bar.appendChild(dot);
        });
        if (items.length > 1) box.appendChild(bar);
        var idx = 0;
        var timer = null;
        function go(n, manual) {
          idx = (n + slides.length) % slides.length;
          slides.forEach(function (s, i) { s.classList.toggle('on', i === idx); });
          dots.forEach(function (d, i) { d.classList.toggle('on', i === idx); });
          if (manual) restart();
        }
        function restart() {
          clearInterval(timer);
          if (slides.length < 2) return;
          timer = setInterval(function () { go(idx + 1); }, 6000);
        }
        box.addEventListener('mouseenter', function () { clearInterval(timer); });
        box.addEventListener('mouseleave', restart);
        go(0);
        restart();
        box.hidden = false;
      })
      .catch(function () { /* 没有 Banner 就保持隐藏 */ });
  })();

  // ---- 响应式导航：≤1000px 收纳为下拉菜单，顶栏保持单行不换行 ----
  (function initSiteNav() {
    var header = document.querySelector('header.top');
    if (!header) return;
    var nav = header.querySelector('nav');
    if (!nav) return;
    if (!nav.id) nav.id = 'primaryNav';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-toggle';
    btn.setAttribute('aria-label', '打开导航菜单');
    btn.setAttribute('aria-controls', nav.id);
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    header.classList.add('nav-ready');
    header.appendChild(btn);
    function setOpen(open) {
      header.classList.toggle('nav-open', open);
      btn.setAttribute('aria-expanded', String(open));
      btn.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单');
    }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      setOpen(!header.classList.contains('nav-open'));
    });
    nav.addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('a')) setOpen(false);
    });
    document.addEventListener('click', function (e) {
      if (header.classList.contains('nav-open') && !header.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && header.classList.contains('nav-open')) {
        setOpen(false);
        btn.focus();
      }
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 1000 && header.classList.contains('nav-open')) setOpen(false);
    });
  })();

  // ---- 主站登录状态（同源 Cookie 调用 /PM/api/auth/me）----
  (function initSiteAuth() {
    var tools = document.querySelector('header.top .hdr-tools');
    if (!tools || !window.fetch) return;
    var box = document.createElement('div');
    box.id = 'siteAuth';
    box.className = 'site-auth';
    box.setAttribute('aria-live', 'polite');
    tools.appendChild(box);

    function clearBox() {
      while (box.firstChild) box.removeChild(box.firstChild);
    }
    function mkLink(cls, href, text, extra) {
      var a = document.createElement('a');
      a.className = cls;
      a.href = href;
      a.textContent = text;
      if (extra) {
        for (var k in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, k)) a.setAttribute(k, extra[k]);
        }
      }
      return a;
    }
    function mkAvatar(user) {
      var wrap = document.createElement('span');
      wrap.className = 'site-auth-av';
      var src = user && typeof user.avatar === 'string' ? user.avatar : '';
      if (src && /^(https:\/\/|data:image\/)/i.test(src)) {
        var img = document.createElement('img');
        img.src = src;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        wrap.appendChild(img);
      } else {
        var nm = String((user && (user.displayName || user.username)) || '?').trim();
        wrap.textContent = nm.slice(0, 1).toUpperCase();
      }
      return wrap;
    }
    function renderGuest() {
      clearBox();
      box.appendChild(mkLink('site-auth-btn site-auth-btn-primary', '/PM/#login', '登录'));
      box.appendChild(mkLink('site-auth-btn', '/PM/#register', '注册'));
    }
    function renderUser(user, grant) {
      clearBox();
      var role = String((user && user.role) || '');
      var isAdmin = role === 'admin' || role === 'super_admin' || role === 'security_admin';
      if (!isAdmin && grant) {
        isAdmin = !!(
          grant.wildcard ||
          (Array.isArray(grant.permissions) && grant.permissions.indexOf('admin.access') >= 0)
        );
      }
      var name = String((user && (user.displayName || user.username)) || '用户');
      var chip = mkLink('site-auth-user', '/PM/#dev', '', { title: '账号与开发者中心' });
      chip.appendChild(mkAvatar(user));
      var nm = document.createElement('span');
      nm.className = 'site-auth-name';
      nm.textContent = name;
      chip.appendChild(nm);
      if (isAdmin) {
        var badge = document.createElement('span');
        badge.className = 'site-auth-role';
        badge.textContent = '管理员';
        chip.appendChild(badge);
      }
      box.appendChild(chip);
      if (isAdmin) {
        box.appendChild(mkLink('site-auth-btn site-auth-admin', 'https://vmacp.pages.dev/', '管理后台', { target: '_blank', rel: 'noopener' }));
      }
      var out = document.createElement('button');
      out.type = 'button';
      out.className = 'site-auth-btn';
      out.textContent = '退出';
      out.addEventListener('click', function () {
        out.disabled = true;
        fetch('/PM/api/auth/logout', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-PM-Client': 'web', Accept: 'application/json' },
        })
          .catch(function () {})
          .then(function () {
            renderGuest();
          });
      });
      box.appendChild(out);
    }
    fetch('/PM/api/auth/me', {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            return { ok: res.ok, data: data };
          });
      })
      .then(function (r) {
        if (r.ok && r.data && r.data.ok && r.data.user) renderUser(r.data.user, r.data);
        else renderGuest();
      })
      .catch(function () {
        renderGuest();
      });
  })();
})();
