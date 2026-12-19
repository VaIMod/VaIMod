// 多数据库分库路由（v55）：主库 / 内容库 / 社交库各自独立 D1
// 绑定缺失时回退到主库 DB，保证旧环境 / 单库本地调试仍可运行。
export function mainDb(env) {
  return env.DB;
}

export function contentDb(env) {
  return env.DB_CONTENT || env.DB;
}

export function socialDb(env) {
  return env.DB_SOCIAL || env.DB;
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
