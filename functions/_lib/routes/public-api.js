// 开放平台 v1 只读接口（v69）——挂载在 /PM/api/v1/* 下
// 鉴权：Authorization: Bearer <API Key>（在「开放平台」用 vmk_ 前缀的 API Key，或 vmdk_ 前缀的 API 令牌）
// 范围：Key 的 scopes 为空 = 允许全部只读范围；否则需包含对应 scope（community.read / docs.read）
// 限流：每个 Key 每分钟 60 次（KV 计数），超限返回 429 RATE_LIMITED
// 数据来自 Dev 账户 D1（community / ext / modules），与管理后台、用户中心同一份数据
import { ApiError, ok, cleanString, parseIntRange } from '../http.js';
import { rateLimit } from '../security.js';
import { devStoreCall } from '../devstore.js';

const nowSec = () => Math.floor(Date.now() / 1000);
const RATE_LIMIT = 60;
const RATE_WINDOW = 60;

async function dsQuery(env, db, sql, params = [], mode = 'all') {
  const r = await devStoreCall(env, '/d1', { body: { db, sql, params, mode }, timeoutMs: 6000 });
  if (!r.ok) {
    if (r.configured === false) throw new ApiError(503, 'Dev 存储节点未配置（缺少 DEV_STORE_TOKEN）', 'DEV_STORE_UNCONFIGURED');
    throw new ApiError(502, 'Dev 存储节点暂不可用，请稍后重试', 'DEV_STORE_UNAVAILABLE', { detail: r.error || 'unknown' });
  }
  if (mode === 'all') return r.results || [];
  if (mode === 'first') return r.result ?? null;
  return r.meta || {};
}

function safeJson(raw, fallback) {
  if (raw && typeof raw === 'object') return raw;
  try {
    const v = JSON.parse(raw);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

function postOut(r, opts = {}) {
  return {
    id: r.id,
    authorName: r.author_name,
    title: r.title,
    ...(opts.full ? { body: r.body } : { excerpt: String(r.body || '').slice(0, 180) }),
    category: r.category,
    tags: safeJson(r.tags, []),
    pinned: !!r.pinned,
    locked: !!r.locked,
    likes: Number(r.likes || 0),
    comments: Number(r.comments || 0),
    views: Number(r.views || 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 校验 API Key / API 令牌并做限流；返回 { row, kind, scopes } */
async function authenticate(ctx, scope) {
  const { env, request } = ctx;
  const raw = (request.headers.get('Authorization') || '').trim();
  const m = /^Bearer\s+(\S+)$/i.exec(raw);
  if (!m) {
    throw new ApiError(401, '缺少 Authorization: Bearer <API Key> 请求头', 'UNAUTHENTICATED');
  }
  const token = m[1];
  let row = null;
  let kind = 'key';
  if (token.startsWith('vmk_')) {
    row = await dsQuery(env, 'modules', 'SELECT * FROM integration_api_keys WHERE secret = ?', [token], 'first');
    if (!row || row.status !== 'active') throw new ApiError(401, 'API Key 无效或已吊销', 'UNAUTHENTICATED');
  } else if (token.startsWith('vmdk_')) {
    row = await dsQuery(env, 'modules', "SELECT * FROM developer_tokens WHERE token = ? AND kind = 'api'", [token], 'first');
    if (!row || row.status !== 'active') throw new ApiError(401, 'API 令牌无效或已吊销', 'UNAUTHENTICATED');
    kind = 'token';
  } else {
    throw new ApiError(401, 'API Key 格式无效', 'UNAUTHENTICATED');
  }

  await rateLimit(env, request, 'openapi-v1', RATE_LIMIT, RATE_WINDOW, row.id);

  try {
    await dsQuery(env, 'modules', kind === 'key'
      ? 'UPDATE integration_api_keys SET last_used_at = ? WHERE id = ?'
      : 'UPDATE developer_tokens SET last_used_at = ? WHERE id = ?', [nowSec(), row.id], 'run');
  } catch {
    /* 记录最近使用时间失败不影响调用 */
  }

  const scopes = safeJson(row.scopes, []).filter((s) => typeof s === 'string');
  if (scope && scopes.length > 0 && !scopes.includes(scope) && !scopes.includes('*')) {
    throw new ApiError(403, `该凭据没有 ${scope} 权限范围`, 'SCOPE_DENIED', { scope });
  }
  return { row, kind, scopes };
}

async function ownerOf(ctx, userId) {
  try {
    if (!ctx.env.DB) return null;
    const u = await ctx.env.DB.prepare('SELECT username, display_name FROM users WHERE id = ?').bind(userId).first();
    if (!u) return null;
    return { username: u.username, displayName: u.display_name || u.username };
  } catch {
    return null;
  }
}

async function me(ctx) {
  const creds = await authenticate(ctx, '');
  const owner = await ownerOf(ctx, creds.row.user_id);
  return ok({
    credential: {
      type: creds.kind === 'key' ? 'api_key' : 'api_token',
      name: creds.row.name,
      prefix: creds.kind === 'key' ? (creds.row.prefix || '') : (creds.row.prefix || ''),
      scopes: creds.scopes,
      createdAt: creds.row.created_at,
    },
    owner,
    rateLimit: { limit: RATE_LIMIT, windowSeconds: RATE_WINDOW },
  });
}

async function listPosts(ctx) {
  await authenticate(ctx, 'community.read');
  const { env } = ctx;
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 500);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 60);
  const q = cleanString(sp.get('q') || '', 80);
  const category = cleanString(sp.get('category') || '', 30);
  const sort = sp.get('sort') === 'hot' ? 'hot' : 'latest';
  const where = ["status = 'published'"];
  const params = [];
  if (q) {
    where.push('(title LIKE ? OR body LIKE ? OR author_name LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (category) {
    where.push('category = ?');
    params.push(category);
  }
  const whereSql = ' WHERE ' + where.join(' AND ');
  const totalRow = await dsQuery(env, 'community', `SELECT COUNT(*) AS n FROM community_posts${whereSql}`, params, 'first');
  const order = sort === 'hot' ? 'pinned DESC, likes DESC, comments DESC, created_at DESC' : 'pinned DESC, created_at DESC';
  const rows = await dsQuery(
    env,
    'community',
    `SELECT id, author_name, title, body, category, tags, pinned, locked, likes, comments, views, created_at, updated_at FROM community_posts${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  return ok({ items: rows.map((r) => postOut(r)), total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function getPost(ctx, id) {
  await authenticate(ctx, 'community.read');
  const { env } = ctx;
  const pid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'community', 'SELECT * FROM community_posts WHERE id = ?', [pid], 'first');
  if (!row || row.status !== 'published') throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  try {
    await dsQuery(env, 'community', 'UPDATE community_posts SET views = views + 1 WHERE id = ?', [pid], 'run');
  } catch {
    /* ignore */
  }
  const comments = await dsQuery(
    env,
    'community',
    "SELECT id, author_name, body, parent_id, likes, created_at FROM community_comments WHERE post_id = ? AND status = 'published' ORDER BY created_at ASC LIMIT 200",
    [pid],
  );
  return ok({
    item: postOut({ ...row, views: Number(row.views || 0) + 1 }, { full: true }),
    comments: comments.map((c) => ({
      id: c.id,
      authorName: c.author_name,
      body: c.body,
      parentId: c.parent_id || null,
      likes: Number(c.likes || 0),
      createdAt: c.created_at,
    })),
  });
}

async function listCategories(ctx) {
  await authenticate(ctx, 'community.read');
  const rows = await dsQuery(ctx.env, 'community', "SELECT category, COUNT(*) AS n FROM community_posts WHERE status = 'published' GROUP BY category ORDER BY n DESC LIMIT 20");
  return ok({ items: rows.map((r) => ({ id: r.category, count: Number(r.n || 0) })) });
}

async function listEvents(ctx) {
  await authenticate(ctx, 'community.read');
  const rows = await dsQuery(ctx.env, 'ext', "SELECT id, title, summary, cover, location, mode, starts_at, ends_at, enroll_deadline, max_enroll, enrolled, status, created_at FROM community_events WHERE status = 'published' ORDER BY starts_at DESC LIMIT 50");
  return ok({
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      summary: r.summary || '',
      cover: r.cover || '',
      location: r.location || '',
      mode: r.mode || 'online',
      startsAt: r.starts_at,
      endsAt: r.ends_at || null,
      enrollDeadline: r.enroll_deadline || null,
      maxEnroll: Number(r.max_enroll || 0),
      enrolled: Number(r.enrolled || 0),
      status: r.status,
      createdAt: r.created_at,
    })),
  });
}

async function listWorks(ctx) {
  await authenticate(ctx, 'community.read');
  const limit = parseIntRange(ctx.url.searchParams.get('limit'), 30, 1, 60);
  const rows = await dsQuery(
    ctx.env,
    'ext',
    "SELECT id, author_name, title, summary, kind, cover, tags, likes, views, downloads, featured, created_at FROM community_works WHERE status = 'published' AND visibility = 'public' ORDER BY featured DESC, likes DESC, created_at DESC LIMIT ?",
    [limit],
  );
  return ok({
    items: rows.map((r) => ({
      id: r.id,
      authorName: r.author_name,
      title: r.title,
      summary: r.summary || '',
      kind: r.kind || 'plugin',
      cover: r.cover || '',
      tags: safeJson(r.tags, []),
      likes: Number(r.likes || 0),
      views: Number(r.views || 0),
      downloads: Number(r.downloads || 0),
      featured: !!r.featured,
      createdAt: r.created_at,
    })),
  });
}

async function listPolls(ctx) {
  await authenticate(ctx, 'community.read');
  const now = nowSec();
  const rows = await dsQuery(ctx.env, 'ext', "SELECT * FROM community_polls WHERE status = 'open' ORDER BY created_at DESC LIMIT 30");
  const items = [];
  for (const r of rows) {
    if (r.closes_at && now > Number(r.closes_at)) continue;
    const options = safeJson(r.options, []);
    const votes = safeJson(r.votes, []);
    const counts = options.map((_, i) => (Array.isArray(votes[i]) ? votes[i].length : 0));
    items.push({
      id: r.id,
      question: r.question,
      options,
      counts,
      total: counts.reduce((a, b) => a + b, 0),
      closesAt: r.closes_at || null,
    });
  }
  return ok({ items });
}

async function listDocs(ctx) {
  await authenticate(ctx, 'docs.read');
  const { env } = ctx;
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 200);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 60);
  const q = cleanString(sp.get('q') || '', 80);
  const category = cleanString(sp.get('category') || '', 40);
  const where = ["status = 'published'"];
  const params = [];
  if (q) {
    where.push('(title LIKE ? OR summary LIKE ? OR body LIKE ? OR tags LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (category) {
    where.push('category = ?');
    params.push(category);
  }
  const whereSql = ' WHERE ' + where.join(' AND ');
  const totalRow = await dsQuery(env, 'modules', `SELECT COUNT(*) AS n FROM docs_articles${whereSql}`, params, 'first');
  const rows = await dsQuery(
    env,
    'modules',
    `SELECT id, title, slug, category, summary, tags, pinned, author, views, updated_at, published_at FROM docs_articles${whereSql} ORDER BY pinned DESC, sort ASC, updated_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  return ok({
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      slug: r.slug || '',
      category: r.category,
      summary: r.summary || '',
      tags: safeJson(r.tags, []),
      pinned: !!r.pinned,
      author: r.author || '',
      views: Number(r.views || 0),
      updatedAt: r.updated_at,
      publishedAt: r.published_at || null,
    })),
    total: Number((totalRow && totalRow.n) || 0),
    page,
    limit,
  });
}

async function getDoc(ctx, key) {
  await authenticate(ctx, 'docs.read');
  const { env } = ctx;
  const k = cleanString(String(key || ''), 120);
  if (!k) throw new ApiError(400, '缺少文档标识', 'BAD_REQUEST');
  const row = await dsQuery(env, 'modules', "SELECT * FROM docs_articles WHERE (id = ? OR slug = ?) AND status = 'published'", [k, k], 'first');
  if (!row) throw new ApiError(404, '文档不存在', 'NOT_FOUND');
  try {
    await dsQuery(env, 'modules', 'UPDATE docs_articles SET views = views + 1 WHERE id = ?', [row.id], 'run');
  } catch {
    /* ignore */
  }
  return ok({
    item: {
      id: row.id,
      title: row.title,
      slug: row.slug || '',
      category: row.category,
      summary: row.summary || '',
      body: row.body || '',
      tags: safeJson(row.tags, []),
      pinned: !!row.pinned,
      author: row.author || '',
      views: Number(row.views || 0) + 1,
      updatedAt: row.updated_at,
      publishedAt: row.published_at || null,
    },
  });
}

const ENDPOINTS = [
  'GET /PM/api/v1/me',
  'GET /PM/api/v1/community/posts',
  'GET /PM/api/v1/community/posts/:id',
  'GET /PM/api/v1/community/categories',
  'GET /PM/api/v1/community/events',
  'GET /PM/api/v1/community/works',
  'GET /PM/api/v1/community/polls',
  'GET /PM/api/v1/docs',
  'GET /PM/api/v1/docs/:idOrSlug',
];

export async function handlePublicApi(ctx, rest, method) {
  const [head, a, b] = rest;
  if (method !== 'GET') {
    throw new ApiError(405, '开放平台 v1 目前只提供 GET 接口', 'METHOD_NOT_ALLOWED');
  }
  if (rest.length === 0) {
    return ok({ service: 'vaimod-openapi', version: 'v1', docs: 'https://vaimod.pages.dev/PM/open/', endpoints: ENDPOINTS });
  }
  if (head === 'me' && !a) return me(ctx);
  if (head === 'community') {
    if (a === 'posts' && !b) return listPosts(ctx);
    if (a === 'posts' && b) return getPost(ctx, b);
    if (a === 'categories' && !b) return listCategories(ctx);
    if (a === 'events' && !b) return listEvents(ctx);
    if (a === 'works' && !b) return listWorks(ctx);
    if (a === 'polls' && !b) return listPolls(ctx);
  }
  if (head === 'docs') {
    if (!a) return listDocs(ctx);
    return getDoc(ctx, a);
  }
  throw new ApiError(404, '接口不存在', 'NOT_FOUND');
}
