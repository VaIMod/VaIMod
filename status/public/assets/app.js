// VaIMod 状态页前端：轮询 /api/status 渲染可用性、延迟与最新公告（无任何人机验证）
(function () {
  'use strict';

  var API = '/api/status';
  var REFRESH_MS = 30000;
  var yr = document.getElementById('yr');
  if (yr) yr.textContent = '© ' + new Date().getFullYear();

  var badge = document.getElementById('statusBadge');
  var statusText = document.getElementById('statusText');
  var headline = document.getElementById('headline');
  var subline = document.getElementById('subline');
  var metrics = document.getElementById('metrics');
  var servicesBox = document.getElementById('services');
  var annsBox = document.getElementById('anns');
  var checkedAt = document.getElementById('checkedAt');
  var tick = document.getElementById('tick');

  var timer = null;
  var countdown = 0;

  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts * 1000);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('zh-CN', { hour12: false });
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function renderMetrics(data) {
    metrics.textContent = '';
    var up = data.services.filter(function (s) { return s.status === 'up'; }).length;
    var total = data.services.length;
    metrics.appendChild(el('span', null, '在线服务 '));
    metrics.appendChild(el('b', null, up + '/' + total));
    if (data.version) {
      metrics.appendChild(el('span', null, '当前版本 '));
      metrics.appendChild(el('b', null, 'v' + data.version));
    }
    if (data.uptime && typeof data.uptime.uptime === 'number') {
      metrics.appendChild(el('span', null, '近 24 小时可用率 '));
      metrics.appendChild(el('b', null, data.uptime.uptime + '%'));
    }
  }

  function renderServices(list) {
    servicesBox.textContent = '';
    if (!list || !list.length) {
      servicesBox.appendChild(el('p', 'hint', '暂无服务数据'));
      return;
    }
    list.forEach(function (s) {
      var card = el('div', 'svc ' + s.status);
      var top = el('div', 'svc-top');
      top.appendChild(el('span', 'svc-dot'));
      top.appendChild(el('span', 'svc-name', s.name));
      top.appendChild(el('span', 'svc-state', s.status === 'up' ? '正常 ' + s.latency + 'ms' : '异常'));
      card.appendChild(top);
      if (s.note) card.appendChild(el('span', 'svc-note', s.note));
      var link = el('a', null, s.url);
      link.href = s.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      card.appendChild(link);
      servicesBox.appendChild(card);
    });
  }

  function renderAnns(list) {
    annsBox.textContent = '';
    if (!list || !list.length) {
      annsBox.appendChild(el('p', 'hint', '暂无公告'));
      return;
    }
    list.forEach(function (a) {
      var item = el('div', 'ann');
      var top = el('div', 'ann-top');
      top.appendChild(el('span', 'ann-kind ' + (a.kind || 'info'), a.kind === 'warn' ? '注意' : a.kind === 'success' ? '好消息' : '通知'));
      top.appendChild(el('span', 'ann-title', a.title));
      top.appendChild(el('span', 'ann-time', fmtTime(a.createdAt)));
      item.appendChild(top);
      if (a.content) item.appendChild(el('p', 'ann-body', a.content));
      annsBox.appendChild(item);
    });
  }

  function render(data) {
    badge.setAttribute('data-state', data.status || 'unknown');
    statusText.textContent = data.statusText || '未知';
    headline.textContent = data.status === 'up' ? '一切正常' : data.status === 'degraded' ? '部分服务降级' : '服务异常';
    subline.textContent = data.status === 'up'
      ? '官网、集市、API 与后台服务均在线。'
      : data.status === 'degraded'
        ? '部分非关键服务响应异常，核心功能可用。'
        : '核心服务当前不可用，我们正在处理。';
    renderMetrics(data);
    renderServices(data.services);
    renderAnns(data.announcements);
    checkedAt.textContent = '最近检测：' + fmtTime(data.checkedAt);
  }

  function fail(message) {
    badge.setAttribute('data-state', 'down');
    statusText.textContent = '状态获取失败';
    headline.textContent = '无法获取状态';
    subline.textContent = message;
  }

  async function load() {
    try {
      var res = await fetch(API + '?t=' + Date.now(), { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      if (!data || !data.ok) throw new Error('bad payload');
      render(data);
    } catch (e) {
      fail('状态接口暂时不可用：' + (e && e.message ? e.message : e));
    }
  }

  function startCountdown() {
    countdown = REFRESH_MS / 1000;
    clearInterval(timer);
    timer = setInterval(function () {
      countdown -= 1;
      if (countdown <= 0) {
        load();
        countdown = REFRESH_MS / 1000;
      }
      if (tick) tick.textContent = countdown + ' 秒后刷新';
    }, 1000);
  }

  document.getElementById('refresh').addEventListener('click', function () {
    load();
    startCountdown();
  });

  load();
  startCountdown();
})();
