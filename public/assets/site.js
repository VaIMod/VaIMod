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
})();
