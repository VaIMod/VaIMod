// 媒体库公共能力（v56）：D1 元数据（DB_MEDIA）+ KV 二进制（KV_MEDIA）+ 旧 content.media 兼容读取
import { ApiError } from './http.js';
import { contentDb, mediaDb, kvMedia, mediaKvKey } from './db.js';
import { sha256Hex } from './security.js';

export const MEDIA_MAX_BYTES = 1024 * 1024;
export const MEDIA_MAX_PER_USER = 120;
export const MEDIA_MAX_BYTES_PER_USER = 25 * 1024 * 1024;
export const MEDIA_ID_RE = /^md_[A-Za-z0-9_-]{6,40}$/;
export const MEDIA_KINDS = ['screenshot', 'cover', 'logo', 'other'];

export function decodeDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    throw new ApiError(400, '图片数据格式错误', 'BAD_IMAGE');
  }
  const idx = dataUrl.indexOf(',');
  if (idx < 0) throw new ApiError(400, '图片数据格式错误', 'BAD_IMAGE');
  const meta = dataUrl.slice(0, idx);
  const mime = /^data:([^;]+)/.exec(meta)?.[1] || 'application/octet-stream';
  const cleanMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
  let bytes;
  try {
    const bin = atob(dataUrl.slice(idx + 1));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    throw new ApiError(400, '图片数据解码失败', 'BAD_IMAGE');
  }
  return { mime: cleanMime, bytes };
}

export function mediaPublic(ctx, row, withOwner = false) {
  const out = {
    id: row.id,
    ownerId: row.owner_id,
    pluginId: row.plugin_id || null,
    kind: row.kind || 'screenshot',
    name: row.name || '',
    mime: row.mime,
    size: Number(row.size || 0),
    width: Number(row.width || 0),
    height: Number(row.height || 0),
    createdAt: row.created_at,
    url: `${ctx.url.origin}/PM/api/media/${encodeURIComponent(row.id)}`,
  };
  if (withOwner) {
    out.ownerUsername = row.owner_username || '';
    out.ownerName = row.owner_name || '';
    out.pluginSlug = row.plugin_slug || '';
    out.pluginName = row.plugin_name || '';
  }
  return out;
}

/** 读取媒体二进制：优先 KV_MEDIA；旧数据回退到 content.media.data（legacy） */
export async function readMediaBytes(env, row) {
  try {
    const buf = await kvMedia(env).get(mediaKvKey(row.id), 'arrayBuffer');
    if (buf && buf.byteLength > 0) return new Uint8Array(buf);
  } catch {
    /* KV 不可用时回退旧库 */
  }
  try {
    const legacy = await contentDb(env).prepare('SELECT data FROM media WHERE id = ?').bind(row.id).first();
    if (legacy && legacy.data) return decodeDataUrl(legacy.data).bytes;
  } catch {
    /* ignore */
  }
  throw new ApiError(404, '图片数据已丢失', 'MEDIA_MISSING');
}

export async function writeMediaBytes(env, id, bytes) {
  await kvMedia(env).put(mediaKvKey(id), bytes);
}

export async function readMediaMeta(env, id) {
  if (!MEDIA_ID_RE.test(String(id || ''))) return null;
  try {
    const row = await mediaDb(env).prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
    if (row) return row;
  } catch {
    /* fall through */
  }
  // 兼容旧版：仅存在 content.media 的记录按 legacy 处理
  try {
    const old = await contentDb(env).prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
    if (old) {
      return {
        ...old,
        sha256: '',
        legacy: 1,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** 把某个媒体从所有插件的 screenshots 列表中移除 */
export async function detachMediaFromPlugins(env, mediaId) {
  const cdb = contentDb(env);
  let rows;
  try {
    rows = await cdb.prepare("SELECT id, screenshots FROM plugins WHERE screenshots LIKE ? ESCAPE '\\'").bind(`%${mediaId}%`).all();
  } catch {
    return;
  }
  for (const r of rows.results || []) {
    let before = [];
    try {
      before = JSON.parse(r.screenshots || '[]');
      if (!Array.isArray(before)) before = [];
    } catch {
      before = [];
    }
    const list = before.map(String).filter((x) => x !== mediaId).slice(0, 20);
    if (list.length !== before.length) {
      try {
        await cdb.prepare('UPDATE plugins SET screenshots = ? WHERE id = ?').bind(JSON.stringify(list), r.id).run();
      } catch {
        /* ignore */
      }
    }
  }
}

/** 彻底删除一条媒体：KV 二进制 + DB_MEDIA 元数据 + 旧 content.media 残留 + 从插件截图解绑 */
export async function deleteMediaRow(env, row, { detach = true } = {}) {
  const id = row.id;
  const size = Number(row.size || 0);
  try {
    await kvMedia(env).delete(mediaKvKey(id));
  } catch {
    /* ignore */
  }
  try {
    await mediaDb(env).prepare('DELETE FROM media WHERE id = ?').bind(id).run();
  } catch {
    /* ignore */
  }
  try {
    await contentDb(env).prepare('DELETE FROM media WHERE id = ?').bind(id).run();
  } catch {
    /* ignore */
  }
  if (detach) await detachMediaFromPlugins(env, id);
  return { id, size };
}

export async function mediaUsage(env, ownerId = null) {
  const mdb = mediaDb(env);
  try {
    if (ownerId) {
      const row = await mdb
        .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM media WHERE owner_id = ?')
        .bind(ownerId)
        .first();
      return { count: Number(row?.n || 0), bytes: Number(row?.bytes || 0) };
    }
    const row = await mdb.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM media').first();
    return { count: Number(row?.n || 0), bytes: Number(row?.bytes || 0) };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export async function digestBytes(bytes) {
  try {
    return await sha256Hex(bytes);
  } catch {
    return '';
  }
}
