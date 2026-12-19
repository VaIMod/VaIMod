'use strict';
/**
 * VaIMod 官方 QQ 机器人
 *
 * 通过 QQ 开放平台（官方机器人）Gateway 接收消息，支持指令：
 *   /rts  /RTS  /状态   → 查询 VaIMod 服务状态（敲门：状态查询 Worker）
 *   /公告 /版本 /统计 /可用率 /ping /帮助
 *
 * 运行：
 *   export QQ_APP_ID=1906750703
 *   export QQ_APP_SECRET=***
 *   node qq-bot/index.js
 *
 * 调试（不连 QQ，直接输出指令结果）：
 *   node qq-bot/index.js --once rts
 *
 * 环境变量：
 *   QQ_APP_ID / QQ_APP_SECRET   必填
 *   QQ_SANDBOX=1                使用沙箱环境（sandbox.api.sgroup.qq.com）
 *   STATUS_API                  状态接口，默认 https://vmrts.pages.dev/api/ping
 *   MARKET_API                  集市 API，默认 https://vaimod.pages.dev/PM/api
 *   QQ_LOG_LEVEL                debug 时输出更多日志
 */

const zlib = require('node:zlib');
const { WsClient } = require('./ws');
const { handleCommand, DEFAULT_STATUS_API, DEFAULT_MARKET_API } = require('./commands');

const OP_DISPATCH = 0;
const OP_HEARTBEAT = 1;
const OP_IDENTIFY = 2;
const OP_RECONNECT = 7;
const OP_INVALID_SESSION = 9;

// 群/单聊事件 + 频道消息 + 公域消息
const INTENTS = (1 << 0) | (1 << 9) | (1 << 25) | (1 << 30);

function env(name, fallback = '') {
  const v = process.env[name];
  return v && String(v).trim() ? String(v).trim() : fallback;
}

function log(...args) {
  const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log('[' + t + ']', ...args);
}

function loadConfig() {
  const sandbox = env('QQ_SANDBOX') === '1';
  return {
    appId: env('QQ_APP_ID'),
    appSecret: env('QQ_APP_SECRET'),
    apiBase: env('QQ_API_BASE', sandbox ? 'https://sandbox.api.sgroup.qq.com' : 'https://api.sgroup.qq.com'),
    statusApi: env('STATUS_API', DEFAULT_STATUS_API),
    marketApi: env('MARKET_API', DEFAULT_MARKET_API),
    debug: env('QQ_LOG_LEVEL') === 'debug',
  };
}

async function getAccessToken(cfg) {
  const res = await fetch('https://bots.qq.com/app/getAppAccessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId: cfg.appId, clientSecret: cfg.appSecret }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.access_token) {
    throw new Error('获取 access_token 失败：' + JSON.stringify(data || {}).slice(0, 200));
  }
  return { token: data.access_token, expiresIn: Number(data.expires_in || 7200) };
}

async function getGatewayUrl(cfg) {
  const res = await fetch(cfg.apiBase + '/gateway', { headers: { Accept: 'application/json' } });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.url) throw new Error('获取 Gateway 地址失败');
  const url = new URL(data.url);
  url.searchParams.set('appid', cfg.appId);
  url.searchParams.set('v', '2');
  url.searchParams.set('encoding', 'json');
  url.searchParams.set('compress', 'zlib');
  return url.toString();
}

function parsePayload(text) {
  try {
    return JSON.parse(text);
  } catch {
    try {
      const buf = Buffer.from(text, 'base64');
      return JSON.parse(zlib.inflateSync(buf).toString('utf8'));
    } catch {
      return null;
    }
  }
}

function parseBinary(buf) {
  try {
    return JSON.parse(zlib.inflateSync(buf).toString('utf8'));
  } catch {
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      return null;
    }
  }
}

async function sendMessage(cfg, ctx, content) {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: 'QQBot ' + ctx.token,
  };
  let url;
  let body;
  if (ctx.channelId) {
    url = `${cfg.apiBase}/channels/${ctx.channelId}/messages`;
    body = { content, msg_id: ctx.msgId };
  } else if (ctx.groupOpenid) {
    url = `${cfg.apiBase}/groups/${ctx.groupOpenid}/messages`;
    body = { content, msg_type: 0, msg_id: ctx.msgId, msg_seq: 1 };
  } else {
    url = `${cfg.apiBase}/users/@me/messages`;
    body = { content, msg_type: 0, msg_id: ctx.msgId, msg_seq: 1 };
  }
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error('发送消息失败 HTTP ' + res.status + ' ' + text.slice(0, 200));
  }
  return res.json().catch(() => ({}));
}

async function onMessage(cfg, payload, token) {
  const author = payload.author || {};
  if (String(author.id || '') === String(cfg.appId)) return; // 忽略自身消息
  const content = String(payload.content || '').trim();
  if (!content) return;
  const ctx = {
    token,
    msgId: payload.id,
    channelId: payload.channel_id || '',
    groupOpenid: payload.group_openid || '',
    userOpenid: author.user_openid || author.member_openid || '',
  };
  let reply;
  try {
    const r = await handleCommand(content, cfg);
    if (!r.handled) return;
    reply = r.text;
  } catch (e) {
    reply = '指令执行失败：' + ((e && e.message) || e);
  }
  try {
    await sendMessage(cfg, ctx, reply);
    log('已回复：' + content.split(/\s+/)[0]);
  } catch (e) {
    log('回复失败：' + ((e && e.message) || e));
  }
}

function startGateway(cfg) {
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let stopped = false;
  let token = null;
  let tokenExpireAt = 0;
  let ws = null;

  async function ensureToken() {
    if (token && Date.now() < tokenExpireAt - 120000) return token;
    const t = await getAccessToken(cfg);
    token = t.token;
    tokenExpireAt = Date.now() + t.expiresIn * 1000;
    log('access_token 已刷新，有效期 ' + t.expiresIn + 's');
    return token;
  }

  function scheduleReconnect(delay) {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  async function connect() {
    if (stopped) return;
    try {
      const accessToken = await ensureToken();
      const gatewayUrl = await getGatewayUrl(cfg);
      log('连接 Gateway：' + gatewayUrl.split('?')[0]);
      ws = new WsClient(gatewayUrl);
      ws.on('open', () => {
        log('Gateway 已连接，发送 Identify');
        ws.send(
          JSON.stringify({
            op: OP_IDENTIFY,
            d: {
              token: 'QQBot ' + accessToken,
              intents: INTENTS,
              shard: [0, 1],
              properties: {},
            },
          }),
        );
      });
      ws.on('message', (text) => {
        const data = parsePayload(text);
        if (!data) return;
        if (data.op === OP_DISPATCH) {
          if (data.t === 'MESSAGE_CREATE') {
            void onMessage(cfg, data.d || {}, accessToken);
          } else if (data.t === 'READY' && cfg.debug) {
            log('READY：' + JSON.stringify(data.d || {}).slice(0, 300));
          }
          return;
        }
        if (data.op === OP_HEARTBEAT) {
          const interval = Number((data.d && data.d.heartbeat_interval) || 30000);
          clearInterval(heartbeatTimer);
          heartbeatTimer = setInterval(() => {
            if (ws && !ws.closed) ws.send(JSON.stringify({ op: OP_HEARTBEAT, d: null }));
          }, interval);
          return;
        }
        if (data.op === OP_RECONNECT) {
          log('服务端要求重连');
          ws.close();
          scheduleReconnect(2000);
          return;
        }
        if (data.op === OP_INVALID_SESSION) {
          log('会话失效，重新鉴权');
          token = null;
          ws.close();
          scheduleReconnect(3000);
        }
      });
      ws.on('binary', (buf) => {
        const data = parseBinary(buf);
        if (data && data.op === OP_DISPATCH && data.t === 'MESSAGE_CREATE') {
          void onMessage(cfg, data.d || {}, accessToken);
        }
      });
      ws.on('error', (err) => log('Gateway 错误：' + ((err && err.message) || err)));
      ws.on('close', () => {
        clearInterval(heartbeatTimer);
        log('Gateway 连接断开，5 秒后重连');
        scheduleReconnect(5000);
      });
      ws.connect();
    } catch (e) {
      log('连接失败：' + ((e && e.message) || e));
      scheduleReconnect(8000);
    }
  }

  connect();
  return () => {
    stopped = true;
    clearInterval(heartbeatTimer);
    clearTimeout(reconnectTimer);
    if (ws) ws.close();
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const cfg = loadConfig();

  if (argv[0] === '--once') {
    const cmd = '/' + String(argv[1] || 'rts');
    const r = await handleCommand(cmd, cfg);
    console.log(r.handled ? r.text : '未知指令');
    return;
  }
  if (argv[0] === '--check-token') {
    const t = await getAccessToken(cfg);
    console.log('access_token 获取成功，有效期 ' + t.expiresIn + 's');
    return;
  }

  if (!cfg.appId || !cfg.appSecret) {
    console.error('缺少环境变量 QQ_APP_ID / QQ_APP_SECRET');
    process.exit(2);
  }
  log('VaIMod QQ 机器人启动，appid=' + cfg.appId + '，api=' + cfg.apiBase);
  const stop = startGateway(cfg);
  process.on('SIGINT', () => {
    log('收到 SIGINT，退出');
    stop();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    log('收到 SIGTERM，退出');
    stop();
    process.exit(0);
  });
}

main().catch((e) => {
  console.error('启动失败：', e && e.message ? e.message : e);
  process.exit(1);
});
