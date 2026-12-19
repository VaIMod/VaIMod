// 公开插件集市路由 + 开发者提交/管理路由
import { ApiError, json, ok, readJson, assertSameSite, parseIntRange, cleanString } from '../http.js';
import { rateLimit, randomId, sha256Hex, SLUG_RE, VERSION_RE } from '../security.js';
import { requireUser, audit } from '../auth.js';
import { getUserMedals } from '../medals.js';
import {
  validatePluginSubmission,
  preparePluginRow,
  publicPlugin,
  parseTags,
  scanPluginCode,
  extractPluginUid,
  CATEGORIES,
} from '../plugins.js';

const CORS_PUBLIC = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Max-Age': '600' };

function originOf(ctx) {
  return ctx.url.origin;
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (m) => '\\' + m);
}

export async function meta(ctx) {
  const { env } = ctx;
  let stats = { plugins: 0, users: 0 };
  try {
    const p = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM plugins WHERE live_version IS NOT NULL AND status != 'offline'",
    ).first();
    const u = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    stats = { plugins: Number(p?.n || 0), users: Number(u?.n || 0) };
  } catch {
    /* ignore */
  }
  return json(
    {
      ok: true,
      siteKey: env.TURNSTILE_SITE_KEY || '',
      registrationOpen: true,
      categories: CATEGORIES,
      stats,
    },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=30' },
  );
}

export async function listPlugins(ctx) {
  const { env, request, url } = ctx;
  await rateLimit(env, request, 'public-list', 120, 60);
  const q = cleanString(url.searchParams.get('q') || '', 60);
  const category = cleanString(url.searchParams.get('category') || '', 20);
  const page = parseIntRange(url.searchParams.get('page'), 1, 1, 100);
  const limit = parseIntRange(url.searchParams.get('limit'), 12, 1, 24);
  const sort = url.searchParams.get('sort') || 'featured';

  const where = ["p.live_version IS NOT NULL", "p.status != 'offline'"];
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
        : 'p.downloads DESC, COALESCE(p.published_at, p.updated_at) DESC';

  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM plugins p WHERE ${w}`)
    .bind(...binds)
    .first();
  const total = Number(totalRow?.n || 0);
  const rows = await env.DB.prepare(
    `SELECT p.id, p.slug, p.plugin_uid, p.name, p.summary, p.category, p.tags, p.icon, p.logo, p.cover, p.homepage, p.license,
            p.downloads, p.live_version, p.live_sha256, p.scan_report, p.published_at, p.updated_at,
            u.username AS owner_username, u.display_name AS owner_name
     FROM plugins p JOIN users u ON u.id = p.owner_id
     WHERE ${w}
     ORDER BY ${order}
     LIMIT ? OFFSET ?`,
  )
    .bind(...binds, limit, (page - 1) * limit)
    .all();

  return json(
    {
      ok: true,
      items: (rows.results || []).map((r) => publicPlugin(r, originOf(ctx))),
      total,
      page,
      limit,
    },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=20' },
  );
}

export async function pluginDetail(ctx, slug) {
  const { env, request } = ctx;
  await rateLimit(env, request, 'public-detail', 180, 60);
  if (!SLUG_RE.test(slug)) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const row = await env.DB.prepare(
    `SELECT p.id, p.slug, p.plugin_uid, p.name, p.summary, p.description, p.category, p.tags, p.icon,
            p.logo, p.cover, p.homepage, p.license, p.downloads, p.live_version, p.live_sha256, p.scan_report,
            p.published_at, p.updated_at,
            u.username AS owner_username, u.display_name AS owner_name
     FROM plugins p JOIN users u ON u.id = p.owner_id
     WHERE p.slug = ? COLLATE NOCASE AND p.live_version IS NOT NULL AND p.status != 'offline'`,
  )
    .bind(slug)
    .first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  const versions = await env.DB.prepare(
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
  return json(
    { ok: true, plugin: publicPlugin(row, originOf(ctx), true) },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=30' },
  );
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
    const row = await env.DB.prepare(
      `SELECT v.code, v.code_sha256, v.version
       FROM plugins p JOIN plugin_versions v ON v.plugin_id = p.id AND v.version = p.live_version
       WHERE p.slug = ? COLLATE NOCASE AND p.live_version IS NOT NULL AND p.status != 'offline'`,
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
      await env.DB.prepare('UPDATE plugins SET downloads = downloads + 1 WHERE slug = ? COLLATE NOCASE')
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
  const row = await env.DB.prepare(
    'SELECT id, username, display_name, avatar, bio, role, banned, created_at FROM users WHERE username = ? COLLATE NOCASE',
  )
    .bind(name)
    .first();
  if (!row || Number(row.banned) === 1) throw new ApiError(404, '用户不存在', 'NOT_FOUND');
  const medals = await getUserMedals(env, row.id);
  const plugs = await env.DB.prepare(
    `SELECT slug, name, summary, category, tags, icon, logo, live_version, downloads, published_at
     FROM plugins WHERE owner_id = ? AND live_version IS NOT NULL AND status != 'offline'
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
          publishedAt: p.published_at,
        })),
      },
    },
    200,
    { ...CORS_PUBLIC, 'Cache-Control': 'public, max-age=30' },
  );
}

// ---------------- 开发者路由 ----------------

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
    license: row.license || '',
    version: row.version,
    changelog: row.changelog || '',
    codeSha256: row.code_sha256,
    codeSize: row.code_size,
    scan,
    status: row.status,
    rejectReason: row.reject_reason || '',
    liveVersion: row.live_version || null,
    downloads: Number(row.downloads || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at || null,
    reviewedAt: row.reviewed_at || null,
  };
  if (includeCode) out.code = row.code;
  return out;
}

export async function devList(ctx) {
  const { env, request } = ctx;
  const { user } = await requireUser(env, request);
  const rows = await env.DB.prepare(
    'SELECT * FROM plugins WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 200',
  )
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
  const exists = await env.DB.prepare('SELECT id FROM plugins WHERE slug = ? COLLATE NOCASE')
    .bind(prepared.slug)
    .first();
  if (exists) throw new ApiError(409, 'slug 已被占用，请更换', 'SLUG_TAKEN');
  const id = randomId('pl_');
  const pluginUid = extractUidSafe(prepared.code, '');
  if (!pluginUid) throw new ApiError(400, '源码中缺少合法的插件 id 字段', 'BAD_PLUGIN_ID');
  const uidTaken = await env.DB.prepare(
    "SELECT slug FROM plugins WHERE plugin_uid = ? AND status != 'rejected' LIMIT 1",
  )
    .bind(pluginUid)
    .first();
  if (uidTaken) throw new ApiError(409, `插件 id「${pluginUid}」已被其他插件占用，请更换`, 'PLUGIN_ID_TAKEN');
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO plugins (id, owner_id, slug, plugin_uid, name, summary, description, category, tags, icon, logo, cover, homepage, license, version, changelog, code, code_sha256, code_size, scan_report, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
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
      prepared.license,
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
  await audit(env, request, user.id, 'plugin.submit', 'plugin', id, `${prepared.slug}@${prepared.version}`);
  const row = await env.DB.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  return json({ ok: true, plugin: devPlugin(row, true) }, 201);
}

function extractUidSafe(code, fallback) {
  return extractPluginUid(code, fallback);
}

export async function devUpdate(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  await rateLimit(env, request, 'dev-submit', 30, 3600);
  const row = await env.DB.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id) throw new ApiError(403, '无权修改该插件', 'FORBIDDEN');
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
  const seen = await env.DB.prepare(
    'SELECT 1 FROM plugin_versions WHERE plugin_id = ? AND version = ?',
  )
    .bind(id, prepared.version)
    .first();
  if (seen) throw new ApiError(409, '该版本号已发布过，请提升版本号', 'VERSION_TAKEN');
  const now = Math.floor(Date.now() / 1000);
  const pluginUid = extractUidSafe(prepared.code, '');
  if (!pluginUid) throw new ApiError(400, '源码中缺少合法的插件 id 字段', 'BAD_PLUGIN_ID');
  if (pluginUid !== row.plugin_uid) {
    throw new ApiError(400, `不能修改已有插件的 id（当前为 ${row.plugin_uid}）`, 'PLUGIN_ID_CHANGED');
  }
  await env.DB.prepare(
    `UPDATE plugins SET plugin_uid = ?, name = ?, summary = ?, description = ?, category = ?, tags = ?, icon = ?, logo = ?, cover = ?, homepage = ?, license = ?, version = ?, changelog = ?, code = ?, code_sha256 = ?, code_size = ?, scan_report = ?, status = 'pending', reject_reason = NULL, updated_at = ? WHERE id = ?`,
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
      prepared.license,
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
  await audit(env, request, user.id, 'plugin.update', 'plugin', id, `${row.slug}@${prepared.version}`);
  const fresh = await env.DB.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  return ok({ plugin: devPlugin(fresh, true) });
}

export async function devDelete(ctx, id) {
  const { env, request } = ctx;
  assertSameSite(request, ctx.url);
  const { user } = await requireUser(env, request);
  const row = await env.DB.prepare('SELECT * FROM plugins WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, '插件不存在', 'NOT_FOUND');
  if (row.owner_id !== user.id) throw new ApiError(403, '无权删除该插件', 'FORBIDDEN');
  if (row.live_version) {
    throw new ApiError(400, '已上线插件不能删除，请联系管理员下架', 'HAS_LIVE');
  }
  await env.DB.prepare('DELETE FROM plugins WHERE id = ?').bind(id).run();
  await audit(env, request, user.id, 'plugin.delete', 'plugin', id, row.slug);
  return ok({ deleted: true });
}
