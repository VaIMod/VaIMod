// 独立管理后台（vmacp.pages.dev）运行配置：主站 API 地址 + 专属 Turnstile 组件站点密钥（公开信息）
(function () {
  var h = location.hostname;
  var local = h === 'localhost' || h === '127.0.0.1';
  window.VAIMOD_API_BASE = local ? 'http://127.0.0.1:8788/PM/api' : 'https://vaimod.pages.dev/PM/api';
  // vmacp 专用 Turnstile 组件（与主站 0x4AAAAAAG14P2u_lI1qZs7j 分离）；密钥只存服务端环境变量。
  // 本地调试留空，回退到本地 /meta 的 adminSiteKey（.dev.vars 里的 Cloudflare 测试密钥）。
  window.VAIMOD_TURNSTILE_SITE_KEY = local ? '' : '0x4AAAAAAG3PVqO4XKjlX1OZ';
})();
