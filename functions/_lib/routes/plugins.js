// 公开插件集市 / 插件评价 / 媒体库 / 开发者投稿路由（v55 分库：内容在 DB_CONTENT，用户/审计在主库，勋章在 DB_SOCIAL）
import { ApiError, json, ok, readJson, assertSameSite, parseIntRange, cleanString } from '../http.js';
import { rateLimit, randomId, SLUG_RE, validateImageDataUrl } from '../security.js';
import { requireUser, getAuth, audit, ROLE_RANK } from '../auth.js';
import { getUserMedals } from '../medals.js';
import { contentDb, mainDb, findUsersByIds } from '../db.js';
import {
  validatePluginSubmission,
  preparePluginRow,
  publicPlugin,
  parseTags,
  parseList,
  scanPluginCode,
  extractPluginUid,
  CATEGORIES,
  LICENSE_OPTIONS,
  SCREENSHOT_MAX,
} from '../plugins.js';

const CORS_PUBLIC = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Max-Age': '600' };
const MEDIA_MAX_BYTES = 512 * 1024;
const MEDIA_MAX_PER_USER = 80;
const MEDIA_KINDS = ['screenshot', 'cover', 'logo', 'other'];
const MEDIA_ID_RE = /^md_[A-Za-z0-9_-]{6,40}$/;

function originOf(ctx) {
  return ctx.url.origin;
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (m) => '\\' + m);
}

// ---------------- 公开：站点元信息 / 公告 ----------------

export async function meta(ctx) {
  const { env } = ctx;
  let stats = { plugins: 0, users: 0 };
  let announcement = null;
  try {
    const p = await contentDb(env)
      .prepare("SELECT COUNT(*) AS n FROM plugins WHERE live_version IS NOT NULL AND status != 'offline' AND shielded = 0")
      .first();
    const u = await mainDb(env).prepare('SELECT COUNT(*) AS n FROM users').first();
    stats = { plugins: Number(p?.n || 0), users: Number(u?.n || 0) };
  } catch {
    /* ignore */
  }
  try {
    const now = Math.floor(Date.now() / 1000);
    const a = await mainDb(env)
      .prepare(
        `SELECT id, title, content, kind, created_at FROM announcements
         WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(now)
      .first();
    if (a) {
      announcement = {
        id: a.id,
        title: a.title,
        content: a.content || '',
        kind: ['info', 'warn', 'success'].includes(a.kind) ? a.kind : 'info',
        createdAt: a.created_at,
      };
    }
  } catch {
    /* 主库尚未迁移 announcements 时静默忽略 */
  }
  return json(
    {
      ok: true,
      siteKey: env.TURNSTILE_SITE_KEY || '',
      registrationOpen: true,
      categories: CATEGORIES,
      licenses: LICENSE_OPTIONS,
      screenshotMax: SCREENSHOT_MAX,
      stats,
      announcement,
    },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=30' },
  );
}

// ---------------- 公开：插件列表 / 详情 / 下载 / 公开资料 ----------------

export async function listPlugins(ctx) {
  const { env, request, url } = ctx;
  await rateLimit(env, request, 'public-list', 120, 60);
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const category = cleanString(url.searchParams.get('category') || '', 20);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 100);
  const limit = parseIntRange(url.searchParams.get('limit'), 12, 1, 24);
  const sort = url.searchParams.get('sort') || 'featured';
  const db = contentDb(env);

  const where = ["p.live_version IS NOT NULL", "p.status != 'offline'", 'p.shielded = 0'];
  const binds = [];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(
      "(p.name LIKE ? ESCAPE '\\' OR p.summary LIKE ? ESCAPE '\\' OR p.tags LIKE ? ESCAPE '\\' OR p.category LIKE ? ESCAPE '\\')",
    );
    binds.push(like, like, like, like);
  }
  if (category && CATEGORIES.includes(category)) {
    where.push('p.category = ?');
    binds.push(category);
  }
  const w = where.join(' AND ');
  const order =
    sort === 'downloads'
      ? 'p.downloads DESC, p.published_at DESC'
      : sort === 'updated'
        ? 'COALESCE(p.published_at, p.updated_at) DESC'
        : sort === 'rating'
          ? 'p.rating_avg DESC, p.rating_count DESC, p.downloads DESC'
          : 'p.downloads DESC, COALESCE(p.published_at, p.updated_at) DESC';

  const totalRow = await db.prepare(`SELECT COUNT(*) AS n FROM plugins p WHERE ${w}`).bind(...binds).first();
  const total = Number(totalRow?.n || 0);
  const rows = await db
    .prepare(
      `SELECT p.* FROM plugins p
       WHERE ${w}
       ORDER BY ${order}
       LIMIT ? OFFSET ?`,
    )
    .bind(...binds, limit, (page - 1) * limit)
    .all();
  const list = rows.results || [];
  const users = await findUsersByIds(env, list.map((r) => r.owner_id), 'id, username, display_name');
  const items = list.map((r) => {
    const u = users.get(r.owner_id);
    return publicPlugin({ ...r, owner_username: u?.username || '', owner_name: u?.display_name || '' }, originOf(ctx));
  });
  return json({ ok: true, items, total, page, limit }, 200, {
    ...CORS_PUBLIC,
    'Cache-Control': 'public, max-age=20',
  });
}

export async function pluginDetail(ctx, slug) {
  const { env, request } = ctx;
  await rateLimit(env, request, 'public-detail', 180, 60);
  if (!SLUG_RE.test(slug)) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const row = await contentDb(env)
    .prepare(
      `SELECT p.* FROM plugins p
       WHERE p.slug = ? COLLATE NOCASE AND p.live_version IS NOT NULL AND p.status != 'offline' AND p.shielded = 0`,
    )
    .bind(slug)
    .first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const owner = await findUsersByIds(env, [row.owner_id], 'id, username, display_name');
  const u = owner.get(row.owner_id);
  row.owner_username = u?.username || '';
  row.owner_name = u?.display_name || '';
  const versions = await contentDb(env)
    .prepare(
      'SELECT version, changelog, code_sha256, code_size, created_at FROM plugin_versions WHERE plugin_id = ? ORDER BY created_at DESC, id DESC LIMIT 20',
    )
    .bind(row.id)
    .all();
  row.versions = (versions.results || []).map((v) => ({
    version: v.version,
    changelog: v.changelog || '',
    sha256: v.code_sha256,
    size: v.code_size,
    createdAt: v.created_at,
  }));
  return json({ ok: true, plugin: publicPlugin(row, originOf(ctx), true) }, 200, {
    ...CORS_PUBLIC,
    'Cache-Control': 'public, max-age=30',
  });
}

export async function pluginDownload(ctx, slug, waitUntil) {
  const { env, request } = ctx;
  await rateLimit(env, request, 'public-download', 180, 60);
  if (!SLUG_RE.test(slug)) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const cacheKey = `pm:live:${slug}`;
  let live = null;
  try {
    live = await env.KV.get(cacheKey, 'json');
  } catch {
    live = null;
  }
  if (!live || typeof live.code !== 'string') {
    const row = await contentDb(env)
      .prepare(
        `SELECT v.code, v.code_sha256, v.version
         FROM plugins p JOIN plugin_versions v ON v.plugin_id = p.id AND v.version = p.live_version
         WHERE p.slug = ? COLLATE NOCASE AND p.live_version IS NOT NULL AND p.status != 'offline' AND p.shielded = 0`,
      )
      .bind(slug)
      .first();
    if (!row) throw new ApiError(404, '插件不存在或已下架', 'NOT_FOUND');
    live = { code: row.code, sha: row.code_sha256, version: row.version };
    try {
      await env.KV.put(cacheKey, JSON.stringify(live), { expirationTtl: 3600 });
    } catch {
      /* ignore */
    }
  }
  const etag = `"${live.sha}"`;
  if (request.headers.get('If-None-Match') === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=60' },
    });
  }
  const bump = async () => {
    try {
      await contentDb(env)
        .prepare('UPDATE plugins SET downloads = downloads + 1 WHERE slug = ? COLLATE NOCASE AND shielded = 0')
        .bind(slug)
        .run();
    } catch {
      /* ignore */
    }
  };
  if (waitUntil) waitUntil(bump());
  else await bump();
  return new Response(live.code, {
    status: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Disposition': `inline; filename="${slug}.plugin.js"`,
      'Content-Length': String(new TextEncoder().encode(live.code).length),
      ETag: etag,
      'X-Content-SHA256': live.sha,
      'X-Plugin-Version': live.version,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=60',
      ...CORS_PUBLIC,
    },
  });
}

export async function publicProfile(ctx, username) {
  const { env, request } = ctx;
  await rateLimit(env, request, 'public-profile', 120, 60);
  const name = cleanString(String(username || ''), 40);
  if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  const row = await mainDb(env)
    .prepare('SELECT id, username, display_name, avatar, bio, role, banned, created_at FROM users WHERE username = ? COLLATE NOCASE')
    .bind(name)
    .first();
  if (!row || Number(row.banned) === 1) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  const medals = await getUserMedals(env, row.id);
  const plugs = await contentDb(env)
    .prepare(
      `SELECT slug, name, summary, category, tags, icon, logo, live_version, downloads, rating_avg, rating_count, published_at
       FROM plugins WHERE owner_id = ? AND live_version IS NOT NULL AND status != 'offline' AND shielded = 0
       ORDER BY published_at DESC LIMIT 30`,
    )
    .bind(row.id)
    .all();
  return json(
    {
      ok: true,
      profile: {
        username: row.username,
        displayName: row.display_name || row.username,
        avatar: row.avatar || null,
        bio: row.bio || '',
        role: row.role,
        createdAt: row.created_at,
        medals,
        plugins: (plugs.results || []).map((p) => ({
          slug: p.slug,
          name: p.name,
          summary: p.summary,
          category: p.category,
          tags: parseTags(p.tags),
          icon: p.icon || '',
          logo: p.logo || '',
          version: p.live_version,
          downloads: Number(p.downloads || 0),
          ratingAvg: Number(p.rating_avg || 0),
          ratingCount: Number(p.rating_count || 0),
          publishedAt: p.published_at,
        })),
      },
    },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=30' },
  );
}

// ---------------- 插件评价 ----------------

function publicReview(row, user) {
  return {
    id: row.id,
    pluginId: row.plugin_id,
    rating: Number(row.rating || 0),
    content: row.content || '',
    reply: row.reply || '',
    replyAt: row.reply_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    user: {
      username: user?.username || '',
      displayName: user?.display_name || user?.username || '已注销用户',
      avatar: user?.avatar || null,
      role: user?.role || 'developer',
    },
  };
}

async function recomputeRating(db, pluginId) {
  const row = await db
    .prepare('SELECT COUNT(*) AS n, COALESCE(AVG(rating), 0) AS avg FROM plugin_reviews WHERE plugin_id = ?')
    .bind(pluginId)
    .first();
  const count = Number(row?.n || 0);
  const avg = count ? Math.round(Number(row.avg) * 100) / 100 : 0;
  await db.prepare('UPDATE plugins SET rating_avg = ?, rating_count = ? WHERE id = ?').bind(avg, count, pluginId).run();
  return { ratingAvg: avg, ratingCount: count };
}

async function findLivePluginBySlug(env, slug) {
  if (!SLUG_RE.test(String(slug || ''))) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const row = await contentDb(env)
    .prepare(
      "SELECT * FROM plugins WHERE slug = ? COLLATE NOCASE AND live_version IS NOT NULL AND status != 'offline' AND shielded = 0",
    )
    .bind(slug)
    .first();
  if (!row) throw new ApiError(404, '插件不存在或已下架', 'NOT_FOUND');
  return row;
}

export async function listReviews(ctx, slug) {
  const { env, request, url } = ctx;
  await rateLimit(env, request, 'public-reviews', 120, 60);
  const plugin = await findLivePluginBySlug(env, slug);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 200);
  const limit = parseIntRange(url.searchParams.get('limit'), 8, 1, 30);
  const db = contentDb(env);
  const totalRow = await db.prepare('SELECT COUNT(*) AS n FROM plugin_reviews WHERE plugin_id = ?').bind(plugin.id).first();
  const total = Number(totalRow?.n || 0);
  const rows = await db
    .prepare('SELECT * FROM plugin_reviews WHERE plugin_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?')
    .bind(plugin.id, limit, (page - 1) * limit)
    .all();
  const list = rows.results || [];
  const users = await findUsersByIds(env, list.map((r) => r.user_id), 'id, username, display_name, avatar, role');
  const distRows = await db
    .prepare('SELECT rating, COUNT(*) AS n FROM plugin_reviews WHERE plugin_id = ? GROUP BY rating')
    .bind(plugin.id)
    .all();
  const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  for (const r of distRows.results || []) {
    const k = Number(r.rating);
    if (k >= 1 && k <= 5) distribution[k] = Number(r.n || 0);
  }
  const auth = await getAuth(env, request).catch(() => null);
  const items = list.map((r) => ({
    ...publicReview(r, users.get(r.user_id)),
    mine: !!(auth && auth.user.id === r.user_id),
  }));
  return json(
    {
      ok: true,
      items,
      total,
      page,
      limit,
      summary: {
        ratingAvg: Number(plugin.rating_avg || 0),
        ratingCount: Number(plugin.rating_count || total || 0),
        distribution,
        canReply: !!(
          auth &&
          (auth.user.role === 'admin' ||
            auth.user.role === 'super_admin' ||
            auth.user.role === 'security_admin' ||
            auth.user.id === plugin.owner_id)
        ),
      },
    },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'private, max-age=0, no-store' },
  );
}

export async function submitReview(ctx, slug) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'review-submit', 30, 3600);
  const plugin = await findLivePluginBySlug(env, slug);
  const body = await readJson(request, 10_000);
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ApiError(400, '评分需为 1-5 星', 'BAD_RATING');
  }
  const content = cleanString(body.content ?? '', 500);
  const db = contentDb(env);
  const existing = await db
    .prepare('SELECT id FROM plugin_reviews WHERE plugin_id = ? AND user_id = ?')
    .bind(plugin.id, user.id)
    .first();
  const now = Math.floor(Date.now() / 1000);
  const id = existing ? existing.id : randomId('rv_');
  await db
    .prepare(
      `INSERT INTO plugin_reviews (id, plugin_id, user_id, rating, content, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(plugin_id, user_id) DO UPDATE SET
         rating = excluded.rating, content = excluded.content, updated_at = excluded.updated_at`,
    )
    .bind(id, plugin.id, user.id, rating, content, now, now)
    .run();
  const ratingAgg = await recomputeRating(db, plugin.id);
  await audit(
    env,
    request,
    user.id,
    existing ? 'review.update' : 'review.create',
    'plugin',
    plugin.id,
    `${plugin.slug} · ${rating}★${content ? ` · ${content.slice(0, 60)}` : ''}`,
  );
  const row = await db.prepare('SELECT * FROM plugin_reviews WHERE id = ?').bind(id).first();
  const users = await findUsersByIds(env, [user.id], 'id, username, display_name, avatar, role');
  return ok({ review: { ...publicReview(row, users.get(user.id)), mine: true }, rating: ratingAgg });
}

export async function deleteMyReview(ctx, slug) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  const plugin = await findLivePluginBySlug(env, slug);
  const db = contentDb(env);
  const row = await db
    .prepare('SELECT id FROM plugin_reviews WHERE plugin_id = ? AND user_id = ?')
    .bind(plugin.id, user.id)
    .first();
  if (!row) throw new ApiError(404, '你还没有评价过该插件', 'NOT_FOUND');
  await db.prepare('DELETE FROM plugin_reviews WHERE id = ?').bind(row.id).run();
  const rating = await recomputeRating(db, plugin.id);
  await audit(env, request, user.id, 'review.delete', 'plugin', plugin.id, plugin.slug);
  return ok({ deleted: true, rating });
}

export async function replyReview(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'review-reply', 60, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugin_reviews WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '评价不存在', 'NOT_FOUND');
  const plugin = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(row.plugin_id).first();
  if (!plugin) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const isAdmin = (ROLE_RANK[user.role] || 0) >= ROLE_RANK.admin;
  if (plugin.owner_id !== user.id && !isAdmin) {
    throw new ApiError(403, '只有插件作者或管理员可以回复评价', 'FORBIDDEN');
  }
  const body = await readJson(request, 10_000);
  const reply = cleanString(body.reply ?? '', 500);
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare('UPDATE plugin_reviews SET reply = ?, reply_at = ?, reply_by = ?, updated_at = ? WHERE id = ?')
    .bind(reply, reply ? now : null, reply ? user.id : null, now, id)
    .run();
  await audit(
    env,
    request,
    user.id,
    reply ? 'review.reply' : 'review.reply_clear',
    'plugin',
    plugin.id,
    `${plugin.slug}: ${reply.slice(0, 60)}`,
  );
  const fresh = await db.prepare('SELECT * FROM plugin_reviews WHERE id = ?').bind(id).first();
  const users = await findUsersByIds(env, [fresh.user_id], 'id, username, display_name, avatar, role');
  return ok({ review: publicReview(fresh, users.get(fresh.user_id)) });
}

// ---------------- 媒体库（插件截图 / 图片） ----------------

function decodeDataUrl(dataUrl) {
  const idx = dataUrl.indexOf(',');
  const meta = dataUrl.slice(0, idx);
  const mime = /^data:([^;]+)/.exec(meta)?.[1] || 'application/octet-stream';
  const b64 = dataUrl.slice(idx + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { mime: mime === 'image/jpg' ? 'image/jpeg' : mime, bytes };
}

function mediaPublic(ctx, row, withOwner = false) {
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
    url: `${originOf(ctx)}/PM/api/media/${encodeURIComponent(row.id)}`,
  };
  if (withOwner) {
    out.ownerUsername = row.owner_username || '';
    out.ownerName = row.owner_name || '';
    out.pluginSlug = row.plugin_slug || '';
    out.pluginName = row.plugin_name || '';
  }
  return out;
}

export async function getMedia(ctx, id) {
  const { env, request } = ctx;
  if (!MEDIA_ID_RE.test(String(id || ''))) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const row = await contentDb(env).prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const etag = `"${row.id}"`;
  const baseHeaders = {
    'Content-Type': row.mime,
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    ...CORS_PUBLIC,
  };
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: baseHeaders });
  const { bytes } = decodeDataUrl(row.data);
  return new Response(bytes, { status: 200, headers: { ...baseHeaders, 'Content-Length': String(bytes.length) } });
}

/** 把某个媒体从所有插件的 screenshots 列表中移除 */
async function detachMediaFromPlugins(env, mediaId) {
  const db = contentDb(env);
  const rows = await db
    .prepare("SELECT id, screenshots FROM plugins WHERE screenshots LIKE ? ESCAPE '\\'")
    .bind(`%${mediaId}%`)
    .all();
  for (const r of rows.results || []) {
    const before = parseList(r.screenshots, 20);
    const list = before.filter((x) => x !== mediaId);
    if (list.length !== before.length) {
      await db.prepare('UPDATE plugins SET screenshots = ? WHERE id = ?').bind(JSON.stringify(list), r.id).run();
    }
  }
}

export async function devListMedia(ctx) {
  const { env, request } = ctx;
  const { user } = await requireUser(env, request);
  const rows = await contentDb(env)
    .prepare('SELECT * FROM media WHERE owner_id = ? ORDER BY created_at DESC LIMIT 120')
    .bind(user.id)
    .all();
  return ok({ items: (rows.results || []).map((r) => mediaPublic(ctx, r)) });
}

export async function devUploadMedia(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'media-upload', 60, 3600);
  const body = await readJson(request, 800_000);
  const data = validateImageDataUrl(typeof body.data === 'string' ? body.data : '', {
    maxBytes: MEDIA_MAX_BYTES,
    label: '图片',
  });
  if (!data) throw new ApiError(400, '缺少图片数据', 'NO_IMAGE');
  const kind = MEDIA_KINDS.includes(body.kind) ? body.kind : 'screenshot';
  const name = cleanString(body.name ?? '', 80) || (kind === 'screenshot' ? 'screenshot.png' : 'image.png');
  const width = parseIntRange(body.width, 0, 0, 20000);
  const height = parseIntRange(body.height, 0, 0, 20000);
  const db = contentDb(env);
  const cnt = await db.prepare('SELECT COUNT(*) AS n FROM media WHERE owner_id = ?').bind(user.id).first();
  if (Number(cnt?.n || 0) >= MEDIA_MAX_PER_USER) {
    throw new ApiError(400, `媒体库已满（最多 ${MEDIA_MAX_PER_USER} 张），请先删除不用的图片`, 'MEDIA_FULL');
  }
  const { mime, bytes } = decodeDataUrl(data);
  const id = randomId('md_');
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      'INSERT INTO media (id, owner_id, plugin_id, kind, name, mime, size, width, height, data, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(id, user.id, kind, name, mime, bytes.length, width, height, data, now)
    .run();
  await audit(env, request, user.id, 'media.upload', 'media', id, `${name}（${Math.ceil(bytes.length / 1024)}KB）`);
  const row = await db.prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
  return json({ ok: true, media: mediaPublic(ctx, row) }, 201);
}

export async function devDeleteMedia(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  const db = contentDb(env);
  if (!MEDIA_ID_RE.test(String(id || ''))) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const row = await db.prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const isAdmin = (ROLE_RANK[user.role] || 0) >= ROLE_RANK.admin;
  if (row.owner_id !== user.id && !isAdmin) throw new ApiError(403, '无权删除该图片', 'FORBIDDEN');
  await db.prepare('DELETE FROM media WHERE id = ?').bind(id).run();
  await detachMediaFromPlugins(env, id);
  await audit(env, request, user.id, 'media.delete', 'media', id, row.name || id);
  return ok({ deleted: true });
}

// ---------------- 开发者投稿路由 ----------------

function devPlugin(row, includeCode = false) {
  let scan = {};
  try {
    scan = JSON.parse(row.scan_report || '{}');
  } catch {
    scan = {};
  }
  const out = {
    id: row.id,
    slug: row.slug,
    pluginId: row.plugin_uid,
    name: row.name,
    summary: row.summary,
    description: row.description || '',
    category: row.category,
    tags: parseTags(row.tags),
    icon: row.icon || '',
    logo: row.logo || '',
    cover: row.cover || '',
    homepage: row.homepage || '',
    repoUrl: row.repo_url || '',
    demoUrl: row.demo_url || '',
    license: row.license || '',
    minVersion: row.min_version || '',
    screenshots: parseList(row.screenshots),
    version: row.version,
    changelog: row.changelog || '',
    codeSha256: row.code_sha256,
    codeSize: row.code_size,
    scan,
    status: row.status,
    rejectReason: row.reject_reason || '',
    shielded: !!row.shielded,
    shieldReason: row.shield_reason || '',
    liveVersion: row.live_version || null,
    downloads: Number(row.downloads || 0),
    ratingAvg: Number(row.rating_avg || 0),
    ratingCount: Number(row.rating_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at || null,
    reviewedAt: row.reviewed_at || null,
  };
  if (includeCode) out.code = row.code;
  return out;
}

/** 校验截图 id 都属于当前用户 */
async function ownedShots(env, userId, ids) {
  const list = [...new Set((ids || []).filter((x) => MEDIA_ID_RE.test(String(x))))].slice(0, SCREENSHOT_MAX);
  if (!list.length) return [];
  const db = contentDb(env);
  const marks = list.map(() => '?').join(', ');
  const rows = await db.prepare(`SELECT id FROM media WHERE owner_id = ? AND id IN (${marks})`).bind(userId, ...list).all();
  const okSet = new Set((rows.results || []).map((r) => r.id));
  return list.filter((x) => okSet.has(x));
}

/** 把截图 id 绑定到插件，解绑不再使用的截图 */
async function syncScreenshots(env, userId, pluginId, ids) {
  const db = contentDb(env);
  if (ids.length) {
    const marks = ids.map(() => '?').join(', ');
    await db
      .prepare(`UPDATE media SET plugin_id = ? WHERE owner_id = ? AND id IN (${marks})`)
      .bind(pluginId, userId, ...ids)
      .run();
    await db
      .prepare(`UPDATE media SET plugin_id = NULL WHERE plugin_id = ? AND id NOT IN (${marks})`)
      .bind(pluginId, ...ids)
      .run();
  } else {
    await db.prepare('UPDATE media SET plugin_id = NULL WHERE plugin_id = ?').bind(pluginId).run();
  }
}

export async function devList(ctx) {
  const { env, request } = ctx;
  const { user } = await requireUser(env, request);
  const rows = await contentDb(env)
    .prepare('SELECT * FROM plugins WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 200')
    .bind(user.id)
    .all();
  return ok({ items: (rows.results || []).map((r) => devPlugin(r, true)) });
}

export async function devCreate(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'dev-submit', 30, 3600);
  const body = await readJson(request, 1_200_000);
  const sub = validatePluginSubmission(body);
  const prepared = await preparePluginRow(sub);
  const db = contentDb(env);
  const exists = await db.prepare('SELECT id FROM plugins WHERE slug = ? COLLATE NOCASE').bind(prepared.slug).first();
  if (exists) throw new ApiError(409, 'slug 已被占用，请更换', 'SLUG_TAKEN');
  const id = randomId('pl_');
  const pluginUid = extractPluginUid(prepared.code, '');
  if (!pluginUid) throw new ApiError(400, '源码中缺少合法的插件 id 字段', 'BAD_PLUGIN_ID');
  const uidTaken = await db
    .prepare("SELECT slug FROM plugins WHERE plugin_uid = ? AND status != 'rejected' AND shielded = 0 LIMIT 1")
    .bind(pluginUid)
    .first();
  if (uidTaken) throw new ApiError(409, `插件 id「${pluginUid}」已被其他插件占用，请更换`, 'PLUGIN_ID_TAKEN');
  const shots = await ownedShots(env, user.id, prepared.screenshots);
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO plugins (id, owner_id, slug, plugin_uid, name, summary, description, category, tags, icon, logo, cover, homepage, repo_url, demo_url, license, min_version, screenshots, version, changelog, code, code_sha256, code_size, scan_report, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(
      id,
      user.id,
      prepared.slug,
      pluginUid,
      prepared.name,
      prepared.summary,
      prepared.description,
      prepared.category,
      JSON.stringify(prepared.tags),
      prepared.icon,
      prepared.logo,
      prepared.cover,
      prepared.homepage,
      prepared.repoUrl,
      prepared.demoUrl,
      prepared.license,
      prepared.minVersion,
      JSON.stringify(shots),
      prepared.version,
      prepared.changelog,
      prepared.code,
      prepared.sha,
      prepared.size,
      JSON.stringify(prepared.scan),
      now,
      now,
    )
    .run();
  await syncScreenshots(env, user.id, id, shots);
  await audit(env, request, user.id, 'plugin.submit', 'plugin', id, `${prepared.slug}@${prepared.version}`);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  return json({ ok: true, plugin: devPlugin(row, true) }, 201);
}

export async function devUpdate(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'dev-submit', 30, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id) throw new ApiError(403, '无权修改该插件', 'FORBIDDEN');
  if (row.shielded) {
    throw new ApiError(403, '该插件已被管理员屏蔽，暂不能提交修改，请联系管理员处理', 'SHIELDED');
  }
  if (row.status === 'offline') {
    throw new ApiError(403, '插件已被管理员下架，请联系管理员处理后再提交新版本', 'OFFLINE_LOCKED');
  }
  const body = await readJson(request, 1_200_000);
  body.slug = row.slug;
  const sub = validatePluginSubmission(body);
  const prepared = await preparePluginRow(sub);
  if (row.live_version && prepared.version === row.live_version) {
    throw new ApiError(409, '新版本号需不同于线上版本（当前线上 ' + row.live_version + '）', 'VERSION_SAME');
  }
  const seen = await db.prepare('SELECT 1 FROM plugin_versions WHERE plugin_id = ? AND version = ?').bind(id, prepared.version).first();
  if (seen) throw new ApiError(409, '该版本号已发布过，请提升版本号', 'VERSION_TAKEN');
  const now = Math.floor(Date.now() / 1000);
  const pluginUid = extractPluginUid(prepared.code, '');
  if (!pluginUid) throw new ApiError(400, '源码中缺少合法的插件 id 字段', 'BAD_PLUGIN_ID');
  if (pluginUid !== row.plugin_uid) {
    throw new ApiError(400, `不能修改已有插件的 id（当前为 ${row.plugin_uid}）`, 'PLUGIN_ID_CHANGED');
  }
  const shots = await ownedShots(env, user.id, prepared.screenshots);
  await db
    .prepare(
      `UPDATE plugins SET plugin_uid = ?, name = ?, summary = ?, description = ?, category = ?, tags = ?, icon = ?, logo = ?, cover = ?, homepage = ?, repo_url = ?, demo_url = ?, license = ?, min_version = ?, screenshots = ?, version = ?, changelog = ?, code = ?, code_sha256 = ?, code_size = ?, scan_report = ?, status = 'pending', reject_reason = NULL, updated_at = ? WHERE id = ?`,
    )
    .bind(
      pluginUid,
      prepared.name,
      prepared.summary,
      prepared.description,
      prepared.category,
      JSON.stringify(prepared.tags),
      prepared.icon,
      prepared.logo,
      prepared.cover,
      prepared.homepage,
      prepared.repoUrl,
      prepared.demoUrl,
      prepared.license,
      prepared.minVersion,
      JSON.stringify(shots),
      prepared.version,
      prepared.changelog,
      prepared.code,
      prepared.sha,
      prepared.size,
      JSON.stringify(prepared.scan),
      now,
      id,
    )
    .run();
  await syncScreenshots(env, user.id, id, shots);
  await audit(env, request, user.id, 'plugin.update', 'plugin', id, `${row.slug}@${prepared.version}`);
  const fresh = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  return ok({ plugin: devPlugin(fresh, true) });
}

export async function devDelete(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id) throw new ApiError(403, '无权删除该插件', 'FORBIDDEN');
  if (row.live_version) throw new ApiError(400, '已上线插件不能删除，请联系管理员下架', 'HAS_LIVE');
  await db.prepare('DELETE FROM plugin_reviews WHERE plugin_id = ?').bind(id).run();
  await db.prepare('DELETE FROM plugin_versions WHERE plugin_id = ?').bind(id).run();
  await db.prepare('UPDATE media SET plugin_id = NULL WHERE plugin_id = ?').bind(id).run();
  await db.prepare('DELETE FROM plugins WHERE id = ?').bind(id).run();
  await audit(env, request, user.id, 'plugin.delete', 'plugin', id, row.slug);
  return ok({ deleted: true });
}

export { scanPluginCode };
