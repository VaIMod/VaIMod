// 独立管理后台 API 地址：线上指向主站 https://vaimod.pages.dev，本地调试指向 wrangler 8788
(function () {
  var h = location.hostname;
  var local = h === 'localhost' || h === '127.0.0.1';
  window.VAIMOD_API_BASE = local ? 'http://127.0.0.1:8788/PM/api' : 'https://vaimod.pages.dev/PM/api';
})();
