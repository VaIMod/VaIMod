// 插件集市顶栏导航：桌面保持单行（永不换行），窄屏收进汉堡菜单
// 与官网主站（assets/site.js）同一套交互：点击导航项关闭 / Esc 关闭 / 外部点击关闭 / 变宽自动收起
(function () {
  'use strict';
  var header = document.querySelector('.pm-top');
  var nav = header && header.querySelector('.pm-nav');
  var btn = header && header.querySelector('.pm-nav-toggle');
  if (!header || !nav || !btn) return;

  header.classList.add('pm-top-ready');

  function setOpen(open) {
    header.classList.toggle('pm-nav-open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? '关闭导航' : '打开导航');
  }

  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    setOpen(!header.classList.contains('pm-nav-open'));
  });

  nav.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('a')) setOpen(false);
  });

  document.addEventListener('click', function (e) {
    if (header.classList.contains('pm-nav-open') && !header.contains(e.target)) setOpen(false);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && header.classList.contains('pm-nav-open')) {
      setOpen(false);
      btn.focus();
    }
  });

  window.addEventListener('resize', function () {
    if (window.innerWidth > 1000 && header.classList.contains('pm-nav-open')) setOpen(false);
  });
})();
