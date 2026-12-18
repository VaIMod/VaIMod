/* VaIMod 官网共享脚本（v50）：滚动显现 / 顶部导航状态 / 页脚年份 / 复制按钮 */
(function () {
  'use strict';

  // 页脚年份
  var yr = document.getElementById('yr');
  if (yr) yr.textContent = '© ' + new Date().getFullYear() + ' · MAXKORE@GITHUB';

  // 顶部导航滚动状态
  var header = document.querySelector('header.top');
  if (header) {
    var onScroll = function () {
      header.classList.toggle('scrolled', (window.scrollY || window.pageYOffset || 0) > 8);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // 滚动显现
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

  // 复制文本（优先 Clipboard API，失败回退 execCommand）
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
        btn.textContent = '已复制 ✓';
        clearTimeout(btn.__copyTimer);
        btn.__copyTimer = setTimeout(function () {
          btn.classList.remove('copied');
          btn.textContent = old;
        }, 1600);
      })
      .catch(function () {
        /* 复制被浏览器拒绝时静默失败，地址本身可手动选中 */
      });
  });
})();
