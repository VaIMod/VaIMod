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
    function renderUser(user) {
      clearBox();
      var role = String((user && user.role) || '');
      var isAdmin = role === 'admin' || role === 'super_admin' || role === 'security_admin';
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
        if (r.ok && r.data && r.data.ok && r.data.user) renderUser(r.data.user);
        else renderGuest();
      })
      .catch(function () {
        renderGuest();
      });
  })();
})();
