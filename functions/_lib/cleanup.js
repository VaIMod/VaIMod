// 插件彻底清理（v56）：释放插件占用的全部文件/媒体空间，并清理多级缓存
import { contentDb, mediaDb, kvCache, kvMain } from './db.js';
import { parseList } from './plugins.js';
import { deleteMediaRow } from './media.js';

/** 清除某个 slug 的已上线代码缓存（KV_CACHE 新键 + 兼容旧 KV 键） */
export async function clearPluginCache(env, slug) {
  if (!slug) return;
  for (const kv of [kvCache(env), kvMain(env)]) {
    for (const key of [`live:${slug}`, `pm:live:${slug}`]) {
      try {
        await kv.delete(key);
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * 永久删除插件并释放其占用空间：
 *   - 插件投稿记录 + 插件版本（文件资源）+ 评价
 *   - 该插件占用的媒体资源（plugin_id 归属的 + screenshots 引用且未被其它插件复用的）
 *   - KV 中的线上代码缓存
 * 返回释放统计。
 */
export async function purgePlugin(env, pluginId) {
  const cdb = contentDb(env);
  const mdb = mediaDb(env);
  const row = await cdb.prepare('SELECT * FROM plugins WHERE id = ?').bind(pluginId).first();
  if (!row) return null;

  const vAgg = await cdb
    .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(code_size), 0) AS bytes FROM plugin_versions WHERE plugin_id = ?')
    .bind(pluginId)
    .first()
    .catch(() => null);
  const revAgg = await cdb
    .prepare('SELECT COUNT(*) AS n FROM plugin_reviews WHERE plugin_id = ?')
    .bind(pluginId)
    .first()
    .catch(() => null);

  const shotIds = parseList(row.screenshots, 20);
  let attached = [];
  try {
    attached = (await mdb.prepare('SELECT id FROM media WHERE plugin_id = ?').bind(pluginId).all()).results || [];
  } catch {
    attached = [];
  }
  const candidates = [...new Set([...shotIds, ...attached.map((r) => r.id)])];
  let mediaDeleted = 0;
  let mediaFreedBytes = 0;

  for (const mid of candidates) {
    let mrow = null;
    try {
      mrow = await mdb.prepare('SELECT * FROM media WHERE id = ?').bind(mid).first();
    } catch {
      mrow = null;
    }
    if (!mrow) continue;
    let referencedElsewhere = !!(mrow.plugin_id && mrow.plugin_id !== pluginId);
    if (!referencedElsewhere) {
      try {
        const prows = await cdb
          .prepare("SELECT id, screenshots FROM plugins WHERE id != ? AND screenshots LIKE ? ESCAPE '\\'")
          .bind(pluginId, `%${mid}%`)
          .all();
        for (const p of prows.results || []) {
          if (parseList(p.screenshots, 20).includes(mid)) {
            referencedElsewhere = true;
            break;
          }
        }
      } catch {
        /* ignore */
      }
    }
    if (referencedElsewhere) {
      try {
        await mdb.prepare('UPDATE media SET plugin_id = NULL WHERE id = ?').bind(mid).run();
      } catch {
        /* ignore */
      }
      continue;
    }
    const r = await deleteMediaRow(env, mrow, { detach: false });
    mediaDeleted += 1;
    mediaFreedBytes += Number(r.size || 0);
  }

  await cdb.prepare('DELETE FROM plugin_reviews WHERE plugin_id = ?').bind(pluginId).run().catch(() => null);
  await cdb.prepare('DELETE FROM plugin_versions WHERE plugin_id = ?').bind(pluginId).run().catch(() => null);
  await cdb.prepare('DELETE FROM plugins WHERE id = ?').bind(pluginId).run();
  await clearPluginCache(env, row.slug);

  const freedBytes = Number(row.code_size || 0) + Number(vAgg?.bytes || 0) + mediaFreedBytes;
  return {
    plugin: row,
    freedBytes,
    mediaDeleted,
    mediaFreedBytes,
    versionsDeleted: Number(vAgg?.n || 0),
    reviewsDeleted: Number(revAgg?.n || 0),
  };
}
