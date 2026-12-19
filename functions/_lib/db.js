// 多库 / 多 KV 路由（v56）：
//   D1：DB 主库(vaimod-pm) / DB_CONTENT 内容库 / DB_SOCIAL 社交库 / DB_MEDIA 媒体库 / DB_AUDIT 审计库
//   KV：KV 会话与限流 / KV_MEDIA 媒体二进制 / KV_CACHE 公开内容缓存
// 绑定缺失时回退到主库/主 KV，保证旧环境与最小化本地调试仍可运行。
export function mainDb(env) {
  return env.DB;
}

export function contentDb(env) {
  return env.DB_CONTENT || env.DB;
}

export function socialDb(env) {
  return env.DB_SOCIAL || env.DB;
}

export function mediaDb(env) {
  return env.DB_MEDIA || env.DB_CONTENT || env.DB;
}

export function auditDb(env) {
  return env.DB_AUDIT || env.DB;
}

export function kvMain(env) {
  return env.KV;
}

export function kvMedia(env) {
  return env.KV_MEDIA || env.KV;
}

export function kvCache(env) {
  return env.KV_CACHE || env.KV;
}

/** 媒体二进制在 KV_MEDIA 中的键 */
export function mediaKvKey(id) {
  return `m:${id}`;
}

/** 把用户 id 列表分批查回主库（跨库不能 JOIN，用 IN 查询后在内存中关联） */
export async function findUsersByIds(env, ids, columns = 'id, username, display_name, avatar, role') {
  const uniq = [...new Set((ids || []).filter(Boolean))];
  const map = new Map();
  const db = mainDb(env);
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    const marks = chunk.map(() => '?').join(', ');
    const rows = await db.prepare(`SELECT ${columns} FROM users WHERE id IN (${marks})`).bind(...chunk).all();
    for (const r of rows.results || []) map.set(r.id, r);
  }
  return map;
}
