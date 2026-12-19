// 勋章体系：颜色 / 字形校验、公共形状与批量读取
import { ApiError, cleanString } from './http.js';
import { randomId } from './security.js';
import { socialDb } from './db.js';

export const MEDAL_COLORS = ['blue', 'green', 'amber', 'red', 'purple', 'cyan', 'pink', 'slate'];
export const MEDAL_COLOR_LABELS = {
  blue: '科技蓝',
  green: '翡翠绿',
  amber: '琥珀金',
  red: '绯红',
  purple: '星云紫',
  cyan: '青色',
  pink: '樱粉',
  slate: '石墨',
};

const GLYPH_RE = /^[A-Za-z0-9\u4e00-\u9fa5]{1,2}$/;

export function publicMedal(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    color: MEDAL_COLORS.includes(row.color) ? row.color : 'blue',
    glyph: row.glyph || '',
    sort: Number(row.sort || 0),
  };
}

export function validateMedalInput(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = cleanString(body.name, 20);
    if (name.length < 1) throw new ApiError(400, '勋章名称需为 1-20 个字符', 'BAD_MEDAL_NAME');
    out.name = name;
  }
  if (!partial || body.description !== undefined) {
    const description = cleanString(body.description ?? '', 120);
    out.description = description;
  }
  if (!partial || body.color !== undefined) {
    const color = cleanString(body.color ?? 'blue', 12);
    if (!MEDAL_COLORS.includes(color)) throw new ApiError(400, '勋章颜色不在可选范围内', 'BAD_MEDAL_COLOR');
    out.color = color;
  }
  if (!partial || body.glyph !== undefined) {
    let glyph = cleanString(body.glyph ?? '', 4);
    if (glyph && !GLYPH_RE.test(glyph)) {
      throw new ApiError(400, '勋章字形仅支持 1-2 个中文、字母或数字', 'BAD_MEDAL_GLYPH');
    }
    out.glyph = glyph;
  }
  if (body.sort !== undefined) {
    const sort = Number(body.sort);
    out.sort = Number.isFinite(sort) ? Math.max(-999, Math.min(999, Math.trunc(sort))) : 0;
  }
  return out;
}

export function newMedalId() {
  return randomId('md_');
}

/** 批量查询一组用户各自持有的勋章（按 sort 升序） */
export async function listUserMedals(env, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await socialDb(env).prepare(
    `SELECT um.user_id, m.id, m.name, m.description, m.color, m.glyph, m.sort, um.granted_at
     FROM user_medals um JOIN medals m ON m.id = um.medal_id
     WHERE um.user_id IN (${placeholders})
     ORDER BY m.sort ASC, m.created_at ASC`,
  )
    .bind(...ids)
    .all();
  for (const r of rows.results || []) {
    const list = map.get(r.user_id) || [];
    list.push({ ...publicMedal(r), grantedAt: r.granted_at || null });
    map.set(r.user_id, list);
  }
  return map;
}

export async function getUserMedals(env, userId) {
  try {
    const map = await listUserMedals(env, [userId]);
    return map.get(userId) || [];
  } catch {
    return [];
  }
}

export async function attachMedals(env, user) {
  if (!user) return user;
  const medals = await getUserMedals(env, user.id);
  return { ...user, medals };
}
