// Dev 账户存储网关客户端（v65）
// Pages Functions 运行在 Maxkore 账户，wrangler.toml 绑定只能引用同账户资源；
// Dev 账户的 4 个 D1（vaimod-events / vaimod-community / vaimod-community-ext / vaimod-ops）
// 与 4 个 KV（KV_EVENTS / KV_COMMUNITY / KV_COMMUNITY_EXT / KV_OPS）
// 通过 workers/dev-store 网关（Worker）以 Bearer 令牌访问。
// 配置：wrangler.toml [vars] DEV_STORE_URL；密钥：Pages secret DEV_STORE_TOKEN。
// 未配置时所有调用安全降级为 no-op（不影响主流程）。

export function devStoreConfig(env) {
  const url = String((env && env.DEV_STORE_URL) || '').trim().replace(/\/+$/, '');
  const token = String((env && env.DEV_STORE_TOKEN) || '').trim();
  if (!url || !token) return null;
  return { url, token };
}

export function devStoreEnabled(env) {
  return !!devStoreConfig(env);
}

export async function devStoreCall(env, path, { method = 'POST', body, timeoutMs = 2500 } = {}) {
  const cfg = devStoreConfig(env);
  if (!cfg) return { ok: false, configured: false, error: 'not_configured' };
  try {
    const res = await fetch(cfg.url + path, {
      method,
      headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok !== true) {
      return { ok: false, configured: true, status: res.status, error: (data && data.error) || `http_${res.status}` };
    }
    return data;
  } catch (e) {
    return { ok: false, configured: true, error: String((e && e.message) || e).slice(0, 140) };
  }
}

// 把角色/权限变更事件镜像到 Dev 账户：D1 vaimod-events.events（长期归档）+ KV_EVENTS 热副本（90 天）
// 失败静默：主库 role_events 写入是事实源，镜像只是跨账户副本。
export async function mirrorRoleEvent(env, evt) {
  if (!devStoreEnabled(env)) return false;
  const createdAt = Number(evt.createdAt) || Math.floor(Date.now() / 1000);
  const id = `ev_${createdAt}_${Math.random().toString(36).slice(2, 10)}`;
  const row = {
    id,
    type: String(evt.type || 'role').slice(0, 24),
    action: String(evt.action || '').slice(0, 48),
    actor_id: evt.actorId || null,
    actor_name: String(evt.actorName || '').slice(0, 60),
    group_id: evt.groupId || null,
    group_name: String(evt.groupName || '').slice(0, 40),
    target_user_id: evt.targetUserId || null,
    target_user_name: String(evt.targetUserName || '').slice(0, 60),
    detail: String(evt.detail || '').slice(0, 300),
    source: 'vaimod',
    created_at: createdAt,
  };
  const d1 = devStoreCall(env, '/d1', {
    body: {
      db: 'events',
      mode: 'run',
      sql: 'INSERT OR REPLACE INTO events (id, type, action, actor_id, actor_name, group_id, group_name, target_user_id, target_user_name, detail, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [row.id, row.type, row.action, row.actor_id, row.actor_name, row.group_id, row.group_name, row.target_user_id, row.target_user_name, row.detail, row.source, row.created_at],
    },
  });
  const kv = devStoreCall(env, '/kv/put', {
    body: {
      ns: 'events',
      key: `evt:${id}`,
      value: JSON.stringify(row),
      ttl: 60 * 60 * 24 * 90,
      metadata: { action: row.action, at: row.created_at },
    },
  });
  const [r1, r2] = await Promise.allSettled([d1, kv]);
  const ok1 = r1.status === 'fulfilled' && r1.value && r1.value.ok === true;
  const ok2 = r2.status === 'fulfilled' && r2.value && r2.value.ok === true;
  return ok1 || ok2;
}

// 网关状态（管理端展示用）：汇总 4 库行数 / 4 KV 可用性
export async function devStoreStatus(env) {
  const cfg = devStoreConfig(env);
  if (!cfg) return { configured: false, ok: false, node: 'dev' };
  const st = await devStoreCall(env, '/status', { method: 'GET', timeoutMs: 5000 });
  if (!st.ok) return { configured: true, ok: false, node: 'dev', error: st.error || 'unreachable' };
  let rows = 0;
  for (const db of Object.values(st.d1 || {})) {
    for (const n of Object.values(db || {})) if (typeof n === 'number') rows += n;
  }
  const dbs = Object.values(st.d1 || {}).filter((d) => d && !d.error).length;
  const kvs = Object.values(st.kv || {}).filter((k) => k && k.ok).length;
  return { configured: true, ok: true, node: st.node || 'dev', at: st.at || Date.now(), rows, dbs, kvs, d1: st.d1 || {}, kv: st.kv || {} };
}
