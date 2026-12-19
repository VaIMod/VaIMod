// 静态文档页公共脚本：填充页脚年份（外链以满足 /PM/* 的 CSP script-src 'self'）
(function () {
  var el = document.getElementById('yr');
  if (el) el.textContent = String(new Date().getFullYear());
})();
