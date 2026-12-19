/* 主题预加载：在首帧渲染前写入 data-theme，避免深浅切换闪烁。手动偏好存 localStorage（light / dark / system）。 */
(function () {
  var pref = 'system';
  try {
    var saved = localStorage.getItem('vaimod-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') pref = saved;
  } catch (e) {
    /* 隐私模式下 localStorage 可能不可用，继续按系统偏好处理 */
  }
  var theme = pref;
  if (pref === 'system') {
    try {
      theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch (e) {
      theme = 'dark';
    }
  }
  var root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-theme-pref', pref);
})();
