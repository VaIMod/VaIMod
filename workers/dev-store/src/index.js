// vaimod-dev-store —— Dev 账户存储网关
// 认证：Authorization: Bearer <STORE_TOKEN>（Pages 侧 secret DEV_STORE_TOKEN）
// 接口：
//   GET  /health                          → 绑定自检（无需令牌，不返回数据）
//   GET  /status                          → 各库主表行数 + KV 抽样
//   POST /d1      { db, sql, params?, mode? }   mode = all | first | run
//   POST /kv/get  { ns, key, type? }
//   POST /kv/put  { ns, key, value, ttl?, metadata? }
//   POST /kv/delete { ns, key }
//   POST /kv/list { ns, prefix?, limit?, cursor? }

const D1 = { events: 'DB_EVENTS', ext: 'DB_COMMUNITY_EXT', community: 'DB_COMMUNITY', ops: 'DB_OPS', modules: 'DB_MODULES' };
const KV = { events: 'KV_EVENTS', ext: 'KV_COMMUNITY_EXT', community: 'KV_COMMUNITY', ops: 'KV_OPS', modules: 'KV_MODULES' };

const TABLES = {
  events: ['events', 'event_counters'],
  community: ['community_posts', 'community_comments', 'community_reactions', 'community_follows', 'community_collections', 'community_tags'],
  ext: ['community_topics', 'community_events', 'community_event_enrolls', 'community_reports', 'community_appeals', 'community_polls', 'community_creator_apps', 'community_works', 'community_collection_folders'],
  ops: ['ops_kv_index', 'ops_task_runs', 'ops_config', 'ops_snapshots', 'ops_quota_audit'],
  modules: [
    'docs_articles', 'game_tasks', 'game_shop_items', 'game_point_rules', 'game_user_points', 'game_point_logs',
    'notify_templates', 'notify_messages', 'notify_inbox', 'support_tickets', 'support_ticket_replies', 'support_canned',
    'integration_apps', 'integration_webhooks', 'integration_api_keys', 'developer_tokens', 'developer_templates',
    'analytics_reports', 'system_notes', 'game_task_claims', 'game_shop_orders', 'notify_user_reads',
  ],
};

const SQL_OK = /^\s*(SELECT|INSERT|UPDATE|DELETE|REPLACE|WITH|CREATE\s+(TABLE|INDEX)\s+IF\s+NOT\s+EXISTS)\b/i;
const SQL_DENY = /\b(DROP|ALTER|ATTACH|DETACH|PRAGMA|VACUUM|TRUNCATE|REINDEX)\b/i;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function singleStatement(sql) {
  const s = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!s || s.length > 8000) return null;
  if (s.includes(';')) return null;
  if (!SQL_OK.test(s) || SQL_DENY.test(s)) return null;
  return s;
}

async function handleD1(env, body) {
  const binding = D1[body.db];
  if (!binding || !env[binding]) return json({ ok: false, error: 'unknown_db' }, 400);
  const sql = singleStatement(body.sql);
  if (!sql) return json({ ok: false, error: 'sql_rejected' }, 400);
  const params = Array.isArray(body.params) ? body.params : [];
  const mode = body.mode || 'all';
  try {
    const stmt = env[binding].prepare(sql).bind(...params);
    if (mode === 'run') {
      const r = await stmt.run();
      return json({ ok: true, meta: r.meta || null });
    }
    if (mode === 'first') {
      const r = await stmt.first();
      return json({ ok: true, result: r ?? null });
    }
    const r = await stmt.all();
    return json({ ok: true, results: r.results || [], meta: r.meta || null });
  } catch (e) {
    return json({ ok: false, error: String(e.message || e).slice(0, 300) }, 500);
  }
}

async function handleKv(env, op, body) {
  const binding = KV[body.ns];
  if (!binding || !env[binding]) return json({ ok: false, error: 'unknown_ns' }, 400);
  const ns = env[binding];
  const key = typeof body.key === 'string' && body.key.length <= 512 ? body.key : '';
  try {
    if (op === 'get') {
      if (!key) return json({ ok: false, error: 'missing_key' }, 400);
      const type = body.type === 'json' ? 'json' : 'text';
      const value = await ns.get(key, type);
      return json({ ok: true, value: value ?? null });
    }
    if (op === 'put') {
      if (!key) return json({ ok: false, error: 'missing_key' }, 400);
      const opts = {};
      if (Number.isFinite(body.ttl) && body.ttl > 0) opts.expirationTtl = Math.min(31536000, Math.floor(body.ttl));
      if (body.metadata && typeof body.metadata === 'object') opts.metadata = body.metadata;
      const value = typeof body.value === 'string' ? body.value : JSON.stringify(body.value ?? null);
      await ns.put(key, value, opts);
      return json({ ok: true, bytes: value.length });
    }
    if (op === 'delete') {
      if (!key) return json({ ok: false, error: 'missing_key' }, 400);
      await ns.delete(key);
      return json({ ok: true });
    }
    if (op === 'list') {
      const opts = {};
      if (typeof body.prefix === 'string' && body.prefix) opts.prefix = body.prefix.slice(0, 256);
      if (Number.isFinite(body.limit)) opts.limit = Math.max(1, Math.min(1000, Math.floor(body.limit)));
      if (typeof body.cursor === 'string' && body.cursor) opts.cursor = body.cursor;
      const r = await ns.list(opts);
      return json({ ok: true, keys: (r.keys || []).map((k) => ({ name: k.name, expiration: k.expiration ?? null, metadata: k.metadata ?? null })), list_complete: !!r.list_complete, cursor: r.cursor || null });
    }
    return json({ ok: false, error: 'unknown_op' }, 404);
  } catch (e) {
    return json({ ok: false, error: String(e.message || e).slice(0, 300) }, 500);
  }
}

async function handleStatus(env) {
  const d1 = {};
  for (const [name, binding] of Object.entries(D1)) {
    d1[name] = {};
    if (!env[binding]) { d1[name].error = 'missing_binding'; continue; }
    for (const table of TABLES[name]) {
      try {
        const r = await env[binding].prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
        d1[name][table] = r ? r.n : 0;
      } catch (e) {
        d1[name][table] = null;
      }
    }
  }
  const kv = {};
  for (const [name, binding] of Object.entries(KV)) {
    if (!env[binding]) { kv[name] = { error: 'missing_binding' }; continue; }
    try {
      const r = await env[binding].list({ limit: 1 });
      kv[name] = { ok: true, probed: (r.keys || []).length };
    } catch (e) {
      kv[name] = { ok: false, error: String(e.message || e).slice(0, 120) };
    }
  }
  return json({ ok: true, node: 'dev', at: Date.now(), d1, kv });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (path === '/health') {
      return json({ ok: true, service: 'vaimod-dev-store', d1: Object.keys(D1).filter((k) => env[D1[k]]), kv: Object.keys(KV).filter((k) => env[KV[k]]), authed: !!env.STORE_TOKEN });
    }
    const auth = request.headers.get('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!env.STORE_TOKEN || !safeEqual(token, env.STORE_TOKEN)) return json({ ok: false, error: 'unauthorized' }, 401);

    if (path === '/status' && request.method === 'GET') return handleStatus(env);
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 262144) return json({ ok: false, error: 'payload_too_large' }, 413);
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return json({ ok: false, error: 'bad_json' }, 400);
    }
    if (path === '/d1') return handleD1(env, body);
    const m = /^\/kv\/(get|put|delete|list)$/.exec(path);
    if (m) return handleKv(env, m[1], body);
    return json({ ok: false, error: 'not_found' }, 404);
  },
};
