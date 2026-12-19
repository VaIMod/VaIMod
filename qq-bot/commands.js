'use strict';
/**
 * VaIMod 官方 QQ 机器人指令实现
 *
 * 指令一览：
 *   /rts  /RTS  /status  /状态      → 查询 VaIMod 服务状态（敲门：状态查询 Worker）
 *   /announce /ann /公告             → 最新公告
 *   /version /版本                   → 当前版本与脚本地址
 *   /stats /统计                     → 插件与用户数量
 *   /uptime /可用率                  → 近 24 小时可用率
 *   /ping                            → 机器人与状态接口延迟
 *   /help /帮助                      → 指令列表
 */

const DEFAULT_STATUS_API = 'https://vmrts.pages.dev/api/ping';
const DEFAULT_MARKET_API = 'https://vaimod.pages.dev/PM/api';

function trimContent(content) {
  return String(content || '').trim();
}

/** 去掉 @机器人、频道名等前缀，取出真正的指令词 */
function parseCommand(content) {
  let text = trimContent(content);
  text = text.replace(/<@!?\d+>/g, ' '); // 频道 @提及
  text = text.replace(/@[^\s@]{1,40}/g, ' '); // 群内 @昵称
  text = text.trim();
  if (!text) return { name: '', args: '' };
  const m = /^\/?([a-zA-Z一-龥]+)\s*(.*)$/.exec(text);
  if (!m) return { name: '', args: '' };
  return { name: m[1].toLowerCase(), args: (m[2] || '').trim() };
}

async function getJson(url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'VaIMod-QQBot/1.0' },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { hour12: false });
}

function statusText(snap) {
  const icon = snap.status === 'up' ? '🟢' : snap.status === 'degraded' ? '🟡' : '🔴';
  const lines = [];
  lines.push(`${icon} VaIMod 状态：${snap.statusText || '未知'}`);
  if (snap.version) lines.push(`📦 当前版本：v${snap.version}`);
  if (typeof snap.uptime === 'number') lines.push(`📈 近 24 小时可用率：${snap.uptime}%`);
  for (const s of snap.services || []) {
    const mark = s.status === 'up' ? '✔' : '✘';
    lines.push(`${mark} ${s.name}：${s.status === 'up' ? '正常' : '异常'}（${s.latency}ms）`);
  }
  lines.push(`🕒 检测时间：${fmtTime(snap.checkedAt)}`);
  lines.push('详情：https://vmrts.pages.dev/');
  return lines.join('\n');
}

async function cmdStatus(cfg) {
  const snap = await getJson(cfg.statusApi);
  if (!snap || !snap.ok) return '状态服务暂时没有返回数据，请稍后再试。';
  return statusText(snap);
}

async function cmdAnnounce(cfg) {
  const data = await getJson(`${cfg.marketApi}/announcements?limit=3`);
  const items = (data && data.items) || [];
  if (!items.length) return '暂时没有新公告。';
  const lines = ['📢 VaIMod 最新公告：'];
  items.forEach((a, i) => {
    lines.push(`${i + 1}. [${a.kind === 'warn' ? '注意' : a.kind === 'success' ? '好消息' : '通知'}] ${a.title}`);
    if (a.content) lines.push('   ' + String(a.content).slice(0, 120));
    if (a.createdAt) lines.push('   ' + fmtTime(a.createdAt));
  });
  lines.push('全部公告：https://vaimod.pages.dev/PM/announcements/');
  return lines.join('\n');
}

async function cmdVersion(cfg) {
  const snap = await getJson(cfg.statusApi).catch(() => null);
  const ver = snap && snap.version ? 'v' + snap.version : '未知';
  return [`📦 VaIMod 当前版本：${ver}`, '安装与更新：https://vaimod.pages.dev/install', '脚本直链：https://vaimod.pages.dev/VaIMod.user.js'].join('\n');
}

async function cmdStats(cfg) {
  const meta = await getJson(`${cfg.marketApi}/meta`);
  const s = (meta && meta.stats) || {};
  return [
    '📊 VaIMod 站点统计：',
    `· 已上线插件：${s.plugins == null ? '—' : s.plugins} 个`,
    `· 注册开发者：${s.users == null ? '—' : s.users} 位`,
    '集市：https://vaimod.pages.dev/PM/',
  ].join('\n');
}

async function cmdUptime(cfg) {
  const snap = await getJson(cfg.statusApi);
  const up = typeof snap.uptime === 'number' ? snap.uptime + '%' : '暂无采样数据';
  return [`📈 近 24 小时可用率：${up}`, '详情：https://vmrts.pages.dev/'].join('\n');
}

async function cmdPing(cfg) {
  const t0 = Date.now();
  const snap = await getJson(cfg.statusApi).catch(() => null);
  const latency = Date.now() - t0;
  const state = snap ? (snap.status === 'up' ? '正常' : snap.status === 'degraded' ? '降级' : '异常') : '未知';
  return [`🏓 机器人在线`, `状态接口延迟：${latency}ms`, `VaIMod 当前：${state}`].join('\n');
}

function cmdHelp() {
  return [
    '🤖 VaIMod 官方机器人指令：',
    '/rts  /RTS  /状态 —— 查询 VaIMod 服务状态',
    '/公告 —— 最新公告',
    '/版本 —— 当前版本与脚本地址',
    '/统计 —— 插件与开发者数量',
    '/可用率 —— 近 24 小时可用率',
    '/ping —— 机器人与状态接口延迟',
    '/帮助 —— 显示本列表',
  ].join('\n');
}

/**
 * 执行指令
 * @returns {Promise<{handled:boolean, text:string}>}
 */
async function handleCommand(content, cfg) {
  const { name } = parseCommand(content);
  if (!name) return { handled: false, text: '' };
  switch (name) {
    case 'rts':
    case 'rts2':
    case 'status':
    case '状态':
    case '状态查询':
      return { handled: true, text: await cmdStatus(cfg) };
    case 'announce':
    case 'ann':
    case '公告':
      return { handled: true, text: await cmdAnnounce(cfg) };
    case 'version':
    case 'ver':
    case '版本':
      return { handled: true, text: await cmdVersion(cfg) };
    case 'stats':
    case 'stat':
    case '统计':
      return { handled: true, text: await cmdStats(cfg) };
    case 'uptime':
    case '可用率':
      return { handled: true, text: await cmdUptime(cfg) };
    case 'ping':
    case 'pong':
      return { handled: true, text: await cmdPing(cfg) };
    case 'help':
    case '帮助':
    case '菜单':
      return { handled: true, text: cmdHelp() };
    default:
      return { handled: false, text: '' };
  }
}

module.exports = { handleCommand, parseCommand, cmdStatus, cmdAnnounce, cmdVersion, cmdStats, cmdUptime, cmdPing, cmdHelp, DEFAULT_STATUS_API, DEFAULT_MARKET_API };
