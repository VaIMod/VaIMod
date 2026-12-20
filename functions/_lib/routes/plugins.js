// 公开插件集市 / 插件评价 / 媒体库 / 开发者投稿路由（v55 分库：内容在 DB_CONTENT，用户/审计在主库，勋章在 DB_SOCIAL）
import { ApiError, json, ok, readJson, assertSameSite, parseIntRange, cleanString } from '../http.js';
import { rateLimit, randomId, SLUG_RE, validateImageDataUrl, turnstileDisabled } from '../security.js';
import { requireUser, getAuth, audit, ROLE_RANK } from '../auth.js';
import { can, requirePerm, resolvePermissions } from '../permissions.js';
import { getUserMedals } from '../medals.js';
import { contentDb, mainDb, mediaDb, kvCache, findUsersByIds } from '../db.js';
import {
  MEDIA_MAX_BYTES,
  MEDIA_MAX_PER_USER,
  MEDIA_MAX_BYTES_PER_USER,
  MEDIA_ID_RE,
  MEDIA_KINDS,
  decodeDataUrl,
  mediaPublic,
  readMediaBytes,
  writeMediaBytes,
  readMediaMeta,
  deleteMediaRow,
  mediaUsage,
  digestBytes,
} from '../media.js';
import { purgePlugin, clearPluginCache } from '../cleanup.js';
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
      .prepare("SELECT COUNT(*) AS n FROM plugins WHERE live_version IS NOT NULL AND status != 'offline' AND unlisted = 0 AND shielded = 0")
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
        `SELECT id, title, content, kind, created_at, image, link FROM announcements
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
        image: a.image || '',
        link: a.link || '',
        createdAt: a.created_at,
      };
    }
  } catch {
    /* 主库尚未迁移 announcements 时静默忽略 */
  }
  const tsEnabled = !(await turnstileDisabled(env));
  return json(
    {
      ok: true,
      siteKey: tsEnabled ? env.TURNSTILE_SITE_KEY || '' : '',
      adminSiteKey: tsEnabled ? env.TURNSTILE_SITE_KEY_ADMIN || '' : '',
      turnstileEnabled: tsEnabled,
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

// ---------------- 公开：公告列表（独立公告页） ----------------

export async function listAnnouncementsPublic(ctx) {
  const { env, request, url } = ctx;
  await rateLimit(env, request, 'public-ann', 90, 60);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 50);
  const limit = parseIntRange(url.searchParams.get('limit'), 10, 1, 30);
  const now = Math.floor(Date.now() / 1000);
  const db = mainDb(env);
  let items = [];
  let total = 0;
  try {
    const totalRow = await db
      .prepare('SELECT COUNT(*) AS n FROM announcements WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?)')
      .bind(now)
      .first();
    total = Number(totalRow?.n || 0);
    const rows = await db
      .prepare(
        `SELECT id, title, content, kind, created_at, expires_at, image, link FROM announcements
         WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .bind(now, limit, (page - 1) * limit)
      .all();
    items = (rows.results || []).map((a) => ({
      id: a.id,
      title: a.title,
      content: a.content || '',
      kind: ['info', 'warn', 'success'].includes(a.kind) ? a.kind : 'info',
      image: a.image || '',
      link: a.link || '',
      createdAt: a.created_at,
      expiresAt: a.expires_at || null,
    }));
  } catch {
    items = [];
  }
  return json({ ok: true, items, total, page, limit }, 200, { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=20' });
}

// ---------------- 公开：官网首页滚动 Banner ----------------

export async function listBannersPublic(ctx) {
  const { env, request } = ctx;
  await rateLimit(env, request, 'public-banners', 120, 60);
  let items = [];
  try {
    const rows = await mainDb(env)
      .prepare('SELECT id, title, subtitle, image, link, sort, created_at FROM banners WHERE active = 1 ORDER BY sort ASC, created_at DESC LIMIT 10')
      .all();
    items = (rows.results || []).map((b) => ({
      id: b.id,
      title: b.title || '',
      subtitle: b.subtitle || '',
      image: b.image || '',
      link: b.link || '',
      sort: Number(b.sort || 0),
      createdAt: b.created_at,
    }));
  } catch {
    items = [];
  }
  return json({ ok: true, items }, 200, { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=30' });
}

// ---------------- 公开：插件列表 / 详情 / 下载 / 公开资料 ----------------

/** 按用户名 / 昵称模糊匹配作者（主库），返回用户 id 列表（用于插件列表的作者搜索） */
async function searchAuthorIds(env, q, limit = 50) {
  try {
    const like = `%${escapeLike(q)}%`;
    const rows = await mainDb(env)
      .prepare(
        "SELECT id FROM users WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' LIMIT ?",
      )
      .bind(like, like, limit)
      .all();
    return (rows.results || []).map((r) => r.id).filter((x) => typeof x === 'string' && x);
  } catch {
    return [];
  }
}

export async function listPlugins(ctx) {
  const { env, request, url } = ctx;
  await rateLimit(env, request, 'public-list', 120, 60);
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const category = cleanString(url.searchParams.get('category') || '', 20);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 100);
  const limit = parseIntRange(url.searchParams.get('limit'), 12, 1, 24);
  const sort = url.searchParams.get('sort') || 'featured';
  const db = contentDb(env);

  const where = ["p.live_version IS NOT NULL", "p.status != 'offline'", 'p.unlisted = 0', 'p.shielded = 0'];
  const binds = [];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    // 跨库不能 JOIN：插件在 DB_CONTENT、用户在 DB（主库），
    // 因此先把匹配到的作者 id 查出来，再用 owner_id IN (...) 并入条件。
    const authorIds = await searchAuthorIds(env, q);
    const parts = [
      "p.name LIKE ? ESCAPE '\\'",
      "p.summary LIKE ? ESCAPE '\\'",
      "p.tags LIKE ? ESCAPE '\\'",
      "p.category LIKE ? ESCAPE '\\'",
    ];
    const qBinds = [like, like, like, like];
    if (authorIds.length) {
      parts.push(`p.owner_id IN (${authorIds.map(() => '?').join(', ')})`);
      qBinds.push(...authorIds);
    }
    where.push(`(${parts.join(' OR ')})`);
    binds.push(...qBinds);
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
       WHERE p.slug = ? COLLATE NOCASE AND p.live_version IS NOT NULL AND p.status != 'offline' AND p.unlisted = 0 AND p.shielded = 0`,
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
  const cacheKey = `live:${slug}`;
  let live = null;
  try {
    live = await kvCache(env).get(cacheKey, 'json');
  } catch {
    live = null;
  }
  if (!live || typeof live.code !== 'string') {
    const row = await contentDb(env)
      .prepare(
        `SELECT v.code, v.code_sha256, v.version
         FROM plugins p JOIN plugin_versions v ON v.plugin_id = p.id AND v.version = p.live_version
         WHERE p.slug = ? COLLATE NOCASE AND p.live_version IS NOT NULL AND p.status != 'offline' AND p.unlisted = 0 AND p.shielded = 0`,
      )
      .bind(slug)
      .first();
    if (!row) throw new ApiError(404, '插件不存在或已下架', 'NOT_FOUND');
    live = { code: row.code, sha: row.code_sha256, version: row.version };
    try {
      await kvCache(env).put(cacheKey, JSON.stringify(live), { expirationTtl: 3600 });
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
        .prepare('UPDATE plugins SET downloads = downloads + 1 WHERE slug = ? COLLATE NOCASE AND shielded = 0 AND unlisted = 0')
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
       FROM plugins WHERE owner_id = ? AND live_version IS NOT NULL AND status != 'offline' AND unlisted = 0 AND shielded = 0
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
      "SELECT * FROM plugins WHERE slug = ? COLLATE NOCASE AND live_version IS NOT NULL AND status != 'offline' AND unlisted = 0 AND shielded = 0",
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
  // v65：评价回复权限走 RBAC（rating.reply.any，可来自角色默认 / 自定义身份组 / 用户覆盖）
  let canReplyAny = false;
  if (auth && auth.user) {
    try {
      canReplyAny = can(await resolvePermissions(env, auth.user), 'rating.reply.any');
    } catch {
      canReplyAny = auth.user.role === 'admin' || auth.user.role === 'super_admin' || auth.user.role === 'security_admin';
    }
  }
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
        canReply: !!(auth && (canReplyAny || auth.user.id === plugin.owner_id)),
      },
    },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'private, max-age=0, no-store' },
  );
}

export async function submitReview(ctx, slug) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requirePerm(env, request, 'rating.create');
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
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requirePerm(env, request, 'rating.delete.own');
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
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'review-reply', 60, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugin_reviews WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '评价不存在', 'NOT_FOUND');
  const plugin = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(row.plugin_id).first();
  if (!plugin) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const grant = await resolvePermissions(env, user);
  const isAdmin = can(grant, 'rating.reply.any');
  if (plugin.owner_id !== user.id && !isAdmin) {
    throw new ApiError(403, '只有插件作者或持有回复权限的账号可以回复评价', 'FORBIDDEN');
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

// ---------------- 媒体库（DB_MEDIA 元数据 + KV_MEDIA 二进制） ----------------

export async function getMedia(ctx, id) {
  const { env, request } = ctx;
  if (!MEDIA_ID_RE.test(String(id || ''))) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const row = await readMediaMeta(env, id);
  if (!row) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const etag = `"${row.id}${row.sha256 ? '-' + String(row.sha256).slice(0, 12) : ''}"`;
  const baseHeaders = {
    'Content-Type': row.mime || 'image/png',
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    ...CORS_PUBLIC,
  };
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: baseHeaders });
  const bytes = await readMediaBytes(env, row);
  return new Response(bytes, { status: 200, headers: { ...baseHeaders, 'Content-Length': String(bytes.length) } });
}

export async function devListMedia(ctx) {
  const { env, request, url } = ctx;
  const { user } = await requireUser(env, request);
  const kind = cleanString(url.searchParams.get('kind') || '', 20);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 200);
  const limit = parseIntRange(url.searchParams.get('limit'), 48, 1, 100);
  const db = mediaDb(env);
  let rows;
  let totalRow;
  if (MEDIA_KINDS.includes(kind)) {
    totalRow = await db.prepare('SELECT COUNT(*) AS n FROM media WHERE owner_id = ? AND kind = ?').bind(user.id, kind).first();
    rows = await db
      .prepare('SELECT * FROM media WHERE owner_id = ? AND kind = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .bind(user.id, kind, limit, (page - 1) * limit)
      .all();
  } else {
    totalRow = await db.prepare('SELECT COUNT(*) AS n FROM media WHERE owner_id = ?').bind(user.id).first();
    rows = await db
      .prepare('SELECT * FROM media WHERE owner_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .bind(user.id, limit, (page - 1) * limit)
      .all();
  }
  const usage = await mediaUsage(env, user.id);
  return ok({
    items: (rows.results || []).map((r) => mediaPublic(ctx, r)),
    total: Number(totalRow?.n || 0),
    page,
    limit,
    usage,
    limits: { maxCount: MEDIA_MAX_PER_USER, maxBytes: MEDIA_MAX_BYTES_PER_USER, maxFileBytes: MEDIA_MAX_BYTES },
  });
}

export async function devUploadMedia(ctx) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requirePerm(env, request, 'media.upload.own');
  await rateLimit(env, request, 'media-upload', 90, 3600);
  const body = await readJson(request, 2_200_000);
  const data = validateImageDataUrl(typeof body.data === 'string' ? body.data : '', {
    maxBytes: MEDIA_MAX_BYTES,
    label: '图片',
  });
  if (!data) throw new ApiError(400, '缺少图片数据', 'NO_IMAGE');
  const kind = MEDIA_KINDS.includes(body.kind) ? body.kind : 'screenshot';
  const name = cleanString(body.name ?? '', 80) || (kind === 'screenshot' ? 'screenshot.png' : 'image.png');
  const width = parseIntRange(body.width, 0, 0, 20000);
  const height = parseIntRange(body.height, 0, 0, 20000);
  const { mime, bytes } = decodeDataUrl(data);
  const usage = await mediaUsage(env, user.id);
  if (usage.count >= MEDIA_MAX_PER_USER) {
    throw new ApiError(400, `媒体库已满（最多 ${MEDIA_MAX_PER_USER} 张），请先删除不用的图片`, 'MEDIA_FULL');
  }
  if (usage.bytes + bytes.length > MEDIA_MAX_BYTES_PER_USER) {
    throw new ApiError(
      400,
      `媒体库空间不足（上限 ${Math.round(MEDIA_MAX_BYTES_PER_USER / 1024 / 1024)}MB），请先删除不用的图片`,
      'MEDIA_QUOTA',
    );
  }
  const id = randomId('md_');
  const now = Math.floor(Date.now() / 1000);
  const sha256 = await digestBytes(bytes);
  try {
    await writeMediaBytes(env, id, bytes);
  } catch {
    throw new ApiError(503, '媒体存储暂时不可用，请稍后重试', 'MEDIA_STORAGE');
  }
  try {
    await mediaDb(env)
      .prepare(
        'INSERT INTO media (id, owner_id, plugin_id, kind, name, mime, size, width, height, sha256, legacy, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
      )
      .bind(id, user.id, kind, name, mime, bytes.length, width, height, sha256, now)
      .run();
  } catch (err) {
    await deleteMediaRow(env, { id, size: bytes.length }, { detach: false }).catch(() => null);
    throw err;
  }
  await audit(env, request, user.id, 'media.upload', 'media', id, `${name}（${Math.ceil(bytes.length / 1024)}KB · ${kind}）`);
  const row = await mediaDb(env).prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
  return json({ ok: true, media: mediaPublic(ctx, row), usage: { count: usage.count + 1, bytes: usage.bytes + bytes.length } }, 201);
}

export async function devDeleteMedia(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requireUser(env, request);
  if (!MEDIA_ID_RE.test(String(id || ''))) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const row = await readMediaMeta(env, id);
  if (!row) throw new ApiError(404, '图片不存在', 'NOT_FOUND');
  const grant = await resolvePermissions(env, user);
  const isAdmin = can(grant, 'media.delete.any');
  if (row.owner_id !== user.id && !isAdmin) throw new ApiError(403, '无权删除该图片', 'FORBIDDEN');
  await deleteMediaRow(env, row);
  await audit(env, request, user.id, 'media.delete', 'media', id, row.name || id);
  return ok({ deleted: true, freedBytes: Number(row.size || 0) });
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
    unlisted: !!row.unlisted,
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
  const db = mediaDb(env);
  const marks = list.map(() => '?').join(', ');
  const rows = await db.prepare(`SELECT id FROM media WHERE owner_id = ? AND id IN (${marks})`).bind(userId, ...list).all();
  const okSet = new Set((rows.results || []).map((r) => r.id));
  return list.filter((x) => okSet.has(x));
}

/** 把截图 id 绑定到插件（媒体元数据在 DB_MEDIA），解绑不再使用的截图 */
async function syncScreenshots(env, userId, pluginId, ids) {
  const db = mediaDb(env);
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
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requirePerm(env, request, 'plugin.create');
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
    .prepare("SELECT slug FROM plugins WHERE plugin_uid = ? AND status != 'rejected' AND shielded = 0 AND id != ? LIMIT 1")
    .bind(pluginUid, id)
    .first();
  if (uidTaken) throw new ApiError(409, `插件 id「${pluginUid}」已被其他插件占用，请更换`, 'PLUGIN_ID_TAKEN');
  const shots = await ownedShots(env, user.id, prepared.screenshots);
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO plugins (id, owner_id, slug, plugin_uid, name, summary, description, category, tags, icon, logo, cover, homepage, repo_url, demo_url, license, min_version, screenshots, version, changelog, code, code_sha256, code_size, scan_report, status, unlisted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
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
  assertSameSite(request, ctx.url, ctx.env);
  const start = await requirePerm(env, request, ['plugin.edit.own', 'plugin.edit.any']);
  const user = start.user;
  await rateLimit(env, request, 'dev-submit', 30, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id && !can(start.grant, 'plugin.edit.any')) throw new ApiError(403, '无权修改该插件', 'FORBIDDEN');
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
      `UPDATE plugins SET plugin_uid = ?, name = ?, summary = ?, description = ?, category = ?, tags = ?, icon = ?, logo = ?, cover = ?, homepage = ?, repo_url = ?, demo_url = ?, license = ?, min_version = ?, screenshots = ?, version = ?, changelog = ?, code = ?, code_sha256 = ?, code_size = ?, scan_report = ?, status = 'pending', unlisted = 0, reject_reason = NULL, updated_at = ? WHERE id = ?`,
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

/** 开发者自行下架（保留记录与版本，集市/详情/下载立即隐藏，可重新投稿） */
export async function devUnpublish(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requirePerm(env, request, 'plugin.unpublish');
  await rateLimit(env, request, 'dev-publish', 60, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id) throw new ApiError(403, '无权操作该插件', 'FORBIDDEN');
  if (row.shielded) throw new ApiError(403, '插件已被管理员屏蔽，请联系管理员处理', 'SHIELDED');
  if (row.status === 'offline') throw new ApiError(403, '插件已被管理员下架，不能自行重新上架', 'OFFLINE_LOCKED');
  if (!row.live_version) throw new ApiError(400, '插件尚未上线，无需下架', 'NOT_LIVE');
  if (row.unlisted) throw new ApiError(400, '插件已经处于下架状态', 'ALREADY_UNLISTED');
  const now = Math.floor(Date.now() / 1000);
  await db.prepare('UPDATE plugins SET unlisted = 1, updated_at = ? WHERE id = ?').bind(now, id).run();
  await clearPluginCache(env, row.slug);
  await audit(env, request, user.id, 'plugin.unpublish', 'plugin', id, `${row.slug}@${row.live_version || row.version}`);
  const fresh = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  return ok({ plugin: devPlugin(fresh, true) });
}

/** 开发者重新投稿（驳回 / 自行下架 → 重新进入待审核；管理员下架与屏蔽不可绕过） */
export async function devResubmit(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requirePerm(env, request, 'plugin.resubmit');
  await rateLimit(env, request, 'dev-submit', 30, 3600);
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id) throw new ApiError(403, '无权操作该插件', 'FORBIDDEN');
  if (row.shielded) throw new ApiError(403, '插件已被管理员屏蔽，请联系管理员处理', 'SHIELDED');
  if (row.status === 'offline') throw new ApiError(403, '插件已被管理员下架，不能自行重新投稿', 'OFFLINE_LOCKED');
  if (row.status === 'pending') throw new ApiError(409, '插件已在审核中，请耐心等待', 'ALREADY_PENDING');
  if (row.status === 'published' && !row.unlisted) throw new ApiError(400, '插件已在线，无需重新投稿', 'ALREADY_ONLINE');
  if (!row.code || !row.version) throw new ApiError(400, '插件缺少有效源码', 'NO_CODE');
  const rescan = scanPluginCode(row.code);
  if (rescan.critical && rescan.critical.length > 0) {
    throw new ApiError(422, `重新投稿未通过安全扫描：${rescan.critical.join('；')}`, 'RESCAN_FAILED');
  }
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      "UPDATE plugins SET status = 'pending', unlisted = 0, reject_reason = NULL, scan_report = ?, reviewed_by = NULL, reviewed_at = NULL, updated_at = ? WHERE id = ?",
    )
    .bind(JSON.stringify(rescan), now, id)
    .run();
  await audit(env, request, user.id, 'plugin.resubmit', 'plugin', id, `${row.slug}@${row.version}`);
  const fresh = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  return ok({ plugin: devPlugin(fresh, true) });
}

export async function devDelete(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url, ctx.env);
  const { user } = await requirePerm(env, request, 'plugin.delete.own');
  const db = contentDb(env);
  const row = await db.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id) throw new ApiError(403, '无权删除该插件', 'FORBIDDEN');
  if (row.shielded) throw new ApiError(403, '插件已被管理员屏蔽，不能自行删除，请联系管理员', 'SHIELDED');
  if (row.status === 'offline') throw new ApiError(403, '插件已被管理员下架，不能自行删除，请联系管理员', 'OFFLINE_LOCKED');
  if (row.live_version && !row.unlisted) {
    throw new ApiError(400, '已上线插件请先自行下架，再执行删除', 'HAS_LIVE');
  }
  const result = await purgePlugin(env, id);
  if (!result) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  await audit(
    env,
    request,
    user.id,
    'plugin.delete',
    'plugin',
    id,
    `${row.slug} · 释放 ${result.freedBytes} 字节（版本 ${result.versionsDeleted} 个 / 媒体 ${result.mediaDeleted} 张）`,
  );
  return ok({
    deleted: true,
    freedBytes: result.freedBytes,
    mediaDeleted: result.mediaDeleted,
    versionsDeleted: result.versionsDeleted,
  });
}

export { scanPluginCode };
