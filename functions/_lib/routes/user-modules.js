// 用户中心扩展模块路由（v68）——挂载在 /PM/api/uc/* 下
// 面向所有登录用户（role >= developer），与 v67 管理后台 9 大模块共用同一批 Dev 账户 D1：
//   vaimod-community（db: community）、vaimod-community-ext（db: ext）、vaimod-modules（db: modules）
// 模块：社区（帖子/评论/点赞/收藏/举报/话题/活动报名/作品/创作者申请/投票）
//       帮助文档（docs）、积分与激励（任务/商城/排行榜）、通知中心（inbox + 个人已读）
//       客服工单（提交/回复/关闭）、开放平台（应用/Webhook/API Key/CLI 令牌，全部按 user_id 归属）
import { ApiError, ok, readJson, assertSameSite, cleanString, parseIntRange } from '../http.js';
import { getAuth, requireUser } from '../auth.js';
import { rateLimit, randomId, randomToken, validateHttpsUrl } from '../security.js';
import { can, resolvePermissions } from '../permissions.js';
import { devStoreCall } from '../devstore.js';

const nowSec = () => Math.floor(Date.now() / 1000);

// ---------------- Dev 存储节点查询 ----------------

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

async function dsCount(env, db, table, where = '', params = []) {
  const row = await dsQuery(env, db, `SELECT COUNT(*) AS n FROM ${table}${where ? ` WHERE ${where}` : ''}`, params, 'first');
  return Number((row && row.n) || 0);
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

function mustWeb(ctx) {
  assertSameSite(ctx.request, ctx.url, ctx.env);
}

async function ucRate(env, request, bucket, limit = 120) {
  await rateLimit(env, request, bucket, limit, 3600);
}

/** 必须是已登录用户；附带已解析权限 grant */
async function ucUser(ctx, { write = false, bucket = '', limit = 120 } = {}) {
  const { env, request } = ctx;
  if (write) mustWeb(ctx);
  const auth = await requireUser(env, request, 'developer');
  if (bucket) await ucRate(env, request, bucket, limit);
  auth.grant = await resolvePermissions(env, auth.user);
  return auth;
}

/** 可选登录（公开接口里判断点赞/收藏等个人状态） */
async function ucMaybe(ctx) {
  const auth = await getAuth(ctx.env, ctx.request).catch(() => null);
  if (!auth) return null;
  try {
    auth.grant = await resolvePermissions(ctx.env, auth.user);
  } catch {
    auth.grant = { wildcard: false, permissions: [] };
  }
  return auth;
}

function cleanList(raw, maxItems = 20, maxLen = 30) {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => cleanString(String(x || ''), maxLen)).filter(Boolean).slice(0, maxItems);
}

// ---------------- 积分账户与奖励规则 ----------------

async function ensurePointUser(env, user) {
  let row = await dsQuery(env, 'modules', 'SELECT user_id, username, points, exp FROM game_user_points WHERE user_id = ?', [user.id], 'first');
  if (!row) {
    await dsQuery(
      env,
      'modules',
      'INSERT OR IGNORE INTO game_user_points (user_id, username, points, exp, updated_at) VALUES (?, ?, 0, 0, ?)',
      [user.id, user.username, nowSec()],
      'run',
    );
    row = { user_id: user.id, username: user.username, points: 0, exp: 0 };
  }
  return row;
}

function pointRank(env, points) {
  return dsQuery(env, 'modules', 'SELECT COUNT(*) AS n FROM game_user_points WHERE points > ?', [Number(points || 0)], 'first').then((r) => Number((r && r.n) || 0) + 1);
}

/** 调整积分并写流水（delta 可为负）；返回调整后的积分余额 */
async function addPoints(env, user, delta, reason, actor = 'system') {
  await ensurePointUser(env, user);
  const now = nowSec();
  await dsQuery(env, 'modules', 'UPDATE game_user_points SET points = MAX(points + ?, 0), updated_at = ? WHERE user_id = ?', [Number(delta) || 0, now, user.id], 'run');
  const after = await dsQuery(env, 'modules', 'SELECT points FROM game_user_points WHERE user_id = ?', [user.id], 'first');
  const balance = Number((after && after.points) || 0);
  await dsQuery(
    env,
    'modules',
    'INSERT INTO game_point_logs (id, user_id, username, delta, balance_after, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [randomId('plog_'), user.id, user.username, Number(delta) || 0, balance, String(reason || '').slice(0, 120), String(actor || 'system').slice(0, 40), now],
    'run',
  );
  return balance;
}

/** 行为积分规则（规则表里配置并启用的 action 才会加分） */
async function awardRule(env, user, action, fallbackReason) {
  try {
    const rule = await dsQuery(env, 'modules', 'SELECT * FROM game_point_rules WHERE action = ? AND enabled = 1', [action], 'first');
    if (!rule) return null;
    const pts = Number(rule.points || 0);
    if (!pts) return null;
    return await addPoints(env, user, pts, rule.label || fallbackReason || action, 'rule');
  } catch {
    return null;
  }
}

// =====================================================================
// 社区
// =====================================================================

function postOut(r, opts = {}) {
  return {
    id: r.id,
    authorId: r.author_id,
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

async function communityPosts(ctx) {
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
    `SELECT id, author_id, author_name, title, body, category, tags, pinned, locked, status, likes, comments, views, created_at, updated_at FROM community_posts${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  return ok({ items: rows.map((r) => postOut(r)), total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function communityCategories(ctx) {
  const { env } = ctx;
  const rows = await dsQuery(env, 'community', "SELECT category, COUNT(*) AS n FROM community_posts WHERE status = 'published' GROUP BY category ORDER BY n DESC LIMIT 20");
  return ok({ items: rows.map((r) => ({ id: r.category, count: Number(r.n || 0) })) });
}

async function communityPostCreate(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-community-post', limit: 30 });
  const body = await readJson(request, 40000);
  const title = cleanString(String(body.title || ''), 120);
  if (title.length < 2) throw new ApiError(400, '标题至少 2 个字符', 'VALIDATION');
  const content = cleanString(String(body.body || ''), 20000, { trim: false }).trim();
  if (content.length < 1) throw new ApiError(400, '正文不能为空', 'VALIDATION');
  if (content.length > 20000) throw new ApiError(400, '正文过长（上限 20000 字）', 'VALIDATION');
  const category = cleanString(String(body.category || 'general'), 30) || 'general';
  const tags = cleanList(body.tags, 6, 20);
  const id = randomId('post_');
  const now = nowSec();
  await dsQuery(
    env,
    'community',
    'INSERT INTO community_posts (id, author_id, author_name, title, body, category, tags, pinned, locked, status, likes, comments, views, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, 0, 0, ?, ?)',
    [id, auth.user.id, auth.user.username, title, content, category, JSON.stringify(tags), body.draft === true ? 'draft' : 'published', now, now],
    'run',
  );
  let points = null;
  if (body.draft !== true) points = await awardRule(env, auth.user, 'community.post', '发布帖子');
  return ok({ id, points });
}

async function communityPostDetail(ctx, id) {
  const { env, request } = ctx;
  const pid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'community', 'SELECT * FROM community_posts WHERE id = ?', [pid], 'first');
  if (!row || row.status === 'deleted') throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  const auth = await ucMaybe(ctx);
  const isOwner = auth && auth.user.id === row.author_id;
  const canSeeHidden = auth && can(auth.grant, 'community.post.view');
  if (row.status === 'hidden' && !isOwner && !canSeeHidden) throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  try {
    await dsQuery(env, 'community', 'UPDATE community_posts SET views = views + 1 WHERE id = ?', [pid], 'run');
  } catch {
    /* ignore */
  }
  const comments = await dsQuery(
    env,
    'community',
    "SELECT id, author_id, author_name, body, parent_id, likes, created_at FROM community_comments WHERE post_id = ? AND status = 'published' ORDER BY created_at ASC LIMIT 200",
    [pid],
  );
  let liked = false;
  let collected = false;
  if (auth) {
    const l = await dsQuery(env, 'community', "SELECT 1 AS x FROM community_reactions WHERE target_type = 'post' AND target_id = ? AND user_id = ? AND kind = 'like'", [pid, auth.user.id], 'first');
    liked = !!l;
    const c = await dsQuery(env, 'community', "SELECT 1 AS x FROM community_collections WHERE user_id = ? AND target_type = 'post' AND target_id = ?", [auth.user.id, pid], 'first');
    collected = !!c;
  }
  const out = postOut({ ...row, views: Number(row.views || 0) + 1 }, { full: true });
  return ok({
    item: out,
    liked,
    collected,
    mine: !!isOwner,
    canDelete: !!isOwner || (auth && can(auth.grant, 'community.post.delete.any')),
    comments: comments.map((c) => ({
      id: c.id,
      authorId: c.author_id,
      authorName: c.author_name,
      body: c.body,
      parentId: c.parent_id || null,
      likes: Number(c.likes || 0),
      createdAt: c.created_at,
      mine: !!auth && auth.user.id === c.author_id,
    })),
  });
}

async function communityPostDelete(ctx, id) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-community-del', limit: 60 });
  const pid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'community', 'SELECT id, author_id, title FROM community_posts WHERE id = ?', [pid], 'first');
  if (!row) throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  const canDelete = row.author_id === auth.user.id || can(auth.grant, 'community.post.delete.any');
  if (!canDelete) throw new ApiError(403, '只能删除自己发布的帖子', 'FORBIDDEN');
  await dsQuery(env, 'community', "UPDATE community_posts SET status = 'deleted', updated_at = ? WHERE id = ?", [nowSec(), pid], 'run');
  return ok({ id: pid, deleted: true });
}

async function communityPostLike(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-community-like', limit: 240 });
  const pid = cleanString(String(id || ''), 80);
  const post = await dsQuery(env, 'community', 'SELECT id, status FROM community_posts WHERE id = ?', [pid], 'first');
  if (!post || post.status === 'deleted') throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  const ex = await dsQuery(env, 'community', "SELECT 1 AS x FROM community_reactions WHERE target_type = 'post' AND target_id = ? AND user_id = ? AND kind = 'like'", [pid, auth.user.id], 'first');
  if (ex) {
    await dsQuery(env, 'community', "DELETE FROM community_reactions WHERE target_type = 'post' AND target_id = ? AND user_id = ? AND kind = 'like'", [pid, auth.user.id], 'run');
    await dsQuery(env, 'community', 'UPDATE community_posts SET likes = MAX(likes - 1, 0) WHERE id = ?', [pid], 'run');
  } else {
    await dsQuery(env, 'community', "INSERT OR IGNORE INTO community_reactions (target_type, target_id, user_id, kind, created_at) VALUES ('post', ?, ?, 'like', ?)", [pid, auth.user.id, nowSec()], 'run');
    await dsQuery(env, 'community', 'UPDATE community_posts SET likes = likes + 1 WHERE id = ?', [pid], 'run');
  }
  const after = await dsQuery(env, 'community', 'SELECT likes FROM community_posts WHERE id = ?', [pid], 'first');
  return ok({ liked: !ex, likes: Number((after && after.likes) || 0) });
}

async function communityPostCollect(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-community-collect', limit: 240 });
  const pid = cleanString(String(id || ''), 80);
  const post = await dsQuery(env, 'community', 'SELECT id, status FROM community_posts WHERE id = ?', [pid], 'first');
  if (!post || post.status === 'deleted') throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  const ex = await dsQuery(env, 'community', "SELECT 1 AS x FROM community_collections WHERE user_id = ? AND target_type = 'post' AND target_id = ?", [auth.user.id, pid], 'first');
  if (ex) {
    await dsQuery(env, 'community', "DELETE FROM community_collections WHERE user_id = ? AND target_type = 'post' AND target_id = ?", [auth.user.id, pid], 'run');
  } else {
    await dsQuery(env, 'community', "INSERT OR IGNORE INTO community_collections (user_id, target_type, target_id, created_at) VALUES (?, 'post', ?, ?)", [auth.user.id, pid, nowSec()], 'run');
  }
  return ok({ collected: !ex });
}

async function communityPostComment(ctx, id) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-community-comment', limit: 60 });
  const pid = cleanString(String(id || ''), 80);
  const post = await dsQuery(env, 'community', 'SELECT id, status, locked FROM community_posts WHERE id = ?', [pid], 'first');
  if (!post || post.status !== 'published') throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  if (post.locked) throw new ApiError(403, '帖子已锁定，无法评论', 'LOCKED');
  const body = await readJson(request, 12000);
  const text = cleanString(String(body.text || body.body || ''), 2000, { trim: false }).trim();
  if (!text) throw new ApiError(400, '评论内容不能为空', 'VALIDATION');
  const parentId = body.parentId ? cleanString(String(body.parentId), 80) : null;
  if (parentId) {
    const p = await dsQuery(env, 'community', 'SELECT id FROM community_comments WHERE id = ? AND post_id = ?', [parentId, pid], 'first');
    if (!p) throw new ApiError(404, '回复的评论不存在', 'NOT_FOUND');
  }
  const cid = randomId('cmt_');
  const now = nowSec();
  await dsQuery(
    env,
    'community',
    'INSERT INTO community_comments (id, post_id, author_id, author_name, body, parent_id, likes, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)',
    [cid, pid, auth.user.id, auth.user.username, text, parentId, 'published', now],
    'run',
  );
  await dsQuery(env, 'community', 'UPDATE community_posts SET comments = comments + 1, updated_at = ? WHERE id = ?', [now, pid], 'run');
  const points = await awardRule(env, auth.user, 'community.comment', '发表评论');
  return ok({ id: cid, points });
}

async function communityPostReport(ctx, id) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-community-report', limit: 30 });
  const pid = cleanString(String(id || ''), 80);
  const post = await dsQuery(env, 'community', 'SELECT id, status FROM community_posts WHERE id = ?', [pid], 'first');
  if (!post || post.status === 'deleted') throw new ApiError(404, '帖子不存在', 'NOT_FOUND');
  const body = await readJson(request, 4000);
  const reason = cleanString(String(body.reason || ''), 60);
  if (!reason) throw new ApiError(400, '请填写举报原因', 'VALIDATION');
  const detail = cleanString(String(body.detail || ''), 1000, { trim: false });
  const ex = await dsQuery(env, 'ext', "SELECT id FROM community_reports WHERE target_type = 'post' AND target_id = ? AND reporter_id = ? AND status = 'open'", [pid, auth.user.id], 'first');
  if (ex) throw new ApiError(409, '你已举报过该帖子，请等待管理员处理', 'ALREADY_REPORTED');
  const rid = randomId('rep_');
  await dsQuery(
    env,
    'ext',
    "INSERT INTO community_reports (id, target_type, target_id, reporter_id, reporter_name, reason, detail, status, created_at) VALUES (?, 'post', ?, ?, ?, ?, ?, 'open', ?)",
    [rid, pid, auth.user.id, auth.user.username, reason, detail, nowSec()],
    'run',
  );
  return ok({ id: rid });
}

async function communityMine(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const posts = await dsQuery(
    env,
    'community',
    "SELECT id, author_id, author_name, title, body, category, tags, pinned, locked, status, likes, comments, views, created_at, updated_at FROM community_posts WHERE author_id = ? AND status != 'deleted' ORDER BY created_at DESC LIMIT 50",
    [auth.user.id],
  );
  const cols = await dsQuery(
    env,
    'community',
    "SELECT p.id, p.author_id, p.author_name, p.title, p.body, p.category, p.tags, p.pinned, p.locked, p.status, p.likes, p.comments, p.views, p.created_at, p.updated_at, c.created_at AS collected_at FROM community_collections c JOIN community_posts p ON p.id = c.target_id WHERE c.user_id = ? AND c.target_type = 'post' AND p.status = 'published' ORDER BY c.created_at DESC LIMIT 50",
    [auth.user.id],
  );
  return ok({
    posts: posts.map((r) => ({ ...postOut(r), status: r.status })),
    collections: cols.map((r) => ({ ...postOut(r), collectedAt: r.collected_at })),
  });
}

async function communityTopics(ctx) {
  const { env } = ctx;
  const rows = await dsQuery(env, 'ext', "SELECT id, slug, name, description, color, icon, post_count, follower_count FROM community_topics WHERE status = 'active' ORDER BY post_count DESC, created_at ASC LIMIT 50");
  return ok({ items: rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, description: r.description || '', color: r.color || 'blue', icon: r.icon || '', postCount: Number(r.post_count || 0), followerCount: Number(r.follower_count || 0) })) });
}

async function communityEvents(ctx) {
  const { env } = ctx;
  const auth = await ucMaybe(ctx);
  const now = nowSec();
  const rows = await dsQuery(env, 'ext', "SELECT id, title, summary, cover, location, mode, starts_at, ends_at, enroll_deadline, max_enroll, enrolled, status, created_at FROM community_events WHERE status != 'draft' ORDER BY starts_at DESC LIMIT 50");
  let mineSet = new Set();
  if (auth) {
    const mine = await dsQuery(env, 'ext', 'SELECT event_id FROM community_event_enrolls WHERE user_id = ?', [auth.user.id]);
    mineSet = new Set(mine.map((r) => r.event_id));
  }
  const items = rows.map((r) => {
    const deadline = Number(r.enroll_deadline || 0);
    const max = Number(r.max_enroll || 0);
    const enrolled = Number(r.enrolled || 0);
    const openStatus = r.status === 'published';
    const deadlinePassed = !!deadline && now > deadline;
    const full = max > 0 && enrolled >= max;
    return {
      id: r.id,
      title: r.title,
      summary: r.summary || '',
      cover: r.cover || '',
      location: r.location || '',
      mode: r.mode || 'online',
      startsAt: r.starts_at,
      endsAt: r.ends_at || null,
      enrollDeadline: r.enroll_deadline || null,
      maxEnroll: max,
      enrolled,
      status: r.status,
      enrolledByMe: mineSet.has(r.id),
      canEnroll: openStatus && !deadlinePassed && !full && !mineSet.has(r.id),
    };
  });
  return ok({ items });
}

async function communityEventEnroll(ctx, id) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-event-enroll', limit: 60 });
  const eid = cleanString(String(id || ''), 80);
  const ev = await dsQuery(env, 'ext', 'SELECT * FROM community_events WHERE id = ?', [eid], 'first');
  if (!ev || ev.status === 'draft') throw new ApiError(404, '活动不存在', 'NOT_FOUND');
  if (ev.status !== 'published') throw new ApiError(400, '活动当前不可报名', 'EVENT_CLOSED');
  const now = nowSec();
  if (Number(ev.enroll_deadline || 0) && now > Number(ev.enroll_deadline)) throw new ApiError(400, '报名已截止', 'ENROLL_CLOSED');
  const max = Number(ev.max_enroll || 0);
  if (max > 0 && Number(ev.enrolled || 0) >= max) throw new ApiError(400, '报名名额已满', 'EVENT_FULL');
  const ex = await dsQuery(env, 'ext', 'SELECT 1 AS x FROM community_event_enrolls WHERE event_id = ? AND user_id = ?', [eid, auth.user.id], 'first');
  if (ex) throw new ApiError(409, '你已报名该活动', 'ALREADY_ENROLLED');
  let note = '';
  try {
    const body = await readJson(request, 2000);
    note = cleanString(String(body.note || ''), 200);
  } catch {
    note = '';
  }
  await dsQuery(env, 'ext', "INSERT OR IGNORE INTO community_event_enrolls (event_id, user_id, status, note, created_at) VALUES (?, ?, 'enrolled', ?, ?)", [eid, auth.user.id, note, now], 'run');
  await dsQuery(env, 'ext', 'UPDATE community_events SET enrolled = enrolled + 1, updated_at = ? WHERE id = ?', [now, eid], 'run');
  return ok({ enrolled: true, enrolledCount: Number(ev.enrolled || 0) + 1 });
}

async function communityEventCancel(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-event-enroll', limit: 60 });
  const eid = cleanString(String(id || ''), 80);
  const ex = await dsQuery(env, 'ext', 'SELECT 1 AS x FROM community_event_enrolls WHERE event_id = ? AND user_id = ?', [eid, auth.user.id], 'first');
  if (!ex) throw new ApiError(404, '你尚未报名该活动', 'NOT_ENROLLED');
  await dsQuery(env, 'ext', 'DELETE FROM community_event_enrolls WHERE event_id = ? AND user_id = ?', [eid, auth.user.id], 'run');
  await dsQuery(env, 'ext', 'UPDATE community_events SET enrolled = MAX(enrolled - 1, 0), updated_at = ? WHERE id = ?', [nowSec(), eid], 'run');
  return ok({ enrolled: false });
}

async function communityWorks(ctx) {
  const { env } = ctx;
  const sp = ctx.url.searchParams;
  const limit = parseIntRange(sp.get('limit'), 30, 1, 60);
  const rows = await dsQuery(env, 'ext', "SELECT id, author_id, author_name, title, summary, kind, cover, tags, likes, views, downloads, featured, created_at FROM community_works WHERE status = 'published' AND visibility = 'public' ORDER BY featured DESC, likes DESC, created_at DESC LIMIT ?", [limit]);
  return ok({
    items: rows.map((r) => ({
      id: r.id,
      authorId: r.author_id,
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

async function communityWorkCreate(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-community-work', limit: 20 });
  const body = await readJson(request, 12000);
  const title = cleanString(String(body.title || ''), 120);
  if (title.length < 2) throw new ApiError(400, '作品标题至少 2 个字符', 'VALIDATION');
  const summary = cleanString(String(body.summary || ''), 1000, { trim: false });
  const kind = ['plugin', 'theme', 'script', 'doc', 'other'].includes(body.kind) ? body.kind : 'plugin';
  const cover = cleanString(String(body.cover || ''), 300);
  if (cover && !/^https:\/\//i.test(cover)) throw new ApiError(400, '封面图必须为 https 地址', 'BAD_URL');
  const tags = cleanList(body.tags, 8, 20);
  const id = randomId('work_');
  const now = nowSec();
  await dsQuery(
    env,
    'ext',
    "INSERT INTO community_works (id, author_id, author_name, title, summary, kind, cover, asset_key, tags, visibility, status, likes, views, downloads, featured, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, 'public', 'pending', 0, 0, 0, 0, ?, ?)",
    [id, auth.user.id, auth.user.username, title, summary, kind, cover, JSON.stringify(tags), now, now],
    'run',
  );
  return ok({ id, status: 'pending' });
}

async function communityCreatorGet(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const rows = await dsQuery(env, 'ext', 'SELECT id, field, intro, portfolio, status, note, reviewed_at, created_at FROM community_creator_apps WHERE user_id = ? ORDER BY created_at DESC LIMIT 5', [auth.user.id]);
  return ok({
    items: rows.map((r) => ({
      id: r.id,
      field: r.field || '',
      intro: r.intro || '',
      portfolio: safeJson(r.portfolio, []),
      status: r.status,
      note: r.note || '',
      reviewedAt: r.reviewed_at || null,
      createdAt: r.created_at,
    })),
    isCreator: rows.some((r) => r.status === 'approved'),
  });
}

async function communityCreatorApply(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-creator-apply', limit: 10 });
  const body = await readJson(request, 12000);
  const field = cleanString(String(body.field || ''), 60);
  if (!field) throw new ApiError(400, '请填写创作领域', 'VALIDATION');
  const intro = cleanString(String(body.intro || ''), 2000, { trim: false });
  if (intro.length < 10) throw new ApiError(400, '请至少用 10 个字介绍你的创作方向与经历', 'VALIDATION');
  const portfolio = cleanList(body.portfolio, 10, 300).filter((u) => /^https:\/\//i.test(u));
  const pending = await dsQuery(env, 'ext', "SELECT id FROM community_creator_apps WHERE user_id = ? AND status = 'pending'", [auth.user.id], 'first');
  if (pending) throw new ApiError(409, '你已有一份待审核的创作者申请，请耐心等待', 'APPLICATION_PENDING');
  const id = randomId('cra_');
  await dsQuery(
    env,
    'ext',
    "INSERT INTO community_creator_apps (id, user_id, username, field, intro, portfolio, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)",
    [id, auth.user.id, auth.user.username, field, intro, JSON.stringify(portfolio), nowSec()],
    'run',
  );
  return ok({ id, status: 'pending' });
}

async function communityPolls(ctx) {
  const { env } = ctx;
  const auth = await ucMaybe(ctx);
  const now = nowSec();
  const rows = await dsQuery(env, 'ext', "SELECT * FROM community_polls WHERE status = 'open' ORDER BY created_at DESC LIMIT 30");
  const items = [];
  for (const r of rows) {
    if (r.closes_at && now > Number(r.closes_at)) continue;
    const options = safeJson(r.options, []);
    const votes = safeJson(r.votes, []);
    const counts = options.map((_, i) => (Array.isArray(votes[i]) ? votes[i].length : 0));
    let myVote = -1;
    if (auth) {
      for (let i = 0; i < votes.length; i++) {
        if (Array.isArray(votes[i]) && votes[i].includes(auth.user.id)) myVote = i;
      }
    }
    items.push({
      id: r.id,
      postId: r.post_id || '',
      question: r.question,
      options,
      counts,
      total: counts.reduce((a, b) => a + b, 0),
      multiple: !!r.multiple,
      closesAt: r.closes_at || null,
      myVote,
    });
  }
  return ok({ items });
}

async function communityPollVote(ctx, id) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-poll-vote', limit: 120 });
  const pollId = cleanString(String(id || ''), 80);
  const poll = await dsQuery(env, 'ext', 'SELECT * FROM community_polls WHERE id = ?', [pollId], 'first');
  if (!poll || poll.status !== 'open') throw new ApiError(404, '投票不存在或已结束', 'NOT_FOUND');
  if (poll.closes_at && nowSec() > Number(poll.closes_at)) throw new ApiError(400, '投票已截止', 'POLL_CLOSED');
  const body = await readJson(request, 2000);
  const options = safeJson(poll.options, []);
  const option = Number(body.option);
  if (!Number.isInteger(option) || option < 0 || option >= options.length) throw new ApiError(400, '选项无效', 'BAD_OPTION');
  const votes = safeJson(poll.votes, []).map((v) => (Array.isArray(v) ? v : []));
  while (votes.length < options.length) votes.push([]);
  for (const arr of votes) {
    if (arr.includes(auth.user.id)) throw new ApiError(409, '你已参与该投票', 'ALREADY_VOTED');
  }
  votes[option].push(auth.user.id);
  await dsQuery(env, 'ext', 'UPDATE community_polls SET votes = ? WHERE id = ?', [JSON.stringify(votes), pollId], 'run');
  const counts = votes.map((v) => v.length);
  return ok({ counts, total: counts.reduce((a, b) => a + b, 0), myVote: option });
}

// =====================================================================
// 帮助文档
// =====================================================================

async function docsList(ctx) {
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
    `SELECT id, title, slug, category, summary, tags, pinned, author, views, created_at, updated_at, published_at FROM docs_articles${whereSql} ORDER BY pinned DESC, sort ASC, updated_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  const cats = await dsQuery(env, 'modules', "SELECT category, COUNT(*) AS n FROM docs_articles WHERE status = 'published' GROUP BY category ORDER BY n DESC LIMIT 20");
  return ok({
    items: rows.map((r) => ({ id: r.id, title: r.title, slug: r.slug || '', category: r.category, summary: r.summary || '', tags: safeJson(r.tags, []), pinned: !!r.pinned, author: r.author || '', views: Number(r.views || 0), updatedAt: r.updated_at, publishedAt: r.published_at || null })),
    categories: cats.map((c) => ({ id: c.category, count: Number(c.n || 0) })),
    total: Number((totalRow && totalRow.n) || 0),
    page,
    limit,
  });
}

async function docsDetail(ctx, key) {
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

// =====================================================================
// 积分与激励
// =====================================================================

function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function weekKey(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function claimKeyFor(kind, now = new Date()) {
  if (kind === 'daily') return dayKey(now);
  if (kind === 'weekly') return weekKey(now);
  return 'once';
}

function taskOut(r, claims) {
  const key = claimKeyFor(r.kind || 'daily');
  const claimed = claims.has(`${r.id}|${key}`);
  return {
    id: r.id,
    title: r.title,
    description: r.description || '',
    kind: r.kind || 'daily',
    rewardPoints: Number(r.reward_points || 0),
    rewardExp: Number(r.reward_exp || 0),
    sort: Number(r.sort || 0),
    claimed,
    claimKey: key,
    canClaim: !claimed,
  };
}

async function pointsMe(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const user = await ensurePointUser(env, auth.user);
  const [tasks, shop, logs, rules, claimsRows, rank] = await Promise.all([
    dsQuery(env, 'modules', "SELECT * FROM game_tasks WHERE status = 'active' ORDER BY sort ASC, created_at DESC LIMIT 60"),
    dsQuery(env, 'modules', "SELECT * FROM game_shop_items WHERE status = 'on' ORDER BY sort ASC, created_at DESC LIMIT 60"),
    dsQuery(env, 'modules', 'SELECT id, delta, balance_after, reason, actor, created_at FROM game_point_logs WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30', [auth.user.id]),
    dsQuery(env, 'modules', 'SELECT action, label, points FROM game_point_rules WHERE enabled = 1 ORDER BY action ASC LIMIT 40'),
    dsQuery(env, 'modules', 'SELECT task_id, claim_key FROM game_task_claims WHERE user_id = ?', [auth.user.id]),
    pointRank(env, user.points),
  ]);
  const claims = new Set(claimsRows.map((c) => `${c.task_id}|${c.claim_key}`));
  const pts = Number(user.points || 0);
  return ok({
    points: pts,
    exp: Number(user.exp || 0),
    rank,
    tasks: tasks.map((t) => taskOut(t, claims)),
    shop: shop.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description || '',
      costPoints: Number(s.cost_points || 0),
      stock: Number(s.stock ?? -1),
      icon: s.icon || '',
      canAfford: pts >= Number(s.cost_points || 0),
      soldOut: Number(s.stock ?? -1) === 0,
    })),
    logs: logs.map((l) => ({ id: l.id, delta: Number(l.delta || 0), balanceAfter: Number(l.balance_after || 0), reason: l.reason || '', actor: l.actor || '', createdAt: l.created_at })),
    rules: rules.map((r) => ({ action: r.action, label: r.label || r.action, points: Number(r.points || 0) })),
  });
}

async function pointsClaimTask(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-points-claim', limit: 120 });
  const tid = cleanString(String(id || ''), 80);
  const task = await dsQuery(env, 'modules', "SELECT * FROM game_tasks WHERE id = ? AND status = 'active'", [tid], 'first');
  if (!task) throw new ApiError(404, '任务不存在或已下线', 'NOT_FOUND');
  const key = claimKeyFor(task.kind || 'daily');
  const now = nowSec();
  const meta = await dsQuery(
    env,
    'modules',
    'INSERT OR IGNORE INTO game_task_claims (user_id, task_id, claim_key, created_at) VALUES (?, ?, ?, ?)',
    [auth.user.id, tid, key, now],
    'run',
  );
  if (!meta || Number(meta.changes || 0) === 0) {
    const msg = task.kind === 'daily' ? '今日已领取过该任务奖励' : task.kind === 'weekly' ? '本周已领取过该任务奖励' : '该任务奖励已领取过';
    throw new ApiError(409, msg, 'ALREADY_CLAIMED');
  }
  await ensurePointUser(env, auth.user);
  const rewardPoints = Number(task.reward_points || 0);
  const rewardExp = Number(task.reward_exp || 0);
  let balance = null;
  if (rewardPoints) balance = await addPoints(env, auth.user, rewardPoints, `任务奖励：${task.title}`, 'task');
  else {
    const row = await dsQuery(env, 'modules', 'SELECT points FROM game_user_points WHERE user_id = ?', [auth.user.id], 'first');
    balance = Number((row && row.points) || 0);
  }
  if (rewardExp) {
    await dsQuery(env, 'modules', 'UPDATE game_user_points SET exp = exp + ?, updated_at = ? WHERE user_id = ?', [rewardExp, now, auth.user.id], 'run');
  }
  return ok({ taskId: tid, claimKey: key, rewardPoints, rewardExp, points: balance });
}

async function pointsRedeem(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-points-redeem', limit: 60 });
  const sid = cleanString(String(id || ''), 80);
  const item = await dsQuery(env, 'modules', "SELECT * FROM game_shop_items WHERE id = ? AND status = 'on'", [sid], 'first');
  if (!item) throw new ApiError(404, '商品不存在或已下架', 'NOT_FOUND');
  const cost = Number(item.cost_points || 0);
  const stock = Number(item.stock ?? -1);
  if (stock === 0) throw new ApiError(400, '商品库存不足', 'OUT_OF_STOCK');
  const user = await ensurePointUser(env, auth.user);
  if (Number(user.points || 0) < cost) throw new ApiError(400, `积分不足，需要 ${cost} 积分`, 'INSUFFICIENT_POINTS');
  const now = nowSec();
  // 扣分时带条件，防并发超扣
  const deduct = await dsQuery(env, 'modules', 'UPDATE game_user_points SET points = points - ?, updated_at = ? WHERE user_id = ? AND points >= ?', [cost, now, auth.user.id, cost], 'run');
  if (!deduct || Number(deduct.changes || 0) === 0) throw new ApiError(400, '积分不足', 'INSUFFICIENT_POINTS');
  if (stock > 0) {
    const stockUpd = await dsQuery(env, 'modules', 'UPDATE game_shop_items SET stock = stock - 1, updated_at = ? WHERE id = ? AND stock > 0', [now, sid], 'run');
    if (!stockUpd || Number(stockUpd.changes || 0) === 0) {
      // 回滚积分
      await dsQuery(env, 'modules', 'UPDATE game_user_points SET points = points + ?, updated_at = ? WHERE user_id = ?', [cost, now, auth.user.id], 'run');
      throw new ApiError(400, '商品库存不足', 'OUT_OF_STOCK');
    }
  }
  const after = await dsQuery(env, 'modules', 'SELECT points FROM game_user_points WHERE user_id = ?', [auth.user.id], 'first');
  const balance = Number((after && after.points) || 0);
  const oid = randomId('shop_ord_');
  await dsQuery(
    env,
    'modules',
    "INSERT INTO game_shop_orders (id, user_id, username, item_id, item_name, cost_points, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)",
    [oid, auth.user.id, auth.user.username, sid, item.name, cost, now],
    'run',
  );
  await dsQuery(
    env,
    'modules',
    'INSERT INTO game_point_logs (id, user_id, username, delta, balance_after, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [randomId('plog_'), auth.user.id, auth.user.username, -cost, balance, `兑换商品：${item.name}`.slice(0, 120), 'shop', now],
    'run',
  );
  return ok({ orderId: oid, itemId: sid, itemName: item.name, costPoints: cost, points: balance });
}

async function pointsLeaderboard(ctx) {
  const { env } = ctx;
  const limit = parseIntRange(ctx.url.searchParams.get('limit'), 20, 1, 50);
  const rows = await dsQuery(env, 'modules', 'SELECT username, points, exp FROM game_user_points ORDER BY points DESC, exp DESC, updated_at ASC LIMIT ?', [limit]);
  let me = null;
  const auth = await ucMaybe(ctx);
  if (auth) {
    const row = await dsQuery(env, 'modules', 'SELECT username, points, exp FROM game_user_points WHERE user_id = ?', [auth.user.id], 'first');
    if (row) me = { username: row.username || auth.user.username, points: Number(row.points || 0), exp: Number(row.exp || 0), rank: await pointRank(env, row.points) };
  }
  return ok({ items: rows.map((r, i) => ({ rank: i + 1, username: r.username, points: Number(r.points || 0), exp: Number(r.exp || 0) })), me });
}

// =====================================================================
// 通知中心
// =====================================================================

async function notificationsList(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 200);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 50);
  const rows = await dsQuery(
    env,
    'modules',
    'SELECT i.id, i.message_id, i.user_id, i.title, i.body, i.read_at, i.created_at, r.read_at AS user_read_at FROM notify_inbox i LEFT JOIN notify_user_reads r ON r.inbox_id = i.id AND r.user_id = ? WHERE i.user_id IN (?, ?) ORDER BY i.created_at DESC LIMIT ? OFFSET ?',
    [auth.user.id, auth.user.id, '*', limit, (page - 1) * limit],
  );
  const totalRow = await dsQuery(env, 'modules', "SELECT COUNT(*) AS n FROM notify_inbox WHERE user_id IN (?, '*')", [auth.user.id], 'first');
  const unreadRow = await dsQuery(
    env,
    'modules',
    "SELECT COUNT(*) AS n FROM notify_inbox i LEFT JOIN notify_user_reads r ON r.inbox_id = i.id AND r.user_id = ? WHERE i.user_id IN (?, '*') AND i.read_at IS NULL AND r.read_at IS NULL",
    [auth.user.id, auth.user.id],
    'first',
  );
  return ok({
    items: rows.map((r) => ({
      id: r.id,
      messageId: r.message_id || '',
      title: r.title || '',
      body: r.body || '',
      broadcast: r.user_id === '*',
      readAt: r.user_read_at || r.read_at || null,
      createdAt: r.created_at,
    })),
    total: Number((totalRow && totalRow.n) || 0),
    unread: Number((unreadRow && unreadRow.n) || 0),
    page,
    limit,
  });
}

async function notificationRead(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-notify-read', limit: 600 });
  const nid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', "SELECT id FROM notify_inbox WHERE id = ? AND user_id IN (?, '*')", [nid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, '通知不存在', 'NOT_FOUND');
  await dsQuery(env, 'modules', 'INSERT OR IGNORE INTO notify_user_reads (user_id, inbox_id, read_at) VALUES (?, ?, ?)', [auth.user.id, nid, nowSec()], 'run');
  return ok({ id: nid, read: true });
}

async function notificationsReadAll(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-notify-read', limit: 600 });
  const rows = await dsQuery(
    env,
    'modules',
    "SELECT i.id FROM notify_inbox i LEFT JOIN notify_user_reads r ON r.inbox_id = i.id AND r.user_id = ? WHERE i.user_id IN (?, '*') AND i.read_at IS NULL AND r.read_at IS NULL LIMIT 300",
    [auth.user.id, auth.user.id],
  );
  const now = nowSec();
  let marked = 0;
  for (const r of rows) {
    const meta = await dsQuery(env, 'modules', 'INSERT OR IGNORE INTO notify_user_reads (user_id, inbox_id, read_at) VALUES (?, ?, ?)', [auth.user.id, r.id, now], 'run');
    if (meta && Number(meta.changes || 0) > 0) marked++;
  }
  return ok({ marked });
}

// =====================================================================
// 客服工单
// =====================================================================

const TICKET_CATEGORIES = ['general', 'account', 'plugin', 'community', 'bug', 'other'];

function ticketOut(r, replyCount) {
  return {
    id: r.id,
    subject: r.subject,
    body: r.body || '',
    category: r.category || 'general',
    priority: r.priority || 'normal',
    status: r.status || 'open',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastReplyAt: r.last_reply_at || null,
    replyCount: replyCount === undefined ? undefined : Number(replyCount || 0),
  };
}

async function supportMyTickets(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const sp = ctx.url.searchParams;
  const page = parseIntRange(sp.get('page'), 1, 1, 200);
  const limit = parseIntRange(sp.get('limit'), 20, 1, 50);
  const totalRow = await dsQuery(env, 'modules', 'SELECT COUNT(*) AS n FROM support_tickets WHERE user_id = ?', [auth.user.id], 'first');
  const rows = await dsQuery(
    env,
    'modules',
    'SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?',
    [auth.user.id, limit, (page - 1) * limit],
  );
  const items = [];
  for (const r of rows) {
    const c = await dsQuery(env, 'modules', 'SELECT COUNT(*) AS n FROM support_ticket_replies WHERE ticket_id = ? AND internal = 0', [r.id], 'first');
    items.push(ticketOut(r, Number((c && c.n) || 0)));
  }
  return ok({ items, total: Number((totalRow && totalRow.n) || 0), page, limit });
}

async function supportTicketCreate(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-support-ticket', limit: 20 });
  const body = await readJson(request, 20000);
  const subject = cleanString(String(body.subject || ''), 160);
  if (subject.length < 4) throw new ApiError(400, '工单标题至少 4 个字符', 'VALIDATION');
  const content = cleanString(String(body.body || ''), 8000, { trim: false }).trim();
  if (content.length < 5) throw new ApiError(400, '问题描述至少 5 个字符', 'VALIDATION');
  const openCount = await dsCount(env, 'modules', 'support_tickets', "user_id = ? AND status IN ('open','pending')", [auth.user.id]);
  if (openCount >= 10) throw new ApiError(400, '你已有 10 个处理中的工单，请先等待处理或关闭后再提交', 'TOO_MANY_TICKETS');
  const category = TICKET_CATEGORIES.includes(body.category) ? body.category : 'general';
  const id = randomId('tkt_');
  const now = nowSec();
  await dsQuery(
    env,
    'modules',
    "INSERT INTO support_tickets (id, user_id, username, subject, body, category, priority, status, assignee, tags, created_at, updated_at, last_reply_at) VALUES (?, ?, ?, ?, ?, ?, 'normal', 'open', '', '[]', ?, ?, ?)",
    [id, auth.user.id, auth.user.username, subject, content, category, now, now, now],
    'run',
  );
  return ok({ id });
}

async function supportTicketDetail(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const tid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM support_tickets WHERE id = ? AND user_id = ?', [tid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, '工单不存在', 'NOT_FOUND');
  const replies = await dsQuery(env, 'modules', 'SELECT id, author, author_name, body, created_at FROM support_ticket_replies WHERE ticket_id = ? AND internal = 0 ORDER BY created_at ASC LIMIT 200', [tid]);
  return ok({
    item: ticketOut(row, replies.length),
    replies: replies.map((r) => ({
      id: r.id,
      authorName: r.author_name || (r.author === 'admin' ? '管理员' : '客服'),
      body: r.body || '',
      createdAt: r.created_at,
      mine: r.author === auth.user.id,
    })),
  });
}

async function supportTicketReply(ctx, id) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-support-reply', limit: 60 });
  const tid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', 'SELECT id, status FROM support_tickets WHERE id = ? AND user_id = ?', [tid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, '工单不存在', 'NOT_FOUND');
  const body = await readJson(request, 12000);
  const text = cleanString(String(body.body || ''), 4000, { trim: false }).trim();
  if (!text) throw new ApiError(400, '回复内容不能为空', 'VALIDATION');
  const now = nowSec();
  const rid = randomId('trep_');
  await dsQuery(
    env,
    'modules',
    'INSERT INTO support_ticket_replies (id, ticket_id, author, author_name, body, internal, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    [rid, tid, auth.user.id, auth.user.username, text, now],
    'run',
  );
  await dsQuery(
    env,
    'modules',
    "UPDATE support_tickets SET status = CASE WHEN status IN ('resolved','closed') THEN 'open' ELSE status END, updated_at = ?, last_reply_at = ? WHERE id = ?",
    [now, now, tid],
    'run',
  );
  return ok({ id: rid });
}

async function supportTicketClose(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-support-reply', limit: 60 });
  const tid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', 'SELECT id, status FROM support_tickets WHERE id = ? AND user_id = ?', [tid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, '工单不存在', 'NOT_FOUND');
  if (row.status === 'closed') return ok({ id: tid, status: 'closed' });
  await dsQuery(env, 'modules', "UPDATE support_tickets SET status = 'closed', updated_at = ? WHERE id = ?", [nowSec(), tid], 'run');
  return ok({ id: tid, status: 'closed' });
}

// =====================================================================
// 开放平台（应用 / Webhook / API Key / CLI 令牌）
// =====================================================================

function appOut(r) {
  return {
    id: r.id,
    name: r.name,
    description: r.description || '',
    owner: r.owner || '',
    clientId: r.client_id || '',
    clientSecret: r.client_secret || '',
    redirectUri: r.redirect_uri || '',
    scopes: safeJson(r.scopes, []),
    status: r.status || 'active',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function webhookOut(r) {
  return {
    id: r.id,
    appId: r.app_id || '',
    name: r.name,
    url: r.url,
    events: safeJson(r.events, []),
    secret: r.secret || '',
    status: r.status || 'active',
    lastStatus: Number(r.last_status || 0),
    lastAt: r.last_at || null,
    createdAt: r.created_at,
  };
}

function keyOut(r) {
  return { id: r.id, name: r.name, prefix: r.prefix || '', secret: r.secret || '', scopes: safeJson(r.scopes, []), status: r.status || 'active', lastUsedAt: r.last_used_at || null, createdAt: r.created_at };
}

function tokenOut(r) {
  return { id: r.id, name: r.name, kind: r.kind || 'cli', prefix: r.prefix || '', token: r.token || '', scopes: safeJson(r.scopes, []), status: r.status || 'active', lastUsedAt: r.last_used_at || null, createdAt: r.created_at };
}

async function openOverview(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const [apps, webhooks, keys, tokens] = await Promise.all([
    dsCount(env, 'modules', 'integration_apps', 'user_id = ?', [auth.user.id]),
    dsCount(env, 'modules', 'integration_webhooks', 'user_id = ?', [auth.user.id]),
    dsCount(env, 'modules', 'integration_api_keys', "user_id = ? AND status = 'active'", [auth.user.id]),
    dsCount(env, 'modules', 'developer_tokens', "user_id = ? AND status = 'active'", [auth.user.id]),
  ]);
  return ok({ apps, webhooks, keys, tokens });
}

async function openAppsList(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const rows = await dsQuery(env, 'modules', 'SELECT * FROM integration_apps WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [auth.user.id]);
  return ok({ items: rows.map(appOut) });
}

async function openAppsCreate(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-open-app', limit: 20 });
  const body = await readJson(request, 12000);
  const name = cleanString(String(body.name || ''), 80);
  if (name.length < 2) throw new ApiError(400, '应用名称至少 2 个字符', 'VALIDATION');
  const description = cleanString(String(body.description || ''), 500, { trim: false });
  const redirectUri = validateHttpsUrl(String(body.redirectUri || body.redirect_uri || ''), { optional: true });
  const scopes = cleanList(body.scopes, 20, 40);
  const count = await dsCount(env, 'modules', 'integration_apps', 'user_id = ?', [auth.user.id]);
  if (count >= 20) throw new ApiError(400, '每个账号最多创建 20 个应用', 'LIMIT_REACHED');
  const id = randomId('app_');
  const now = nowSec();
  const clientId = 'vm_' + randomToken(10);
  const clientSecret = 'vms_' + randomToken(20);
  await dsQuery(
    env,
    'modules',
    "INSERT INTO integration_apps (id, name, description, owner, client_id, client_secret, redirect_uri, scopes, status, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
    [id, name, description, auth.user.username, clientId, clientSecret, redirectUri, JSON.stringify(scopes), auth.user.id, now, now],
    'run',
  );
  return ok({ id, clientId, clientSecret });
}

async function openAppOwned(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true });
  const aid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM integration_apps WHERE id = ? AND user_id = ?', [aid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, '应用不存在', 'NOT_FOUND');
  return { auth, row };
}

async function openAppRotate(ctx, id) {
  const { env } = ctx;
  const { row } = await openAppOwned(ctx, id);
  const secret = 'vms_' + randomToken(20);
  await dsQuery(env, 'modules', 'UPDATE integration_apps SET client_secret = ?, updated_at = ? WHERE id = ?', [secret, nowSec(), row.id], 'run');
  return ok({ id: row.id, clientSecret: secret });
}

async function openAppDelete(ctx, id) {
  const { env } = ctx;
  const { row } = await openAppOwned(ctx, id);
  await dsQuery(env, 'modules', 'DELETE FROM integration_webhooks WHERE app_id = ? AND user_id = ?', [row.id, row.user_id], 'run');
  await dsQuery(env, 'modules', 'DELETE FROM integration_apps WHERE id = ? AND user_id = ?', [row.id, row.user_id], 'run');
  return ok({ id: row.id, deleted: true });
}

async function openWebhooksList(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const rows = await dsQuery(env, 'modules', 'SELECT * FROM integration_webhooks WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [auth.user.id]);
  return ok({ items: rows.map(webhookOut) });
}

async function openWebhookCreate(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-open-webhook', limit: 30 });
  const body = await readJson(request, 8000);
  const name = cleanString(String(body.name || ''), 80);
  if (name.length < 2) throw new ApiError(400, 'Webhook 名称至少 2 个字符', 'VALIDATION');
  const url = validateHttpsUrl(String(body.url || ''), { optional: false });
  const events = cleanList(body.events, 20, 40);
  const appId = cleanString(String(body.appId || body.app_id || ''), 80);
  if (appId) {
    const app = await dsQuery(env, 'modules', 'SELECT id FROM integration_apps WHERE id = ? AND user_id = ?', [appId, auth.user.id], 'first');
    if (!app) throw new ApiError(404, '绑定的应用不存在', 'NOT_FOUND');
  }
  const count = await dsCount(env, 'modules', 'integration_webhooks', 'user_id = ?', [auth.user.id]);
  if (count >= 30) throw new ApiError(400, '每个账号最多创建 30 个 Webhook', 'LIMIT_REACHED');
  const id = randomId('wh_');
  const secret = 'whsec_' + randomToken(16);
  await dsQuery(
    env,
    'modules',
    "INSERT INTO integration_webhooks (id, app_id, name, url, events, secret, status, last_status, last_at, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', 0, NULL, ?, ?)",
    [id, appId, name, url, JSON.stringify(events), secret, auth.user.id, nowSec()],
    'run',
  );
  return ok({ id, secret });
}

async function openWebhookOwned(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true });
  const wid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM integration_webhooks WHERE id = ? AND user_id = ?', [wid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, 'Webhook 不存在', 'NOT_FOUND');
  return { auth, row };
}

async function openWebhookTest(ctx, id) {
  const { env } = ctx;
  const { row } = await openWebhookOwned(ctx, id);
  const payload = { event: 'webhook.test', at: nowSec(), webhook: { id: row.id, name: row.name }, sample: { ok: true, message: 'VaIMod Webhook 测试事件' } };
  let delivered = false;
  let status = 0;
  let error = '';
  let ms = 0;
  const started = Date.now();
  try {
    const res = await fetch(row.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vaimod-event': 'webhook.test', 'user-agent': 'VaIMod-Webhook/1.0' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    status = res.status;
    delivered = res.ok;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (e) {
    error = String((e && e.message) || e).slice(0, 160);
  }
  ms = Date.now() - started;
  await dsQuery(env, 'modules', 'UPDATE integration_webhooks SET last_status = ?, last_at = ? WHERE id = ?', [status, nowSec(), row.id], 'run');
  return ok({ id: row.id, delivered, status, ms, error });
}

async function openWebhookDelete(ctx, id) {
  const { env } = ctx;
  const { row } = await openWebhookOwned(ctx, id);
  await dsQuery(env, 'modules', 'DELETE FROM integration_webhooks WHERE id = ? AND user_id = ?', [row.id, row.user_id], 'run');
  return ok({ id: row.id, deleted: true });
}

async function openKeysList(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const rows = await dsQuery(env, 'modules', 'SELECT * FROM integration_api_keys WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [auth.user.id]);
  return ok({ items: rows.map(keyOut) });
}

async function openKeyCreate(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-open-key', limit: 30 });
  const body = await readJson(request, 6000);
  const name = cleanString(String(body.name || ''), 80);
  if (name.length < 2) throw new ApiError(400, 'Key 名称至少 2 个字符', 'VALIDATION');
  const scopes = cleanList(body.scopes, 20, 40);
  const count = await dsCount(env, 'modules', 'integration_api_keys', "user_id = ? AND status = 'active'", [auth.user.id]);
  if (count >= 20) throw new ApiError(400, '每个账号最多保留 20 个有效 API Key', 'LIMIT_REACHED');
  const id = randomId('key_');
  const prefix = 'vmk_' + randomToken(4);
  const secret = 'vmk_' + randomToken(20);
  await dsQuery(
    env,
    'modules',
    "INSERT INTO integration_api_keys (id, name, prefix, secret, scopes, status, last_used_at, user_id, created_at) VALUES (?, ?, ?, ?, ?, 'active', NULL, ?, ?)",
    [id, name, prefix, secret, JSON.stringify(scopes), auth.user.id, nowSec()],
    'run',
  );
  return ok({ id, prefix, secret });
}

async function openKeyOwned(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true });
  const kid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM integration_api_keys WHERE id = ? AND user_id = ?', [kid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, 'API Key 不存在', 'NOT_FOUND');
  return { auth, row };
}

async function openKeyRotate(ctx, id) {
  const { env } = ctx;
  const { row } = await openKeyOwned(ctx, id);
  if (row.status !== 'active') throw new ApiError(400, '已吊销的 Key 不能轮换', 'KEY_REVOKED');
  const secret = 'vmk_' + randomToken(20);
  const prefix = 'vmk_' + randomToken(4);
  await dsQuery(env, 'modules', "UPDATE integration_api_keys SET secret = ?, prefix = ?, status = 'active' WHERE id = ?", [secret, prefix, row.id], 'run');
  return ok({ id: row.id, prefix, secret });
}

async function openKeyRevoke(ctx, id) {
  const { env } = ctx;
  const { row } = await openKeyOwned(ctx, id);
  await dsQuery(env, 'modules', "UPDATE integration_api_keys SET status = 'revoked' WHERE id = ?", [row.id], 'run');
  return ok({ id: row.id, status: 'revoked' });
}

async function openKeyDelete(ctx, id) {
  const { env } = ctx;
  const { row } = await openKeyOwned(ctx, id);
  await dsQuery(env, 'modules', 'DELETE FROM integration_api_keys WHERE id = ? AND user_id = ?', [row.id, row.user_id], 'run');
  return ok({ id: row.id, deleted: true });
}

async function openTokensList(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const rows = await dsQuery(env, 'modules', 'SELECT * FROM developer_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [auth.user.id]);
  return ok({ items: rows.map(tokenOut) });
}

async function openTokenCreate(ctx) {
  const { env, request } = ctx;
  const auth = await ucUser(ctx, { write: true, bucket: 'uc-open-token', limit: 30 });
  const body = await readJson(request, 6000);
  const name = cleanString(String(body.name || ''), 80);
  if (name.length < 2) throw new ApiError(400, '令牌名称至少 2 个字符', 'VALIDATION');
  const kind = body.kind === 'api' ? 'api' : 'cli';
  const scopes = cleanList(body.scopes, 20, 40);
  const count = await dsCount(env, 'modules', 'developer_tokens', "user_id = ? AND status = 'active' AND kind = ?", [auth.user.id, kind]);
  if (count >= 20) throw new ApiError(400, '每个账号最多保留 20 个有效令牌', 'LIMIT_REACHED');
  const id = randomId('dev_');
  const pfx = kind === 'cli' ? 'vmcli_' : 'vmdk_';
  const prefix = pfx + randomToken(3);
  const token = pfx + randomToken(20);
  await dsQuery(
    env,
    'modules',
    "INSERT INTO developer_tokens (id, name, kind, prefix, token, scopes, status, last_used_at, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?)",
    [id, name, kind, prefix, token, JSON.stringify(scopes), auth.user.id, nowSec()],
    'run',
  );
  return ok({ id, kind, prefix, token });
}

async function openTokenOwned(ctx, id) {
  const { env } = ctx;
  const auth = await ucUser(ctx, { write: true });
  const tid = cleanString(String(id || ''), 80);
  const row = await dsQuery(env, 'modules', 'SELECT * FROM developer_tokens WHERE id = ? AND user_id = ?', [tid, auth.user.id], 'first');
  if (!row) throw new ApiError(404, '令牌不存在', 'NOT_FOUND');
  return { auth, row };
}

async function openTokenRevoke(ctx, id) {
  const { env } = ctx;
  const { row } = await openTokenOwned(ctx, id);
  await dsQuery(env, 'modules', "UPDATE developer_tokens SET status = 'revoked' WHERE id = ?", [row.id], 'run');
  return ok({ id: row.id, status: 'revoked' });
}

async function openTokenDelete(ctx, id) {
  const { env } = ctx;
  const { row } = await openTokenOwned(ctx, id);
  await dsQuery(env, 'modules', 'DELETE FROM developer_tokens WHERE id = ? AND user_id = ?', [row.id, row.user_id], 'run');
  return ok({ id: row.id, deleted: true });
}

// =====================================================================
// 用户中心概览（页面头部汇总）
// =====================================================================

async function ucOverview(ctx) {
  const { env } = ctx;
  const auth = await ucUser(ctx);
  const uid = auth.user.id;
  const [pt, unread, tickets, posts, creator] = await Promise.all([
    dsQuery(env, 'modules', 'SELECT points, exp FROM game_user_points WHERE user_id = ?', [uid], 'first'),
    dsQuery(env, 'modules', "SELECT COUNT(*) AS n FROM notify_inbox i LEFT JOIN notify_user_reads r ON r.inbox_id = i.id AND r.user_id = ? WHERE i.user_id IN (?, '*') AND i.read_at IS NULL AND r.read_at IS NULL", [uid, uid], 'first'),
    dsCount(env, 'modules', 'support_tickets', "user_id = ? AND status IN ('open','pending')", [uid]),
    dsCount(env, 'community', 'community_posts', "author_id = ? AND status != 'deleted'", [uid]),
    dsQuery(env, 'ext', "SELECT status FROM community_creator_apps WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", [uid], 'first'),
  ]);
  const points = Number((pt && pt.points) || 0);
  return ok({
    user: { id: uid, username: auth.user.username, displayName: auth.user.display_name || auth.user.username, role: auth.user.role },
    points,
    exp: Number((pt && pt.exp) || 0),
    rank: await pointRank(env, points),
    unread: Number((unread && unread.n) || 0),
    openTickets: Number(tickets || 0),
    myPosts: Number(posts || 0),
    creatorStatus: (creator && creator.status) || '',
  });
}

// =====================================================================
// 分发
// =====================================================================

export async function handleUserModules(ctx, rest, method) {
  const [head, a, b, c] = rest;
  if (!head) throw new ApiError(404, '接口不存在', 'NOT_FOUND');

  if (head === 'overview' && !a) {
    if (method !== 'GET') throw new ApiError(405, '方法不允许', 'METHOD_NOT_ALLOWED');
    return ucOverview(ctx);
  }

  if (head === 'community') {
    if (method === 'GET' && a === 'posts' && !b) return communityPosts(ctx);
    if (method === 'POST' && a === 'posts' && !b) return communityPostCreate(ctx);
    if (method === 'GET' && a === 'posts' && b && !c) return communityPostDetail(ctx, b);
    if (method === 'DELETE' && a === 'posts' && b && !c) return communityPostDelete(ctx, b);
    if (method === 'POST' && a === 'posts' && b && c === 'like') return communityPostLike(ctx, b);
    if (method === 'POST' && a === 'posts' && b && c === 'collect') return communityPostCollect(ctx, b);
    if (method === 'POST' && a === 'posts' && b && c === 'comments') return communityPostComment(ctx, b);
    if (method === 'POST' && a === 'posts' && b && c === 'report') return communityPostReport(ctx, b);
    if (method === 'GET' && a === 'categories' && !b) return communityCategories(ctx);
    if (method === 'GET' && a === 'mine' && !b) return communityMine(ctx);
    if (method === 'GET' && a === 'topics' && !b) return communityTopics(ctx);
    if (method === 'GET' && a === 'events' && !b) return communityEvents(ctx);
    if (method === 'POST' && a === 'events' && b && c === 'enroll') return communityEventEnroll(ctx, b);
    if (method === 'DELETE' && a === 'events' && b && c === 'enroll') return communityEventCancel(ctx, b);
    if (method === 'GET' && a === 'works' && !b) return communityWorks(ctx);
    if (method === 'POST' && a === 'works' && !b) return communityWorkCreate(ctx);
    if (method === 'GET' && a === 'creator-app' && !b) return communityCreatorGet(ctx);
    if (method === 'POST' && a === 'creator-app' && !b) return communityCreatorApply(ctx);
    if (method === 'GET' && a === 'polls' && !b) return communityPolls(ctx);
    if (method === 'POST' && a === 'polls' && b && c === 'vote') return communityPollVote(ctx, b);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'docs') {
    if (method === 'GET' && !a) return docsList(ctx);
    if (method === 'GET' && a && !b) return docsDetail(ctx, a);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'points') {
    if (method === 'GET' && !a) return pointsMe(ctx);
    if (method === 'GET' && a === 'leaderboard' && !b) return pointsLeaderboard(ctx);
    if (method === 'POST' && a === 'tasks' && b && c === 'claim') return pointsClaimTask(ctx, b);
    if (method === 'POST' && a === 'shop' && b && c === 'redeem') return pointsRedeem(ctx, b);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'notifications') {
    if (method === 'GET' && !a) return notificationsList(ctx);
    if (method === 'POST' && a === 'read-all' && !b) return notificationsReadAll(ctx);
    if (method === 'POST' && a && b === 'read') return notificationRead(ctx, a);
    // 兼容 POST /uc/notifications/:id 直接标记已读
    if (method === 'POST' && a && !b) return notificationRead(ctx, a);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'support') {
    if (method === 'GET' && a === 'tickets' && !b) return supportMyTickets(ctx);
    if (method === 'POST' && a === 'tickets' && !b) return supportTicketCreate(ctx);
    if (method === 'GET' && a === 'tickets' && b && !c) return supportTicketDetail(ctx, b);
    if (method === 'POST' && a === 'tickets' && b && c === 'replies') return supportTicketReply(ctx, b);
    if (method === 'POST' && a === 'tickets' && b && c === 'close') return supportTicketClose(ctx, b);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  if (head === 'open') {
    if (method === 'GET' && a === 'overview' && !b) return openOverview(ctx);
    if (method === 'GET' && a === 'apps' && !b) return openAppsList(ctx);
    if (method === 'POST' && a === 'apps' && !b) return openAppsCreate(ctx);
    if (method === 'POST' && a === 'apps' && b && c === 'rotate-secret') return openAppRotate(ctx, b);
    if (method === 'DELETE' && a === 'apps' && b && !c) return openAppDelete(ctx, b);
    if (method === 'GET' && a === 'webhooks' && !b) return openWebhooksList(ctx);
    if (method === 'POST' && a === 'webhooks' && !b) return openWebhookCreate(ctx);
    if (method === 'POST' && a === 'webhooks' && b && c === 'test') return openWebhookTest(ctx, b);
    if (method === 'DELETE' && a === 'webhooks' && b && !c) return openWebhookDelete(ctx, b);
    if (method === 'GET' && a === 'keys' && !b) return openKeysList(ctx);
    if (method === 'POST' && a === 'keys' && !b) return openKeyCreate(ctx);
    if (method === 'POST' && a === 'keys' && b && c === 'rotate') return openKeyRotate(ctx, b);
    if (method === 'POST' && a === 'keys' && b && c === 'revoke') return openKeyRevoke(ctx, b);
    if (method === 'DELETE' && a === 'keys' && b && !c) return openKeyDelete(ctx, b);
    if (method === 'GET' && a === 'tokens' && !b) return openTokensList(ctx);
    if (method === 'POST' && a === 'tokens' && !b) return openTokenCreate(ctx);
    if (method === 'POST' && a === 'tokens' && b && c === 'revoke') return openTokenRevoke(ctx, b);
    if (method === 'DELETE' && a === 'tokens' && b && !c) return openTokenDelete(ctx, b);
    throw new ApiError(404, '接口不存在', 'NOT_FOUND');
  }

  throw new ApiError(404, '接口不存在', 'NOT_FOUND');
}
